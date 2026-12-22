import { Router } from "express";
import prisma from "../../config/db.js";
import { checkApiKey, isMasterKey } from "../middleware/auth.js";
import {
  createVerification,
  effectiveStatus,
  isHttpUrl,
  newApiKey,
  newWebhookSecret,
  REPLY_MODES,
  baseUrl,
  sendWebhook,
  simulateVerification,
  toPayload,
  validExpires,
} from "../../features/verification/verification.js";
import { botNumber } from "../../utils/whatsapp.js";
import {
  prepareVars,
  customCommandFields,
  runFlow,
  toGraph,
  newHookToken,
  toJid,
} from "../../features/custom/custom-command.js";
import { waitForHook, cancelWait } from "../../features/custom/webhook.js";
import { MAX_ROWS, TABLE_RE, listTables, rowError, runDb } from "../../features/custom/mini-db.js";
import { nextRuns, nowVars } from "../../features/custom/cron.js";

const toInt = (v, fallback = 0) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};

/** API untuk dashboard admin (/admin). Semua endpoint butuh header x-api-key. */
export const adminRoutes = ({ getStatus, getSock }) => {
  const router = Router();

  router.post("/login", (req, res) => {
    if (isMasterKey(req.body?.key)) {
      return res.json({ success: true, message: "Login Berhasil" });
    }
    res.status(401).json({ success: false, message: "API Key Salah!" });
  });

  router.use(checkApiKey);

  // ── Ringkasan ────────────────────────────────────────────────
  router.get("/status", (req, res) => {
    res.json({ bot: getStatus(), uptime: process.uptime() });
  });

  router.get("/stats", async (req, res) => {
    const [users, tokenSum, apiKeys, paymentsSuccess, revenue] = await Promise.all([
      prisma.user.count(),
      prisma.user.aggregate({ _sum: { token: true, saldo: true } }),
      prisma.apiKey.count(),
      prisma.payment.count({ where: { status: "success" } }),
      prisma.payment.aggregate({ where: { status: "success" }, _sum: { amount: true } }),
    ]);
    res.json({
      users,
      totalToken: tokenSum._sum.token ?? 0,
      totalSaldo: tokenSum._sum.saldo ?? 0,
      apiKeys,
      paymentsSuccess,
      revenue: revenue._sum.amount ?? 0,
    });
  });

  // ── Users ────────────────────────────────────────────────────
  router.get("/users", async (req, res) => {
    res.json(await prisma.user.findMany({ orderBy: { name: "asc" } }));
  });

  router.post("/users", async (req, res) => {
    const { nomor, name, token, saldo, free_event } = req.body;
    if (!nomor || !name) {
      return res.status(400).json({ message: "Nomor dan nama wajib diisi" });
    }
    const data = {
      name: String(name),
      token: toInt(token),
      saldo: toInt(saldo),
      free_event: free_event ?? true,
    };
    const user = await prisma.user.upsert({
      where: { nomor: String(nomor) },
      update: data,
      create: { nomor: String(nomor), ...data },
    });
    res.json(user);
  });

  router.delete("/users/:nomor", async (req, res) => {
    await prisma.user.delete({ where: { nomor: req.params.nomor } });
    res.json({ success: true });
  });

  // ── API Keys ─────────────────────────────────────────────────
  router.get("/apikeys", async (req, res) => {
    res.json(await prisma.apiKey.findMany({ orderBy: { createdAt: "desc" } }));
  });

  router.post("/apikeys", async (req, res) => {
    const { id, key, owner, token } = req.body;
    if (!id || !key || !owner) {
      return res.status(400).json({ message: "ID, key, dan owner wajib diisi" });
    }
    const data = { key: String(key), owner: String(owner), token: toInt(token) };
    const apikey = await prisma.apiKey.upsert({
      where: { id: String(id) },
      update: data,
      create: { id: String(id), ...data },
    });
    res.json(apikey);
  });

  router.delete("/apikeys/:id", async (req, res) => {
    await prisma.apiKey.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  });

  // ── Payments (read-only) ─────────────────────────────────────
  router.get("/payments", async (req, res) => {
    const payments = await prisma.payment.findMany({
      orderBy: { createdAt: "desc" },
      take: Math.min(toInt(req.query.limit, 100), 500),
      include: { user: { select: { name: true } } },
    });
    res.json(payments);
  });

  // ── Projects verifikasi WA ───────────────────────────────────
  /** Validasi & ambil field project yang boleh diubah admin. */
  const projectFields = (body) => {
    const name = String(body.name ?? "").trim();
    const webhookUrl = String(body.webhook_url ?? "").trim();
    const expiresIn = toInt(body.expires_in, 300);
    if (!name) return { error: "Nama project wajib diisi" };
    if (webhookUrl && !isHttpUrl(webhookUrl)) return { error: "Webhook URL harus http/https" };
    if (!validExpires(expiresIn)) return { error: "Masa berlaku harus 60–86400 detik" };
    const replyMode = body.reply_mode ?? "none";
    if (!REPLY_MODES.includes(replyMode)) return { error: "Respon bot harus none, reaction, atau message" };
    return {
      data: {
        name,
        webhook_url: webhookUrl || null,
        expires_in: expiresIn,
        reply_mode: replyMode,
        success_message: String(body.success_message ?? "").trim() || null,
        active: body.active === undefined ? true : Boolean(body.active),
        sandbox: Boolean(body.sandbox),
      },
    };
  };

  router.get("/projects", async (req, res) => {
    const projects = await prisma.project.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { verifications: true } } },
    });
    const verified = await prisma.verification.groupBy({
      by: ["project_id"],
      where: { status: "verified" },
      _count: true,
    });
    const verifiedBy = Object.fromEntries(verified.map((v) => [v.project_id, v._count]));
    res.json(
      projects.map(({ _count, ...p }) => ({ ...p, total: _count.verifications, verified: verifiedBy[p.id] ?? 0 })),
    );
  });

  router.post("/projects", async (req, res) => {
    const { data, error } = projectFields(req.body ?? {});
    if (error) return res.status(400).json({ message: error });
    const project = await prisma.project.create({
      data: { ...data, api_key: newApiKey(), webhook_secret: newWebhookSecret() },
    });
    res.status(201).json(project);
  });

  router.put("/projects/:id", async (req, res) => {
    const { data, error } = projectFields(req.body ?? {});
    if (error) return res.status(400).json({ message: error });
    res.json(await prisma.project.update({ where: { id: req.params.id }, data }));
  });

  // Ganti api key / webhook secret (yang lama langsung tidak berlaku)
  router.post("/projects/:id/rotate", async (req, res) => {
    const field = req.body?.field;
    if (!["api_key", "webhook_secret"].includes(field)) {
      return res.status(400).json({ message: "field harus api_key atau webhook_secret" });
    }
    const value = field === "api_key" ? newApiKey() : newWebhookSecret();
    res.json(await prisma.project.update({ where: { id: req.params.id }, data: { [field]: value } }));
  });

  router.delete("/projects/:id", async (req, res) => {
    await prisma.project.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  });

  // Buat verifikasi test dari dashboard
  router.post("/projects/:id/verifications", async (req, res) => {
    const number = botNumber(getSock());
    if (!number) return res.status(503).json({ message: "Bot WhatsApp belum terhubung" });
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) return res.status(404).json({ message: "Project tidak ditemukan" });
    try {
      const v = await createVerification(project, req.body ?? {});
      res.status(201).json({ ...toPayload(v, number, baseUrl(req)), project: project.name, sandbox: project.sandbox });
    } catch (error) {
      if (!error.status) throw error;
      res.status(error.status).json({ message: error.message });
    }
  });

  // ── Verifikasi WA ────────────────────────────────────────────
  router.get("/verifications", async (req, res) => {
    const list = await prisma.verification.findMany({
      where: req.query.project_id ? { project_id: String(req.query.project_id) } : undefined,
      orderBy: { createdAt: "desc" },
      take: Math.min(toInt(req.query.limit, 100), 500),
      include: { project: { select: { name: true, webhook_url: true, sandbox: true } } },
    });
    const base = baseUrl(req);
    res.json(list.map((v) => ({ ...v, status: effectiveStatus(v), verification_url: `${base}/verify/${v.token}` })));
  });

  router.post("/verifications/:id/webhook", async (req, res) => {
    const v = await prisma.verification.findUnique({ where: { id: req.params.id }, include: { project: true } });
    if (!v) return res.status(404).json({ message: "Verifikasi tidak ditemukan" });
    if (v.status !== "verified") return res.status(400).json({ message: "Belum terverifikasi" });
    if (!v.project.webhook_url) return res.status(400).json({ message: "Project belum punya Webhook URL" });
    res.json({ webhook_status: await sendWebhook(v, v.project) });
  });

  // Simulasi verifikasi berhasil (hanya project sandbox). Body opsional: { phone }
  router.post("/verifications/:id/simulate", async (req, res) => {
    const v = await prisma.verification.findUnique({ where: { id: req.params.id }, include: { project: true } });
    if (!v) return res.status(404).json({ message: "Verifikasi tidak ditemukan" });
    try {
      res.json(await simulateVerification(v, req.body?.phone));
    } catch (error) {
      if (!error.status) throw error;
      res.status(error.status).json({ message: error.message });
    }
  });

  router.delete("/verifications/:id", async (req, res) => {
    await prisma.verification.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  });

  // ── Custom command ───────────────────────────────────────────
  const saveCustom = async (res, write) => {
    try {
      const cmd = await write();
      res.json({ ...cmd, steps: toGraph(JSON.parse(cmd.steps)) });
    } catch (error) {
      if (error.code === "P2002") return res.status(409).json({ message: "Trigger sudah dipakai command lain" });
      throw error;
    }
  };

  router.get("/custom-commands", async (req, res) => {
    const list = await prisma.customCommand.findMany({ orderBy: { trigger: "asc" } });
    res.json(list.map((c) => ({ ...c, steps: toGraph(JSON.parse(c.steps)) })));
  });

  router.post("/custom-commands", async (req, res) => {
    const { data, error } = customCommandFields(req.body ?? {});
    if (error) return res.status(400).json({ message: error });
    if (data.kind === "webhook") data.hook_token = newHookToken();
    await saveCustom(res, () => prisma.customCommand.create({ data }));
  });

  router.put("/custom-commands/:id", async (req, res) => {
    const { data, error } = customCommandFields(req.body ?? {});
    if (error) return res.status(400).json({ message: error });
    const old = await prisma.customCommand.findUnique({ where: { id: req.params.id } });
    if (!old) return res.status(404).json({ message: "Command tidak ditemukan" });
    // Token webhook dibuat sekali; ganti hanya kalau diminta (URL bocor)
    if (data.kind === "webhook" && (!old.hook_token || req.body.regenerate_token)) data.hook_token = newHookToken();
    await saveCustom(res, () => prisma.customCommand.update({ where: { id: req.params.id }, data }));
  });

  router.delete("/custom-commands/:id", async (req, res) => {
    await prisma.customCommand.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  });

  // ── Tabel (database mini node "Database") ────────────────────
  router.param("table", (req, res, next, table) =>
    TABLE_RE.test(table) ? next() : res.status(400).json({ message: "Nama tabel hanya huruf/angka/_ (maks 32)" }),
  );
  const saveRow = async (req, res, query) => {
    const data = req.body?.data;
    const error = rowError(data);
    if (error) return res.status(400).json({ message: error });
    let result;
    try {
      result = await runDb({ ...query, table: req.params.table, set: () => data });
    } catch (e) {
      if (e.code) throw e; // error Prisma: biar ditangani error handler
      return res.status(400).json({ message: e.message }); // tabel penuh / baris terlalu besar
    }
    if (!result.count) return res.status(404).json({ message: "Baris tidak ditemukan" });
    res.json(result.rows[0]);
  };
  const byId = (req) => (row) => String(row.id) === req.params.id;

  router.get("/custom-db", async (req, res) => {
    res.json(await listTables());
  });

  // Baris terbaru dulu; ?limit= (default 100)
  router.get("/custom-db/:table", async (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), MAX_ROWS);
    res.json(await runDb({ op: "select", table: req.params.table, limit }));
  });

  router.post("/custom-db/:table", (req, res) => saveRow(req, res, { op: "insert" }));

  // Body { data } cukup berisi kolom yang berubah
  router.put("/custom-db/:table/:id", (req, res) => saveRow(req, res, { op: "update", match: byId(req) }));

  router.delete("/custom-db/:table/:id", async (req, res) => {
    const { count } = await runDb({ op: "delete", table: req.params.table, match: byId(req) });
    if (!count) return res.status(404).json({ message: "Baris tidak ditemukan" });
    res.json({ success: true });
  });

  router.delete("/custom-db/:table", async (req, res) => {
    const { count } = await runDb({ op: "delete", table: req.params.table });
    res.json({ success: true, count });
  });

  // Pratinjau jadwal: 3 waktu jalan berikutnya (WIB) atau pesan error
  router.get("/custom-commands/cron-preview", (req, res) => {
    try {
      res.json({ next: nextRuns(String(req.query.expr ?? "")).map((d) => d.toISOString()) });
    } catch (e) {
      res.status(400).json({ message: e.message });
    }
  });

  // Editor menunggu 1 request ke URL webhook (long-poll maks 50 detik, di bawah timeout proxy umum). 204 = tidak ada request.
  router.get("/custom-commands/:id/listen", async (req, res) => {
    req.on("close", () => !res.writableEnded && cancelWait(req.params.id));
    const vars = await waitForHook(req.params.id, 50000);
    if (res.writableEnded || req.destroyed) return;
    vars ? res.json(vars) : res.status(204).end();
  });

  // Coba flow tanpa WhatsApp: output bot dikumpulkan & dikembalikan.
  // Body: { steps, kind, args } untuk chat, atau { steps, kind, request: { body, query, headers, method } } untuk webhook
  router.post("/custom-commands/test", async (req, res) => {
    const { data, error } = customCommandFields({ trigger: "test", ...req.body });
    if (error) return res.status(400).json({ message: error });
    const output = [];
    let vars;
    if (data.kind === "schedule") {
      vars = { trigger: data.trigger, now: nowVars() };
    } else if (data.kind === "group") {
      const pesan = String(req.body.args ?? "");
      vars = { grup: "120363000000000000@g.us", nomor: "628000000000", nama: "Tester", pesan, tipe: "conversation", now: nowVars(), trigger: data.trigger };
    } else if (data.kind === "webhook") {
      const r = req.body.request ?? {};
      vars = { body: r.body ?? {}, query: r.query ?? {}, headers: r.headers ?? {}, method: r.method ?? "POST", trigger: data.trigger };
    } else {
      const prep = prepareVars(data, String(req.body.args ?? "").trim(), {
        nomor: "628000000000",
        sender: "628000000000@s.whatsapp.net",
        nama: "Tester",
      });
      if (prep.usage) return res.json({ output: [{ type: "reply", text: prep.usage }], vars: {}, trace: [] });
      vars = prep.vars;
    }
    const trace = [];
    try {
      await runFlow(JSON.parse(data.steps), vars, {
        reply: (text, to) => output.push({ type: "reply", text, to: to && toJid(to) }),
        image: (url, caption, to) => output.push({ type: "image", url, caption, to: to && toJid(to) }),
        react: (emoji) => output.push({ type: "react", emoji }),
        respond: (status, body) => output.push({ type: "respond", status, body }),
        log: (lines) => output.push({ type: "log", lines }),
      }, trace);
      res.json({ output, vars, trace });
    } catch (e) {
      res.json({ output, vars, trace, error: e.message });
    }
  });

  return router;
};
