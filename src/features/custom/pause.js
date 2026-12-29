const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REFRESH_MS = 8000; // status "mengetik" hilang sendiri di WhatsApp, jadi dikirim ulang

/** Jeda, dengan status "sedang mengetik…" di chat `jid` (kosong = jeda saja). Status yang gagal terkirim tidak menghentikan flow. */
export const pause = async (getSock, jid, seconds) => {
  const presence = async (type) => {
    try {
      if (jid) await getSock()?.sendPresenceUpdate(type, jid);
    } catch (e) {
      console.error("Status mengetik gagal:", e.message);
    }
  };
  for (let left = seconds * 1000; left > 0; left -= REFRESH_MS) {
    await presence("composing");
    await sleep(Math.min(left, REFRESH_MS));
  }
  await presence("paused");
};
