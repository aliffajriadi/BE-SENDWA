import { Router } from "express";
import express from "express";
import rateLimit from "express-rate-limit";
import prisma from "../../config/db.js";
import { safeEqual } from "../middleware/auth.js";
import { webhookVars } from "../../features/custom/custom-command.js";
import { captureHook, runWebhook } from "../../features/custom/webhook.js";

const hookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30, // per webhook
  keyGenerator: (req) => req.params.token,
  message: { ok: false, message: "Terlalu banyak request ke webhook ini, coba lagi nanti." },
});

/** Webhook publik custom command: /api/hook/<hook_token> (GET/POST/PUT/PATCH/DELETE). */
export const hookRoutes = ({ getSock, getStatus }) => {
  const router = Router();
  router.use(express.urlencoded({ extended: true, limit: "100kb" }));

  router.all("/:token", hookLimiter, async (req, res) => {
    const cmd = await prisma.customCommand.findUnique({ where: { hook_token: req.params.token } });
    if (!cmd?.active || cmd.kind !== "webhook") return res.status(404).json({ ok: false, message: "Webhook tidak ditemukan" });
    if (cmd.hook_secret && !safeEqual(req.get("x-webhook-secret") ?? "", cmd.hook_secret)) {
      return res.status(401).json({ ok: false, message: "x-webhook-secret salah" });
    }
    const vars = webhookVars(req, cmd.trigger);
    if (captureHook(cmd.id, vars)) return res.json({ ok: true, test: true, message: "Request tes diterima editor" });
    if (getStatus(cmd.account_id).state !== "open") return res.status(503).json({ ok: false, message: "Bot WhatsApp sedang offline" });
    await runWebhook(cmd, vars, res, getSock);
  });

  return router;
};
