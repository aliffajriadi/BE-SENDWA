import prisma from "../../config/db.js";
import { runFlow, toGraph } from "./custom-command.js";
import { parseCron, nowVars } from "./cron.js";
import { sendIo } from "./webhook.js";

const running = new Set(); // id command yang flow-nya belum selesai (jangan jalan dobel)

/**
 * Cek command jadwal tiap awal menit. Hanya kolom id & schedule yang diambil;
 * isi flow baru dibaca saat jadwalnya cocok. Jadwal yang terlewat (bot mati) tidak disusul.
 */
export const startScheduler = ({ getSock, getStatus }) => {
  const tick = async () => {
    const now = new Date();
    try {
      const list = await prisma.customCommand.findMany({ where: { kind: "schedule", active: true }, select: { id: true, schedule: true } });
      const due = list.filter((c) => {
        try {
          return parseCron(c.schedule).test(now);
        } catch {
          return false; // ekspresi rusak sudah ditolak saat simpan; jaga-jaga saja
        }
      });
      for (const { id } of due) {
        if (running.has(id)) continue;
        const cmd = await prisma.customCommand.findUnique({ where: { id } });
        if (!cmd) continue; // baru saja dihapus
        if (getStatus(cmd.account_id).state !== "open") {
          console.log(`Jadwal ${cmd.trigger} dilewati: bot offline`);
          continue;
        }
        running.add(id);
        runFlow(toGraph(JSON.parse(cmd.steps)), { trigger: cmd.trigger, now: nowVars(now) }, sendIo(getSock, cmd.account_id))
          .catch((error) => console.error(`Jadwal ${cmd.trigger} gagal:`, error.message))
          .finally(() => running.delete(id));
      }
    } catch (error) {
      console.error("Scheduler error:", error.message);
    }
  };
  // Selaras ke awal menit (+1 detik) supaya tidak bergeser
  const loop = () => setTimeout(() => (tick(), loop()), 61000 - (Date.now() % 60000));
  loop();
};
