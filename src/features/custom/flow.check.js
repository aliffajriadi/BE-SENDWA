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
