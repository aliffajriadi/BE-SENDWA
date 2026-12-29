import axios from "axios";
import crypto from "node:crypto";
import prisma from "../../config/db.js";
import { runCode } from "./code-sandbox.js";
import { nowVars, parseCron } from "./cron.js";
import { FOTO, NO_FOTO, downloadPhoto, findPhoto } from "./chat-photo.js";
import { cancelAnswer, waitAnswer } from "./ask.js";
import { pause } from "./pause.js";
import { SAFE_AXIOS, fileContent, imageContent } from "./safe-fetch.js";
import { AUTO_COLS, DB_OPS, TABLE_RE, runDb } from "./mini-db.js";

/**
 * Custom command: flow bot yang dibuat dari dashboard admin.
 *
 * Jenis trigger (kolom `kind`):
 *   chat     "!<trigger> <argumen>" (atau cara lama "!custom <trigger> <argumen>") — DB hanya dicek untuk pesan berawalan "!".
 *            Format "deletetask {id} {alasan}" → {{id}}, {{alasan}} (parameter terakhir ambil sisa teks).
 *   webhook  POST/GET /api/hook/<hook_token> → {{body.x}}, {{query.x}}, {{headers.x}}, {{method}}.
 *   schedule jadwal cron WIB di kolom `schedule` (lihat cron.js) → {{now.jam}}, {{now.tanggal}}, {{now.hari}}.
 *   group    setiap pesan di grup mana pun yang ada bot-nya (lihat group-trigger.js)
 *            → {{grup}}, {{nomor}}, {{nama}}, {{pesan}}, {{tipe}}, {{now.unix}}. Balasan default ke grup itu.
 *
 *   Trigger chat juga punya {{foto}}: foto yang di-reply / dikirim bersama command, untuk kolom url node image.
 *
 * Semua jenis juga punya {{now.jam}}, {{now.tanggal}}, {{now.unix}}, dst. (WIB)
 *
 * Flow = graph { nodes, edges } dari editor drag & drop. Jalan mulai dari node "trigger"
 * mengikuti garis. Edge: { from, to, port } — port "out", atau "true"/"false" untuk node if.
 *
 *   reply    { text, to? }                           kirim teks (to kosong = balas pengirim), "@628xxx" = tag
 *   image    { op?, url, caption, to? }              kirim gambar dari URL; op "stiker" = sebagai stiker, tanpa caption
 *   react    { emoji }                               reaksi emoji (chat & grup)
 *   http     { method, url, headers, body, save_as } hit API → {{res.status}}, {{res.data.x}}
 *   code     { code, save_as }                       JavaScript (sandbox QuickJS) → {{out...}}
 *   if       { cond }                                cabang "true" / "false"
 *   set      { name, value }                         simpan variabel
 *   db       { op, table, data, where, limit, group_by, save_as } database mini → {{db.rows}}, {{db.count}}
 *            group_by (select): satu baris per nilai kolom itu + {{total}}, terbanyak dulu.
 *            data: baris "kolom = nilai"; where: baris "kolom == nilai" (semua harus cocok).
 *            Kolom "kategori_id" otomatis nyambung ke tabel "kategori": {{kategori.nama}}.
 *            Saat update, nilai lama ada di {{row.kolom}}.
 *   respond  { status, body }                        balasan HTTP ke pemanggil webhook
 *   stop                                             hentikan flow
 *   ask      { text, menit, save_as }                tanya lalu tunggu balasan orang yang sama (hanya trigger chat) → {{jawaban}}
 *   each     { list, save_as }                       ulangi cabang "true" untuk tiap item {{item}}, lalu lanjut ke cabang "false"
 *   delay    { op, detik, to? }                      jeda; op "mengetik" (default) menampilkan "sedang mengetik…"
 *   file     { op, url, name, caption, to? }         kirim dokumen / video / audio dari URL
 *   run      { name }                                jalankan command lain milik akun yang sama, variabelnya dipakai bersama
 *
 * Template: {{path}}, filter {{x|url}} {{x|count}} {{x|join:, }} {{x|yesno:✅,⏳}} {{x|rupiah}},
 * hitungan {{harga * qty + 1000}} (+ - * x / % dan kurung; variabel kosong = 0),
 * loop {{#each res.data limit=10 where="{{done}} == true"}} {{@no}}. {{title}} {{else}} kosong {{/each}}.
 * Flow lama (array langkah berurutan) otomatis diubah jadi graph lewat toGraph().
 */

