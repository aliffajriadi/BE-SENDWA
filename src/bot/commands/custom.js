import {
  PREFIX,
  LEGACY_PREFIX,
  findCustomCommand,
  listCustomTriggers,
  runCustomCommand,
} from "../../features/custom/custom-command.js";
import { paid } from "./helpers.js";

const listText = (list) =>
  list.length
    ? `*Custom command*\n\n${list.map((c) => `• ${PREFIX}${c.trigger}${c.description ? ` — ${c.description}` : ""}`).join("\n")}`
    : "Belum ada custom command";

export default [
  {
    // "!<trigger> <argumen>" atau cara lama "!custom <trigger> <argumen>": command yang dibuat dari dashboard admin.
    // Ditaruh paling akhir, jadi command bawaan "!..." (misal !grub) menang.
    name: "custom",
    match: PREFIX,
    error: "Custom command gagal",
    run: async (ctx) => {
      const legacy = /^custom(\s|$)/i.test(ctx.args);
      const [trigger, ...rest] = (legacy ? ctx.args.slice(6).trim() : ctx.args).split(/\s+/);
      if (!trigger) return legacy && ctx.reply(listText(await listCustomTriggers(ctx.account)));

      const cmd = await findCustomCommand(trigger.toLowerCase(), ctx.account);
      // "!xxx" yang bukan command tidak dibalas (bisa saja cuma pesan biasa di grup)
      if (!cmd) return legacy && ctx.reply(`Command *${trigger}* tidak ditemukan. Ketik *${LEGACY_PREFIX}* untuk lihat daftar.`);
      if (cmd.owner_only && !ctx.isOwner) return ctx.reply("Command ini khusus owner");

      ctx.args = rest.join(" ");
      if (cmd.cost > 0) {
        // Token dipotong kalau flow selesai tanpa error
        return paid(cmd.cost, (c, user) => runCustomCommand(c, cmd, user), { charge: "always" })(ctx);
      }
      return runCustomCommand(ctx, cmd, await ctx.getProfile());
    },
  },
];
