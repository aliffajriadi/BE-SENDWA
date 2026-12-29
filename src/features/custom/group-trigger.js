import prisma from "../../config/db.js";
import { resolveSender } from "../../bot/context.js";
import { extractText } from "../../utils/whatsapp.js";
import { runFlow, textContent, toGraph, toJid } from "./custom-command.js";
import { pause } from "./pause.js";
import { fileContent, imageContent } from "./safe-fetch.js";
import { nowVars } from "./cron.js";

/** Variabel flow trigger "Pesan grup". */
export const groupVars = async (sock, msg, trigger) => {
  const { type, text } = extractText(msg.message);
  // Pengirim di grup ada di participant (bisa LID); pakai cara yang sama dengan chat pribadi untuk dapat nomor asli
  const sender = await resolveSender(sock, { remoteJid: msg.key.participant, remoteJidAlt: msg.key.participantAlt });
  return { grup: msg.key.remoteJid, nomor: sender.split("@")[0], nama: msg.pushName ?? "", pesan: text, tipe: type, now: nowVars(), trigger };
};

/** Jalankan semua command aktif bertrigger "Pesan grup" untuk satu pesan grup. Balasan default ke grup itu. */
export const runGroupTriggers = async (sock, msg, account_id = "") => {
  const list = await prisma.customCommand.findMany({ where: { account_id, kind: "group", active: true } });
  const grup = msg.key.remoteJid;
  const io = {
    account: account_id,
    reply: (text, to) => text && sock.sendMessage(to ? toJid(to) : grup, textContent(text)),
    image: async (url, caption, to, sticker) => sock.sendMessage(to ? toJid(to) : grup, await imageContent(url, caption, sticker, account_id)),
    file: async (f, to) => sock.sendMessage(to ? toJid(to) : grup, await fileContent(f, account_id)),
    delay: (seconds, typing, to) => pause(() => sock, typing ? (to ? toJid(to) : grup) : "", seconds),
    react: (emoji) => sock.sendMessage(grup, { react: { text: emoji, key: msg.key } }),
  };
  await Promise.all(
    list.map(async (cmd) =>
      runFlow(toGraph(JSON.parse(cmd.steps)), await groupVars(sock, msg, cmd.trigger), io).catch((e) =>
        console.error(`Trigger grup ${cmd.trigger} gagal:`, e.message),
      ),
    ),
  );
};
