import {
  PREFIX,
  findCustomCommand,
  listCustomTriggers,
  runCustomCommand,
} from "../../features/custom/custom-command.js";
import { paid } from "./helpers.js";

const listText = (list) =>
  list.length
    ? `*Custom command*\n\n${list.map((c) => `• ${PREFIX} ${c.trigger}${c.description ? ` — ${c.description}` : ""}`).join("\n")}`
    : "Belum ada custom command";

export default [
  {
    // "!custom <trigger> <argumen>": command yang dibuat dari dashboard admin
    name: "custom",
    match: PREFIX,
    error: "Custom command gagal",
    run: async (ctx) => {
      const [trigger, ...rest] = ctx.args.split(/\s+/);
      if (!trigger) return ctx.reply(listText(await listCustomTriggers()));

      const cmd = await findCustomCommand(trigger.toLowerCase());
      if (!cmd) return ctx.reply(`Command *${trigger}* tidak ditemukan. Ketik *${PREFIX}* untuk lihat daftar.`);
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
