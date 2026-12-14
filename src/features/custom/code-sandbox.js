/**
 * Node "Code": jalankan JavaScript buatan admin di QuickJS (WebAssembly), bukan di Node.
 * Tidak ada akses ke process, file, jaringan, require, atau .env — hanya JS murni.
 * Mesin baru dimuat saat node Code pertama kali dipakai.
 */
const TIME_LIMIT_MS = 1000;
const MEMORY_LIMIT = 32 * 1024 * 1024;
const MAX_OUTPUT = 100 * 1024;

let quickjs; // Promise modul QuickJS (lazy)
const load = () =>
  (quickjs ??= import("quickjs-emscripten").then(async (m) => ({
    QuickJS: await m.getQuickJS(),
    deadline: m.shouldInterruptAfterDeadline,
  })));

/**
 * @param {string} code   isi fungsi; pakai `vars` dan `return`
 * @param {object} vars   variabel flow (disalin lewat JSON)
 * @returns {Promise<{ result: any, logs: string[] }>}
 */
export const runCode = async (code, vars) => {
  const { QuickJS, deadline } = await load();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT);
  runtime.setMaxStackSize(1024 * 1024);
  runtime.setInterruptHandler(deadline(Date.now() + TIME_LIMIT_MS));
  const vm = runtime.newContext();
  try {
    // Baris 1 = pembungkus, kode user mulai baris 2 (nomor baris error dikurangi 1)
    const src =
      `"use strict";const __logs=[];const __s=(x)=>typeof x==="string"?x:JSON.stringify(x);` +
      `const console={log:(...a)=>{if(__logs.length<100)__logs.push(a.map(__s).join(" "))}};console.error=console.warn=console.info=console.log;` +
      `const __r=(function(vars){\n${code}\n})(JSON.parse(${JSON.stringify(JSON.stringify(vars ?? {}))}));` +
      `JSON.stringify({r:__r===undefined?null:__r,logs:__logs})`;
    const res = vm.evalCode(src, "code.js");
    if (res.error) {
      const err = vm.dump(res.error);
      res.error.dispose();
      const line = String(err?.stack ?? "").match(/code\.js:(\d+)/)?.[1];
      const msg = err?.message ?? String(err);
      if (/interrupted/i.test(msg)) throw new Error(`Code: melebihi batas waktu ${TIME_LIMIT_MS / 1000} detik (ada loop tak berujung?)`);
      throw new Error(`Code${line > 1 ? ` baris ${line - 1}` : ""}: ${err?.name ? `${err.name}: ` : ""}${msg}`);
    }
    const out = vm.getString(res.value);
    res.value.dispose();
    if (out.length > MAX_OUTPUT) throw new Error("Code: hasil return terlalu besar (maks 100 KB)");
    const { r, logs } = JSON.parse(out);
    return { result: r, logs };
  } finally {
    vm.dispose();
    runtime.dispose();
  }
};
