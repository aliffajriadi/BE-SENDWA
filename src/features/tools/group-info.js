/** "!grub" / "!grup": satu-satunya command selain !custom yang direspon di grup (lihat handler.js). */
export const isGroupInfo = (text) => /^!gru[bp]$/i.test(text.trim());

const yesNo = (v) => (v ? "Ya" : "Tidak");

export const groupInfoText = (g) => {
  const admins = g.participants.filter((p) => p.admin).length;
  const owner = [g.ownerPn, g.owner].find((jid) => jid?.endsWith("@s.whatsapp.net")); // bisa cuma LID, bukan nomor
  const created = g.creation
    ? new Date(g.creation * 1000).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "long", year: "numeric" })
    : "-";
  return `*👥 INFO GRUP*

*Nama*: ${g.subject}
*ID*: ${g.id}
*Total member*: ${g.participants.length}
*Admin*: ${admins}
*Member biasa*: ${g.participants.length - admins}
*Pembuat*: ${owner ? owner.split("@")[0] : "-"}
*Dibuat*: ${created}

*Hanya admin yang bisa kirim pesan*: ${yesNo(g.announce)}
*Hanya admin yang bisa edit info*: ${yesNo(g.restrict)}
*Masuk perlu persetujuan admin*: ${yesNo(g.joinApprovalMode)}

*Deskripsi*:
${g.desc?.trim() || "-"}`;
};

export const groupInfo = async (ctx) => {
  if (!ctx.jid.endsWith("@g.us")) return ctx.reply("Command ini hanya bisa dipakai di dalam grup");
  await ctx.reply(groupInfoText(await ctx.sock.groupMetadata(ctx.jid)));
};
