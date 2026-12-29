import { downloadMediaMessage } from "@whiskeysockets/baileys";

/** Nilai {{foto}} di command chat. Fotonya baru diunduh saat node gambar memakainya. */
export const FOTO = "[foto]";
export const NO_FOTO = "Reply atau kirim foto dulu";
const MAX_BYTES = 10 * 1024 * 1024;

/** Foto yang di-reply, atau foto yang dikirim bersama command. Foto sekali lihat sengaja diabaikan (privasi pengirim). */
export const findPhoto = ({ key, message: m }) => {
  const info = (m.extendedTextMessage ?? m.imageMessage)?.contextInfo;
  const quoted = info?.quotedMessage?.ephemeralMessage?.message ?? info?.quotedMessage;
  const usable = (msg) => msg?.imageMessage && !msg.imageMessage.viewOnce;
  if (usable(quoted)) return { key: { remoteJid: key.remoteJid, id: info.stanzaId, participant: info.participant }, message: { imageMessage: quoted.imageMessage } };
  return usable(m) ? { key, message: { imageMessage: m.imageMessage } } : null;
};

export const downloadPhoto = async (sock, msg) => {
  const photo = findPhoto(msg);
  if (!photo) throw new Error(NO_FOTO);
  const chunks = [];
  let size = 0;
  try {
    const stream = await downloadMediaMessage(photo, "stream", {}, { logger: sock.logger, reuploadRequest: sock.updateMediaMessage });
    for await (const chunk of stream) {
      if ((size += chunk.length) > MAX_BYTES) break;
      chunks.push(chunk);
    }
  } catch (cause) {
    throw new Error("Foto gagal diunduh, coba kirim ulang fotonya", { cause });
  }
  if (size > MAX_BYTES) throw new Error("Foto terlalu besar (maks 10 MB)");
  return Buffer.concat(chunks);
};
