/**
 * Cron 5 kolom (menit jam tanggal bulan hari), selalu dibaca dalam WIB (UTC+7, tanpa DST).
 * Mendukung: *  5  1,15  1-5  * /10 (tanpa spasi)  1-30/5. Hari: 0 atau 7 = Minggu.
 */
const FIELDS = [
  ["menit", 0, 59],
  ["jam", 0, 23],
  ["tanggal", 1, 31],
  ["bulan", 1, 12],
  ["hari", 0, 7],
];
const WIB_OFFSET = 7 * 60 * 60 * 1000;
const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

const parseField = (src, [name, min, max]) => {
  const set = new Set();
  for (const part of src.split(",")) {
    const m = part.match(/^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/);
    if (!m) throw new Error(`Kolom ${name} tidak valid: "${part}"`);
    const [from, to] = m[1] === "*" ? [min, max] : [Number(m[2]), m[3] !== undefined ? Number(m[3]) : m[4] ? max : Number(m[2])];
    const step = m[4] ? Number(m[4]) : 1;
    if (from < min || to > max || from > to || step < 1) throw new Error(`Kolom ${name} di luar batas ${min}-${max}: "${part}"`);
    for (let v = from; v <= to; v += step) set.add(name === "hari" && v === 7 ? 0 : v);
  }
  return set;
};

/** @returns {{ test(date: Date): boolean }} — throw kalau ekspresi salah */
export const parseCron = (expr) => {
  const parts = String(expr ?? "").trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("Jadwal harus 5 kolom: menit jam tanggal bulan hari");
  const [min, hour, dom, mon, dow] = parts.map((p, i) => parseField(p, FIELDS[i]));
  const anyDom = parts[2] === "*";
  const anyDow = parts[4] === "*";
  return {
    test(date) {
      const d = new Date(date.getTime() + WIB_OFFSET); // baca komponen UTC = waktu WIB
      if (!min.has(d.getUTCMinutes()) || !hour.has(d.getUTCHours()) || !mon.has(d.getUTCMonth() + 1)) return false;
      // Aturan cron standar: kalau tanggal & hari sama-sama dibatasi, cukup salah satu yang cocok
      const okDom = dom.has(d.getUTCDate());
      const okDow = dow.has(d.getUTCDay());
      return anyDom || anyDow ? okDom && okDow : okDom || okDow;
    },
  };
};

/** N waktu jalan berikutnya (Date), dicari maksimal 1 tahun ke depan. */
export const nextRuns = (expr, count = 3, from = new Date()) => {
  const cron = parseCron(expr);
  const out = [];
  const t = new Date(Math.floor(from.getTime() / 60000) * 60000 + 60000);
  for (let i = 0; i < 366 * 24 * 60 && out.length < count; i++, t.setTime(t.getTime() + 60000)) {
    if (cron.test(t)) out.push(new Date(t));
  }
  return out;
};

/** Variabel waktu untuk flow: {{now.jam}}, {{now.tanggal}}, {{now.hari}}, ... (WIB) */
export const nowVars = (date = new Date()) => {
  const d = new Date(date.getTime() + WIB_OFFSET);
  const pad = (n) => String(n).padStart(2, "0");
  return {
    iso: date.toISOString(),
    unix: Math.floor(date.getTime() / 1000), // detik, untuk filter waktu: waktu >= {{now.unix - 3600}}
    tanggal: `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`,
    jam: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
    hari: HARI[d.getUTCDay()],
    tahun: d.getUTCFullYear(),
    bulan: d.getUTCMonth() + 1,
    tgl: d.getUTCDate(),
  };
};
