/**
 * Node "Tunggu balasan": flow berhenti sampai orang yang sama menjawab di chat yang sama.
 * shortcut: disimpan di memori, jadi pertanyaan yang belum dijawab hilang saat bot restart; pindah ke database kalau itu mulai mengganggu.
 */
const waiters = new Map(); // account|chat|pengirim → resolve
const keyOf = (account, { key }) => `${account}|${key.remoteJid}|${key.participant ?? ""}`;

/** Hasil: { text, sock, msg } kalau dijawab, atau { stopped: "batal" | "habis" | "ganti" }. */
export const waitAnswer = (account, msg, ms) => {
  const key = keyOf(account, msg);
  waiters.get(key)?.({ stopped: "ganti" });
  return new Promise((resolve) => {
    const timer = setTimeout(() => done({ stopped: "habis" }), ms);
    const done = (result) => {
      clearTimeout(timer);
      if (waiters.get(key) === done) waiters.delete(key);
      resolve(result);
    };
    waiters.set(key, done);
  });
};

export const cancelAnswer = (account, msg) => waiters.get(keyOf(account, msg))?.({ stopped: "ganti" });

/** true kalau pesan ini jawaban yang sedang ditunggu. Command baru ("!...") membatalkan pertanyaan lalu diproses seperti biasa. */
export const takeAnswer = (account, sock, msg, text) => {
  const done = waiters.get(keyOf(account, msg));
  const answer = text.trim();
  if (!done || !answer) return false;
  if (answer.startsWith("!")) {
    done({ stopped: "ganti" });
    return false;
  }
  done(answer.toLowerCase() === "batal" ? { stopped: "batal" } : { text: answer, sock, msg });
  return true;
};
