// Self-check node ask, each, delay, file, run (database sementara, tanpa WhatsApp): node src/features/custom/nodes.check.js
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodes-"));
process.env.DATABASE_URL = `file:${dir}/test.db`;
const { default: prisma } = await import("../../config/db.js");
const { customCommandFields, runFlow } = await import("./custom-command.js");
const { waitAnswer } = await import("./ask.js");
const { fileContent } = await import("./safe-fetch.js");
const { handleMessage } = await import("../../bot/handler.js");
const root = new URL("../../../prisma/migrations/", import.meta.url);
const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));
/** Flow lurus dari daftar node, atau graph lengkap kalau edges diberikan. */
const graph = (nodes, edges) => ({
  nodes: [{ id: "t", type: "trigger" }, ...nodes.map((n, i) => ({ id: `n${i}`, ...n }))],
  edges: edges ?? nodes.map((_, i) => ({ from: i ? `n${i - 1}` : "t", to: `n${i}` })),
});
const save = async (trigger, steps, extra = {}) => {
  const { data, error } = customCommandFields({ trigger, steps, ...extra });
  assert.equal(error, undefined, error);
  await prisma.customCommand.create({ data });
};
try {
  for (const m of fs.readdirSync(root).filter((f) => /custom_|panel_account/.test(f)).sort())
    for (const s of fs.readFileSync(new URL(`${m}/migration.sql`, root), "utf8").split(";").filter((s) => s.trim())) await prisma.$executeRawUnsafe(s);
  await prisma.$executeRawUnsafe("CREATE TABLE users (nomor TEXT UNIQUE, name TEXT, token INT, saldo INT DEFAULT 0, free_event BOOLEAN DEFAULT 1)");

  const sent = [];
  const makeSock = (name) => ({
    name,
    user: { id: "628999:1@s.whatsapp.net" },
    sendMessage: async (to, c) => sent.push([to, c.text ?? c.fileName ?? Object.keys(c)[0], name]),
    sendPresenceUpdate: async (type, to) => sent.push([to, type, name]),
  });
  let sock = makeSock("lama");
  let n = 0;
  const say = (text, jid = "6281@s.whatsapp.net", participant) =>
    handleMessage(sock, { type: "notify", messages: [{ key: { id: `m${++n}`, remoteJid: jid, participant }, message: { conversation: text } }] });
  const texts = () => sent.splice(0).map(([, t]) => t);

  // ── Tunggu balasan: dua pertanyaan, orang lain di grup yang sama tidak dianggap menjawab, koneksi baru dipakai setelah dijawab
  await save("pesan", graph([{ type: "ask", text: "Pesan apa?", save_as: "menu" }, { type: "ask", text: "Berapa?", save_as: "jumlah" }, { type: "reply", text: "{{menu}} x{{jumlah}}" }]));
  const G = "1@g.us";
  const done = say("!pesan", G, "6281@s.whatsapp.net");
  await tick();
  assert.deepEqual(texts(), ["Pesan apa?"]);
  await say("teh", G, "6282@s.whatsapp.net");
  assert.deepEqual(texts(), []);
  sock = makeSock("baru");
  await say("kopi {{nomor}}", G, "6281@s.whatsapp.net");
  await tick();
  assert.deepEqual(sent.splice(0), [[G, "Berapa?", "baru"]]);
  await say("2", G, "6281@s.whatsapp.net");
  await done;
  assert.deepEqual(texts(), ["kopi {{nomor}} x2"]); // jawaban tidak dibaca sebagai template

  // Batal, command baru, dan waktu habis
  const cancelled = say("!pesan", "6283@s.whatsapp.net");
  await tick();
  await say("Batal", "6283@s.whatsapp.net");
  await cancelled;
  assert.deepEqual(texts(), ["Pesan apa?", "Oke, dibatalkan."]);
  await save("halo", graph([{ type: "reply", text: "hai" }]));
  const replaced = say("!pesan", "6284@s.whatsapp.net");
  await tick();
  await say("!halo", "6284@s.whatsapp.net");
  await replaced;
  assert.deepEqual(texts(), ["Pesan apa?", "hai"]);
  assert.deepEqual(await waitAnswer("", { key: { remoteJid: "x" } }, 10), { stopped: "habis" });

  // Token hanya dipotong kalau selesai
  await prisma.$executeRawUnsafe("INSERT INTO users (nomor, name, token) VALUES ('6285', 'Ani', 10)");
  const token = async () => Number((await prisma.$queryRawUnsafe("SELECT token FROM users"))[0].token);
  await save("bayar", graph([{ type: "ask", text: "Yakin?" }, { type: "reply", text: "ok" }]), { cost: 3 });
  for (const [answer, want] of [["batal", 10], ["ya", 7]]) {
    const p = say("!bayar", "6285@s.whatsapp.net");
    await tick();
    await say(answer, "6285@s.whatsapp.net");
    await p;
    assert.equal(await token(), want, answer);
    await tick(1600); // lewati anti-spam
  }
  sent.length = 0;

  // ── Ulangi: cabang item lalu selesai, bersarang, stop, bukan daftar, terlalu banyak
  const out = [];
  const io = { reply: (t) => out.push(t), delay: (...a) => out.push(a), file: (f, to) => out.push([f, to]) };
  const loop = (body, list = "{{ rows }}") => graph([{ type: "each", list }, body, { type: "reply", text: "selesai" }], [{ from: "t", to: "n0" }, { from: "n0", to: "n1", port: "true" }, { from: "n0", to: "n2", port: "false" }]);
  await runFlow(loop({ type: "reply", text: "{{item.a}}" }), { rows: [{ a: 1 }, { a: 2 }] }, io);
  assert.deepEqual(out.splice(0), ["1", "2", "selesai"]);
  await runFlow(loop({ type: "reply", text: "x" }), { rows: Array(100).fill(1) }, io); // lebih dari 100 node total tetap boleh
  assert.equal(out.splice(0).length, 101);
  await runFlow(loop({ type: "stop" }), { rows: [1, 2] }, io);
  assert.deepEqual(out, []);
  await assert.rejects(runFlow(loop({ type: "stop" }), { rows: "abc" }, io), /bukan daftar/);
  await assert.rejects(runFlow(loop({ type: "stop" }), { rows: Array(101).fill(1) }, io), /maksimal 100/);
  const spin = graph([{ type: "each", list: "rows" }], [{ from: "t", to: "n0" }, { from: "n0", to: "n0", port: "true" }]); // memanggil dirinya sendiri
  await assert.rejects(runFlow(spin, { rows: Array(100).fill(1) }, io), /lebih dari/);

  // ── Jalankan command lain: variabel dipakai bersama; stop di dalamnya tidak menghentikan pemanggil; saling panggil dibatasi; akun lain tidak terjangkau
  await save("hitung", graph([{ type: "set", name: "total", value: "{{a * 2}}" }, { type: "stop" }]));
  const caller = graph([{ type: "run", name: "!Hitung" }, { type: "reply", text: "{{total}}" }]);
  await runFlow(caller, { a: 4 }, io);
  assert.deepEqual(out.splice(0), ["8"]);
  await assert.rejects(runFlow(caller, { a: 4 }, { ...io, account: "lain" }), /tidak ditemukan/);
  await save("putar", graph([{ type: "run", name: "putar" }]));
  await assert.rejects(runFlow(graph([{ type: "run", name: "putar" }]), {}, io), /tingkat/);

  // ── Jeda: status mengetik di chat asal, lalu pesan
  await save("ketik", graph([{ type: "delay", detik: "1" }, { type: "reply", text: "siap" }, { type: "delay", op: "diam", detik: "1" }]));
  const start = Date.now();
  await say("!ketik", "6286@s.whatsapp.net");
  assert.deepEqual(texts(), ["composing", "paused", "siap"]);
  assert.ok(Date.now() - start >= 1950);
  await runFlow(graph([{ type: "delay", detik: "{{d}}" }, { type: "delay" }]), { d: 999 }, io);
  assert.deepEqual(out.splice(0), [[60, true, ""], [3, true, ""]]);

  // ── File
  const url = "https://x.id/a/katalog.pdf?v=1";
  assert.deepEqual(await fileContent({ url, name: "", caption: "c" }, ""), { document: { url }, mimetype: "application/pdf", fileName: "katalog.pdf", caption: "c" });
  assert.equal((await fileContent({ url, name: "x.aneh" }, "")).mimetype, "application/octet-stream");
  assert.deepEqual(await fileContent({ op: "audio", url: "https://x.id/a.ogg" }, ""), { audio: { url: "https://x.id/a.ogg" }, mimetype: "audio/ogg; codecs=opus" });
  await assert.rejects(fileContent({ url: "http://127.0.0.1:1/a.pdf" }, "budi"), /internal/);
  await assert.rejects(fileContent({ url: "/etc/passwd" }, ""), /http/);

  // ── Contoh 4 di panduan AI jalan: pesan → tersimpan → jadwal memanggil !tagih
  const guide = fs.readFileSync(new URL("../../web/admin/workflow-ai.md", import.meta.url), "utf8");
  const sample = JSON.parse([...guide.matchAll(/```json\n([\s\S]*?)```/g)][3][1]).commands;
  await prisma.customCommand.deleteMany();
  for (const c of sample) await save(c.trigger, c.steps, c);
  const stepsOf = (t) => sample.find((c) => c.trigger === t).steps;
  for (const [count, last] of [["2", "Siap, kopi 2 porsi dicatat ✅"], ["dua", "Jumlahnya harus angka. Ketik !pesan untuk mengulang."]]) {
    const answers = ["kopi", count];
    await runFlow(stepsOf("pesan"), { nomor: "6281" }, { ...io, ask: () => answers.shift() });
    assert.equal(out.splice(0).at(-1), last);
  }
  const mail = [];
  await runFlow(stepsOf("tagih-pagi"), {}, { reply: (text, to) => mail.push([to, text]), delay: (s, typing, to) => mail.push([to, s]) });
  assert.deepEqual(mail, [["6281", 5], ["6281", "Halo, pesanan kopi belum dibayar ya 🙏"], ["ISI_NOMOR_ADMIN", "Pengingat terkirim ke 1 pesanan."]]);

  // ── Validasi
  const bad = (node, re, extra) => assert.match(customCommandFields({ trigger: "a", steps: graph([node]), ...extra }).error ?? "", re, JSON.stringify(node));
  bad({ type: "ask" }, /pertanyaan/);
  bad({ type: "ask", text: "x" }, /Pesan WA/, { kind: "webhook" });
  bad({ type: "ask", text: "x", menit: "61" }, /menit/);
  bad({ type: "each", list: "a b!" }, /daftar/);
  bad({ type: "delay", detik: "0" }, /detik/);
  bad({ type: "file", url: "file:///etc/passwd" }, /http/);
  bad({ type: "file", url }, /Kirim ke/, { kind: "webhook" });
  bad({ type: "run" }, /nama command/);
  console.log("ok (ask, each, delay, file, run)");
} finally {
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
}
