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
 * Flow = array langkah yang dijalankan berurutan. Semua teks bisa memakai
 * variabel {{nama}}; tambahkan |url untuk di-encode ke URL ({{args|url}}).
 *
 *   { type: "reply", text }                                   balas teks
 *   { type: "image", url, caption }                           kirim gambar dari URL
 *   { type: "react", emoji }                                  reaksi emoji
 *   { type: "http",  method, url, headers, body, save_as }    hit API → {{save_as.status}}, {{save_as.data.x}}
 *   { type: "stop" }                                          hentikan flow
 *
 * Setiap langkah boleh punya `if`: langkah dilewati kalau hasil render-nya kosong,
 * "false", "0", "null" atau "undefined". Awali dengan "!" untuk membalik.
 */

export const STEP_TYPES = ["reply", "image", "react", "http", "stop"];
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const MAX_STEPS = 20;

export const PREFIX = "!custom";

/** Ambil custom command aktif berdasarkan trigger (null kalau tidak ada). */
export const findCustomCommand = async (trigger) => {
  const cmd = await prisma.customCommand.findUnique({ where: { trigger } });
  return cmd?.active ? { ...cmd, steps: JSON.parse(cmd.steps) } : null;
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

const isTruthy = (cond, vars) => {
  const raw = String(cond).trim();
  const negate = raw.startsWith("!");
  const v = render(negate ? raw.slice(1) : raw, vars).trim();
  const ok = !["", "false", "0", "null", "undefined"].includes(v);
  return negate ? !ok : ok;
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
 * Jalankan flow.
 * @param {object[]} steps
 * @param {object} vars  variabel awal (args, nomor, nama, ...)
 * @param {{ reply, image, react }} io  cara mengirim output (bot WA atau collector untuk test)
 */
export const runFlow = async (steps, vars, io) => {
  for (const step of steps) {
    if (step.if?.trim() && !isTruthy(step.if, vars)) continue;
    switch (step.type) {
      case "reply":
        await io.reply(render(step.text, vars));
        break;
      case "image":
        await io.image(render(step.url, vars), render(step.caption, vars));
        break;
      case "react":
        await io.react(render(step.emoji, vars));
        break;
      case "http":
        vars[step.save_as || "res"] = await httpStep(step, vars);
        break;
      case "stop":
        return vars;
    }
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

const validateStep = (s, i) => {
  const n = `Langkah ${i + 1}`;
  if (!STEP_TYPES.includes(s?.type)) return `${n}: tipe tidak dikenal`;
  if (s.type === "reply" && !String(s.text ?? "").trim()) return `${n}: teks wajib diisi`;
  if (s.type === "react" && !String(s.emoji ?? "").trim()) return `${n}: emoji wajib diisi`;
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
const STEP_FIELDS = ["type", "if", "text", "url", "caption", "emoji", "method", "headers", "body", "save_as"];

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
  const steps = body.steps;
  if (!Array.isArray(steps) || !steps.length) return { error: "Flow minimal 1 langkah" };
  if (steps.length > MAX_STEPS) return { error: `Flow maksimal ${MAX_STEPS} langkah` };
  for (const [i, s] of steps.entries()) {
    const err = validateStep(s, i);
    if (err) return { error: err };
  }
  const cost = Number.parseInt(body.cost, 10) || 0;
  if (cost < 0) return { error: "Biaya token tidak boleh minus" };
  // Simpan hanya field yang dikenal
  const clean = steps.map((s) =>
    Object.fromEntries(STEP_FIELDS.filter((k) => s[k] !== undefined && s[k] !== "").map((k) => [k, String(s[k])])),
  );
  return {
    data: {
      trigger: trigger.toLowerCase(),
      params: params.join(" "),
      description: String(body.description ?? "").trim() || null,
      usage: String(body.usage ?? "").trim() || null,
      cost,
      owner_only: Boolean(body.owner_only),
      active: body.active === undefined ? true : Boolean(body.active),
      steps: JSON.stringify(clean),
    },
  };
};
