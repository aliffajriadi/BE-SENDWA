// Self-check engine flow: node src/features/custom/flow.check.js
import assert from "node:assert";
import { runFlow, toGraph, evalCond, customCommandFields } from "./custom-command.js";
const out = []; const io = { reply: (t) => out.push(t), image() {}, react() {} };
// legacy array with if → graph
const legacy = [{ type: "set", name: "a", value: "5" }, { type: "reply", if: "{{a}} > 3", text: "big {{a}}" }, { type: "reply", text: "end" }];
await runFlow(legacy, {}, io); assert.deepEqual(out, ["big 5", "end"]);
out.length = 0; await runFlow(legacy.map((s) => s.type === "set" ? { ...s, value: "1" } : s), {}, io); assert.deepEqual(out, ["end"]);
// branching + fan-out + loop guard
const g = { nodes: [{ id: "t", type: "trigger" }, { id: "i", type: "if", cond: "{{x}} contains AB" }, { id: "y", type: "reply", text: "yes" }, { id: "n", type: "reply", text: "no" }, { id: "z", type: "reply", text: "z" }],
  edges: [{ from: "t", to: "i" }, { from: "i", to: "y", port: "true" }, { from: "i", to: "n", port: "false" }, { from: "y", to: "z" }, { from: "y", to: "n" }] };
out.length = 0; const tr = []; await runFlow(g, { x: "xabx" }, io, tr); assert.deepEqual(out, ["yes", "z", "no"]); assert.deepEqual(tr, ["i", "y", "z", "n"]);
const loop = { nodes: [{ id: "t", type: "trigger" }, { id: "a", type: "set", name: "q", value: "1" }], edges: [{ from: "t", to: "a" }, { from: "a", to: "a" }] };
await assert.rejects(runFlow(loop, {}, io), /loop/);
assert.equal(evalCond("{{s}} == 200", { s: 200 }), true); assert.equal(evalCond("!{{r}}", { r: [] }), true); assert.equal(evalCond("{{s}} > x", { s: 1 }), false);
assert.match(customCommandFields({ trigger: "a", steps: { nodes: [{ id: "t", type: "trigger" }], edges: [] } }).error, /minimal/);
assert.match(customCommandFields({ trigger: "a", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "r", type: "reply", text: "x" }], edges: [{ from: "t", to: "zz" }] } }).error, /Garis/);
const ok = customCommandFields({ trigger: "a {b}", steps: legacy }); assert.ok(!ok.error, ok.error); assert.equal(JSON.parse(ok.data.steps).nodes.length, 5);
console.log("ok");

// ── Template: loop & filter ──
import { render, toJid } from "./custom-command.js";
const data = { res: { data: [{ title: "A", done: true }, { title: "B", done: false }, { title: "C", done: true }] }, nama: "Alif", tags: ["x", "y"], harga: 15000 };
assert.equal(render("{{#each res.data}}\n{{@no}}. {{title}} {{done|yesno:✅,⏳}} ({{nama}})\n{{/each}}Total {{res.data|count}}", data), "1. A ✅ (Alif)\n2. B ⏳ (Alif)\n3. C ✅ (Alif)\nTotal 3");
assert.equal(render('{{#each res.data where="{{done}} == true" limit=1}}{{title}}{{/each}}', data), "A");
assert.equal(render("{{#each kosong}}x{{else}}Tidak ada{{/each}}", data), "Tidak ada");
assert.equal(render("{{#each tags}}[{{this}}]{{/each}} {{tags|join: - }} {{harga|rupiah}}", data), "[x][y] x - y Rp15.000");
assert.equal(render("{{#each res.data}}{{#each tags}}{{this}}{{/each}};{{/each}}", data), "xy;xy;xy;");
assert.equal(render("{{res.data.0.title}} {{x|url}}", { ...data, x: "a b" }), "A a%20b");
assert.equal(toJid("0812-3456-789"), "6281234567 89".replace(" ", "") + "@s.whatsapp.net");
assert.equal(toJid("120363@g.us"), "120363@g.us");
assert.throws(() => toJid("abc"));

// ── Hitungan ──
const n = { harga: "15000", qty: 3, x: 2, res: { data: { total: 7 } }, nama: "Alif" };
for (const [tpl, want] of [
  ["{{harga * qty + 1000}}", "46000"], ["{{harga x qty}}", "45000"], ["{{x x x}}", "4"], ["{{(1 + 2) * -x}}", "-6"],
  ["{{10 - 2 - 3}}", "5"], ["{{res.data.total % 4}}", "3"], ["{{0.1 + 0.2}}", "0.3"], ["{{kosong + 1}}", "1"], ["{{harga * 2 | rupiah}}", "Rp30.000"],
  ["{{nama lengkap}} {{1 +}}", "{{nama lengkap}} {{1 +}}"], // bukan hitungan: tidak diubah
]) assert.equal(render(tpl, n), want, tpl);
assert.throws(() => render("{{nama + 1}}", n), /bukan angka/);
assert.throws(() => render("{{1 / kosong}}", n), /dibagi 0/);
assert.equal(evalCond("{{qty * 2}} > 5", n), true);
const hdr = (headers) => customCommandFields({ trigger: "a", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "h", type: "http", url: "https://x.id", headers }], edges: [] } }).error;
assert.equal(hdr('{"a": "{{10 / n}}", "b": "{{#each l}}x{{/each}}"}'), undefined);
assert.match(hdr("ngawur"), /JSON/);

