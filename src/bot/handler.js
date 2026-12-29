import { jidNormalizedUser } from "@whiskeysockets/baileys";
import { buildContext } from "./context.js";
import { isDuplicate } from "./middleware/dedupe.js";
import { isSpam } from "./middleware/antispam.js";
import { relayConfess } from "./confess-relay.js";
import { route } from "./router.js";
import { extractText } from "../utils/whatsapp.js";
import { PREFIX as VERIFY_PREFIX } from "../features/verification/verification.js";
import { handleVerification } from "./verification.js";
import { ANNOUNCE_GROUP } from "./commands/general.js";
import { PREFIX as CUSTOM_PREFIX } from "../features/custom/custom-command.js";
import { takeAnswer } from "../features/custom/ask.js";
import { runGroupTriggers } from "../features/custom/group-trigger.js";

/**
 * Pipeline pesan masuk:
 *   filter → dedupe → [grup: trigger "Pesan grup"] → [jawaban untuk node "Tunggu balasan" → selesai] → [grup: hanya pesan berawalan "!"] → [verifikasi "@..." → selesai] → context → anti-spam → relay confess → router command
 * Bot milik user panel (account terisi) hanya memproses trigger grup & pesan berawalan "!".
 */
export const handleMessage = async (sock, { messages, type }, account = "") => {
  if (type !== "notify") return;
  const msg = messages[0];
  if (!msg?.message) return;

  const jid = msg.key.remoteJid;
  if (jid === "status@broadcast") return;
  if (msg.key.fromMe) return;
  if (isDuplicate(msg, account)) return;

  // Abaikan pesan dari bot sendiri di grup
  if (msg.key.participant && jid.endsWith("@g.us")) {
    const botId = jidNormalizedUser(sock.user.id);
    if (jidNormalizedUser(msg.key.participant) === botId) return;
  }

  if (jid.endsWith("@g.us")) runGroupTriggers(sock, msg, account).catch((e) => console.error("Trigger grup error:", e.message));

  const incoming = extractText(msg.message).text;
  const verifying = !account && !jid.endsWith("@g.us") && incoming.startsWith(VERIFY_PREFIX);
  if (!verifying && takeAnswer(account, sock, msg, incoming)) return;

  // Di grup bot hanya merespon command "!..." (custom command & !grub); grup pengumuman tetap diteruskan ke Discord
  if (account || (jid.endsWith("@g.us") && jid !== ANNOUNCE_GROUP)) {
    const { text } = extractText(msg.message);
    if (!text.trim().startsWith(CUSTOM_PREFIX)) return;
  }

  // Jalur cepat verifikasi: chat pribadi yang diawali prefix tidak masuk pipeline command
  if (!account && !jid.endsWith("@g.us")) {
    const { text } = extractText(msg.message);
    if (text.startsWith(VERIFY_PREFIX)) return handleVerification(sock, msg, text);
  }

  const ctx = await buildContext(sock, msg, account);
  console.log(`Pesan dari ${ctx.sender}: ${ctx.text}`);

  if (await isSpam(ctx)) return;
  if (!account && (await relayConfess(ctx))) return;

  await route(ctx);
};
