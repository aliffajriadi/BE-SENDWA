import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { checkAccountKey, checkApiKey, checkApiKeyBuisness } from "../middleware/auth.js";
import { toJid } from "../../features/custom/custom-command.js";
import { sendMessageSafe, toUserJid } from "../../utils/whatsapp.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
});

const MAX_BUSINESS_LENGTH = 300;

const businessLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 menit
  max: 15, // maksimal 15 request per API key
  keyGenerator: (req) => req.apikeyId,
  message: "Terlalu banyak request, coba lagi nanti.",
});

const accountLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30, // per akun per menit
  keyGenerator: (req) => req.account,
  message: { message: "Terlalu banyak request, maksimal 30 pesan per menit." },
});

/** Kirim pesan via WhatsApp dari website / layanan lain. */
export const messageRoutes = ({ getSock, getStatus }) => {
  const router = Router();

  // User panel: kirim dari WhatsApp miliknya sendiri, ke nomor atau grup
  router.post("/v1/messages", checkAccountKey, accountLimiter, async (req, res) => {
    const { nomor, pesan } = req.body ?? {};
    if (typeof pesan !== "string" || !pesan.trim() || !nomor) return res.status(400).json({ message: "nomor dan pesan wajib diisi" });
    if (pesan.length > 4000) return res.status(400).json({ message: "Pesan maksimal 4000 karakter" });
    let jid;
    try {
      jid = toJid(nomor);
    } catch (error) {
      return res.status(400).json({ message: error.message });
    }
    if (getStatus(req.account).state !== "open") return res.status(503).json({ message: "WhatsApp belum terhubung, scan QR dulu di panel" });
    try {
      await sendMessageSafe(() => getSock(req.account), jid, { text: pesan }, 2);
      res.json({ message: "Pesan berhasil dikirim" });
    } catch (error) {
      console.error(`[API ${req.account}]`, error.message);
      res.status(500).json({ message: "Pesan gagal dikirim" });
    }
  });

  // Website personal
  router.post("/kirim", checkApiKey, async (req, res) => {
    const { pesan, nomor } = req.body;
    try {
      await sendMessageSafe(getSock, `${nomor}@s.whatsapp.net`, { text: pesan });
      return res.status(200).json({ message: "Pesan berhasil dikirim" });
    } catch (error) {
      console.log(error);
      return res.status(500).json({ message: "Pesan gagal dikirim" });
    }
  });

  // Klien bisnis (API key berbayar per request)
  router.post("/kirim-pesan", checkApiKeyBuisness, businessLimiter, async (req, res) => {
    const { pesan, nomor } = req.body;
    if (!pesan || !nomor) {
      return res
        .status(400)
        .json({ message: "Data tidak lengkap, butuh body pesan dan nomor" });
    }
    if (pesan.length > MAX_BUSINESS_LENGTH) {
      return res.status(400).json({
        message: `Pesan terlalu panjang! Maksimal ${MAX_BUSINESS_LENGTH} karakter.`,
      });
    }
    try {
      await sendMessageSafe(getSock, toUserJid(nomor), { text: pesan });
      return res.status(200).json({ message: "Pesan berhasil dikirim" });
    } catch (error) {
      console.log(error);
      return res.status(500).json({ message: "Pesan gagal dikirim" });
    }
  });

  // Kirim dokumen (PDF, dll)
  router.post("/kirim/pdf", checkApiKey, upload.single("file"), async (req, res) => {
    const { nomor, pesan } = req.body;
    const file = req.file;
    if (!file) {
      return res.status(400).json({ message: "File tidak ditemukan" });
    }
    try {
      await sendMessageSafe(getSock, `${nomor}@s.whatsapp.net`, {
        document: file.buffer,
        mimetype: file.mimetype || "application/pdf",
        fileName: file.originalname || "dokumen.pdf",
        caption: pesan || "",
      });
      return res.status(200).json({ message: "PDF berhasil dikirim" });
    } catch (error) {
      console.error(error);
      return res.status(500).json({ message: "Gagal kirim PDF" });
    }
  });

  // Kirim ke grup
  router.post("/grub", checkApiKey, async (req, res) => {
    const { pesan, nomor } = req.body;
    try {
      await sendMessageSafe(getSock, `${nomor}@g.us`, { text: pesan });
      return res.status(200).json({ message: "Pesan berhasil dikirim" });
    } catch (error) {
      return res.status(500).json({ message: "Pesan gagal dikirim" });
    }
  });

  // Kirim ke semua anggota grup satu per satu (diproses di background)
  router.post("/broadcast", checkApiKey, (req, res) => {
    const { tujuan: groupId, pesan } = req.body;
    res.status(200).json({ message: "Broadcast sedang diproses di latar belakang..." });

    (async () => {
      try {
        const { participants } = await getSock().groupMetadata(groupId);
        console.log(`📢 Menyiarkan pesan ke ${participants.length} anggota grup...`);

        for (const { id: jid } of participants) {
          try {
            await sendMessageSafe(getSock, jid, { text: pesan }, 1);
            console.log(`✅ Pesan terkirim ke ${jid}`);
          } catch (err) {
            console.error(`❌ Gagal kirim ke ${jid}`, err.message);
          }
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        console.log("✅ Broadcast selesai.");
      } catch (error) {
        console.error("❌ Gagal broadcast:", error);
      }
    })();
  });

  return router;
};
