import { Router } from "express";
import rateLimit from "express-rate-limit";
import prisma from "../../config/db.js";
import { checkApiKey, checkPanel, isMasterKey } from "../middleware/auth.js";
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
import { hashPassword, loginAccount, passwordError, usernameError } from "../../services/account.service.js";
import { workflowRoutes } from "./workflow.routes.js";

// Dihitung per username, hanya percobaan yang gagal
const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => String(req.body?.username ?? "").trim().toLowerCase(),
  skip: (req) => !req.body?.username,
  message: { success: false, message: "Terlalu banyak percobaan login, coba lagi 1 menit lagi." },
});

const toInt = (v, fallback = 0) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};

/** API untuk dashboard (/admin). Semua endpoint butuh header x-api-key: API key master, atau token sesi user panel (hanya workflowRoutes). */
export const adminRoutes = (deps) => {
  const { getStatus, getSock, connectAccount, stopBot, hasAuth } = deps;
  const router = Router();

  // { key } = admin; { username, key } = user panel, key berisi password. Token dipakai sebagai x-api-key.
  router.post("/login", loginLimiter, async (req, res) => {
    if (req.body?.username) {
      const token = await loginAccount(req.body.username, req.body.key);
      return token ? res.json({ success: true, token }) : res.status(401).json({ success: false, message: "Username atau password salah" });
    }
    if (isMasterKey(req.body?.key)) {
      return res.json({ success: true, message: "Login Berhasil" });
    }
    res.status(401).json({ success: false, message: "API Key Salah!" });
  });

  router.use(checkPanel, workflowRoutes(deps));

  // ── Semua di bawah ini khusus admin ──────────────────────────
  router.use(checkApiKey);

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

  // ── User panel ───────────────────────────────────────────────
  const accountInfo = ({ id, username, active, createdAt }) => {
    const { state, user } = getStatus(id);
    return { id, username, active, createdAt, wa: { state, number: botNumber({ user: { id: user } }) } };
  };

  router.get("/accounts", async (req, res) => {
    res.json((await prisma.account.findMany({ orderBy: { username: "asc" } })).map(accountInfo));
  });

  router.post("/accounts", async (req, res) => {
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const error = usernameError(username) ?? passwordError(req.body?.password);
    if (error) return res.status(400).json({ message: error });
    try {
      const account = await prisma.account.create({ data: { username, password: await hashPassword(req.body.password) } });
      res.status(201).json(accountInfo(account));
    } catch (e) {
      if (e.code === "P2002") return res.status(409).json({ message: "Username sudah dipakai" });
      throw e;
    }
  });

  // Ganti password dan/atau aktif-nonaktif. Nonaktif = WhatsApp diputus tapi tidak perlu scan ulang nanti.
  router.put("/accounts/:id", async (req, res) => {
    const { password, active } = req.body ?? {};
    const error = password ? passwordError(password) : null;
    if (error) return res.status(400).json({ message: error });
    const account = await prisma.account.findUnique({ where: { id: req.params.id } });
    if (!account) return res.status(404).json({ message: "User tidak ditemukan" });
    const updated = await prisma.account.update({
      where: { id: account.id },
      data: { password: password ? await hashPassword(password) : undefined, active: active === undefined ? undefined : Boolean(active) },
    });
    if (!updated.active) await stopBot(updated.id);
    else if (!account.active && hasAuth(updated.id)) connectAccount(updated.id);
    res.json(accountInfo(updated));
  });

  router.delete("/accounts/:id", async (req, res) => {
    const { id } = req.params;
    // Cek dulu: id dipakai sebagai nama folder kredensial, dan "" / id asal tidak boleh sampai ke stopBot
    if (!(await prisma.account.findUnique({ where: { id } }))) return res.status(404).json({ message: "User tidak ditemukan" });
    await prisma.$transaction([
      prisma.account.delete({ where: { id } }),
      prisma.customCommand.deleteMany({ where: { account_id: id } }),
      prisma.customRow.deleteMany({ where: { account_id: id } }),
    ]);
    await stopBot(id, { unlink: true });
    res.json({ success: true });
  });

  return router;
};
