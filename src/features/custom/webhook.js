import { runFlow, textContent, toGraph, toJid } from "./custom-command.js";
import { pause } from "./pause.js";
import { fileContent, imageContent } from "./safe-fetch.js";
import { sendMessageSafe } from "../../utils/whatsapp.js";

const RESPOND_TIMEOUT_MS = 15000;

/** Output flow tanpa chat (webhook & jadwal): kirim ke tujuan di kolom "Kirim ke". */
export const sendIo = (getSock, account) => ({
  account,
  reply: (text, to) => text && sendMessageSafe(() => getSock(account), toJid(to), textContent(text), 2),
  image: async (url, caption, to, sticker) => sendMessageSafe(() => getSock(account), toJid(to), await imageContent(url, caption, sticker, account), 2),
  file: async (f, to) => sendMessageSafe(() => getSock(account), toJid(to), await fileContent(f, account), 2),
  delay: (seconds, typing, to) => pause(() => getSock(account), typing && to ? toJid(to) : "", seconds),
  react: () => {},
});

/**
 * Mode "tunggu request tes" dari editor: request berikutnya ke webhook ini ditangkap
 * (tidak dijalankan) lalu dikirim ke editor. Hanya ada selama editor menunggu.
 */
const listeners = new Map(); // command id → resolve(vars)

export const waitForHook = (id, ms) =>
  new Promise((resolve) => {
    listeners.get(id)?.(null); // editor lain yang menunggu dihentikan
    const timer = setTimeout(() => done(null), ms);
    const done = (vars) => {
      clearTimeout(timer);
      if (listeners.get(id) === done) listeners.delete(id);
      resolve(vars);
    };
    listeners.set(id, done);
  });

export const cancelWait = (id) => listeners.get(id)?.(null);

/** true kalau request ditangkap untuk tes (flow tidak dijalankan). */
export const captureHook = (id, vars) => {
  const done = listeners.get(id);
  if (done) done(vars);
  return Boolean(done);
};

/**
 * Jalankan flow webhook dan balas request HTTP.
 * Tanpa node "respond": balas 202 langsung, flow jalan di belakang.
 * Dengan node "respond": tunggu node itu (maks 15 detik).
 */
export const runWebhook = async (cmd, vars, res, getSock) => {
  const graph = toGraph(JSON.parse(cmd.steps));
  let sent = false;
  const reply = (status, body) => {
    if (sent) return;
    sent = true;
    let json;
    try {
      json = JSON.parse(body);
    } catch {
      return res.status(status).type("text").send(String(body));
    }
    res.status(status).json(json);
  };
  if (!graph.nodes.some((n) => n.type === "respond")) reply(202, '{"ok":true}');
  const timer = setTimeout(() => reply(504, '{"ok":false,"message":"Flow tidak merespon dalam 15 detik"}'), RESPOND_TIMEOUT_MS);
  try {
    await runFlow(graph, vars, { ...sendIo(getSock, cmd.account_id), respond: reply });
    reply(200, '{"ok":true}');
  } catch (error) {
    console.error(`Webhook ${cmd.trigger} gagal:`, error.message);
    reply(500, JSON.stringify({ ok: false, message: error.message }));
  } finally {
    clearTimeout(timer);
  }
};
