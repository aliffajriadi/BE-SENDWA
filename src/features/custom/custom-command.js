import axios from "axios";
import prisma from "../../config/db.js";

/**
 * Custom command: command bot yang dibuat dari dashboard admin.
 * Dipanggil lewat "!custom <trigger> <argumen>", jadi DB hanya dicek untuk pesan
 * berawalan !custom (tidak ada cache, tidak ada pengecekan di pesan lain).
 *
 * Parameter: format "deletetask {id} {alasan}" → user kirim "!custom deletetask 12 salah input"
 * → {{id}} = "12", {{alasan}} = "salah input" (parameter terakhir mengambil sisa teks).
 *
 * Flow = graph { nodes, edges } dari editor drag & drop. Jalan mulai dari node "trigger"
 * mengikuti garis. Semua teks bisa memakai {{nama}}; tambahkan |url untuk encode URL.
 *
 *   trigger                                         titik mulai (1 per flow)
 *   reply  { text }                                 balas teks
 *   image  { url, caption }                         kirim gambar dari URL
 *   react  { emoji }                                reaksi emoji
 *   http   { method, url, headers, body, save_as }  hit API → {{save_as.status}}, {{save_as.data.x}}
 *   if     { cond }                                 cabang: port "true" / "false"
 *   set    { name, value }                          simpan variabel
 *   stop                                            hentikan flow
 *
 * Edge: { from, to, port } — port "out", atau "true"/"false" untuk node if.
 * Flow lama (array langkah berurutan) otomatis diubah jadi graph lewat toGraph().
 */

export const STEP_TYPES = ["trigger", "reply", "image", "react", "http", "if", "set", "stop"];
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const MAX_NODES = 50;
const MAX_RUN = 100; // batas eksekusi node per pesan, supaya flow yang berputar tidak jalan terus

export const PREFIX = "!custom";

/** Ambil custom command aktif berdasarkan trigger (null kalau tidak ada). */
export const findCustomCommand = async (trigger) => {
  const cmd = await prisma.customCommand.findUnique({ where: { trigger } });
  return cmd?.active ? { ...cmd, steps: toGraph(JSON.parse(cmd.steps)) } : null;
};

export const listCustomTriggers = async () =>
  prisma.customCommand.findMany({
    where: { active: true },
    select: { trigger: true, description: true },
    orderBy: { trigger: "asc" },
  });

/* ── Template ───────────────────────────────────────────────────── */
const getPath = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

export const render = (tpl, vars) =>
  String(tpl ?? "").replace(/\{\{\s*([\w.]+)\s*(\|\s*url\s*)?\}\}/g, (_, path, url) => {
    const v = getPath(vars, path);
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return url ? encodeURIComponent(s) : s;
  });

