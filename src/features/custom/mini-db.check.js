// Self-check node Database (pakai database sementara): node src/features/custom/mini-db.check.js
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mini-db-"));
process.env.DATABASE_URL = `file:${dir}/test.db`;
const { default: prisma } = await import("../../config/db.js");
const { runFlow, render, customCommandFields } = await import("./custom-command.js");
const { listTables, rowError } = await import("./mini-db.js");
try {
  for (const m of ["20261212000000_custom_command", "20261214000000_custom_webhook", "20261215000000_custom_schedule", "20261219000000_custom_row", "20261223000000_panel_account", "20261229000000_custom_folder"]) {
    const sql = fs.readFileSync(new URL(`../../../prisma/migrations/${m}/migration.sql`, import.meta.url), "utf8");
    for (const s of sql.split(";").filter((s) => s.trim())) await prisma.$executeRawUnsafe(s);
  }

  const flow = (n) => ({ nodes: [{ id: "t", type: "trigger" }, { id: "d", type: "db", table: "kas", ...n }], edges: [{ from: "t", to: "d" }] });
  const db = async (n, vars = {}) => (await runFlow(flow(n), vars, {})).db;

  // Nilai dari user tidak bisa menambah kolom / filter baru
  const evil = 'kopi "susu"\nnominal = 1';
  const made = await db({ op: "insert", data: "ket = {{ket}}\nnominal = {{a * 2}}" }, { ket: evil, a: "500" });
  assert.equal(made.rows[0].ket, evil);
  assert.equal(made.rows[0].nominal, "1000");
  assert.match(made.rows[0].dibuat, /^\d\d\/\d\d\/\d{4} \d\d:\d\d$/);
  await db({ op: "insert", data: "ket = teh\nnominal = 300" });

  assert.deepEqual((await db({ op: "select" })).rows.map((r) => r.ket), ["teh", evil]);
  assert.equal((await db({ op: "select", where: "nominal > 500\nket contains KOPI" })).count, 1);
  const lim = await db({ op: "select", limit: "1" });
  assert.deepEqual([lim.count, lim.rows.length], [2, 1]);
  assert.equal((await db({ op: "select", table: "lain" })).count, 0);

  // Update bersamaan tidak saling menimpa
  await Promise.all(Array.from({ length: 10 }, () => db({ op: "update", where: "ket = teh", data: "nominal = {{row.nominal + 1}}" })));
  assert.equal((await db({ op: "select", where: "ket = teh" })).rows[0].nominal, "310");

  // Hapus: kolom salah ketik tidak kena apa-apa, nilai kosong ditolak
  assert.equal((await db({ op: "delete", where: "salah = x" })).count, 0);
  await assert.rejects(db({ op: "delete", where: "ket contains {{kosong}}" }), /kosong/);
  assert.equal((await db({ op: "delete", where: "id = {{id}}" }, { id: made.rows[0].id })).count, 1);
  assert.equal((await db({ op: "select" })).count, 1);

  // Relasi: kategori_id → tabel kategori
  const kat = (await db({ op: "insert", table: "kategori", data: "nama = Makan" })).rows[0];
  await db({ op: "insert", table: "beli", data: "ket = nasi\nkategori_id = {{k}}" }, { k: kat.id });
  await db({ op: "insert", table: "beli", data: "ket = lain\nkategori_id = 999\ntask_id = abc" });
  const beli = (await db({ op: "select", table: "beli" })).rows;
  assert.equal(render("{{#each l}}{{ket}}:{{kategori.nama}};{{/each}}", { l: beli }), "lain:;nasi:Makan;");
  await db({ op: "update", table: "beli", where: "ket = nasi", data: "ket = mie" });
  assert.equal(JSON.parse((await prisma.customRow.findFirst({ where: { table: "beli" } })).data).kategori, undefined); // hasil join tidak ikut tersimpan
  assert.deepEqual(await listTables(), [{ name: "beli", count: 2 }, { name: "kas", count: 1 }, { name: "kategori", count: 1 }]);
  assert.equal(rowError({ a: "1" }), null);
  for (const bad of [null, {}, [], { id: "1" }, { "a b": "1" }, { a: 1 }]) assert.ok(rowError(bad), JSON.stringify(bad));

  const check = (n) => customCommandFields({ trigger: "a", steps: flow(n) }).error;
  assert.equal(check({ op: "insert", data: "a = 1" }), undefined);
  assert.match(check({ op: "delete" }), /Filter wajib/);
  assert.match(check({ op: "insert", data: "id = 1" }), /id/);
  assert.match(check({ op: "insert", data: "ngawur" }), /ngawur/);
  assert.match(check({ op: "select", table: "a b" }), /tabel/);
  assert.match(check({ op: "select", group_by: "a b" }), /Kelompokkan/);

  // Trigger "Pesan grup" lewat pipeline pesan → log ke tabel → ranking per nomor (group_by)
  const { handleMessage } = await import("../../bot/handler.js");
  const { nowVars } = await import("./cron.js");
  const logFlow = customCommandFields({ kind: "group", trigger: "log", steps: { nodes: [
    { id: "t", type: "trigger" }, { id: "d", type: "db", op: "insert", table: "chat", data: "grup = {{grup}}\nnomor = {{nomor}}\nnama = {{nama}}\npesan = {{pesan}}\nwaktu = {{now.unix}}" },
    { id: "i", type: "if", cond: "{{pesan}} == ping" }, { id: "r", type: "reply", text: "pong {{nama}}" }, { id: "e", type: "react", emoji: "👀" },
  ], edges: [{ from: "t", to: "d" }, { from: "d", to: "i" }, { from: "i", to: "r", port: "true" }, { from: "i", to: "e", port: "false" }] } });
  assert.equal(logFlow.error, undefined);
  await prisma.customCommand.create({ data: { id: "c1", ...logFlow.data, updatedAt: new Date() } });
  const sent = [];
  const sock = { user: { id: "628999:1@s.whatsapp.net" }, sendMessage: async (to, c) => sent.push([to, c.text ?? c.react?.text]) };
  let n = 0;
  const say = (grup, who, text, alt) =>
    handleMessage(sock, { type: "notify", messages: [{ key: { id: `g${++n}`, remoteJid: grup, participant: who, participantAlt: alt }, pushName: `N${who.slice(0, 4)}`, message: { conversation: text } }] });
  await say("1@g.us", "6281@s.whatsapp.net", "halo");
  await say("1@g.us", "6281@s.whatsapp.net", "ping");
  await say("1@g.us", "99@lid", "hai", "6282@s.whatsapp.net"); // LID → nomor asli dari participantAlt
  await say("2@g.us", "6283@s.whatsapp.net", "grup lain");
  await new Promise((r) => setTimeout(r, 300)); // trigger grup jalan di belakang
  assert.deepEqual(sent.map(String).sort(), ["1@g.us,pong N6281", "1@g.us,👀", "1@g.us,👀", "2@g.us,👀"]);
  const rank = await db({ op: "select", table: "chat", where: "grup = 1@g.us\nwaktu >= {{now.unix - 3600}}", group_by: "nomor" }, { now: nowVars() });
  assert.deepEqual(rank.rows.map((r) => [r.nomor, r.nama, r.total]), [["6281", "N6281", 2], ["6282", "N99@l", 1]]);
  assert.equal(rank.count, 2);
  assert.equal((await db({ op: "select", table: "chat", where: "waktu < {{now.unix - 3600}}" }, { now: nowVars() })).count, 0);

  // Custom command dipanggil "!trigger"; "!custom trigger" tetap jalan
  await prisma.$executeRawUnsafe("CREATE TABLE users (nomor TEXT UNIQUE, name TEXT, token INT, saldo INT DEFAULT 0, free_event BOOLEAN DEFAULT 1)");
  const halo = customCommandFields({ trigger: "!Halo {siapa}", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "r", type: "reply", text: "hai {{siapa}}" }], edges: [{ from: "t", to: "r" }] } });
  assert.equal(halo.data.trigger, "halo");
  await prisma.customCommand.create({ data: { id: "c2", ...halo.data, updatedAt: new Date() } });
  await prisma.customCommand.delete({ where: { id: "c1" } }); // trigger grup di atas jangan ikut membalas
  const chat = async (jid, text) => {
    sent.length = 0;
    const key = { id: `p${++n}`, remoteJid: jid, participant: jid.endsWith("@g.us") ? `62${n}@s.whatsapp.net` : undefined };
    await handleMessage(sock, { type: "notify", messages: [{ key, message: { conversation: text } }] });
    return sent.map(([, t]) => t);
  };
  assert.deepEqual(await chat("6291@s.whatsapp.net", "!halo Budi Santoso"), ["hai Budi Santoso"]);
  assert.deepEqual(await chat("6292@s.whatsapp.net", "!custom halo Ani"), ["hai Ani"]);
  assert.deepEqual(await chat("9@g.us", "!HALO grup"), ["hai grup"]);
  assert.deepEqual(await chat("6293@s.whatsapp.net", "!halo"), ["Cara pakai: !halo <siapa>"]);
  assert.match((await chat("6294@s.whatsapp.net", "!custom"))[0], /• !halo/);
  assert.deepEqual(await chat("9@g.us", "!nope"), []); // bukan command: diam
  assert.match((await chat("6295@s.whatsapp.net", "!custom nope"))[0], /tidak ditemukan/);
  assert.match((await chat("8@g.us", "!grub")).join(), /info grup/); // command bawaan menang (sock tiruan tanpa groupMetadata → pesan gagal)
  assert.match(customCommandFields({ trigger: "grub", steps: halo.data.steps && JSON.parse(halo.data.steps) }).error, /bawaan/);
  // {{foto}}: reply foto dengan "!stikercontoh" → stiker, lewat pipeline & unduhan Baileys asli (hanya fetch yang ditiru)
  const { default: sharp } = await import("sharp");
  const { getMediaKeys } = await import("@whiskeysockets/baileys");
  const crypto = await import("node:crypto");
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: "red" } }).png().toBuffer();
  const mediaKey = crypto.randomBytes(32);
  const { iv, cipherKey, macKey } = await getMediaKeys(mediaKey, "image");
  const aes = crypto.createCipheriv("aes-256-cbc", cipherKey, iv);
  const enc = Buffer.concat([aes.update(png), aes.final()]);
  const mac = crypto.createHmac("sha256", macKey).update(iv).update(enc).digest().subarray(0, 10);
  const imageMessage = { url: "https://mmg.whatsapp.net/v/foto.enc", directPath: "/v/foto.enc", mediaKey, mimetype: "image/png" };
  const fotoFlow = customCommandFields({ trigger: "stikercontoh", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "i", type: "image", op: "stiker", url: "{{foto}}" }], edges: [{ from: "t", to: "i" }] } });
  assert.equal(fotoFlow.error, undefined);
  await prisma.customCommand.create({ data: { id: "c3", ...fotoFlow.data, updatedAt: new Date() } });
  const realFetch = globalThis.fetch;
  let fetched = 0;
  let mediaStatus = 200;
  globalThis.fetch = async (url) => (assert.equal(new URL(url).host, "mmg.whatsapp.net"), fetched++, new Response(Buffer.concat([enc, mac]), { status: mediaStatus }));
  const kirim = async (jid, message) => {
    const out = [];
    const s = { ...sock, logger: { info() {} }, sendMessage: async (to, c) => out.push({ to, ...c }) };
    await handleMessage(s, { type: "notify", messages: [{ key: { id: `f${++n}`, remoteJid: jid, participant: jid.endsWith("@g.us") ? `62${n}@s.whatsapp.net` : undefined }, message }] });
    return out;
  };
  const balas = (quotedMessage, text = "!stikercontoh") => ({ extendedTextMessage: { text, contextInfo: { stanzaId: "q", participant: "6281@s.whatsapp.net", quotedMessage } } });
  try {
    for (const [jid, message] of [
      ["6301@s.whatsapp.net", balas({ imageMessage })],
      ["7@g.us", balas({ ephemeralMessage: { message: { imageMessage } } })],
      ["6302@s.whatsapp.net", { imageMessage: { ...imageMessage, caption: "!stikercontoh" } }],
    ]) {
      const [msg, ...rest] = await kirim(jid, message);
      assert.deepEqual([msg.to, rest.length, (await sharp(msg.sticker).metadata()).width], [jid, 0, 512]);
    }
    assert.equal(fetched, 3);
    // Tanpa foto, foto sekali lihat, dan command yang tidak memakai {{foto}}: tidak ada unduhan
    for (const [jid, message] of [["6303@s.whatsapp.net", { conversation: "!stikercontoh" }], ["6304@s.whatsapp.net", balas({ conversation: "hai" })], ["6305@s.whatsapp.net", balas({ imageMessage: { ...imageMessage, viewOnce: true } })], ["6306@s.whatsapp.net", balas({ viewOnceMessageV2: { message: { imageMessage } } })]])
      assert.match((await kirim(jid, message)).at(-1).text, /Reply atau kirim foto dulu/);
    assert.equal((await kirim("6307@s.whatsapp.net", balas({ imageMessage }, "!halo Ani")))[0].text, "hai Ani");
    assert.equal(fetched, 3);
    mediaStatus = 500;
    assert.match((await kirim("6308@s.whatsapp.net", balas({ imageMessage }))).at(-1).text, /gagal diunduh/);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log("ok (foto)");

  // Ubah massal: contoh di panduan AI jalan, dry & gagal tidak menyimpan, akun lain tidak tersentuh
  const { runBulk, runDb } = await import("./mini-db.js");
  const guide = fs.readFileSync(new URL("../../web/admin/tabel-ai.md", import.meta.url), "utf8");
  const { operations } = JSON.parse(guide.match(/```json\n([\s\S]*?)```/)[1]);
  const all = async (account, table) => (await runDb({ account, op: "select", table })).rows;
  assert.deepEqual((await runBulk("u1", operations, true)).map((r) => r.count), [2, 1, 1]);
  assert.equal((await all("u1", "produk")).length, 0);
  await runBulk("u1", operations);
  await runBulk("u2", [operations[0]]);
  const [kopi] = await all("u1", "produk");
  assert.deepEqual([kopi.nama, kopi.harga, kopi.stok], ["Kopi Susu", "17000", "20"]);
  assert.equal((await runBulk("u2", [{ op: "delete", table: "produk", where: { id: kopi.id } }]))[0].count, 0);
  await assert.rejects(runBulk("u1", [{ op: "delete", table: "produk", where: { id: kopi.id } }, { op: "insert", table: "produk", rows: Array(5001).fill({ a: "1" }) }]), /batas/);
  assert.equal((await all("u1", "produk")).length, 1);
  for (const [op, re] of [
    [{ op: "delete", table: "produk" }, /where/], [{ op: "delete", table: "produk", where: {} }, /where/], [{ op: "drop", table: "produk" }, /op/],
    [{ op: "update", table: "produk", where: { nama: "x" } }, /set/], [{ op: "insert", table: "a b", rows: [{ a: "1" }] }, /tabel/],
    [{ op: "insert", table: "p", rows: [{ id: "1" }] }, /id/], [{ op: "insert", table: "p", rows: [{ a: null }] }, /teks/], [null, /op/],
  ]) assert.throws(() => runBulk("u1", [op]), re);
  assert.equal((await runBulk("u1", [{ op: "update", table: "produk", where: { id: kopi.id, nama: "Kopi Susu" }, set: { stok: 5 } }]))[0].count, 1);
  assert.equal((await all("u1", "produk"))[0].stok, "5");
  console.log("ok (database)");
} finally {
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true });
}
