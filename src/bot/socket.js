import {
  makeWASocket,
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  DisconnectReason,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import qrcode from "qrcode-terminal";
import fs from "fs";

const FALLBACK_VERSION = [2, 3000, 1015901307];

// Satu sesi WhatsApp per akun: "" = bot utama, selain itu id Account (user panel)
const sessions = new Map();
const authDir = (id) => (id ? `auth-users/${id}` : "auth");
const removeAuth = (id) => fs.rmSync(authDir(id), { recursive: true, force: true });

const setStatus = (s, state, qr = null) => {
  s.status = { state, since: Date.now(), user: s.sock?.user?.id ?? null, qr };
};

/** Socket aktif saat ini (berubah setiap reconnect). */
export const getSock = (id = "") => sessions.get(id)?.sock ?? null;
/** state: connecting | qr | open | close, atau "off" kalau belum pernah disambungkan. */
export const getStatus = (id = "") => ({ ...(sessions.get(id)?.status ?? { state: "off", since: null, user: null, qr: null }) });
/** Kredensial tersimpan, jadi bisa langsung tersambung tanpa scan QR. */
export const hasAuth = (id) => fs.existsSync(`${authDir(id)}/creds.json`);

const getVersion = async () => {
  try {
    const { version } = await fetchLatestWaWebVersion();
    return version;
  } catch {
    return FALLBACK_VERSION;
  }
};

/**
 * Koneksikan bot ke WhatsApp dan auto-reconnect.
 * @param {(sock, upsert, id) => Promise<void>} onMessage handler messages.upsert
 * @param {string} [id] akun panel pemilik nomor, "" = bot utama
 */
export async function startBot(onMessage, id = "") {
  const s = sessions.get(id) ?? { sock: null, connecting: false, timer: null };
  if (s.connecting || s.status?.state === "open") return;
  clearTimeout(s.timer);
  s.connecting = true;
  sessions.set(id, s);
  setStatus(s, "connecting");

  const tag = id ? `[WA ${id}] ` : "";
  const alive = () => sessions.get(id) === s; // false setelah stopBot
  const retry = () => (s.timer = setTimeout(() => startBot(onMessage, id), 5000));

  try {
    const { state, saveCreds } = await useMultiFileAuthState(authDir(id));
    const version = await getVersion();
    if (!alive()) return;

    s.sock = makeWASocket({
      version,
      auth: state,
      browser: ["Bot WhatsApp", "Chrome", "1.0.0"],
      markOnlineOnConnect: !id, // nomor pribadi user: jangan sampai notifikasi di HP-nya mati
    });
    const current = s.sock;

    current.ev.on("creds.update", saveCreds);

    current.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (!alive()) return;

      if (qr) {
        setStatus(s, "qr", qr);
        if (!id) {
          console.log("Scan QR Code berikut untuk login:");
          qrcode.generate(qr, { small: true });
        }
      }

      if (connection === "open") {
        s.connecting = false;
        setStatus(s, "open");
        console.log(`${tag}Koneksi terbuka, bot sudah siap digunakan!`);
      }

      if (connection === "close") {
        s.connecting = false;
        setStatus(s, "close");
        const error = lastDisconnect?.error;
        const loggedOut =
          error instanceof Boom &&
          error.output?.statusCode === DisconnectReason.loggedOut;

        console.log(`${tag}Koneksi terputus karena:`, error);

        // User panel yang tidak jadi scan QR: berhenti, jangan membuat QR terus-menerus
        if (id && (loggedOut || !state.creds.me)) {
          sessions.delete(id);
          removeAuth(id);
        } else if (!loggedOut) {
          console.log(`${tag}Mencoba menghubungkan kembali dalam 5 detik...`);
          retry();
        } else {
          console.log("Koneksi ditutup. Menghapus kredensial...");
          removeAuth(id);
        }
      }
    });

    current.ev.on("messages.upsert", async (upsert) => {
      try {
        await onMessage(current, upsert, id);
      } catch (error) {
        console.error(`${tag}[Bot] Error saat memproses pesan:`, error);
      }
    });
  } catch (error) {
    console.log(error);
    s.connecting = false;
    if (alive()) retry();
  }
}

/** Hentikan sesi tanpa auto-reconnect. unlink: keluarkan juga dari "Perangkat tertaut" & hapus kredensial. */
export const stopBot = async (id, { unlink = false } = {}) => {
  const s = sessions.get(id);
  sessions.delete(id);
  clearTimeout(s?.timer);
  if (s?.sock) {
    s.sock.ev.removeAllListeners("creds.update"); // jangan tulis kredensial lagi setelah dihapus
    s.sock.ev.removeAllListeners("messages.upsert");
    try {
      if (unlink && s.status.state === "open") await s.sock.logout();
      await s.sock.end();
    } catch (error) {
      console.error(`[WA ${id}] Gagal menutup koneksi:`, error.message);
    }
  }
  if (unlink) removeAuth(id);
};
