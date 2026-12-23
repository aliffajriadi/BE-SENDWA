import net from "node:net";
import prisma from "./config/db.js";
import { env } from "./config/env.js";
import { createApp } from "./api/server.js";
import { startBot, stopBot, hasAuth, getSock, getStatus } from "./bot/socket.js";
import { handleMessage } from "./bot/handler.js";
import { startScheduler } from "./features/custom/scheduler.js";

// Jangan sampai bot mati hanya karena satu promise lupa di-catch
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});

// Default Node cuma menunggu 250 ms per alamat IP (IPv4/IPv6). Di jaringan lambat
// koneksi ke WhatsApp jadi ETIMEDOUT terus, jadi beri waktu lebih lama.
net.setDefaultAutoSelectFamilyAttemptTimeout(5000);

global.WebSocket ??= (await import("ws")).default;

await startBot(handleMessage);

// Sambungkan lagi WhatsApp user panel yang sudah pernah scan QR
const connectAccount = (id) => startBot(handleMessage, id);
for (const { id } of await prisma.account.findMany({ where: { active: true }, select: { id: true } })) {
  if (hasAuth(id)) connectAccount(id);
}

const app = createApp({ getSock, getStatus, connectAccount, stopBot, hasAuth });
startScheduler({ getSock, getStatus });
app.listen(env.PORT, "0.0.0.0", () => {
  console.log(`Server running on 0.0.0.0:${env.PORT}`);
});
