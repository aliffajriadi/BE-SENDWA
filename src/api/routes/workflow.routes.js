import crypto from "node:crypto";
import { Router } from "express";
import QRCode from "qrcode";
import prisma from "../../config/db.js";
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
import { MAX_ROWS, TABLE_RE, listTables, rowError, runBulk, runDb } from "../../features/custom/mini-db.js";
import { nextRuns, nowVars } from "../../features/custom/cron.js";

/** Pengganti {{foto}} di panel Tes (tidak ada chat asli). */
const SAMPLE_FOTO = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'%3E%3Crect width='9' height='9' fill='%23ccc'/%3E%3Ctext x='1' y='6' font-size='3'%3Efoto%3C/text%3E%3C/svg%3E";

/**
 * Bagian dashboard yang dipakai admin DAN user panel: WhatsApp, custom command, tabel.
 * Dipasang setelah checkPanel; setiap query wajib dibatasi req.account ("" = admin).
 */
export const workflowRoutes = ({ getStatus, getSock, connectAccount, stopBot }) => {
  const router = Router();

  router.get("/me", (req, res) => {
    res.json({ admin: !req.account, username: req.username ?? null });
  });

  router.get("/status", (req, res) => {
    const { qr, ...bot } = getStatus(req.account);
    res.json({ bot, uptime: process.uptime() });
  });

  // ── WhatsApp milik user panel (bot utama tetap scan lewat terminal) ──
  router.use(["/wa", "/api-key"], (req, res, next) => (req.account ? next() : res.status(400).json({ message: "Khusus user panel" })));

  router.get("/wa", async (req, res) => {
    const { state, qr } = getStatus(req.account);
    res.set("Cache-Control", "no-store").json({
      state,
      number: botNumber(getSock(req.account)),
      qr_svg: qr ? await QRCode.toString(qr, { type: "svg", margin: 1 }) : null,
    });
  });

  // API key untuk POST /api/v1/messages. POST = buat / ganti (yang lama langsung mati)
  router.get("/api-key", async (req, res) => {
    const { api_key } = await prisma.account.findUnique({ where: { id: req.account } });
    res.set("Cache-Control", "no-store").json({ api_key });
  });

  router.post("/api-key", async (req, res) => {
    const api_key = `wa_${crypto.randomBytes(24).toString("hex")}`;
    await prisma.account.update({ where: { id: req.account }, data: { api_key } });
    res.json({ api_key });
  });

  router.post("/wa/connect", (req, res) => {
    connectAccount(req.account);
    res.json({ success: true });
  });

  router.delete("/wa", async (req, res) => {
    await stopBot(req.account, { unlink: true });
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

  const ownCommand = (req) => prisma.customCommand.findFirst({ where: { id: req.params.id, account_id: req.account } });
  /** Biaya token & "khusus owner" memakai data bot utama, jadi tidak berlaku untuk user panel. */
  const commandFields = (req) => {
    const { data, error } = customCommandFields(req.body ?? {});
    return error ? { error } : { data: req.account ? { ...data, cost: 0, owner_only: false } : data };
  };

  router.get("/custom-commands", async (req, res) => {
    const list = await prisma.customCommand.findMany({ where: { account_id: req.account }, orderBy: { trigger: "asc" } });
    res.json(list.map((c) => ({ ...c, steps: toGraph(JSON.parse(c.steps)) })));
  });

  router.post("/custom-commands", async (req, res) => {
    const { data, error } = commandFields(req);
    if (error) return res.status(400).json({ message: error });
    if (data.kind === "webhook") data.hook_token = newHookToken();
    await saveCustom(res, () => prisma.customCommand.create({ data: { ...data, account_id: req.account } }));
  });

  router.put("/custom-commands/:id", async (req, res) => {
    const { data, error } = commandFields(req);
    if (error) return res.status(400).json({ message: error });
    const old = await ownCommand(req);
    if (!old) return res.status(404).json({ message: "Command tidak ditemukan" });
    // Token webhook dibuat sekali; ganti hanya kalau diminta (URL bocor)
    if (data.kind === "webhook" && (!old.hook_token || req.body.regenerate_token)) data.hook_token = newHookToken();
    await saveCustom(res, () => prisma.customCommand.update({ where: { id: req.params.id }, data }));
  });

  router.delete("/custom-commands/:id", async (req, res) => {
    if (!(await ownCommand(req))) return res.status(404).json({ message: "Command tidak ditemukan" });
    await prisma.customCommand.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  });

  // Atur isi folder sekaligus. Body: { from, folder, ids }: ids masuk ke `folder`, isi lama folder `from` yang tidak ada di ids dikeluarkan.
  router.put("/custom-folders", async (req, res) => {
    const { from = "", ids } = req.body ?? {};
    const folder = String(req.body?.folder ?? "").trim();
    if (!folder || folder.length > 64) return res.status(400).json({ message: "Nama folder wajib diisi (maks 64 karakter)" });
    if (typeof from !== "string" || !Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return res.status(400).json({ message: "Isi folder tidak valid" });
    const own = { account_id: req.account };
    await prisma.$transaction([
      ...(from ? [prisma.customCommand.updateMany({ where: { ...own, folder: from, id: { notIn: ids } }, data: { folder: "" } })] : []),
      prisma.customCommand.updateMany({ where: { ...own, id: { in: ids } }, data: { folder } }),
    ]);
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
      result = await runDb({ ...query, account: req.account, table: req.params.table, set: () => data });
    } catch (e) {
      if (e.code) throw e; // error Prisma: biar ditangani error handler
      return res.status(400).json({ message: e.message }); // tabel penuh / baris terlalu besar
    }
    if (!result.count) return res.status(404).json({ message: "Baris tidak ditemukan" });
    res.json(result.rows[0]);
  };
  const byId = (req) => (row) => String(row.id) === req.params.id;

  router.get("/custom-db", async (req, res) => {
    res.json(await listTables(req.account));
  });

  // Banyak insert/update/delete sekaligus. Body: { operations, dry }, dry = hitung saja tanpa menyimpan
  router.post("/custom-db", async (req, res) => {
    try {
      res.json({ results: await runBulk(req.account, req.body?.operations, req.body?.dry === true) });
    } catch (e) {
      if (e.code) throw e; // error Prisma: biar ditangani error handler
      res.status(400).json({ message: e.message });
    }
  });

  // Baris terbaru dulu; ?limit= (default 100)
  router.get("/custom-db/:table", async (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), MAX_ROWS);
    res.json(await runDb({ account: req.account, op: "select", table: req.params.table, limit }));
  });

  router.post("/custom-db/:table", (req, res) => saveRow(req, res, { op: "insert" }));

  // Body { data } cukup berisi kolom yang berubah
  router.put("/custom-db/:table/:id", (req, res) => saveRow(req, res, { op: "update", match: byId(req) }));

  router.delete("/custom-db/:table/:id", async (req, res) => {
    const { count } = await runDb({ account: req.account, op: "delete", table: req.params.table, match: byId(req) });
    if (!count) return res.status(404).json({ message: "Baris tidak ditemukan" });
    res.json({ success: true });
  });

  router.delete("/custom-db/:table", async (req, res) => {
    const { count } = await runDb({ account: req.account, op: "delete", table: req.params.table });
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
    if (!(await ownCommand(req))) return res.status(404).json({ message: "Command tidak ditemukan" });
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
    // Flow yang bertanya: "argumen | jawaban 1 | jawaban 2"
    const asks = JSON.parse(data.steps).nodes.some((n) => ["ask", "run"].includes(n.type));
    const [args, ...answers] = asks ? String(req.body.args ?? "").split("|") : [String(req.body.args ?? "")];
    if (data.kind === "schedule") {
      vars = { trigger: data.trigger, now: nowVars() };
    } else if (data.kind === "group") {
      const pesan = args;
      vars = { grup: "120363000000000000@g.us", nomor: "628000000000", nama: "Tester", pesan, tipe: "conversation", now: nowVars(), trigger: data.trigger };
    } else if (data.kind === "webhook") {
      const r = req.body.request ?? {};
      vars = { body: r.body ?? {}, query: r.query ?? {}, headers: r.headers ?? {}, method: r.method ?? "POST", now: nowVars(), trigger: data.trigger };
    } else {
      const prep = prepareVars(data, args.trim(), {
        nomor: "628000000000",
        sender: "628000000000@s.whatsapp.net",
        nama: "Tester",
        foto: SAMPLE_FOTO,
      });
      if (prep.usage) return res.json({ output: [{ type: "reply", text: prep.usage }], vars: {}, trace: [] });
      vars = prep.vars;
    }
    const trace = [];
    try {
      await runFlow(JSON.parse(data.steps), vars, {
        account: req.account,
        reply: (text, to) => output.push({ type: "reply", text, to: to && toJid(to) }),
        image: (url, caption, to, sticker) => output.push({ type: "image", url, caption, sticker, to: to && toJid(to) }),
        react: (emoji) => output.push({ type: "react", emoji }),
        file: ({ op, url, name, caption }, to) => output.push({ type: "file", op, url, name, caption, to: to && toJid(to) }),
        delay: (seconds, typing) => output.push({ type: "delay", seconds, typing }), // tidak benar-benar menunggu
        ...(data.kind === "chat" && {
          ask: (text) => {
            output.push({ type: "reply", text });
            const answer = answers.shift()?.trim();
            if (!answer) throw new Error("Bot menunggu jawaban. Untuk mengetes, tulis jawabannya setelah tanda | di kolom tes, mis. kopi | 2");
            output.push({ type: "answer", text: answer });
            return answer;
          },
        }),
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
