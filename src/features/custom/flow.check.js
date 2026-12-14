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
