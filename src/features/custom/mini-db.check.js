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
  const sql = fs.readFileSync(new URL("../../../prisma/migrations/20261219000000_custom_row/migration.sql", import.meta.url), "utf8");
  for (const s of sql.split(";").filter((s) => s.trim())) await prisma.$executeRawUnsafe(s);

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
  console.log("ok (database)");
} finally {
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true });
}
