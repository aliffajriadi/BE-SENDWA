import prisma from "../../config/db.js";
import { nowVars } from "./cron.js";

/** Penyimpanan node "Database": baris JSON per nama tabel, dipakai bersama semua custom command satu akun ("" = admin). */
export const DB_OPS = ["insert", "select", "update", "delete"];
export const TABLE_RE = /^\w{1,32}$/;
export const AUTO_COLS = ["id", "dibuat"]; // diisi sistem, tidak bisa ditulis
// shortcut: filter dijalankan di JS atas semua baris tabel, pindah ke filter SQL kalau butuh > 5000 baris
export const MAX_ROWS = 5000;
const MAX_ROW_CHARS = 20000;

const toRow = ({ id, data, createdAt }) => {
  const now = nowVars(createdAt);
  return { id, ...JSON.parse(data), dibuat: `${now.tanggal} ${now.jam}` };
};
const toData = (values) => {
  const data = JSON.stringify(values);
  if (data.length > MAX_ROW_CHARS) throw new Error("Database: isi baris terlalu besar");
  return data;
};

/**
 * Relasi: kolom "kategori_id" otomatis nyambung ke baris tabel "kategori" dengan id itu → row.kategori = { id, nama, ... }.
 * Hanya 1 tingkat. Tidak ditambahkan kalau baris tujuan tidak ada atau kolom "kategori" sudah dipakai.
 */
const withRelations = async (rows, account_id) => {
  const cols = new Set(rows.flatMap(Object.keys).filter((c) => TABLE_RE.test(c.slice(0, -3)) && c.endsWith("_id")));
  for (const col of cols) {
    const table = col.slice(0, -3);
    const ids = [...new Set(rows.map((r) => Number(r[col])).filter((id) => Number.isSafeInteger(id) && id > 0 && id < 2 ** 31))];
    const found = await prisma.customRow.findMany({ where: { account_id, table, id: { in: ids } } });
    const byId = new Map(found.map((r) => [r.id, toRow(r)]));
    for (const r of rows) {
      const target = byId.get(Number(r[col]));
      if (target && r[table] === undefined) r[table] = target;
    }
  }
  return rows;
};

/** Satu baris per nilai kolom (isi baris terbaru di kelompok itu) + total, terbanyak dulu. Baris tanpa kolom itu dilewati. */
const group = (rows, col) => {
  const groups = new Map();
  for (const r of rows) {
    if (r[col] === undefined) continue;
    const g = groups.get(r[col]) ?? groups.set(r[col], { ...r, total: 0 }).get(r[col]);
    g.total++;
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
};

/** Daftar tabel yang punya isi: [{ name, count }] */
export const listTables = async (account_id = "") =>
  (await prisma.customRow.groupBy({ by: ["table"], where: { account_id }, _count: true, orderBy: { table: "asc" } })).map((t) => ({ name: t.table, count: t._count }));

/** Validasi data baris dari dashboard. Mengembalikan pesan error atau null. */
export const rowError = (data) => {
  if (!data || typeof data !== "object" || Array.isArray(data) || !Object.keys(data).length) return "Isi minimal 1 kolom";
  for (const [col, value] of Object.entries(data)) {
    if (!/^[a-zA-Z]\w*$/.test(col)) return `Nama kolom "${col}" harus diawali huruf, hanya huruf/angka/_`;
    if (AUTO_COLS.includes(col)) return `Kolom "${col}" diisi otomatis, pakai nama lain`;
    if (typeof value !== "string") return `Nilai kolom "${col}" harus teks`;
  }
  return null;
};

// Antre satu per satu supaya "saldo = {{row.saldo + 1}}" dari dua pesan bersamaan tidak saling menimpa
let queue = Promise.resolve();

/**
 * @param {{ account?: string, op: string, table: string, limit?: number, match?(row): boolean, set?(row): object }} q
 * @returns {Promise<{ count: number, rows: object[] }>}  baris yang kena operasi, terbaru dulu (rows dibatasi `limit`)
 */
export const runDb = (q) => {
  const result = queue.then(() => exec(q));
  queue = result.catch(() => {});
  return result;
};

const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
const texts = (o) => (isObject(o) ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, ["number", "boolean"].includes(typeof v) ? String(v) : v])) : o);