// ── Node code + webhook validation ──
const codeFlow = { nodes: [{ id: "t", type: "trigger" }, { id: "c", type: "code", code: "console.log('n', vars.n); return { dbl: vars.n * 2 }" }, { id: "r", type: "reply", text: "{{out.dbl}}" }], edges: [{ from: "t", to: "c" }, { from: "c", to: "r" }] };
const logs = []; out.length = 0;
await runFlow(codeFlow, { n: 4 }, { ...io, log: (l) => logs.push(...l) });
assert.deepEqual(out, ["8"]); assert.deepEqual(logs, ["n 4"]);
await assert.rejects(runFlow({ ...codeFlow, nodes: [codeFlow.nodes[0], { id: "c", type: "code", code: "return process.env" }] }, {}, io), /process/);
const hook = { kind: "webhook", trigger: "bayar", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "r", type: "reply", text: "hi" }], edges: [] } };
assert.match(customCommandFields(hook).error, /Kirim ke/);
assert.match(customCommandFields({ ...hook, kind: "chat", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "x", type: "respond" }], edges: [] } }).error, /webhook/);
assert.match(customCommandFields({ trigger: "a", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "s", type: "set", name: "nomor" }], edges: [] } }).error, /sistem/);
console.log("ok (template, code, webhook)");

// ── Jadwal (cron WIB) ──
import { parseCron, nextRuns } from "./cron.js";
const wib = (s) => new Date(`${s}+07:00`);
assert.equal(parseCron("0 7 * * 1-5").test(wib("2026-12-14T07:00")), true); // Senin
assert.equal(parseCron("0 7 * * 1-5").test(wib("2026-12-13T07:00")), false); // Minggu
assert.equal(parseCron("*/15 * * * *").test(wib("2026-12-14T10:45")), true);
assert.equal(parseCron("0 9 * * 7").test(wib("2026-12-20T09:00")), true); // 7 = Minggu
assert.equal(nextRuns("30 8 1 * *", 1, wib("2026-12-14T00:00"))[0].getTime(), wib("2027-01-01T08:30").getTime());
assert.throws(() => parseCron("61 * * * *"));
const sched = { kind: "schedule", trigger: "pagi", schedule: "0 7 * * *", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "r", type: "reply", text: "x", to: "0812345678" }], edges: [] } };
assert.equal(customCommandFields(sched).data.schedule, "0 7 * * *");
assert.match(customCommandFields({ ...sched, schedule: "tiap pagi" }).error, /5 kolom/);
console.log("ok (jadwal)");

// ── Panduan AI: semua contoh harus lolos impor, semua jenis node & trigger tertulis ──
import fs from "node:fs";
import { STEP_TYPES, KINDS } from "./custom-command.js";
const guide = fs.readFileSync(new URL("../../web/admin/workflow-ai.md", import.meta.url), "utf8");
const examples = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].flatMap((m) => JSON.parse(m[1]).commands);
assert.ok(examples.length);
for (const c of examples) assert.equal(customCommandFields(c).error, undefined, c.trigger);
for (const name of [...STEP_TYPES, ...KINDS]) assert.ok(guide.includes(`| \`${name}\` |`), name);
console.log("ok (panduan AI)");

// ── Node gambar: gambar (default) atau stiker ──
import sharp from "sharp";
import { imageContent } from "./safe-fetch.js";
const imgFlow = (extra) => ({ trigger: "a", steps: { nodes: [{ id: "t", type: "trigger" }, { id: "i", type: "image", url: "https://x.id/a.png", caption: "hai", ...extra }], edges: [{ from: "t", to: "i" }] } });
const imgs = [];
for (const extra of [{}, { op: "gambar" }, { op: "stiker" }]) await runFlow(JSON.parse(customCommandFields(imgFlow(extra)).data.steps), {}, { ...io, image: (...a) => imgs.push(a) });
assert.deepEqual(imgs, [["https://x.id/a.png", "hai", "", false], ["https://x.id/a.png", "hai", "", false], ["https://x.id/a.png", "", "", true]]);
assert.match(customCommandFields(imgFlow({ op: "video" })).error, /stiker/);
const png = "data:image/png;base64," + (await sharp({ create: { width: 40, height: 20, channels: 3, background: "red" } }).png().toBuffer()).toString("base64");
assert.deepEqual(await imageContent(png, "hai", false, ""), { image: { url: png }, caption: "hai" });
const meta = await sharp((await imageContent(png, "", true, "")).sticker).metadata();
assert.deepEqual([meta.format, meta.width, meta.height, meta.hasAlpha], ["webp", 512, 512, true]);
await assert.rejects(imageContent("data:video/mp4;base64,AAAAGGZ0eXBtcDQyAAAAAG1wNDJpc29t", "", true, ""));
await assert.rejects(imageContent("http://127.0.0.1:1/", "", true, "budi"), /internal/);
assert.deepEqual(await imageContent(Buffer.from("x"), "hai", false, "budi"), { image: Buffer.from("x"), caption: "hai" }); // foto chat
console.log("ok (stiker)");

// ── {{now}} ada di semua pemicu ──
import { prepareVars, webhookVars } from "./custom-command.js";
assert.ok(prepareVars({ trigger: "a", params: "" }, "", {}).vars.now.unix);
assert.ok(webhookVars({ headers: {}, method: "GET" }, "a").now.unix);

// ── Tag orang ──
import { textContent } from "./custom-command.js";
assert.deepEqual(textContent("PIC: @6281234567890 & @6289876543210, a@6281234567890 @Poppy @123").mentions, ["6281234567890@s.whatsapp.net", "6289876543210@s.whatsapp.net"]);
console.log("ok (tag)");
