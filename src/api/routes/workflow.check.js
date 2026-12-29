// Self-check user panel (database sementara, tanpa WhatsApp): node src/api/routes/workflow.check.js
import assert from "node:assert";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "panel-"));
process.env.DATABASE_URL = `file:${dir}/test.db`;
process.env.API_KEY = "master";
const { default: prisma } = await import("../../config/db.js");
const { createApp } = await import("../server.js");
const { handleMessage } = await import("../../bot/handler.js");
const { imageSource, isInternal } = await import("../../features/custom/safe-fetch.js");
let server, internal;
try {
  const root = new URL("../../../prisma/migrations/", import.meta.url);
  for (const m of fs.readdirSync(root).filter((f) => /^\d/.test(f)).sort()) {
    const sql = fs.readFileSync(new URL(`${m}/migration.sql`, root), "utf8");
    for (const s of sql.split(";").filter((s) => s.trim())) await prisma.$executeRawUnsafe(s);
  }
  const calls = [];
  const apiSent = [];
  const online = new Set();
  const deps = {
    getSock: (id = "") => (id ? { ws: {}, sendMessage: async (to, c) => apiSent.push([id, to, c.text]) } : null),
    getStatus: (id = "") => ({ state: !id || online.has(id) ? "open" : "off", user: null, qr: null }),
    connectAccount: (id) => calls.push(["connect", id]),
    stopBot: async (id, o) => calls.push(["stop", id, o?.unlink]),
    hasAuth: () => true,
  };
  server = createApp(deps).listen(0);
  await new Promise((r) => server.once("listening", r));
  const call = async (key, method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/admin${url}`, {
      method, headers: { "x-api-key": key, "content-type": "application/json" }, body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const login = async (username, key) => (await call("", "POST", "/login", { username, key })).body.token;

  // Admin membuat user; password lemah & username dobel ditolak
  assert.equal((await call("master", "POST", "/accounts", { username: "budi", password: "pendek" })).status, 400);
  const budi = (await call("master", "POST", "/accounts", { username: "Budi", password: "rahasia123" })).body;
  assert.equal(budi.password, undefined);
  assert.equal((await call("master", "POST", "/accounts", { username: "budi", password: "rahasia123" })).status, 409);
  await call("master", "POST", "/accounts", { username: "ani", password: "rahasia456" });
  assert.equal(await login("budi", "salah12345"), undefined);
  const [b, a] = [await login("budi", "rahasia123"), await login("ani", "rahasia456")];

  // User tidak bisa membuka endpoint admin; token palsu ditolak
  for (const url of ["/users", "/accounts", "/apikeys", "/payments", "/projects", "/verifications", "/stats"]) assert.equal((await call(b, "GET", url)).status, 403, url);
  assert.equal((await call(b, "POST", "/accounts", { username: "hacker", password: "rahasia123" })).status, 403);
  assert.equal((await call(`${b}x`, "GET", "/me")).status, 401);
  assert.equal((await call(b.replace(budi.id, "lain"), "GET", "/me")).status, 401);

  // Trigger sama boleh di tiap akun; command & tabel tidak terlihat akun lain
  const flow = (text) => ({ trigger: "halo", cost: 5, owner_only: true, steps: { nodes: [{ id: "t", type: "trigger" }, { id: "r", type: "reply", text }], edges: [{ from: "t", to: "r" }] } });
  const made = {};
  for (const [name, key] of [["admin", "master"], ["budi", b], ["ani", a]]) {
    made[name] = (await call(key, "POST", "/custom-commands", flow(`dari ${name}`))).body;
    assert.equal((await call(key, "POST", "/custom-commands", flow("x"))).status, 409);
    assert.equal((await call(key, "POST", "/custom-db/kas", { data: { milik: name } })).status, 200);
    assert.equal((await call(key, "GET", "/custom-commands")).body.length, 1);
    assert.deepEqual((await call(key, "GET", "/custom-db/kas")).body.rows.map((r) => r.milik), [name]);
  }
  assert.deepEqual([made.admin.cost, made.budi.cost, made.budi.owner_only], [5, 0, false]);
  for (const other of [made.ani, made.admin]) {
    assert.equal((await call(b, "PUT", `/custom-commands/${other.id}`, flow("x"))).status, 404);
    assert.equal((await call(b, "DELETE", `/custom-commands/${other.id}`)).status, 404);
    assert.equal((await call(b, "GET", `/custom-commands/${other.id}/listen`)).status, 404);
  }
  assert.equal((await call(b, "DELETE", "/custom-db/kas/1")).status, 404); // baris milik admin
  // Folder: tersimpan, tidak hilang kalau tidak dikirim, "" = keluar dari folder
  for (const [folder, want] of [[" Toko ", "Toko"], [undefined, "Toko"], ["", ""]]) {
    assert.equal((await call(b, "PUT", `/custom-commands/${made.budi.id}`, { ...flow("dari budi"), folder })).body.folder, want);
  }
  assert.equal((await call(b, "PUT", `/custom-commands/${made.budi.id}`, { ...flow("dari budi"), folder: "x".repeat(65) })).status, 400);
  // Atur folder sekaligus: hanya command milik sendiri; ganti nama = from lama + folder baru
  const inFolder = async (key) => (await call(key, "GET", "/custom-commands")).body.map((c) => c.folder);
  assert.equal((await call(b, "PUT", "/custom-folders", { folder: "Toko", ids: [made.budi.id, made.ani.id] })).status, 200);
  assert.deepEqual([await inFolder(b), await prisma.customCommand.count({ where: { folder: "Toko" } })], [["Toko"], 1]);
  await call(b, "PUT", "/custom-folders", { from: "Toko", folder: "Warung", ids: [made.budi.id] });
  assert.deepEqual(await inFolder(b), ["Warung"]);
  await call("master", "PUT", "/custom-folders", { from: "Warung", folder: "Warung", ids: [] }); // akun lain tidak tersentuh
  assert.deepEqual(await inFolder(b), ["Warung"]);
  await call(b, "PUT", "/custom-folders", { from: "Warung", folder: "Warung", ids: [] });
  assert.deepEqual(await inFolder(b), [""]);
  for (const bad of [{ folder: " ", ids: [] }, { folder: "x".repeat(65), ids: [] }, { folder: "a" }, { folder: "a", ids: [{ not: "" }] }, { from: { not: "" }, folder: "a", ids: [] }]) assert.equal((await call(b, "PUT", "/custom-folders", bad)).status, 400);
  const dbFlow = { trigger: "x", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "d", type: "db", op: "select", table: "kas" }], edges: [{ from: "t", to: "d" }] } };
  assert.deepEqual((await call(b, "POST", "/custom-commands/test", dbFlow)).body.vars.db.rows.map((r) => r.milik), ["budi"]);

  // Hit API milik user tidak bisa ke jaringan internal (IP, hostname); milik admin tetap bisa
  internal = http.createServer((q, r) => r.end('"rahasia"')).listen(0);
  await new Promise((r) => internal.once("listening", r));
  const hit = (key, host) => call(key, "POST", "/custom-commands/test", { trigger: "x", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "h", type: "http", url: `http://${host}:${internal.address().port}/` }], edges: [{ from: "t", to: "h" }] } });
  for (const host of ["127.0.0.1", "localhost", "[::1]", "[::ffff:127.0.0.1]", "2130706433"]) assert.match((await hit(b, host)).body.error ?? "", /internal/, host);
  assert.equal((await hit("master", "127.0.0.1")).body.vars.res.data, "rahasia");
  assert.deepEqual(["169.254.169.254", "10.1.2.3", "8.8.8.8", "2606:4700::1111"].map(isInternal), [true, true, false, false]);
  await assert.rejects(imageSource(`http://127.0.0.1:${internal.address().port}/`, budi.id), /internal/);
  await assert.rejects(imageSource("/etc/passwd"), /http/);

  // Pesan ke bot budi menjalankan command budi saja; pesan biasa, command bawaan & verifikasi diabaikan
  const sent = [];
  const sock = { user: { id: "628999:1@s.whatsapp.net" }, sendMessage: async (to, c) => sent.push(c.text) };
  let n = 0;
  const say = (text, account, id = `m${++n}`) => handleMessage(sock, { type: "notify", messages: [{ key: { id, remoteJid: `62811${n}@s.whatsapp.net` }, message: { conversation: text } }] }, account);
  for (const text of ["halo", ".menu", "@Verifikasi VERF-AAAAAA", "!halo"]) await say(text, budi.id);
  assert.deepEqual(sent, ["dari budi"]);

  // WhatsApp: user hanya mengatur miliknya, admin tidak lewat sini
  await call(b, "POST", "/wa/connect");
  await call(b, "DELETE", "/wa");
  assert.equal((await call("master", "DELETE", "/wa")).status, 400);
  assert.deepEqual(calls, [["connect", budi.id], ["stop", budi.id, true]]);

  // API kirim: key per akun, terkirim dari WhatsApp akun itu, key lama mati setelah diganti
  assert.equal((await call(b, "GET", "/api-key")).body.api_key, null);
  assert.equal((await call("master", "POST", "/api-key")).status, 400);
  const old = (await call(b, "POST", "/api-key")).body.api_key;
  const key = (await call(b, "POST", "/api-key")).body.api_key;
  const send = async (k, body) => {
    const headers = { "content-type": "application/json", ...(k && { "x-api-key": k }) };
    return (await fetch(`http://127.0.0.1:${server.address().port}/api/v1/messages`, { method: "POST", headers, body: JSON.stringify(body) })).status;
  };
  const pesan = { nomor: "081234567890", pesan: "hai" };
  assert.equal(await send(key, pesan), 503); // WhatsApp belum terhubung
  online.add(budi.id);
  for (const k of [undefined, old, "master", b]) assert.equal(await send(k, pesan), 401);
  for (const bad of [{}, { nomor: "abc", pesan: "x" }, { ...pesan, pesan: { a: 1 } }, { ...pesan, pesan: "x".repeat(4001) }]) assert.equal(await send(key, bad), 400);
  assert.equal(await send(key, pesan), 200);
  assert.equal(await send(key, { ...pesan, nomor: "120363@g.us" }), 200);
  assert.deepEqual(apiSent, [[budi.id, "6281234567890@s.whatsapp.net", "hai"], [budi.id, "120363@g.us", "hai"]]);

  // Ganti password / nonaktif = sesi gugur; hapus = datanya ikut terhapus, akun lain tidak
  await call("master", "PUT", `/accounts/${budi.id}`, { password: "barubaru1" });
  assert.equal((await call(b, "GET", "/me")).status, 401);
  const b2 = await login("budi", "barubaru1");
  await call("master", "PUT", `/accounts/${budi.id}`, { active: false });
  assert.equal((await call(b2, "GET", "/me")).status, 401);
  assert.equal(await login("budi", "barubaru1"), undefined);
  assert.equal(await send(key, pesan), 401);
  assert.equal((await call("master", "DELETE", "/accounts/tidakada")).status, 404);
  assert.equal((await call("master", "DELETE", `/accounts/${budi.id}`)).status, 200);
  assert.deepEqual([await prisma.customCommand.count(), await prisma.customRow.count()], [2, 2]);
  console.log("ok (user panel)");
} finally {
  server?.close();
  internal?.close();
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true });
}