/** Rapikan & validasi operasi massal. Throw dengan pesan untuk user kalau ada yang salah. */
const cleanBulk = (operations) => {
  if (!Array.isArray(operations) || !operations.length) throw new Error('"operations" harus berisi minimal 1 operasi');
  return operations.map((o, i) => {
    const bad = (msg) => {
      throw new Error(`Operasi ${i + 1}: ${msg}`);
    };
    if (!["insert", "update", "delete"].includes(o?.op)) bad('"op" harus insert, update, atau delete');
    if (typeof o.table !== "string" || !TABLE_RE.test(o.table)) bad("nama tabel hanya huruf/angka/_ (maks 32)");
    const check = (name, data) => {
      const error = rowError(data);
      if (error) bad(`${name}: ${error}`);
      return data;
    };
    if (o.op === "insert") {
      if (!Array.isArray(o.rows) || !o.rows.length) bad('"rows" harus berisi minimal 1 baris');
      return { op: o.op, table: o.table, rows: o.rows.map((r, n) => check(`baris ${n + 1}`, texts(r))) };
    }
    const where = texts(o.where);
    if (!isObject(where) || !Object.keys(where).length) bad('"where" wajib diisi'); // tanpa ini semua baris kena
    const { id, ...cols } = where;
    if (id !== undefined && !/^\d+$/.test(id)) bad("where: id harus angka");
    if (Object.keys(cols).length) check("where", cols);
    return { op: o.op, table: o.table, where, ...(o.op === "update" && { set: check("set", texts(o.set)) }) };
  });
};

const DRY = Symbol("dry");

/**
 * Banyak insert/update/delete sekaligus: semua berhasil atau tidak sama sekali.
 * dry = hitung baris yang kena tanpa menyimpan.
 * @returns {Promise<{ op: string, table: string, count: number }[]>}
 */
export const runBulk = (account_id, operations, dry = false) => {
  const ops = cleanBulk(operations);
  const result = queue.then(async () => {
    const done = [];
    const run = async (tx) => {
      const loaded = new Map(); // isi tabel dibaca sekali, lalu ikut diubah tiap operasi
      const load = async (table) => {
        if (!loaded.has(table)) {
          const rows = await tx.customRow.findMany({ where: { account_id, table } });
          loaded.set(table, rows.map((r) => ({ id: r.id, data: JSON.parse(r.data) })));
        }
        return loaded.get(table);
      };
      for (const { op, table, rows, where, set } of ops) {
        const all = await load(table);
        if (op === "insert") {
          if (all.length + rows.length > MAX_ROWS) throw new Error(`Tabel "${table}" akan melebihi batas ${MAX_ROWS} baris`);
          const made = await tx.customRow.createManyAndReturn({ data: rows.map((r) => ({ account_id, table, data: toData(r) })) });
          for (const r of made) all.push({ id: r.id, data: JSON.parse(r.data) });
          done.push({ op, table, count: made.length });
          continue;
        }
        const hit = all.filter((r) => Object.entries(where).every(([c, v]) => (c === "id" ? String(r.id) === v : r.data[c] === v)));
        if (op === "update") {
          for (const r of hit) {
            r.data = { ...r.data, ...set };
            await tx.customRow.update({ where: { id: r.id }, data: { data: toData(r.data) } });
          }
        } else {
          const ids = new Set(hit.map((r) => r.id));
          for (const id of ids) await tx.customRow.delete({ where: { id } });
          loaded.set(table, all.filter((r) => !ids.has(r.id)));
        }
        done.push({ op, table, count: hit.length });
      }
      if (dry) throw DRY; // batalkan transaksi, hitungannya tetap dipakai
    };
    await prisma.$transaction(run, { timeout: 30000 }).catch((e) => {
      if (e !== DRY) throw e;
    });
    return done;
  });
  queue = result.catch(() => {});
  return result;
};

const exec = async ({ account: account_id = "", op, table, limit = 50, match = () => true, set, groupBy }) => {
  if (op === "insert") {
    if ((await prisma.customRow.count({ where: { account_id, table } })) >= MAX_ROWS) throw new Error(`Database: tabel "${table}" penuh (maks ${MAX_ROWS} baris)`);
    return { count: 1, rows: [toRow(await prisma.customRow.create({ data: { account_id, table, data: toData(set({})) } }))] };
  }
  const all = await prisma.customRow.findMany({ where: { account_id, table }, orderBy: { id: "desc" } });
  let hit = all.filter((r) => match(toRow(r)));
  if (op === "update") {
    hit = hit.map((r) => ({ ...r, data: toData({ ...JSON.parse(r.data), ...set(toRow(r)) }) }));
    await prisma.$transaction(hit.map(({ id, data }) => prisma.customRow.update({ where: { id }, data: { data } })));
  }
  if (op === "delete") await prisma.customRow.deleteMany({ where: { id: { in: hit.map((r) => r.id) } } });
  if (groupBy) hit = group(hit.map(toRow), groupBy);
  const rows = hit.slice(0, limit).map((r) => (groupBy ? r : toRow(r)));
  return { count: hit.length, rows: op === "select" ? await withRelations(rows, account_id) : rows };
};