export const STEP_TYPES = ["trigger", "reply", "image", "react", "http", "code", "if", "set", "db", "respond", "stop", "ask", "each", "delay", "file", "run"];
export const KINDS = ["chat", "webhook", "schedule", "group"];
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const MAX_NODES = 50;
const MAX_RUN = 100; // batas eksekusi node per pesan (dan per item node "each"), supaya flow yang berputar tidak jalan terus
const MAX_TOTAL = 2000; // batas total termasuk semua item & command yang dipanggil node "run"
const MAX_DEPTH = 5; // node "run" di dalam "run"
const MAX_EACH = 100; // batas item per loop {{#each}}
const MAX_TEXT = 4000; // pesan WA dipotong di sini
const MAX_FIELD = 20000;

export const PREFIX = "!";
export const LEGACY_PREFIX = "!custom"; // cara lama, tetap jalan; "!custom" saja = daftar command
// Nama yang sudah dipakai command bawaan "!..." (lihat bot/commands)
const BUILTIN_TRIGGERS = ["custom", "grub", "grup"];

/** Ambil custom command chat aktif berdasarkan trigger (null kalau tidak ada). */
export const findCustomCommand = async (trigger, account_id = "") => {
  const cmd = await prisma.customCommand.findUnique({ where: { account_id_trigger: { account_id, trigger } } });
  return cmd?.active && !["webhook", "group"].includes(cmd.kind) ? { ...cmd, steps: toGraph(JSON.parse(cmd.steps)) } : null;
};

export const listCustomTriggers = async (account_id = "") =>
  prisma.customCommand.findMany({
    where: { account_id, active: true, kind: "chat" },
    select: { trigger: true, description: true },
    orderBy: { trigger: "asc" },
  });

/* ── Template ───────────────────────────────────────────────────── */
const getPath = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
const toStr = (v) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const truthy = (s) => !["", "false", "0", "null", "undefined", "[]", "{}"].includes(String(s).trim());

const FILTERS = {
  url: (v) => encodeURIComponent(toStr(v)),
  count: (v) => (Array.isArray(v) || typeof v === "string" ? v.length : v && typeof v === "object" ? Object.keys(v).length : 0),
  join: (v, sep = ", ") => (Array.isArray(v) ? v.map(toStr).join(sep.replaceAll("\\n", "\n")) : toStr(v)),
  yesno: (v, arg = "ya,tidak") => {
    const [yes, no = ""] = arg.split(",");
    return truthy(toStr(v)) ? yes : no;
  },
  rupiah: (v) => (v === "" || v == null || Number.isNaN(Number(v)) ? toStr(v) : `Rp${Number(v).toLocaleString("id-ID")}`),
};

/* Hitungan di dalam {{...}}: + - * / % dan kurung; "x", "×", "÷" juga boleh. */
const toNum = (v, name) => {
  if (v == null || v === "") return 0;
  const n = typeof v === "object" ? NaN : Number(v);
  if (Number.isNaN(n)) throw new Error(`Hitungan: {{${name}}} bukan angka ("${toStr(v).slice(0, 50)}")`);
  return n;
};
const mul = (a, b) => a * b;
const div = (a, b) => {
  if (b === 0) throw new Error("Hitungan: tidak bisa dibagi 0");
  return a / b;
};
const ADD_OPS = { "+": (a, b) => a + b, "-": (a, b) => a - b };
const MUL_OPS = { "*": mul, x: mul, X: mul, "×": mul, "/": div, "÷": div, "%": (a, b) => a % b };

/** Ubah teks hitungan jadi fungsi (scope) => angka, atau null kalau bukan hitungan yang valid. */
const parseCalc = (src) => {
  const tok = src.match(/[@\w.]+|\S/g) ?? [];
  let i = 0;
  const atom = () => {
    const t = tok[i++] ?? "";
    if (t === "-") {
      const v = atom();
      return (s) => -v(s);
    }
    if (t === "(") {
      const v = sum();
      if (tok[i++] !== ")") throw new SyntaxError();
      return v;
    }
    if (!/^[@\w.]+$/.test(t)) throw new SyntaxError();
    return /^\d+(\.\d+)?$/.test(t) ? () => Number(t) : (s) => toNum(getPath(s, t), t);
  };
  const chain = (next, ops) => () => {
    let left = next();
    while (Object.hasOwn(ops, tok[i] ?? "")) {
      const [op, a, b] = [ops[tok[i++]], left, next()];
      left = (s) => op(a(s), b(s));
    }
    return left;
  };
  const sum = chain(chain(atom, MUL_OPS), ADD_OPS);
  try {
    const run = sum();
    return i === tok.length ? (s) => Number(run(s).toFixed(10)) : null; // toFixed: 0.1 + 0.2 = 0.3
  } catch {
    return null;
  }
};

const VAR_RE = /\{\{([^{}|]+)((?:\|\s*\w+(?::[^|}]*)?\s*)*)\}\}/g;

