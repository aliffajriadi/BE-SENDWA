// Self-check !grub lewat pipeline pesan: node src/features/tools/group-info.check.js
import assert from "node:assert";
import { handleMessage } from "../../bot/handler.js";
import { ANNOUNCE_GROUP } from "../../bot/commands/general.js";

let n = 0;
const send = async (jid, text) => {
  const out = [];
  const sock = {
    user: { id: "628999:1@s.whatsapp.net" },
    sendMessage: async (to, content) => out.push({ to, text: content.text }),
    groupMetadata: async (id) => ({
      id, subject: "Tim Bot", owner: "111@lid", ownerPn: "62811@s.whatsapp.net", creation: 1767225600, announce: true,
      participants: [{ id: "1@lid", admin: "superadmin" }, { id: "2@lid", admin: "admin" }, { id: "3@lid", admin: null }],
    }),
  };
  const msg = { key: { id: `m${++n}`, remoteJid: jid, participant: jid.endsWith("@g.us") ? "62812@s.whatsapp.net" : undefined }, message: { conversation: text } };
  await handleMessage(sock, { type: "notify", messages: [msg] });
  return out;
};

const [info] = await send("1203@g.us", "!Grub ");
assert.equal(info.to, "1203@g.us");
for (const s of ["Tim Bot", "*ID*: 1203@g.us", "*Total member*: 3", "*Admin*: 2", "*Pembuat*: 62811", "1 Januari 2026", "kirim pesan*: Ya", "edit info*: Tidak"]) assert.ok(info.text.includes(s), s);
assert.equal((await send("1204@g.us", "!grup")).length, 1);
assert.match((await send(ANNOUNCE_GROUP, "!grub"))[0].text, /INFO GRUP/); // tidak ikut diteruskan ke Discord
assert.equal((await send("1205@g.us", ".menu")).length, 0); // grup tetap diam untuk command lain
assert.equal((await send("1206@g.us", "!grubuk")).length, 0);
assert.match((await send("62813@s.whatsapp.net", "!grub"))[0].text, /di dalam grup/);
console.log("ok (!grub)");
process.exit();