// Kondisi: "{{res.ok}}", "!{{res.ok}}", atau perbandingan "{{res.status}} == 200" (==, !=, >, <, >=, <=, contains)
export const evalCond = (cond, vars) => {
  const raw = String(cond ?? "").trim();
  const cmp = raw.match(/^(.*?)\s+(==|!=|>=|<=|>|<|contains)\s+(.*)$/);
  if (cmp) {
    const [a, b] = [render(cmp[1], vars).trim(), render(cmp[3], vars).trim()];
    const [x, y] = [Number(a), Number(b)];
    const numeric = a !== "" && b !== "" && !Number.isNaN(x) && !Number.isNaN(y);
    switch (cmp[2]) {
      case "==": return a === b;
      case "!=": return a !== b;
      case "contains": return a.toLowerCase().includes(b.toLowerCase());
      case ">": return numeric && x > y;
      case "<": return numeric && x < y;
      case ">=": return numeric && x >= y;
      case "<=": return numeric && x <= y;
    }
  }
  const negate = raw.startsWith("!");
  const v = render(negate ? raw.slice(1) : raw, vars).trim();
  const ok = !["", "false", "0", "null", "undefined", "[]", "{}"].includes(v);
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

/* ── Eksekusi ───────────────────────────────────────────────────── */
const httpStep = async (step, vars) => {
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

/**
 * Jalankan flow (graph). Cabang yang punya beberapa garis keluar dijalankan berurutan.
 * @param {{nodes: object[], edges: object[]}|object[]} graph
 * @param {object} vars  variabel awal (args, nomor, nama, ...)
 * @param {{ reply, image, react }} io  cara mengirim output (bot WA atau collector untuk test)
 * @param {string[]} [trace]  diisi id node yang dijalankan (untuk highlight di editor)
 */
export const runFlow = async (graph, vars, io, trace = []) => {
  const { nodes, edges } = toGraph(graph);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const next = (id, port) => edges.filter((e) => e.from === id && (e.port || "out") === port).map((e) => e.to);
  const start = nodes.find((n) => n.type === "trigger");
  const stack = start ? next(start.id, "out").reverse() : [];
  while (stack.length) {
    if (trace.length >= MAX_RUN) throw new Error(`Flow berhenti: lebih dari ${MAX_RUN} node dijalankan (ada loop?)`);
    const n = byId.get(stack.pop());
    if (!n) continue;
    trace.push(n.id);
    let port = "out";
    switch (n.type) {
      case "reply":
        await io.reply(render(n.text, vars));
        break;
      case "image":
        await io.image(render(n.url, vars), render(n.caption, vars));
        break;
      case "react":
        await io.react(render(n.emoji, vars));
        break;
      case "http":
        vars[n.save_as || "res"] = await httpStep(n, vars);
        break;
      case "set":
        vars[n.name] = render(n.value, vars);
        break;
      case "if":
        port = evalCond(n.cond, vars) ? "true" : "false";
        break;
      case "stop":
        return vars;
    }
    stack.push(...next(n.id, port).reverse());
  }
  return vars;
};

const paramList = (cmd) => (cmd.params ? cmd.params.split(" ") : []);

export const usageText = (cmd) =>
  cmd.usage || `Cara pakai: ${[PREFIX, cmd.trigger, ...paramList(cmd).map((p) => `<${p}>`)].join(" ")}`;

/**
 * Siapkan variabel awal dari argumen user.
 * Mengembalikan { usage } kalau argumen kurang, atau { vars }.
 */
export const prepareVars = (cmd, args, { nomor, sender, nama }) => {
  const params = paramList(cmd);
  const argv = args ? args.split(/\s+/) : [];
  const missing = params.length ? argv.length < params.length : cmd.usage && !args;
  if (missing) return { usage: usageText(cmd) };

  const vars = { args, argv, nomor, sender, nama: nama ?? "", trigger: cmd.trigger };
  params.forEach((p, i) => (vars[p] = i === params.length - 1 ? argv.slice(i).join(" ") : argv[i]));
  return { vars };
};

/** Dipanggil router: jalankan custom command untuk pesan WA. */
export const runCustomCommand = async (ctx, cmd, user) => {
  const { usage, vars } = prepareVars(cmd, ctx.args, { ...ctx, nama: user?.nama });
  if (usage) return ctx.reply(usage);
  await runFlow(cmd.steps, vars, {
    reply: (text) => text && ctx.reply(text),
    image: (url, caption) => ctx.send({ image: { url }, caption }),
    react: (emoji) => ctx.react(emoji),
  });
  return true;
};

/* ── Validasi input dashboard ───────────────────────────────────── */
const isJson = (s) => {
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};

const validateNode = (s) => {
  const n = `Node "${s?.type ?? "?"}"`;
  if (!STEP_TYPES.includes(s?.type)) return `${n}: tipe tidak dikenal`;
  if (s.type === "reply" && !String(s.text ?? "").trim()) return `${n}: teks wajib diisi`;
  if (s.type === "react" && !String(s.emoji ?? "").trim()) return `${n}: emoji wajib diisi`;
  if (s.type === "if" && !String(s.cond ?? "").trim()) return `${n}: kondisi wajib diisi`;
  if (s.type === "set" && !/^\w+$/.test(s.name ?? "")) return `${n}: nama variabel hanya huruf/angka/_`;
  if (s.type === "image" && !/^(https?:\/\/|\{\{)/.test(String(s.url ?? "").trim())) return `${n}: URL gambar harus http/https`;
  if (s.type === "http") {
    if (!/^(https?:\/\/|\{\{)/.test(String(s.url ?? "").trim())) return `${n}: URL harus http/https`;
    if (s.method && !METHODS.includes(s.method)) return `${n}: method tidak valid`;
    // Header boleh berisi {{var}}; cek JSON-nya dengan variabel kosong
    if (s.headers?.trim() && !isJson(render(s.headers, {}))) return `${n}: headers harus JSON`;
    if (s.save_as && !/^\w+$/.test(s.save_as)) return `${n}: nama variabel hanya huruf/angka/_`;
  }
  return null;
};

const RESERVED = ["args", "argv", "nomor", "sender", "nama", "trigger"];
const NODE_FIELDS = ["text", "url", "caption", "emoji", "method", "headers", "body", "save_as", "cond", "name", "value"];
const PORTS = ["out", "true", "false"];

/** Validasi & bersihkan graph dari editor. Mengembalikan { error } atau { graph }. */
const cleanGraph = (input) => {
  const { nodes, edges = [] } = toGraph(input ?? []);
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return { error: "Format flow tidak valid" };
  if (nodes.length > MAX_NODES) return { error: `Flow maksimal ${MAX_NODES} node` };
  if (nodes.filter((n) => n?.type === "trigger").length !== 1) return { error: "Flow harus punya tepat 1 node trigger" };
  if (nodes.length < 2) return { error: "Flow minimal 1 node selain trigger" };
  const ids = new Set();
  for (const s of nodes) {
    const err = validateNode(s);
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
  // Format: "deletetask {id} {alasan}" (awalan !custom boleh ikut diketik)
  const [trigger = "", ...rest] = String(body.trigger ?? "")
    .trim()
    .replace(/^!custom\s+/i, "")
    .split(/\s+/);
  if (!/^[^\s{}]{1,64}$/.test(trigger)) return { error: "Nama command wajib diisi, satu kata (maks 64 karakter)" };
  const params = [];
  for (const tok of rest) {
    const name = tok.match(/^\{(\w+)\}$/)?.[1];
    if (!name) return { error: `Parameter "${tok}" harus berbentuk {nama}, contoh: deletetask {id}` };
    if (RESERVED.includes(name) || params.includes(name)) return { error: `Nama parameter {${name}} sudah dipakai` };
    params.push(name);
  }
  const { graph, error } = cleanGraph(body.steps);
  if (error) return { error };
  const cost = Number.parseInt(body.cost, 10) || 0;
  if (cost < 0) return { error: "Biaya token tidak boleh minus" };
  return {
    data: {
      trigger: trigger.toLowerCase(),
      params: params.join(" "),
      description: String(body.description ?? "").trim() || null,
      usage: String(body.usage ?? "").trim() || null,
      cost,
      owner_only: Boolean(body.owner_only),
      active: body.active === undefined ? true : Boolean(body.active),
      steps: JSON.stringify(graph),
    },
  };
};