const renderVars = (tpl, scope) =>
  tpl.replace(VAR_RE, (raw, inner, filters) => {
    const path = inner.trim();
    const calc = /^[@\w.]+$/.test(path) ? (s) => getPath(s, path) : parseCalc(path);
    if (!calc) return raw; // bukan variabel / hitungan: biarkan apa adanya
    let v = calc(scope);
    for (const f of filters.split("|").slice(1)) {
      const [, name, arg] = f.trimStart().match(/^(\w+)\s*(?::([\s\S]*))?$/) ?? []; // arg tidak di-trim: "join: - "
      if (FILTERS[name]) v = FILTERS[name](v, arg);
    }
    return toStr(v);
  });

// Tag blok: {{#each path opsi="..."}}, {{else}}, {{/each}}. Nilai opsi boleh berisi {{...}} (dalam kutip).
const BLOCK_RE = /\{\{\s*(?:#each\s+([@\w.]+)((?:\s+\w+=(?:"[^"]*"|[^\s}]+))*)|(\/each)|(else))\s*\}\}/g;

/** Pecah template jadi pohon: teks biasa + blok each (bisa bersarang). */
const parseBlocks = (tpl) => {
  const root = { parts: [] };
  const stack = [root];
  const out = () => (stack.at(-1).inElse ? stack.at(-1).elseParts : stack.at(-1).parts);
  let last = 0;
  for (const m of tpl.matchAll(BLOCK_RE)) {
    out().push(tpl.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) {
      const opts = Object.fromEntries([...m[2].matchAll(/(\w+)=(?:"([^"]*)"|([^\s}]+))/g)].map((o) => [o[1], o[2] ?? o[3]]));
      const block = { path: m[1], opts, parts: [], elseParts: [] };
      out().push(block);
      stack.push(block);
    } else if (m[3] && stack.length > 1) stack.pop();
    else if (m[4] && stack.length > 1) stack.at(-1).inElse = true;
    else out().push(m[0]); // {{else}}/{{/each}} tanpa pasangan: biarkan apa adanya
  }
  out().push(tpl.slice(last));
  return root;
};

const renderParts = (parts, scope) =>
  parts
    .map((p) => {
      if (typeof p === "string") return renderVars(p, scope);
      let list = getPath(scope, p.path);
      if (list && typeof list === "object" && !Array.isArray(list)) list = Object.values(list);
      if (!Array.isArray(list)) list = [];
      const limit = Math.min(Number.parseInt(p.opts.limit, 10) || MAX_EACH, MAX_EACH);
      const items = [];
      for (const item of list) {
        if (items.length >= limit) break;
        // Field item dicari dulu, lalu jatuh ke variabel luar (lewat prototype)
        const s = Object.assign(Object.create(scope), item && typeof item === "object" ? item : {}, { this: item });
        if (p.opts.where && !evalCond(p.opts.where, s)) continue;
        items.push(s);
      }
      if (!items.length) return renderParts(p.elseParts, scope).replace(/^\n/, "");
      return items
        .map((s, i) => {
          s["@index"] = i;
          s["@no"] = i + 1;
          return renderParts(p.parts, s).replace(/^\n/, ""); // baris baru tepat setelah tag pembuka tidak ikut
        })
        .join("");
    })
    .join("");

export const render = (tpl, vars) => {
  const s = String(tpl ?? "");
  return s.includes("{{#each") ? renderParts(parseBlocks(s).parts, vars) : renderVars(s, vars);
};

const cap = (s) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n…(dipotong)` : s);

const compare = (a, op, b) => {
  const [x, y] = [Number(a), Number(b)];
  const numeric = a !== "" && b !== "" && !Number.isNaN(x) && !Number.isNaN(y);
  switch (op) {
    case "==": return a === b;
    case "!=": return a !== b;
    case "contains": return a.toLowerCase().includes(b.toLowerCase());
    case ">": return numeric && x > y;
    case "<": return numeric && x < y;
    case ">=": return numeric && x >= y;
    case "<=": return numeric && x <= y;
  }
};

// Kondisi: "{{res.ok}}", "!{{res.ok}}", atau perbandingan "{{res.status}} == 200" (==, !=, >, <, >=, <=, contains)
export const evalCond = (cond, vars) => {
  const raw = String(cond ?? "").trim();
  const cmp = raw.match(/^(.*?)\s+(==|!=|>=|<=|>|<|contains)\s+(.*)$/);
  if (cmp) return compare(render(cmp[1], vars).trim(), cmp[2], render(cmp[3], vars).trim());
  const negate = raw.startsWith("!");
  const ok = truthy(render(negate ? raw.slice(1) : raw, vars));
  return negate ? !ok : ok;
};

/** Flow lama (array langkah, tiap langkah boleh punya `if`) → graph. Graph dikembalikan apa adanya. */
export const toGraph = (steps) => {
  if (!Array.isArray(steps)) return steps;
  const nodes = [{ id: "trigger", type: "trigger", x: 40, y: 160 }];
  const edges = [];
  let tails = [["trigger", "out"]];
  let x = 40;
  steps.forEach(({ if: cond, ...step }, i) => {
    const id = `n${i}`;
    let entry = id;
    if (cond?.trim()) {
      entry = `if${i}`;
      nodes.push({ id: entry, type: "if", cond, x: (x += 250), y: 160 });
    }
    tails.forEach(([from, port]) => edges.push({ from, to: entry, port }));
    nodes.push({ ...step, id, x: (x += 250), y: cond?.trim() ? 60 : 160 });
    if (entry !== id) edges.push({ from: entry, to: id, port: "true" });
    tails = [[id, "out"], ...(entry !== id ? [[entry, "false"]] : [])];
  });
  return { nodes, edges };
};

/** "08xx" / "628xx" / "628xx@s.whatsapp.net" / "1203…@g.us" → JID WhatsApp. */
export const toJid = (raw) => {
  const s = String(raw ?? "").trim();
  if (/^[\w.-]+@(s\.whatsapp\.net|g\.us|lid)$/.test(s)) return s;
  let d = s.replace(/[\s+()-]/g, "");
  if (d.startsWith("0")) d = `62${d.slice(1)}`;
  if (!/^\d{8,20}$/.test(d)) throw new Error(`Nomor tujuan tidak valid: "${s}"`);
  return `${d}@s.whatsapp.net`;
};

/** Isi pesan teks flow: "@628xxx" di dalam teks jadi tag sungguhan. */
export const textContent = (text) => ({ text, mentions: [...text.matchAll(/(?<![\w.])@(\d{10,15})\b/g)].map((m) => `${m[1]}@s.whatsapp.net`) });

/* ── Eksekusi ───────────────────────────────────────────────────── */
const httpStep = async (step, vars, account) => {
  const headers = step.headers?.trim() ? JSON.parse(render(step.headers, vars)) : {};
  let data;
  if (step.body?.trim()) {
    const body = render(step.body, vars);
    try {
      data = JSON.parse(body);
    } catch {
      data = body;
    }
  }
  const res = await axios({
    ...(account && SAFE_AXIOS),
    method: step.method || "GET",
    url: render(step.url, vars),
    headers,
    data,
    timeout: 15000,
    maxContentLength: 2 * 1024 * 1024,
    validateStatus: () => true, // status non-2xx tetap disimpan, flow yang memutuskan
  });
  return { status: res.status, ok: res.status >= 200 && res.status < 300, data: res.data };
};

// Baris dipecah SEBELUM {{...}} diisi, jadi teks dari user tidak bisa menambah kolom atau filter
const dbLines = (text, re, example) =>
  String(text ?? "")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => l.trim().match(re) ?? fail(`baris "${l.trim().slice(0, 60)}" harus berbentuk ${example}`));
const fail = (msg) => {
  throw new Error(msg);
};
const dbData = (n) =>
  dbLines(n.data, /^([a-zA-Z]\w*)\s*=\s*(.*)$/, "kolom = nilai").map(([, col, tpl]) =>
    AUTO_COLS.includes(col) ? fail(`kolom "${col}" diisi otomatis, pakai nama lain`) : [col, tpl],
  );
const dbWhere = (n) =>
  dbLines(n.where, /^([a-zA-Z]\w*)\s*(==?|!=|>=|<=|>|<|contains\b)\s*(.*)$/, "kolom == nilai").map(([, col, op, tpl]) => [col, op === "=" ? "==" : op, tpl]);

const dbStep = (n, vars, account) => {
  const op = n.op || "insert";
  const data = dbData(n);
  const where = dbWhere(n).map(([col, cmp, tpl]) => [col, cmp, render(tpl, vars).trim()]);
  // Variabel kosong di filter bisa kena semua baris: tolak untuk operasi yang mengubah data
  if (["update", "delete"].includes(op) && where.some(([, , v]) => v === "")) fail(`Database: nilai filter ${op} kosong, dibatalkan`);
  return runDb({
    account,
    op,
    table: n.table,
    limit: Math.min(Math.max(Number.parseInt(n.limit, 10) || 50, 1), MAX_EACH),
    groupBy: op === "select" ? n.group_by : undefined,
    match: (row) => where.every(([col, cmp, v]) => (row[col] === undefined ? cmp === "!=" : compare(toStr(row[col]), cmp, v))),
    set: (row) => Object.fromEntries(data.map(([col, tpl]) => [col, render(tpl, { ...vars, row }).trim()])),
  });
};

/** Dilempar kalau pertanyaan tidak dijawab: flow berhenti tanpa dianggap error. */
class AskStopped extends Error {}

const clamp = (text, fallback, max) => Math.min(Math.max(Number(text) || fallback, 1), max);
const listPath = (s) => String(s ?? "").replace(/[{}\s]/g, ""); // "db.rows" atau "{{db.rows}}"
const commandName = (s) => String(s ?? "").trim().replace(/^!/, "").toLowerCase();

/**
 * Jalankan flow (graph). Cabang yang punya beberapa garis keluar dijalankan berurutan.
 * @param {{nodes: object[], edges: object[]}|object[]} graph
 * @param {object} vars  variabel awal (args, nomor, nama, body, ...)
 * @param {{ reply(text, to), image(url, caption, to, sticker), file(file, to), delay(seconds, typing, to), react(emoji), ask?(text, minutes), respond?(status, body), log?(lines), account?: string }} io
 *        account = id akun pemilik flow ("" = admin): menentukan tabel yang dipakai & membatasi akses jaringan.
 *        cara mengirim output (bot WA, webhook, atau collector untuk test). `to` = tujuan hasil render ("" = pengirim)
 * @param {string[]} [trace]  diisi id node yang dijalankan (untuk highlight di editor)
 */
export const runFlow = async (graph, vars, io, trace = [], state = { total: 0, depth: 0 }) => {
  const { nodes, edges } = toGraph(graph);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const next = (id, port) => edges.filter((e) => e.from === id && (e.port || "out") === port).map((e) => e.to);
  const start = nodes.find((n) => n.type === "trigger");
  // false = kena node "stop": seluruh flow selesai, termasuk perulangan
  const run = async (ids) => {
    const stack = ids.reverse();
    let count = 0;
    while (stack.length) {
      if (++count > MAX_RUN) throw new Error(`Flow berhenti: lebih dari ${MAX_RUN} node dijalankan (ada loop?)`);
      if (++state.total > MAX_TOTAL) throw new Error(`Flow berhenti: total lebih dari ${MAX_TOTAL} node dijalankan`);
      const n = byId.get(stack.pop());
      if (!n) continue;
      trace.push(n.id);
      let port = "out";
      switch (n.type) {
        case "reply":
          await io.reply(cap(render(n.text, vars)), render(n.to, vars).trim());
          break;
        case "image": {
          const sticker = n.op === "stiker";
          const url = render(n.url, vars).trim();
          if (!url && /\{\{\s*foto\s*\}\}/.test(n.url)) throw new Error(NO_FOTO);
          await io.image(url, sticker ? "" : cap(render(n.caption, vars)), render(n.to, vars).trim(), sticker);
          break;
        }
        case "react":
          await io.react(render(n.emoji, vars));
          break;
        case "http":
          vars[n.save_as || "res"] = await httpStep(n, vars, io.account);
          break;
        case "code": {
          const { result, logs } = await runCode(n.code, vars);
          if (logs.length) await io.log?.(logs);
          vars[n.save_as || "out"] = result;
          break;
        }
        case "set":
          vars[n.name] = render(n.value, vars);
          break;
        case "db":
          vars[n.save_as || "db"] = await dbStep(n, vars, io.account);
          break;
        case "if":
          port = evalCond(n.cond, vars) ? "true" : "false";
          break;
        case "respond":
          await io.respond?.(Number.parseInt(render(n.status, vars), 10) || 200, render(n.body, vars));
          break;
        case "ask": {
          if (!io.ask) throw new Error("Tunggu balasan hanya untuk trigger Pesan WA");
          vars[n.save_as || "jawaban"] = await io.ask(cap(render(n.text, vars)), clamp(render(n.menit, vars), 5, 60));
          break;
        }
        case "each": {
          const list = getPath(vars, listPath(n.list));
          if (!Array.isArray(list)) throw new Error(`Ulangi: "${listPath(n.list)}" bukan daftar`);
          if (list.length > MAX_EACH) throw new Error(`Ulangi: ${list.length} item, maksimal ${MAX_EACH}`);
          for (const item of list) {
            vars[n.save_as || "item"] = item;
            if ((await run(next(n.id, "true"))) === false) return false;
          }
          port = "false";
          break;
        }
        case "delay":
          await io.delay(clamp(render(n.detik, vars), 3, 60), n.op !== "diam", render(n.to, vars).trim());
          break;
        case "file":
          await io.file({ op: n.op || "dokumen", url: render(n.url, vars).trim(), name: render(n.name, vars).trim(), caption: cap(render(n.caption, vars)) }, render(n.to, vars).trim());
          break;
        case "run": {
          if (state.depth >= MAX_DEPTH) throw new Error(`Command saling memanggil lebih dari ${MAX_DEPTH} tingkat`);
          const trigger = commandName(n.name);
          const cmd = await prisma.customCommand.findUnique({ where: { account_id_trigger: { account_id: io.account ?? "", trigger } } });
          if (!cmd) throw new Error(`Command "${trigger}" tidak ditemukan`);
          state.depth++;
          await runFlow(toGraph(JSON.parse(cmd.steps)), vars, io, [], state);
          state.depth--;
          break;
        }
        case "stop":
          return false;
      }
      stack.push(...next(n.id, port).reverse());
    }
  };
  if (start) await run(next(start.id, "out"));
  return vars;
};

const paramList = (cmd) => (cmd.params ? cmd.params.split(" ") : []);

export const usageText = (cmd) =>
  cmd.usage || `Cara pakai: ${[PREFIX + cmd.trigger, ...paramList(cmd).map((p) => `<${p}>`)].join(" ")}`;

/**
 * Siapkan variabel awal dari argumen user.
 * Mengembalikan { usage } kalau argumen kurang, atau { vars }.
 */
export const prepareVars = (cmd, args, { nomor, sender, nama, foto = "" }) => {
  const params = paramList(cmd);
  const argv = args ? args.split(/\s+/) : [];
  const missing = params.length ? argv.length < params.length : cmd.usage && !args;
  if (missing) return { usage: usageText(cmd) };

  const vars = { args, argv, nomor, sender, nama: nama ?? "", foto, now: nowVars(), trigger: cmd.trigger };
  params.forEach((p, i) => (vars[p] = i === params.length - 1 ? argv.slice(i).join(" ") : argv[i]));
  return { vars };
};

const HIDDEN_HEADERS = ["authorization", "cookie", "x-api-key", "x-webhook-secret", "proxy-authorization"];

/** Variabel awal flow webhook dari request Express. */
export const webhookVars = (req, trigger) => ({
  body: req.body ?? {},
  query: { ...req.query },
  headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HIDDEN_HEADERS.includes(k))),
  method: req.method,
  now: nowVars(),
  trigger,
});

/** Dipanggil router: jalankan custom command untuk pesan WA. */
export const runCustomCommand = async (ctx, cmd, user) => {
  const { usage, vars } = prepareVars(cmd, ctx.args, { ...ctx, nama: user?.nama, foto: findPhoto(ctx.msg) ? FOTO : "" });
  if (usage) return ctx.reply(usage);
  // Setelah node "Tunggu balasan", pakai koneksi & pesan terbaru: bot bisa saja sudah reconnect
  let { sock, msg } = ctx;
  const jidOf = (to) => (to ? toJid(to) : ctx.jid);
  const reply = (text, to) => text && (to ? sock.sendMessage(toJid(to), textContent(text)) : sock.sendMessage(ctx.jid, textContent(text), { quoted: msg }));
  try {
    await runFlow(cmd.steps, vars, {
      account: ctx.account,
      reply,
      image: async (url, caption, to, sticker) =>
        sock.sendMessage(jidOf(to), await imageContent(url === FOTO ? await downloadPhoto(sock, ctx.msg) : url, caption, sticker, ctx.account)),
      file: async (f, to) => sock.sendMessage(jidOf(to), await fileContent(f, ctx.account)),
      delay: (seconds, typing, to) => pause(() => sock, typing ? jidOf(to) : "", seconds),
      react: (emoji) => sock.sendMessage(ctx.jid, { react: { text: emoji, key: msg.key } }),
      ask: async (text, minutes) => {
        const waiting = waitAnswer(ctx.account, ctx.msg, minutes * 60000);
        try {
          await reply(text);
        } catch (e) {
          cancelAnswer(ctx.account, ctx.msg);
          throw e;
        }
        const answer = await waiting;
        if (answer.stopped) throw new AskStopped(answer.stopped);
        ({ sock, msg } = answer);
        return answer.text;
      },
    });
  } catch (e) {
    if (!(e instanceof AskStopped)) throw e;
    if (e.message === "batal") await reply("Oke, dibatalkan.");
    if (e.message === "habis") await reply(`Waktu menjawab habis. Ketik ${PREFIX}${cmd.trigger} untuk mengulang.`);
    return false; // token tidak dipotong
  }
  return true;
};

export const newHookToken = () => crypto.randomBytes(24).toString("base64url");

/* ── Validasi input dashboard ───────────────────────────────────── */
const isJson = (s) => {
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};

const headersOk = (tpl) => {
  let text;
  try {
    text = render(tpl, {});
  } catch {
    return true; // hitungan dengan variabel kosong (misal bagi 0): baru bisa dicek saat jalan
  }
  return isJson(text);
};

const RESERVED = ["args", "argv", "nomor", "sender", "nama", "trigger", "body", "query", "headers", "method", "now"];
const varNameError = (name) =>
  !/^\w{1,64}$/.test(name ?? "")
    ? "nama variabel hanya huruf/angka/_"
    : RESERVED.includes(name)
      ? `nama variabel "${name}" sudah dipakai sistem`
      : null;

const validateNode = (s, kind) => {
  const n = `Node "${s?.type ?? "?"}"`;
  if (!STEP_TYPES.includes(s?.type)) return `${n}: tipe tidak dikenal`;
  for (const [k, v] of Object.entries(s)) if (String(v).length > MAX_FIELD) return `${n}: kolom ${k} terlalu panjang`;
  if (s.type === "reply" && !String(s.text ?? "").trim()) return `${n}: teks wajib diisi`;
  if (s.type === "react" && !String(s.emoji ?? "").trim()) return `${n}: emoji wajib diisi`;
  if (s.type === "if" && !String(s.cond ?? "").trim()) return `${n}: kondisi wajib diisi`;
  if (s.type === "code" && !String(s.code ?? "").trim()) return `${n}: kode wajib diisi`;
  if (s.type === "set" && varNameError(s.name)) return `${n}: ${varNameError(s.name)}`;
  if (["http", "code", "db", "ask", "each"].includes(s.type) && s.save_as && varNameError(s.save_as)) return `${n}: ${varNameError(s.save_as)}`;
  if (s.type === "image" && !/^(https?:\/\/|\{\{)/.test(String(s.url ?? "").trim())) return `${n}: URL gambar harus http/https`;
  if (s.type === "image" && s.op && !["gambar", "stiker"].includes(s.op)) return `${n}: op harus gambar atau stiker`;
  if (s.type === "file") {
    if (!/^(https?:\/\/|\{\{)/.test(String(s.url ?? "").trim())) return `${n}: URL file harus http/https`;
    if (s.op && !["dokumen", "video", "audio"].includes(s.op)) return `${n}: op harus dokumen, video, atau audio`;
  }
  if (s.type === "ask") {
    if (kind !== "chat") return `${n}: Tunggu balasan hanya untuk trigger Pesan WA`;
    if (!String(s.text ?? "").trim()) return `${n}: pertanyaan wajib diisi`;
  }
  if (s.type === "each" && !/^\w+(\.\w+)*$/.test(listPath(s.list))) return `${n}: daftar wajib diisi, contoh db.rows`;
  if (s.type === "run" && !commandName(s.name)) return `${n}: nama command wajib diisi`;
  if (s.type === "delay" && s.op && !["mengetik", "diam"].includes(s.op)) return `${n}: op harus mengetik atau diam`;
  for (const [key, max] of [["detik", 60], ["menit", 60]]) {
    const v = String(s[key] ?? "").trim();
    if (v && !v.includes("{{") && !(Number(v) >= 1 && Number(v) <= max)) return `${n}: ${key} harus angka 1–${max}`;
  }
  if (s.type === "http") {
    if (!/^(https?:\/\/|\{\{)/.test(String(s.url ?? "").trim())) return `${n}: URL harus http/https`;
    if (s.method && !METHODS.includes(s.method)) return `${n}: method tidak valid`;
    // Header boleh berisi {{var}}; cek JSON-nya dengan variabel kosong
    if (s.headers?.trim() && !headersOk(s.headers)) return `${n}: headers harus JSON`;
  }
  if (s.type === "db") {
    const op = s.op || "insert";
    if (!DB_OPS.includes(op)) return `${n}: operasi tidak valid`;
    if (!TABLE_RE.test(s.table ?? "")) return `${n}: nama tabel wajib diisi, hanya huruf/angka/_ (maks 32)`;
    try {
      if (!dbData(s).length && ["insert", "update"].includes(op)) return `${n}: Data wajib diisi`;
      if (!dbWhere(s).length && ["update", "delete"].includes(op)) return `${n}: Filter wajib diisi untuk ${op}`;
      if (s.group_by && !/^[a-zA-Z]\w*$/.test(s.group_by)) return `${n}: Kelompokkan harus satu nama kolom`;
    } catch (e) {
      return `${n}: ${e.message}`;
    }
  }
  if (s.type === "respond" && s.status && !/^(\d{3}|\{\{.+\}\})$/.test(String(s.status).trim())) return `${n}: status harus angka 3 digit`;
  // Webhook & jadwal tidak punya chat pengirim: tujuan wajib ditulis, reaksi tidak bisa
  if (!["chat", "group"].includes(kind)) {
    if (s.type === "react") return `${n}: reaksi hanya untuk trigger Pesan WA / Pesan grup`;
    if (["reply", "image", "file"].includes(s.type) && !String(s.to ?? "").trim()) return `${n}: isi "Kirim ke" (nomor/grup tujuan)`;
  }
  if (s.type === "respond" && kind !== "webhook") return `${n}: Respon webhook hanya untuk trigger webhook`;
  return null;
};

const NODE_FIELDS = ["text", "url", "caption", "emoji", "method", "headers", "body", "save_as", "cond", "name", "value", "code", "status", "to", "op", "table", "data", "where", "limit", "group_by", "list", "detik", "menit"];
const PORTS = ["out", "true", "false"];

/** Validasi & bersihkan graph dari editor. Mengembalikan { error } atau { graph }. */
const cleanGraph = (input, kind) => {
  const { nodes, edges = [] } = toGraph(input ?? []);
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return { error: "Format flow tidak valid" };
  if (nodes.length > MAX_NODES) return { error: `Flow maksimal ${MAX_NODES} node` };
  if (nodes.filter((n) => n?.type === "trigger").length !== 1) return { error: "Flow harus punya tepat 1 node trigger" };
  if (nodes.length < 2) return { error: "Flow minimal 1 node selain trigger" };
  const ids = new Set();
  for (const s of nodes) {
    const err = validateNode(s, kind);
    if (err) return { error: err };
    if (!/^\w{1,32}$/.test(String(s.id)) || ids.has(String(s.id))) return { error: "ID node tidak valid" };
    ids.add(String(s.id));
  }
  for (const e of edges) {
    if (!ids.has(String(e?.from)) || !ids.has(String(e?.to)) || !PORTS.includes(e.port || "out")) return { error: "Garis flow tidak valid" };
  }
  return {
    graph: {
      nodes: nodes.map((s) => ({
        id: String(s.id),
        type: s.type,
        x: Math.round(Number(s.x) || 0),
        y: Math.round(Number(s.y) || 0),
        ...Object.fromEntries(NODE_FIELDS.filter((k) => s[k] !== undefined && s[k] !== "").map((k) => [k, String(s[k])])),
      })),
      edges: edges.map((e) => ({ from: String(e.from), to: String(e.to), port: e.port || "out" })),
    },
  };
};

export const customCommandFields = (body) => {
  const kind = body.kind ?? "chat";
  if (!KINDS.includes(kind)) return { error: "Jenis trigger tidak valid" };
  // Format: "deletetask {id} {alasan}" (awalan "!" / "!custom" boleh ikut diketik)
  const [trigger = "", ...rest] = String(body.trigger ?? "")
    .trim()
    .replace(/^!(custom\s+)?/i, "")
    .split(/\s+/);
  if (!/^[^\s{}]{1,64}$/.test(trigger)) return { error: "Nama command wajib diisi, satu kata (maks 64 karakter)" };
  if (kind === "chat" && BUILTIN_TRIGGERS.includes(trigger.toLowerCase())) return { error: `!${trigger.toLowerCase()} sudah dipakai command bawaan, pakai nama lain` };
  const params = [];
  for (const tok of kind === "chat" ? rest : []) {
    const name = tok.match(/^\{(\w+)\}$/)?.[1];
    if (!name) return { error: `Parameter "${tok}" harus berbentuk {nama}, contoh: deletetask {id}` };
    if (RESERVED.includes(name) || params.includes(name)) return { error: `Nama parameter {${name}} sudah dipakai` };
    params.push(name);
  }
  const { graph, error } = cleanGraph(body.steps, kind);
  if (error) return { error };
  const cost = Number.parseInt(body.cost, 10) || 0;
  if (cost < 0) return { error: "Biaya token tidak boleh minus" };
  const schedule = String(body.schedule ?? "").trim().replace(/\s+/g, " ");
  if (kind === "schedule") {
    try {
      parseCron(schedule);
    } catch (e) {
      return { error: e.message };
    }
  }
  const folder = body.folder === undefined ? undefined : String(body.folder ?? "").trim(); // tidak dikirim = tidak berubah
  if (folder?.length > 64) return { error: "Nama folder maksimal 64 karakter" };
  const secret = String(body.hook_secret ?? "").trim();
  if (secret.length > 200) return { error: "Secret webhook terlalu panjang" };
  return {
    data: {
      kind,
      trigger: trigger.toLowerCase(),
      params: params.join(" "),
      folder,
      description: String(body.description ?? "").trim() || null,
      usage: String(body.usage ?? "").trim() || null,
      cost: kind === "chat" ? cost : 0,
      owner_only: kind === "chat" && Boolean(body.owner_only),
      active: body.active === undefined ? true : Boolean(body.active),
      hook_secret: secret || null,
      schedule: kind === "schedule" ? schedule : null,
      steps: JSON.stringify(graph),
    },
  };
};
