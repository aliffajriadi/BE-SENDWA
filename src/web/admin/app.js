"use strict";

/* ═══════════════ Helpers ═══════════════ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Escape teks sebelum dimasukkan ke innerHTML (nama user diisi bebas dari WhatsApp). */
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const rupiah = (n) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n || 0);
const num = (n) => new Intl.NumberFormat("id-ID").format(n || 0);
const dateFmt = (d) =>
  d ? new Date(d).toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-";

const relTime = (d) => {
  const s = Math.round((Date.now() - new Date(d)) / 1000);
  if (s < 60) return "baru saja";
  if (s < 3600) return `${Math.floor(s / 60)} menit lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  return `${Math.floor(s / 86400)} hari lalu`;
};

const AVATAR_COLORS = ["#10b981", "#3b82f6", "#8b5cf6", "#f59e0b", "#ef4444", "#06b6d4", "#ec4899", "#14b8a6"];
const avatar = (name) => {
  const s = String(name || "?");
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const initials = s.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
  return `<span class="avatar" style="background:${AVATAR_COLORS[h % AVATAR_COLORS.length]}">${esc(initials)}</span>`;
};

const storage = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

/* ═══════════════ Toast ═══════════════ */
const toast = (message, type = "success") => {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  $("#toasts").append(el);
  setTimeout(() => {
    el.classList.add("hide");
    setTimeout(() => el.remove(), 250);
  }, 3000);
};

/* ═══════════════ API ═══════════════ */
const KEY_STORAGE = "sendwa_admin_key";
let adminKey = storage.get(KEY_STORAGE); // API key master (admin) atau token sesi user panel
let isAdmin = true;

const api = async (path, { method = "GET", body } = {}) => {
  const res = await fetch(`/api/admin${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-api-key": adminKey || "" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 || res.status === 403) {
    logout();
    throw new Error("Sesi berakhir, silakan login lagi");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Request gagal (${res.status})`);
  return data;
};

/* ═══════════════ State ═══════════════ */
const state = {
  view: "overview",
  users: [],
  keys: [],
  payments: [],
  verifications: [],
  projects: [],
  accounts: [],
  custom: [],
  stats: null,
  payStatus: "",
  verStatus: "",
  verProject: "",
  sort: { users: { key: "token", dir: "desc" }, apikeys: { key: "createdAt", dir: "desc" } },
};

const VIEWS = {
  overview: { title: "Ringkasan", subtitle: "Gambaran umum bot dan pengguna" },
  users: { title: "Users", subtitle: "Kelola pengguna bot, token, dan saldo" },
  accounts: { title: "User Panel", subtitle: "Akun yang bisa login ke panel dan memasang WhatsApp sendiri" },
  home: { title: "Ringkasan", subtitle: "Kondisi bot, command, dan data kamu", tenant: true },
  wa: { title: "WhatsApp", subtitle: "Hubungkan nomor WhatsApp yang menjalankan command kamu", tenant: true },
  apikeys: { title: "API Keys", subtitle: "Key untuk klien bisnis endpoint /api/kirim-pesan" },
  payments: { title: "Pembayaran", subtitle: "Riwayat transaksi QRIS (100 terakhir)" },
  projects: { title: "Projects", subtitle: "Aplikasi client yang memakai verifikasi WhatsApp" },
  docs: { title: "Dokumentasi API", subtitle: "Endpoint untuk kirim pesan WhatsApp dari website atau aplikasi lain" },
  ccedit: { title: "Command baru", subtitle: "Atur format, flow, lalu coba langsung sebelum disimpan", nav: "custom" },
  custom: { title: "Custom Command", subtitle: "Dipanggil dengan !<command> (atau !custom <command>): balas teks, hit API, kirim gambar, tanpa ubah kode" },
  tables: { title: "Tabel", subtitle: "Data yang dipakai node Database di custom command" },
  verifications: { title: "Verifikasi WA", subtitle: "User mengirim @… VERF-XXXXXX ke bot, lalu webhook dikirim ke project (100 terakhir)" },
};

/* ═══════════════ Auth ═══════════════ */
function showLogin() {
  $("#app").hidden = true;
  $("#login").hidden = false;
  $("#loginUser").focus();
}

function logout() {
  adminKey = null;
  storage.del(KEY_STORAGE);
  clearInterval(statusTimer);
  clearTimeout(waTimer);
  showLogin();
}

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#loginBtn");
  const err = $("#loginError");
  const username = $("#loginUser").value.trim();
  const key = username ? $("#loginKey").value : $("#loginKey").value.trim();
  btn.disabled = true;
  err.hidden = true;
  try {
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, key }),
    });
    const data = await res.json().catch(() => ({}));
    if (!data.success) throw new Error(data.message || "Login gagal");
    adminKey = data.token ?? key;
    storage.set(KEY_STORAGE, adminKey);
    $("#loginKey").value = "";
    await startApp();
  } catch (error) {
    err.textContent = error.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
  }
});

$("#logoutBtn").addEventListener("click", logout);

/* ═══════════════ Theme ═══════════════ */
const isDark = () =>
  document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;

const syncThemeIcon = () => {
  $("#themeBtn use").setAttribute("href", isDark() ? "#i-sun" : "#i-moon");
};
$("#themeBtn").addEventListener("click", () => {
  const next = isDark() ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  storage.set("sendwa_theme", next);
  syncThemeIcon();
});
syncThemeIcon();

/* ═══════════════ Navigation ═══════════════ */
$$(".nav-item").forEach((b) => (b.title = b.textContent)); // di editor sidebar tinggal ikon
function setView(view) {
  const allowed = (v) => VIEWS[v] && (isAdmin ? !VIEWS[v].tenant : ["home", "wa", "custom", "ccedit", "tables", "docs"].includes(v));
  if (!allowed(view)) view = isAdmin ? "overview" : "home";
  if (view === "ccedit" && !ccOpen) view = "custom"; // editor butuh command yang dipilih
  if (state.view === "ccedit" && view !== "ccedit" && dirty && !confirm("Perubahan flow belum disimpan. Tetap keluar?")) return;
  if (view !== "ccedit") ccOpen = false;
  document.body.classList.toggle("is-editor", view === "ccedit");
  state.view = view;
  $$(".view").forEach((v) => (v.hidden = v.dataset.view !== view));
  $$(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.view === (VIEWS[view].nav || view)));
  $("#viewTitle").textContent = VIEWS[view].title;
  $("#viewSubtitle").textContent = VIEWS[view].subtitle;
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  if (view === "tables") loadTables();
  if (view === "wa") loadWa();
  if (view === "home") loadHome();
  if (view === "docs" && !isAdmin) loadApiKey();
}

$("#nav").addEventListener("click", (e) => {
  const btn = e.target.closest(".nav-item");
  if (btn) setView(btn.dataset.view);
});
$$("[data-goto]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.goto)));

/* ═══════════════ Load data ═══════════════ */
async function loadAll({ silent = false } = {}) {
  const btn = $("#refreshBtn");
  btn.classList.add("spin");
  const adminApi = (path) => (isAdmin ? api(path) : []);
  try {
    const [stats, users, keys, payments, verifications, projects, accounts, custom] = await Promise.all([
      adminApi("/stats"),
      adminApi("/users"),
      adminApi("/apikeys"),
      adminApi("/payments?limit=100"),
      adminApi("/verifications?limit=100"),
      adminApi("/projects"),
      adminApi("/accounts"),
      api("/custom-commands"),
    ]);
    Object.assign(state, { stats, users, keys, payments, verifications, projects, accounts, custom });
    renderAll();
    if (!silent) toast("Data diperbarui");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    btn.classList.remove("spin");
  }
}

const WA_LABELS = { open: "Terhubung", connecting: "Menghubungkan…", qr: "Menunggu scan QR", close: "Terputus", off: "Belum terhubung" };
const waBadge = (a) =>
  a.wa.state === "open" ? `<span class="badge badge-green">${esc(a.wa.number)}</span>` : `<span class="badge badge-gray">${WA_LABELS[a.wa.state]}</span>`;

async function loadStatus() {
  try {
    const { bot } = await api("/status");
    $("#botStatus").dataset.state = bot.state;
    $("#botStatusText").textContent = WA_LABELS[bot.state] || bot.state;
  } catch {
    $("#botStatus").dataset.state = "close";
    $("#botStatusText").textContent = "Tidak diketahui";
  }
}

$("#refreshBtn").addEventListener("click", () => {
  loadAll();
  loadStatus();
  if (state.view === "tables") loadTables();
  if (state.view === "wa") loadWa();
  if (state.view === "home") loadHome();
});

function renderAll() {
  renderStats();
  renderUsers();
  renderKeys();
  renderPayments();
  renderProjects();
  renderVerifications();
  renderAccounts();
  renderCustom();
}

/* ═══════════════ Overview ═══════════════ */
function renderStats() {
  const s = state.stats || {};
  const set = (k, v) => ($(`[data-stat="${k}"]`).textContent = v);
  set("users", num(s.users));
  set("totalToken", num(s.totalToken));
  set("totalSaldo", rupiah(s.totalSaldo));
  set("revenue", rupiah(s.revenue));
  set("paymentsSuccess", `${num(s.paymentsSuccess)} transaksi sukses`);

  const top = [...state.users].sort((a, b) => b.token - a.token).slice(0, 5);
  $("#topUsers").innerHTML = top.length
    ? top
        .map(
          (u, i) => `<li>
            <span class="pos">${i + 1}</span>${avatar(u.name)}
            <div class="grow"><div class="name">${esc(u.name)}</div><div class="sub">${esc(u.nomor)}</div></div>
            <span class="token-pill">${num(u.token)} token</span>
          </li>`,
        )
        .join("")
    : `<li class="list-empty">Belum ada user</li>`;

  const recent = state.payments.slice(0, 5);
  $("#recentPayments").innerHTML = recent.length
    ? recent
        .map(
          (p) => `<li>
            ${avatar(p.user?.name || p.user_id)}
            <div class="grow"><div class="name">${esc(p.user?.name || p.user_id)}</div>
            <div class="sub">${esc(p.product_quantity)} ${esc(p.product_buy)} · ${relTime(p.createdAt)}</div></div>
            <div style="text-align:right"><div class="token-pill">${rupiah(p.total_payment)}</div>${statusBadge(p.status)}</div>
          </li>`,
        )
        .join("")
    : `<li class="list-empty">Belum ada pembayaran</li>`;

  const online = state.accounts.filter((a) => a.wa.state === "open").length;
  $("#ovAccountsTitle").textContent = `User panel · ${num(online)} dari ${num(state.accounts.length)} WhatsApp terhubung`;
  $("#ovAccounts").innerHTML =
    state.accounts
      .slice(0, 5)
      .map((a) => `<li>${avatar(a.username)}<div class="grow"><div class="name">${esc(a.username)}</div><div class="sub">Dibuat ${relTime(a.createdAt)}</div></div>${waBadge(a)}</li>`)
      .join("") || `<li class="list-empty">Belum ada user panel</li>`;
}

/* ═══════════════ Ringkasan user panel ═══════════════ */
async function loadHome() {
  let wa, tableList, key, custom;
  try {
    [wa, tableList, { api_key: key }, custom] = await Promise.all([api("/wa"), api("/custom-db"), api("/api-key"), api("/custom-commands")]);
  } catch (error) {
    return toast(error.message, "error");
  }
  const online = wa.state === "open";
  const set = (k, v) => ($(`[data-home="${k}"]`).textContent = v);
  set("wa", WA_LABELS[wa.state]);
  set("waSub", online ? wa.number : "Command belum jalan");
  set("cmd", num(custom.filter((c) => c.active).length));
  set("cmdSub", `dari ${num(custom.length)} command`);
  set("rows", num(tableList.reduce((n, t) => n + t.count, 0)));
  set("rowsSub", `baris di ${num(tableList.length)} tabel`);
  set("key", key ? "Siap" : "Belum dibuat");
  set("keySub", key ? "API key sudah ada" : "Opsional");

  $("#homeSteps").innerHTML = [
    [online, "Hubungkan WhatsApp", "Scan QR dari HP kamu", "wa"],
    [custom.length > 0, "Buat command pertama", "Balasan otomatis tanpa coding", "custom"],
    [Boolean(key), "Buat API key (opsional)", "Kirim pesan dari website atau aplikasi", "docs"],
  ]
    .map(
      ([done, title, sub, view]) => `<li><div class="grow"><div class="name">${title}</div><div class="sub">${sub}</div></div>
        ${done ? '<span class="badge badge-green">Selesai</span>' : `<button class="btn btn-ghost btn-sm" data-step="${view}" aria-label="Buka: ${title}">Buka</button>`}</li>`,
    )
    .join("");
  $("#homeCommands").innerHTML =
    [...custom]
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
      .slice(0, 5)
      .map(
        (c) => `<li><div class="grow"><div class="name">${KIND_ICON[c.kind] ? `${KIND_ICON[c.kind]} ` : "!"}${esc(c.trigger)}</div><div class="sub">${kindLabel(c.kind)} · ${relTime(c.updatedAt)}</div></div>
          ${c.active ? '<span class="badge badge-green">Aktif</span>' : '<span class="badge badge-gray">Nonaktif</span>'}</li>`,
      )
      .join("") || `<li class="list-empty">Belum ada command</li>`;
}
$("#homeSteps").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-step]");
  if (btn) setView(btn.dataset.step);
});

/* ═══════════════ Sorting ═══════════════ */
const sortBy = (list, { key, dir }) => {
  const m = dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const x = a[key], y = b[key];
    if (typeof x === "number" && typeof y === "number") return (x - y) * m;
    return String(x ?? "").localeCompare(String(y ?? ""), "id", { numeric: true }) * m;
  });
};

function bindSort(section, render) {
  $$(`[data-view="${section}"] th[data-sort]`).forEach((th) => {
    th.addEventListener("click", () => {
      const cur = state.sort[section];
      const key = th.dataset.sort;
      state.sort[section] = { key, dir: cur.key === key && cur.dir === "desc" ? "asc" : "desc" };
      render();
    });
  });
}

const paintSortHeaders = (section) => {
  const { key, dir } = state.sort[section];
  $$(`[data-view="${section}"] th[data-sort]`).forEach((th) => {
    if (th.dataset.sort === key) th.dataset.dir = dir;
    else delete th.dataset.dir;
  });
};

/* ═══════════════ Users ═══════════════ */
function renderUsers() {
  const q = $("#userSearch").value.trim().toLowerCase();
  const list = sortBy(
    state.users.filter((u) => !q || u.name.toLowerCase().includes(q) || u.nomor.includes(q)),
    state.sort.users,
  );
  paintSortHeaders("users");

  $("#usersBody").innerHTML = list
    .map(
      (u) => `<tr>
        <td class="cell-main"><div class="cell-user">${avatar(u.name)}<span>${esc(u.name)}</span></div></td>
        <td class="mono" data-label="Nomor">${esc(u.nomor)}</td>
        <td class="num" data-label="Token"><span class="token-pill ${u.token <= 0 ? "zero" : ""}">${num(u.token)}</span></td>
        <td class="num" data-label="Saldo">${rupiah(u.saldo)}</td>
        <td data-label="Free event">${u.free_event ? '<span class="badge badge-green">Tersedia</span>' : '<span class="badge badge-gray">Sudah claim</span>'}</td>
        <td class="cell-actions-td"><div class="cell-actions">
          <button class="icon-btn" data-edit-user="${esc(u.nomor)}" title="Edit" aria-label="Edit"><svg><use href="#i-edit"/></svg></button>
          <button class="icon-btn danger" data-del-user="${esc(u.nomor)}" title="Hapus" aria-label="Hapus"><svg><use href="#i-trash"/></svg></button>
        </div></td>
      </tr>`,
    )
    .join("");
  $("#usersEmpty").hidden = list.length > 0;
  $("#usersCount").textContent = `Menampilkan ${num(list.length)} dari ${num(state.users.length)} user`;
}

$("#userSearch").addEventListener("input", renderUsers);
bindSort("users", renderUsers);

$("#usersBody").addEventListener("click", async (e) => {
  const edit = e.target.closest("[data-edit-user]");
  const del = e.target.closest("[data-del-user]");
  if (edit) openUserModal(state.users.find((u) => u.nomor === edit.dataset.editUser));
  if (del) {
    const u = state.users.find((x) => x.nomor === del.dataset.delUser);
    if (await confirmDialog("Hapus user?", `${u.name} (${u.nomor}) beserta riwayat pembayarannya akan dihapus permanen.`)) {
      try {
        await api(`/users/${encodeURIComponent(u.nomor)}`, { method: "DELETE" });
        toast("User dihapus");
        loadAll({ silent: true });
      } catch (error) {
        toast(error.message, "error");
      }
    }
  }
});

function openUserModal(u) {
  const editing = !!u;
  $("#userModalTitle").textContent = editing ? "Edit User" : "Tambah User";
  $("#fNomor").value = u?.nomor ?? "";
  $("#fNomor").readOnly = editing;
  $("#fName").value = u?.name ?? "";
  $("#fToken").value = u?.token ?? 10;
  $("#fSaldo").value = u?.saldo ?? 0;
  $("#fFree").checked = u?.free_event ?? true;
  $("#userModal").showModal();
  (editing ? $("#fName") : $("#fNomor")).focus();
}
$("#addUserBtn").addEventListener("click", () => openUserModal());

$("#userForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("/users", {
      method: "POST",
      body: {
        nomor: $("#fNomor").value.trim(),
        name: $("#fName").value.trim(),
        token: Number($("#fToken").value),
        saldo: Number($("#fSaldo").value),
        free_event: $("#fFree").checked,
      },
    });
    $("#userModal").close();
    toast("User disimpan");
    loadAll({ silent: true });
  } catch (error) {
    toast(error.message, "error");
  }
});

/* ═══════════════ User panel (admin) ═══════════════ */
let editingAccount = null;

function renderAccounts() {
  $("#accountsBody").innerHTML = state.accounts
    .map(
      (a) => `<tr>
        <td class="cell-main"><div class="cell-user">${avatar(a.username)}<span>${esc(a.username)}</span></div></td>
        <td data-label="WhatsApp">${waBadge(a)}</td>
        <td data-label="Akun">${a.active ? '<span class="badge badge-green">Aktif</span>' : '<span class="badge badge-gray">Nonaktif</span>'}</td>
        <td class="muted" data-label="Dibuat">${dateFmt(a.createdAt)}</td>
        <td class="cell-actions-td"><div class="cell-actions">
          <button class="icon-btn" data-edit-account="${esc(a.id)}" title="Edit" aria-label="Edit"><svg><use href="#i-edit"/></svg></button>
          <button class="icon-btn danger" data-del-account="${esc(a.id)}" title="Hapus" aria-label="Hapus"><svg><use href="#i-trash"/></svg></button>
        </div></td>
      </tr>`,
    )
    .join("");
  $("#accountsEmpty").hidden = state.accounts.length > 0;
}

function openAccountModal(a) {
  editingAccount = a ?? null;
  $("#accountModalTitle").textContent = a ? "Edit User" : "Buat User";
  $("#aUser").value = a?.username ?? "";
  $("#aUser").readOnly = !!a;
  $("#aPass").value = "";
  $("#aPass").required = !a;
  $("#aPassHint").textContent = a ? "(kosongkan kalau tidak diganti)" : "(minimal 8 karakter)";
  $("#aActive").checked = a?.active ?? true;
  $("#aActive").closest("label").hidden = !a;
  $("#accountModal").showModal();
  (a ? $("#aPass") : $("#aUser")).focus();
}
$("#addAccountBtn").addEventListener("click", () => openAccountModal());

$("#accountsBody").addEventListener("click", async (e) => {
  const edit = e.target.closest("[data-edit-account]");
  const del = e.target.closest("[data-del-account]");
  if (edit) openAccountModal(state.accounts.find((a) => a.id === edit.dataset.editAccount));
  if (del) {
    const a = state.accounts.find((x) => x.id === del.dataset.delAccount);
    if (!(await confirmDialog("Hapus user panel?", `WhatsApp ${a.username} diputus, semua command dan tabelnya dihapus permanen.`))) return;
    try {
      await api(`/accounts/${encodeURIComponent(a.id)}`, { method: "DELETE" });
      toast("User dihapus");
      loadAll({ silent: true });
    } catch (error) {
      toast(error.message, "error");
    }
  }
});

$("#accountForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const password = $("#aPass").value;
  try {
    if (editingAccount) await api(`/accounts/${encodeURIComponent(editingAccount.id)}`, { method: "PUT", body: { password, active: $("#aActive").checked } });
    else await api("/accounts", { method: "POST", body: { username: $("#aUser").value, password } });
    $("#accountModal").close();
    toast("User disimpan");
    loadAll({ silent: true });
  } catch (error) {
    toast(error.message, "error");
  }
});

/* ═══════════════ WhatsApp (user panel) ═══════════════ */
let waTimer;
async function loadWa() {
  clearTimeout(waTimer);
  try {
    const { state: wa, number, qr_svg } = await api("/wa");
    $("#waTitle").textContent = wa === "open" ? `Terhubung: ${number}` : WA_LABELS[wa];
    $("#waText").textContent = {
      open: "Command kamu aktif di nomor ini. Coba kirim dari nomor lain, karena pesan dari nomor ini sendiri diabaikan.",
      qr: "Di HP: WhatsApp → Perangkat tertaut → Tautkan perangkat, lalu scan QR ini.",
      off: "Tautkan WhatsApp supaya command yang kamu buat bisa jalan.",
      close: "Mencoba menyambungkan lagi secara otomatis.",
    }[wa] ?? "";
    $("#waQr").hidden = !qr_svg;
    $("#waQr").innerHTML = qr_svg ?? "";
    $("#waConnect").hidden = wa !== "off";
    $("#waDisconnect").hidden = wa === "off";
    $("#waDisconnect").textContent = wa === "qr" ? "Batal" : "Putuskan WhatsApp";
  } catch (error) {
    toast(error.message, "error");
  }
  clearTimeout(waTimer);
  if (adminKey && state.view === "wa") waTimer = setTimeout(() => state.view === "wa" && loadWa(), 3000); // QR berganti tiap ±20 detik
}

const waAction = async (path, method) => {
  try {
    await api(path, { method });
  } catch (error) {
    toast(error.message, "error");
  }
  loadWa();
  loadStatus();
};
$("#waConnect").addEventListener("click", () => waAction("/wa/connect", "POST"));
$("#waDisconnect").addEventListener("click", async () => {
  const scanning = !$("#waQr").hidden;
  if (scanning || (await confirmDialog("Putuskan WhatsApp?", "Command berhenti jalan sampai kamu scan QR lagi. Command dan tabel tidak dihapus.", "Putuskan"))) waAction("/wa", "DELETE");
});

/* ═══════════════ API Keys ═══════════════ */
const maskKey = (k) => (k.length > 10 ? `${k.slice(0, 6)}••••${k.slice(-4)}` : k);

function renderKeys() {
  const q = $("#keySearch").value.trim().toLowerCase();
  const list = sortBy(
    state.keys.filter(
      (k) => !q || k.owner.toLowerCase().includes(q) || k.id.toLowerCase().includes(q) || k.key.toLowerCase().includes(q),
    ),
    state.sort.apikeys,
  );
  paintSortHeaders("apikeys");

  $("#keysBody").innerHTML = list
    .map(
      (k) => `<tr>
        <td class="cell-main"><div class="cell-user">${avatar(k.owner)}<span>${esc(k.owner)}</span></div></td>
        <td class="mono" data-label="ID">${esc(k.id)}</td>
        <td data-label="Key"><div class="key-cell"><code title="${esc(k.key)}">${esc(maskKey(k.key))}</code>
          <button class="icon-btn" data-copy="${esc(k.key)}" title="Salin key" aria-label="Salin key"><svg><use href="#i-copy"/></svg></button></div></td>
        <td class="num" data-label="Sisa token"><span class="token-pill ${k.token <= 0 ? "zero" : ""}">${num(k.token)}</span></td>
        <td class="muted" data-label="Dibuat">${dateFmt(k.createdAt)}</td>
        <td class="cell-actions-td"><div class="cell-actions">
          <button class="icon-btn" data-edit-key="${esc(k.id)}" title="Edit" aria-label="Edit"><svg><use href="#i-edit"/></svg></button>
          <button class="icon-btn danger" data-del-key="${esc(k.id)}" title="Hapus" aria-label="Hapus"><svg><use href="#i-trash"/></svg></button>
        </div></td>
      </tr>`,
    )
    .join("");
  $("#keysEmpty").hidden = list.length > 0;
}

$("#keySearch").addEventListener("input", renderKeys);
bindSort("apikeys", renderKeys);

$("#keysBody").addEventListener("click", async (e) => {
  const copy = e.target.closest("[data-copy]");
  const edit = e.target.closest("[data-edit-key]");
  const del = e.target.closest("[data-del-key]");
  if (copy) {
    try {
      await navigator.clipboard.writeText(copy.dataset.copy);
      toast("Key disalin ke clipboard");
    } catch {
      toast("Gagal menyalin", "error");
    }
  }
  if (edit) openKeyModal(state.keys.find((k) => k.id === edit.dataset.editKey));
  if (del) {
    const k = state.keys.find((x) => x.id === del.dataset.delKey);
    if (await confirmDialog("Hapus API key?", `Key milik ${k.owner} akan langsung berhenti berfungsi.`)) {
      try {
        await api(`/apikeys/${encodeURIComponent(k.id)}`, { method: "DELETE" });
        toast("API key dihapus");
        loadAll({ silent: true });
      } catch (error) {
        toast(error.message, "error");
      }
    }
  }
});

const randomKey = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return "sk_" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
};

function openKeyModal(k) {
  const editing = !!k;
  $("#keyModalTitle").textContent = editing ? "Edit API Key" : "Tambah API Key";
  $("#kId").value = k?.id ?? String(Date.now());
  $("#kId").readOnly = editing;
  $("#kKey").value = k?.key ?? randomKey();
  $("#kOwner").value = k?.owner ?? "";
  $("#kToken").value = k?.token ?? 100;
  $("#keyModal").showModal();
  $("#kOwner").focus();
}
$("#addKeyBtn").addEventListener("click", () => openKeyModal());
$("#genKeyBtn").addEventListener("click", () => ($("#kKey").value = randomKey()));

$("#keyForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("/apikeys", {
      method: "POST",
      body: {
        id: $("#kId").value.trim(),
        key: $("#kKey").value.trim(),
        owner: $("#kOwner").value.trim(),
        token: Number($("#kToken").value),
      },
    });
    $("#keyModal").close();
    toast("API key disimpan");
    loadAll({ silent: true });
  } catch (error) {
    toast(error.message, "error");
  }
});

/* ═══════════════ Payments ═══════════════ */
function statusBadge(status) {
  const map = {
    success: ["badge-green", "Sukses"],
    completed: ["badge-green", "Sukses"],
    pending: ["badge-amber", "Pending"],
    canceled: ["badge-red", "Batal"],
    cancelled: ["badge-red", "Batal"],
    verified: ["badge-green", "Terverifikasi"],
    expired: ["badge-gray", "Expired"],
    sent: ["badge-green", "Terkirim"],
    failed: ["badge-red", "Gagal"],
  };
  const [cls, label] = map[status] || ["badge-gray", status];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

function renderPayments() {
  const q = $("#paySearch").value.trim().toLowerCase();
  const list = state.payments.filter((p) => {
    if (state.payStatus && p.status !== state.payStatus) return false;
    if (!q) return true;
    return [p.order_id, p.user_id, p.user?.name].some((v) => String(v ?? "").toLowerCase().includes(q));
  });

  $("#payBody").innerHTML = list
    .map(
      (p) => `<tr>
        <td class="mono" data-label="Order ID">${esc(p.order_id)}</td>
        <td class="cell-main"><div class="cell-user">${avatar(p.user?.name || p.user_id)}<div>
          <div>${esc(p.user?.name || "-")}</div><div class="muted mono" style="font-weight:400;font-size:12px">${esc(p.user_id)}</div></div></div></td>
        <td data-label="Produk">${num(p.product_quantity)} ${esc(p.product_buy)}</td>
        <td class="num" data-label="Total"><b>${rupiah(p.total_payment)}</b><div class="muted" style="font-size:12px">fee ${rupiah(p.fee)}</div></td>
        <td data-label="Status">${statusBadge(p.status)}</td>
        <td class="muted" data-label="Waktu">${dateFmt(p.createdAt)}</td>
      </tr>`,
    )
    .join("");
  $("#payEmpty").hidden = list.length > 0;
}

$("#paySearch").addEventListener("input", renderPayments);
$("#payFilter").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  state.payStatus = btn.dataset.status;
  $$("#payFilter button").forEach((b) => b.classList.toggle("active", b === btn));
  renderPayments();
});

/* ═══════════════ Projects ═══════════════ */
const REPLY_LABELS = { none: "Tidak merespon", reaction: "Reaksi emoji", message: "Balas pesan" };

const copyText = async (text, label) => {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label} disalin ke clipboard`);
  } catch {
    toast("Gagal menyalin", "error");
  }
};

function renderProjects() {
  $("#projectGrid").innerHTML = state.projects
    .map(
      (p) => `<article class="panel project-card ${p.active ? "" : "inactive"}">
        <div class="project-head">
          <div><h3>${esc(p.name)}</h3>${p.active ? '<span class="badge badge-green">Aktif</span>' : '<span class="badge badge-gray">Nonaktif</span>'}
            ${p.sandbox ? '<span class="badge badge-amber">Sandbox</span>' : ""}</div>
          <div class="cell-actions">
            <button class="icon-btn" data-edit-project="${esc(p.id)}" title="Edit" aria-label="Edit project"><svg><use href="#i-edit"/></svg></button>
            <button class="icon-btn danger" data-del-project="${esc(p.id)}" title="Hapus" aria-label="Hapus project"><svg><use href="#i-trash"/></svg></button>
          </div>
        </div>
        <dl class="project-meta">
          <dt>API key</dt><dd><div class="key-cell"><code>${esc(maskKey(p.api_key))}</code>
            <button class="icon-btn" data-copy-key="${esc(p.id)}" title="Salin API key" aria-label="Salin API key"><svg><use href="#i-copy"/></svg></button></div></dd>
          <dt>Webhook</dt><dd title="${esc(p.webhook_url || "")}">${p.webhook_url ? esc(p.webhook_url) : '<span class="muted">belum diatur</span>'}</dd>
          <dt>Berlaku</dt><dd>${num(p.expires_in)} detik</dd>
          <dt>Respon</dt><dd>${esc(REPLY_LABELS[p.reply_mode] || p.reply_mode)}</dd>
        </dl>
        <div class="project-stats"><span><b>${num(p.total)}</b> request</span><span><b>${num(p.verified)}</b> terverifikasi</span></div>
        <div class="project-actions">
          <button class="btn btn-ghost" data-test-project="${esc(p.id)}"><svg><use href="#i-send"/></svg>Test</button>
          <button class="btn btn-ghost" data-goto-ver="${esc(p.id)}"><svg><use href="#i-shield"/></svg>Riwayat</button>
        </div>
      </article>`,
    )
    .join("");
  $("#projectEmpty").hidden = state.projects.length > 0;

  // Opsi filter project di halaman verifikasi
  $("#verProject").innerHTML =
    `<option value="">Semua project</option>` +
    state.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
  $("#verProject").value = state.verProject;
}

/** Tampilkan hasil verifikasi baru seperti invoice: kode + link halaman verifikasi. */
let resultVer = null;

async function simulateVer(id) {
  try {
    await api(`/verifications/${encodeURIComponent(id)}/simulate`, { method: "POST", body: {} });
    toast("Simulasi berhasil, webhook dikirim ke project");
    loadAll({ silent: true });
    return true;
  } catch (error) {
    toast(error.message, "error");
    return false;
  }
}

function showVerResult(v) {
  resultVer = v;
  $("#vrSimulate").hidden = !v.sandbox;
  $("#vrCode").textContent = v.code;
  $("#vrExpires").textContent = `${v.project} · berlaku sampai ${dateFmt(v.expires_at)}`;
  $("#vrLink").value = v.verification_url;
  $("#vrOpen").href = v.verification_url;
  // Kirim link lewat WhatsApp admin ke nomor user (kalau nomornya diisi)
  $("#vrShare").hidden = !v.phone;
  if (v.phone) {
    const text = `Silahkan verifikasi nomor WhatsApp kamu untuk ${v.project} melalui link berikut:\n${v.verification_url}`;
    $("#vrShare").href = `https://wa.me/${v.phone}?text=${encodeURIComponent(text)}`;
  }
  $("#verResultModal").showModal();
}

let editingProject = null;

function openProjectModal(p) {
  editingProject = p ?? null;
  $("#projectModalTitle").textContent = p ? "Edit Project" : "Buat Project";
  $("#pName").value = p?.name ?? "";
  $("#pWebhook").value = p?.webhook_url ?? "";
  $("#pExpires").value = p?.expires_in ?? 300;
  $("#pSuccess").value = p?.success_message ?? "";
  $("#pReply").value = p?.reply_mode ?? "none";
  $("#pSuccessField").hidden = $("#pReply").value !== "message";
  $("#pActive").checked = p?.active ?? true;
  $("#pSandbox").checked = p?.sandbox ?? false;
  $("#pCreds").hidden = !p;
  $("#pKey").value = p?.api_key ?? "";
  $("#pSecret").value = p?.webhook_secret ?? "";
  $("#projectModal").showModal();
  $("#pName").focus();
}

$("#addProjectBtn").addEventListener("click", () => openProjectModal());
$("#pReply").addEventListener("change", (e) => ($("#pSuccessField").hidden = e.target.value !== "message"));

$("#projectGrid").addEventListener("click", async (e) => {
  const find = (attr) => {
    const el = e.target.closest(`[${attr}]`);
    return el && state.projects.find((p) => p.id === el.getAttribute(attr));
  };
  const edit = find("data-edit-project");
  const del = find("data-del-project");
  const copy = find("data-copy-key");
  const test = find("data-test-project");
  const goto = find("data-goto-ver");

  if (edit) openProjectModal(edit);
  if (copy) copyText(copy.api_key, "API key");
  if (goto) {
    state.verProject = goto.id;
    $("#verProject").value = goto.id;
    renderVerifications();
    setView("verifications");
  }
  if (test) {
    try {
      showVerResult(await api(`/projects/${encodeURIComponent(test.id)}/verifications`, { method: "POST", body: {} }));
      loadAll({ silent: true });
    } catch (error) {
      toast(error.message, "error");
    }
  }
  if (del && (await confirmDialog("Hapus project?", `${del.name} beserta seluruh riwayat verifikasinya akan dihapus, dan API key-nya langsung berhenti berfungsi.`))) {
    try {
      await api(`/projects/${encodeURIComponent(del.id)}`, { method: "DELETE" });
      toast("Project dihapus");
      loadAll({ silent: true });
    } catch (error) {
      toast(error.message, "error");
    }
  }
});

$("#projectForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = {
    name: $("#pName").value.trim(),
    webhook_url: $("#pWebhook").value.trim(),
    expires_in: Number($("#pExpires").value),
    reply_mode: $("#pReply").value,
    success_message: $("#pSuccess").value.trim(),
    active: $("#pActive").checked,
    sandbox: $("#pSandbox").checked,
  };
  try {
    if (editingProject) {
      await api(`/projects/${encodeURIComponent(editingProject.id)}`, { method: "PUT", body });
      $("#projectModal").close();
      toast("Project disimpan");
    } else {
      // Setelah dibuat, langsung tampilkan API key & secret-nya
      const created = await api("/projects", { method: "POST", body });
      toast("Project dibuat, salin API key & webhook secret di bawah");
      openProjectModal(created);
    }
    loadAll({ silent: true });
  } catch (error) {
    toast(error.message, "error");
  }
});

$("#pCreds").addEventListener("click", async (e) => {
  const copy = e.target.closest("[data-copy-input]");
  const rotate = e.target.closest("[data-rotate]");
  if (copy) copyText($(`#${copy.dataset.copyInput}`).value, copy.dataset.copyInput === "pKey" ? "API key" : "Webhook secret");
  if (rotate && editingProject) {
    const field = rotate.dataset.rotate;
    const label = field === "api_key" ? "API key" : "Webhook secret";
    $("#projectModal").close();
    const ok = await confirmDialog(`Generate ulang ${label}?`, `${label} lama milik ${editingProject.name} langsung tidak berlaku. App client harus memakai yang baru.`);
    if (!ok) return openProjectModal(editingProject);
    try {
      const updated = await api(`/projects/${encodeURIComponent(editingProject.id)}/rotate`, { method: "POST", body: { field } });
      toast(`${label} baru dibuat`);
      openProjectModal(updated);
      loadAll({ silent: true });
    } catch (error) {
      toast(error.message, "error");
    }
  }
});

/* ═══════════════ Verifikasi WA ═══════════════ */
function renderVerifications() {
  const q = $("#verSearch").value.trim().toLowerCase();
  const list = state.verifications.filter((v) => {
    if (state.verStatus && v.status !== state.verStatus) return false;
    if (state.verProject && v.project_id !== state.verProject) return false;
    if (!q) return true;
    return [v.code, v.phone, v.verified_phone, v.reference].some((x) => String(x ?? "").toLowerCase().includes(q));
  });

  $("#verBody").innerHTML = list
    .map((v) => {
      const canResend = v.status === "verified" && v.project?.webhook_url;
      const canSimulate = v.status === "pending" && v.project?.sandbox;
      return `<tr>
        <td class="mono cell-main" data-label="Kode">${esc(v.code)}</td>
        <td data-label="Project">${esc(v.project?.name || "-")}</td>
        <td class="mono" data-label="Nomor">${esc(v.verified_phone || v.phone || "-")}</td>
        <td data-label="Reference">${esc(v.reference || "-")}</td>
        <td data-label="Status">${statusBadge(v.status)}</td>
        <td data-label="Webhook">${v.webhook_status ? statusBadge(v.webhook_status) : '<span class="muted">-</span>'}</td>
        <td class="muted" data-label="Dibuat">${dateFmt(v.createdAt)}</td>
        <td class="cell-actions-td"><div class="cell-actions">
          <button class="icon-btn" data-copy-ver="${esc(v.verification_url)}" title="Salin link verifikasi" aria-label="Salin link verifikasi"><svg><use href="#i-copy"/></svg></button>
          ${canSimulate ? `<button class="icon-btn" data-sim-ver="${esc(v.id)}" title="Simulasi verifikasi berhasil (sandbox)" aria-label="Simulasi verifikasi berhasil"><svg><use href="#i-check"/></svg></button>` : ""}
          ${canResend ? `<button class="icon-btn" data-resend-ver="${esc(v.id)}" title="Kirim ulang webhook" aria-label="Kirim ulang webhook"><svg><use href="#i-send"/></svg></button>` : ""}
          <button class="icon-btn danger" data-del-ver="${esc(v.id)}" title="Hapus" aria-label="Hapus"><svg><use href="#i-trash"/></svg></button>
        </div></td>
      </tr>`;
    })
    .join("");
  $("#verEmpty").hidden = list.length > 0;
}

$("#verSearch").addEventListener("input", renderVerifications);
$("#verProject").addEventListener("change", (e) => {
  state.verProject = e.target.value;
  renderVerifications();
});
$("#verFilter").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  state.verStatus = btn.dataset.status;
  $$("#verFilter button").forEach((b) => b.classList.toggle("active", b === btn));
  renderVerifications();
});

$("#verBody").addEventListener("click", async (e) => {
  const sim = e.target.closest("[data-sim-ver]");
  if (sim) simulateVer(sim.dataset.simVer);
  const copyLink = e.target.closest("[data-copy-ver]");
  if (copyLink) copyText(copyLink.dataset.copyVer, "Link verifikasi");
  const resend = e.target.closest("[data-resend-ver]");
  const del = e.target.closest("[data-del-ver]");
  if (resend) {
    try {
      const { webhook_status } = await api(`/verifications/${encodeURIComponent(resend.dataset.resendVer)}/webhook`, { method: "POST" });
      toast(webhook_status === "sent" ? "Webhook terkirim" : "Webhook gagal dikirim", webhook_status === "sent" ? "success" : "error");
      loadAll({ silent: true });
    } catch (error) {
      toast(error.message, "error");
    }
  }
  if (del) {
    const v = state.verifications.find((x) => x.id === del.dataset.delVer);
    if (await confirmDialog("Hapus verifikasi?", `Kode ${v.code} akan dihapus dan tidak bisa dipakai lagi.`)) {
      try {
        await api(`/verifications/${encodeURIComponent(v.id)}`, { method: "DELETE" });
        toast("Verifikasi dihapus");
        loadAll({ silent: true });
      } catch (error) {
        toast(error.message, "error");
      }
    }
  }
});

$("#vrSimulate").addEventListener("click", async () => {
  if (resultVer && (await simulateVer(resultVer.id))) $("#verResultModal").close();
});

$("#vrCopy").addEventListener("click", () => copyText($("#vrLink").value, "Link"));

$("#addVerBtn").addEventListener("click", () => {
  const active = state.projects.filter((p) => p.active);
  if (!active.length) {
    toast("Buat project aktif dulu di menu Projects", "error");
    return setView("projects");
  }
  $("#verForm").reset();
  $("#vProject").innerHTML = active.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
  if (active.some((p) => p.id === state.verProject)) $("#vProject").value = state.verProject;
  $("#verModal").showModal();
  $("#vPhone").focus();
});

$("#verForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const expires = $("#vExpires").value.trim();
  try {
    const v = await api(`/projects/${encodeURIComponent($("#vProject").value)}/verifications`, {
      method: "POST",
      body: {
        phone: $("#vPhone").value.trim() || undefined,
        reference: $("#vRef").value.trim() || undefined,
        expires_in: expires ? Number(expires) : undefined,
      },
    });
    $("#verModal").close();
    showVerResult(v);
    loadAll({ silent: true });
  } catch (error) {
    toast(error.message, "error");
  }
});

/* ═══════════════ Custom command ═══════════════ */
// Definisi kolom: [kunci, label, jenis, placeholder, op?] — op = hanya tampil untuk pilihan "op" itu (kolom op selalu pertama)
const TO_FIELD = ["to", "Kirim ke", "input", "kosong = balas pengirim · 08xxx · {{body.phone}} · 1203…@g.us"];
const CODE_SAMPLE = `// vars berisi semua variabel: vars.args, vars.res.data, vars.body, dst.
const items = vars.res?.data ?? [];

return {
  total: items.length,
  teks: items.slice(0, 10).map((t, i) => \`\${i + 1}. \${t.title}\`).join("\\n"),
};`;
const icon = (id) => `<svg><use href="#i-${id}"/></svg>`;
const NODE_TYPES = {
  trigger: { icon: icon("bolt"), label: "Trigger", fields: [] },
  reply: {
    icon: icon("chat"),
    label: "Balas teks",
    fields: [["text", "Pesan", "textarea", "Task {{id}} berhasil dihapus ✅"], TO_FIELD],
    hint: `Daftar dari array: <code>{{#each res.data}}{{@no}}. {{title}}{{/each}}</code> · opsi <code>limit=10</code>, <code>where="{{done}} == true"</code>, <code>{{else}}</code> kalau kosong. Filter: <code>|count</code> <code>|join:, </code> <code>|yesno:✅,⏳</code> <code>|rupiah</code>. Tag orang: <code>@{{nomor}}</code> atau <code>@628xxx</code>.`,
    snippet: true,
  },
  http: {
    icon: icon("globe"),
    label: "Hit API",
    fields: [
      ["method", "Method", ["GET", "POST", "PUT", "PATCH", "DELETE"]],
      ["url", "URL", "input", "https://api.example.com/tasks/{{id|url}}"],
      ["save_as", "Simpan hasil ke variabel", "input", "res"],
      ["headers", "Headers (JSON)", "textarea", '{"Authorization": "Bearer xxx"}'],
      ["body", "Body (JSON atau teks)", "textarea", '{"alasan": "{{alasan}}"}'],
    ],
  },
  code: {
    icon: icon("code"),
    label: "Code (JavaScript)",
    fields: [["code", "Kode", "code", ""], ["save_as", "Simpan return ke variabel", "input", "out"]],
    hint: "Pakai <code>vars</code> untuk membaca variabel, <code>return</code> untuk hasilnya → <code>{{out.xxx}}</code>. <code>console.log()</code> tampil di panel Tes. Tanpa internet, file, atau require; batas 1 detik.",
  },
  if: {
    icon: icon("split"),
    label: "Kondisi IF",
    fields: [["cond", "Kondisi", "input", "{{res.status}} == 200"]],
    hint: "Contoh: <code>{{res.ok}}</code> · <code>!{{res.ok}}</code> · <code>{{res.status}} == 200</code> · <code>{{n}} > 5</code> · <code>{{args}} contains halo</code>. Titik atas = <b>ya</b>, bawah = <b>tidak</b>.",
  },
  set: {
    icon: icon("var"),
    label: "Set variabel",
    fields: [["name", "Nama variabel", "input", "total"], ["value", "Nilai", "textarea", "{{harga * jumlah}}"]],
    hint: "Bisa hitungan: <code>{{harga * jumlah + 1000}}</code>. Operator <code>+ - * x / %</code> dan kurung; variabel kosong dihitung 0. Bisa dipakai di semua kolom, juga dengan filter: <code>{{harga * 2 | rupiah}}</code>.",
  },
  db: {
    icon: icon("db"),
    label: "Database",
    fields: [
      ["op", "Operasi", ["insert", "select", "update", "delete"]],
      ["table", "Nama tabel", "input", "pengeluaran"],
      ["data", "Data (satu kolom per baris)", "textarea", "nomor = {{nomor}}\nnominal = {{nominal}}", ["insert", "update"]],
      ["where", "Filter (satu syarat per baris)", "textarea", "nomor == {{nomor}}\nnominal > 1000", ["select", "update", "delete"]],
      ["limit", "Maksimal baris (1–100)", "input", "50", ["select"]],
      ["group_by", "Kelompokkan per kolom (opsional)", "input", "nomor", ["select"]],
      ["save_as", "Simpan hasil ke variabel", "input", "db"],
    ],
    hint: `Tabel dibuat otomatis dan dipakai bersama semua command kamu. Hasil: <code>{{db.count}}</code>, <code>{{db.rows.0.nominal}}</code>, daftar: <code>{{#each db.rows}}{{id}}. {{nominal}} ({{dibuat}}){{/each}}</code>, terbaru dulu. Filter: <code>== != &gt; &lt; &gt;= &lt;= contains</code>. Kelompokkan <code>nomor</code>: satu baris per nomor + <code>{{total}}</code>, terbanyak dulu (cocok untuk ranking). Waktu: simpan <code>waktu = {{now.unix}}</code>, lalu filter <code>waktu &gt;= {{now.unix - 3600}}</code> = 1 jam terakhir. Saat update, nilai lama ada di <code>{{row.kolom}}</code>: <code>saldo = {{row.saldo + 1000}}</code>. Relasi: kolom <code>kategori_id</code> otomatis nyambung ke tabel <code>kategori</code> → <code>{{kategori.nama}}</code>. Isi tabel bisa diatur di menu <b>Tabel</b>.`,
  },
  image: { icon: icon("image"), label: "Kirim gambar", fields: [["op", "Kirim sebagai", ["gambar", "stiker"]], ["url", "URL gambar", "input", "{{res.data.image}}"], ["caption", "Caption", "textarea", "", ["gambar"]], TO_FIELD], hint: "Untuk trigger Pesan WA, isi URL dengan <code>{{foto}}</code>: foto yang di-reply, atau foto yang dikirim bersama command. Video dan foto sekali lihat tidak didukung." },
  react: { icon: icon("smile"), label: "Reaksi emoji", fields: [["emoji", "Emoji", "input", "✅"]], kind: ["chat", "group"] },
  respond: {
    icon: icon("reply"),
    label: "Respon webhook",
    fields: [["status", "Status HTTP", "input", "200"], ["body", "Body (JSON atau teks)", "textarea", '{"ok": true, "total": {{out.total}}}']],
    hint: "Balasan ke aplikasi yang memanggil webhook. Pemanggil menunggu sampai node ini (maks 15 detik).",
    kind: "webhook",
  },
  file: {
    icon: icon("box"),
    label: "Kirim file",
    fields: [["op", "Jenis", ["dokumen", "video", "audio"]], ["url", "URL file", "input", "https://contoh.com/katalog.pdf"], ["name", "Nama file", "input", "katalog.pdf", ["dokumen"]], ["caption", "Caption", "textarea", "", ["dokumen", "video"]], TO_FIELD],
    hint: "Tulis nama file lengkap dengan akhirannya (<code>.pdf</code>, <code>.xlsx</code>). Video harus MP4. Maksimal 10 MB.",
  },
  ask: {
    icon: icon("users"),
    label: "Tunggu balasan",
    fields: [["text", "Pertanyaan", "textarea", "Mau pesan berapa?"], ["save_as", "Simpan jawaban ke variabel", "input", "jawaban"], ["menit", "Batas waktu (menit, 1–60)", "input", "5"]],
    hint: "Flow berhenti sampai orang yang sama menjawab, lalu lanjut. Dia bisa mengetik <code>batal</code>. Beri nama variabel berbeda untuk tiap pertanyaan. Untuk Tes, tulis jawabannya setelah tanda <code>|</code>, mis. <code>kopi | 2</code>. Pertanyaan yang belum dijawab hilang kalau bot restart.",
    kind: "chat",
  },
  each: {
    icon: icon("refresh"),
    label: "Ulangi per item",
    fields: [["list", "Daftar", "input", "db.rows"], ["save_as", "Nama variabel item", "input", "item"]],
    hint: "Titik atas = dijalankan untuk <b>tiap item</b> (<code>{{item.nomor}}</code>), bawah = lanjut setelah <b>selesai</b>. Maksimal 100 item. Kalau mengirim pesan ke banyak nomor, tambahkan node <b>Jeda</b> di dalamnya supaya nomor bot tidak dianggap spam.",
  },
  delay: {
    icon: icon("clock"),
    label: "Jeda",
    fields: [["op", "Selama jeda", ["mengetik", "diam"]], ["detik", "Lama (detik, 1–60)", "input", "3"], ["to", "Tampil di chat", "input", "kosong = chat pengirim · 08xxx · 1203…@g.us", ["mengetik"]]],
    hint: "<b>mengetik</b>: penerima melihat “sedang mengetik…” selama jeda. Untuk Jadwal dan Webhook, isi <b>Tampil di chat</b>; kalau kosong hanya jeda biasa. Di panel Tes tidak benar-benar menunggu.",
  },
  run: {
    icon: icon("link"),
    label: "Jalankan command",
    fields: [["name", "Nama command", "input", "cekmember"]],
    hint: "Menjalankan langkah command lain milikmu, lalu lanjut ke node berikutnya. Semua variabel dipakai bersama. Command yang nonaktif tetap bisa dipanggil dari sini. Yang dijalankan adalah versi yang sudah disimpan.",
  },
  stop: { icon: icon("stop"), label: "Berhenti", fields: [], hint: "Flow langsung selesai di sini." },
};
// Nama variabel hasil kalau "Simpan ke variabel" dikosongkan
const SAVE_AS = { http: "res", code: "out", db: "db", ask: "jawaban", each: "item" };
// Node bercabang: label titik atas (port "true") & bawah (port "false")
const BRANCHES = { if: ["Kalau YA", "Kalau TIDAK"], each: ["Untuk tiap item", "Setelah selesai"] };
const outPorts = (type) => (BRANCHES[type] ? 2 : type === "stop" ? 0 : 1);
const NOW_VARS = [["now.jam", "jam WIB"], ["now.tanggal", "dd/mm/yyyy"], ["now.hari", "Senin…Minggu"], ["now.unix", "detik sekarang"]];
const BASE_VARS = {
  chat: [["args", "semua teks"], ["nama", "nama user"], ["nomor", "nomor user"], ["foto", "foto yang di-reply / dikirim"], ...NOW_VARS],
  webhook: [["body", "isi request"], ["query", "parameter URL"], ["headers", "header request"], ["method", "GET/POST"], ...NOW_VARS],
  schedule: NOW_VARS,
  group: [["pesan", "isi pesan"], ["nama", "nama pengirim"], ["nomor", "nomor pengirim"], ["grup", "ID grup"], ["tipe", "jenis pesan"], ...NOW_VARS],
};
// Trigger yang punya chat asal: balasan tanpa "Kirim ke" kembali ke chat itu
const hasChat = () => ["chat", "group"].includes(ccKind);
const allowedIn = (def) => !def.kind || [].concat(def.kind).includes(ccKind);
const NEW_FLOW = {
  chat: {
    nodes: [{ id: "t", type: "trigger", x: 40, y: 160 }, { id: "r", type: "reply", x: 310, y: 160, text: "Halo {{nama}} 👋" }],
    edges: [{ from: "t", to: "r", port: "out" }],
  },
  webhook: {
    nodes: [{ id: "t", type: "trigger", x: 40, y: 160 }, { id: "r", type: "reply", x: 310, y: 160, text: "Pesan dari webhook: {{body.pesan}}", to: "{{body.nomor}}" }],
    edges: [{ from: "t", to: "r", port: "out" }],
  },
  schedule: {
    nodes: [{ id: "t", type: "trigger", x: 40, y: 160 }, { id: "r", type: "reply", x: 310, y: 160, text: "Selamat pagi! Hari ini {{now.hari}}, {{now.tanggal}} ☀️" }],
    edges: [{ from: "t", to: "r", port: "out" }],
  },
  group: {
    nodes: [
      { id: "t", type: "trigger", x: 40, y: 160 },
      { id: "d", type: "db", x: 310, y: 160, op: "insert", table: "chat", save_as: "db", data: "grup = {{grup}}\nnomor = {{nomor}}\nnama = {{nama}}\npesan = {{pesan}}\nwaktu = {{now.unix}}" },
    ],
    edges: [{ from: "t", to: "d", port: "out" }],
  },
};
let ccKind = "chat";
let lastRequest = null; // request webhook terakhir yang ditangkap (mode tunggu tes)

let editingCc = null;
let ccOpen = false;
let df = null; // editor Drawflow, dibuat sekali saat editor pertama dibuka
let curNode = null; // id Drawflow node yang dipilih (termasuk trigger)
let lastField = null; // kolom terakhir yang fokus, untuk sisip variabel

const signature = (c) => [c.trigger, ...(c.params ? c.params.split(" ").map((p) => `{${p}}`) : [])].join(" ");
const draftParams = () => [...$("#ccTrigger").value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
const triggerWord = () => $("#ccTrigger").value.trim().split(/\s+/)[0] || "…";

/* ── Daftar ── */
const openFolders = new Set(); // folder yang sedang dibuka di daftar
function renderCustom() {
  const q = $("#ccSearch").value.trim().toLowerCase();
  const list = state.custom.filter((c) => !q || c.trigger.includes(q) || (c.description || "").toLowerCase().includes(q) || c.folder.toLowerCase().includes(q));
  const folders = [...new Set(state.custom.map((c) => c.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b, "id"));
  $("#ccFolders").innerHTML = folders.map((f) => `<option value="${esc(f)}"></option>`).join("");
  const cards = (folder) => list
    .filter((c) => c.folder === folder)
    .map((c) => {
      const nodes = c.steps.nodes.filter((n) => n.type !== "trigger");
      const chips = nodes.slice(0, 6).map((n) => `<span class="flow-chip t-${esc(n.type)}">${NODE_TYPES[n.type]?.icon ?? ""} ${esc(NODE_TYPES[n.type]?.label ?? n.type)}</span>`);
      if (nodes.length > 6) chips.push(`<span class="flow-chip">+${nodes.length - 6}</span>`);
      return `<button class="panel cc-card ${c.active ? "" : "inactive"}" data-edit-cc="${esc(c.id)}">
        <div class="cc-card-head">
          <code class="cc-sig">${KIND_ICON[c.kind] ? `${KIND_ICON[c.kind]} ${esc(c.trigger)}` : `!${esc(signature(c))}`}</code>
          <span class="cc-badges">${c.kind === "webhook" ? '<span class="badge badge-blue">Webhook</span>' : c.kind === "schedule" ? '<span class="badge badge-amber">Jadwal</span>' : c.kind === "group" ? '<span class="badge badge-green">Pesan grup</span>' : ""}${c.active ? '<span class="badge badge-green">Aktif</span>' : '<span class="badge badge-gray">Nonaktif</span>'}
          ${c.owner_only ? '<span class="badge badge-amber">Owner</span>' : ""}</span>
        </div>
        <p class="cc-desc ${c.description ? "" : "muted"}">${esc(c.description || "Tanpa deskripsi")}</p>
        <div class="cc-flow">${chips.join("")}</div>
        <div class="cc-card-foot muted"><span>${c.kind === "webhook" ? "Dipanggil lewat URL" : c.kind === "schedule" ? `<code>${esc(c.schedule ?? "")}</code>` : c.kind === "group" ? "Setiap pesan grup" : c.cost ? `${num(c.cost)} token` : "Gratis"}</span><span>Diubah ${relTime(c.updatedAt)}</span></div>
      </button>`;
    });
  $("#ccGrid").innerHTML =
    folders
      .map((f) => [f, cards(f)])
      .filter(([, items]) => items.length)
      .map(([f, items]) => `<details class="cc-folder" data-folder="${esc(f)}" ${q || openFolders.has(f) ? "open" : ""}>
        <summary>${icon("folder")}<span>${esc(f)}</span><small class="muted">${items.length} command</small><button type="button" class="icon-btn" data-edit-folder title="Atur folder" aria-label="Atur folder ${esc(f)}">${icon("edit")}</button></summary>
        <div class="cc-grid">${items.join("")}</div>
      </details>`)
      .join("") + `<div class="cc-grid">${cards("").join("")}</div>`;
  $("#ccEmpty").hidden = state.custom.length > 0;
  if (!state.custom.length) $("#ccAbout").open = true;
}

/* ── Canvas (Drawflow) ── */
const REQUIRED = { reply: ["text", "Pesan"], http: ["url", "URL"], if: ["cond", "Kondisi"], set: ["name", "Nama variabel"], image: ["url", "URL gambar"], file: ["url", "URL file"], ask: ["text", "Pertanyaan"], each: ["list", "Daftar"], run: ["name", "Nama command"], react: ["emoji", "Emoji"], code: ["code", "Kode"] };
const requiredFields = (type, d) => {
  if (type !== "db") return REQUIRED[type] ? [REQUIRED[type]] : [];
  const op = d.op || "insert";
  return [["table", "Nama tabel"], ...(["insert", "update"].includes(op) ? [["data", "Data"]] : []), ...(["update", "delete"].includes(op) ? [["where", "Filter"]] : [])];
};
const KIND_ICON = { webhook: icon("link"), schedule: icon("clock"), group: icon("users") };
const kindLabel = (k) => ({ webhook: "Webhook", schedule: "Jadwal", group: "Pesan grup" })[k] ?? "Pesan WA";
// [kolom, pesan] kalau node belum bisa dipakai, null kalau lengkap
const nodeProblem = (type, d) => {
  const def = NODE_TYPES[type];
  if (!allowedIn(def)) return [null, `hanya untuk trigger ${[].concat(def.kind).map(kindLabel).join(" / ")}`];
  const req = requiredFields(type, d).find(([k]) => !String(d[k] ?? "").trim());
  if (req) return [req[0], `${req[1]} wajib diisi`];
  if (!hasChat() && ["reply", "image", "file"].includes(type) && !String(d.to ?? "").trim()) return ["to", `Kirim ke wajib diisi untuk trigger ${kindLabel(ccKind)}`];
  return null;
};
const incomplete = (type, d) => Boolean(nodeProblem(type, d));

const nodeSummary = (type, d) =>
  ({
    trigger: { webhook: `Webhook ${triggerWord()}`, schedule: `Jadwal ${$("#ccCron").value.trim() || "belum diisi"}`, group: "Setiap pesan grup" }[ccKind] ?? `!${triggerWord()}`,
    http: `${d.method || "GET"} ${d.url || "…"}`,
    code: String(d.code ?? "").split("\n").find((l) => l.trim() && !l.trim().startsWith("//")),
    respond: `${d.status || 200} ${d.body ?? ""}`,
    if: d.cond,
    set: d.name && `${d.name} = ${d.value ?? ""}`,
    reply: d.text && (d.to ? `→ ${d.to}: ${d.text}` : d.text),
    image: d.url && `${d.op === "stiker" ? "Stiker " : ""}${d.to ? `→ ${d.to}: ${d.url}` : d.url}`,
    react: d.emoji,
    file: d.url && `${d.op || "dokumen"} ${d.to ? `→ ${d.to}: ` : ""}${d.name || d.url}`,
    ask: d.text && `${d.text} → ${d.save_as || "jawaban"}`,
    each: d.list && `${d.list} → ${d.save_as || "item"}`,
    delay: `${d.detik || 3} detik${d.op === "diam" ? "" : ", sedang mengetik…"}`,
    run: d.name && `!${d.name.replace(/^!/, "")}`,
    db: d.table && `${d.op || "insert"} ${d.table}${d.group_by && (d.op || "insert") === "select" ? ` per ${d.group_by}` : ""}: ${((d.op || "insert") === "insert" ? d.data : d.where) || "semua"}`,
    stop: "Flow selesai",
  })[type] || "Belum diatur";

const nodeInner = (type, d) =>
  `<span class="fx-ico">${NODE_TYPES[type].icon}</span><div class="fx-txt"><b>${NODE_TYPES[type].label}${incomplete(type, d) ? ' <span class="fx-warn" title="Belum lengkap">!</span>' : ""}</b><small class="fx-sum">${esc(nodeSummary(type, d))}</small></div>`;

let dirty = false;
let loading = false; // event Drawflow saat memuat graph tidak dihitung sebagai perubahan
let lastVars = null; // variabel dari tes terakhir, ditampilkan di panel node
let pickFrom = null; // { node, port } asal tombol + yang diklik

const markDirty = () => {
  if (loading || !ccOpen) return;
  dirty = true;
  $("#ccDirty").hidden = false;
};
const setClean = () => {
  dirty = false;
  $("#ccDirty").hidden = true;
};
const liveNodes = () => Object.values(df.drawflow.drawflow.Home.data);
const applyTransform = () => {
  df.precanvas.style.transform = `translate(${df.canvas_x}px, ${df.canvas_y}px) scale(${df.zoom})`;
  $("#ccZoomLabel").textContent = `${Math.round(df.zoom * 100)}%`;
};

function initCanvas() {
  df = new Drawflow($("#ccCanvas"));
  df.reroute = false;
  df.zoom_min = 0.3;
  df.start();
  const remove = df.removeNodeId.bind(df);
  df.removeNodeId = (id) => (df.getNodeFromId(id.slice(5)).name === "trigger" ? toast("Trigger tidak bisa dihapus", "error") : remove(id));
  df.on("nodeSelected", (id) => openDrawer(String(id)));
  df.on("nodeUnselected", closeDrawer);
  df.on("nodeRemoved", () => (closeDrawer(), renderVars(), markDirty()));
  ["nodeCreated", "nodeMoved", "connectionCreated", "connectionRemoved"].forEach((ev) => df.on(ev, markDirty));
  df.on("zoom", (z) => ($("#ccZoomLabel").textContent = `${Math.round(z * 100)}%`));
  // Tombol + ada di dalam titik output: tahan mousedown supaya Drawflow tidak mulai menarik garis
  const canvas = $("#ccCanvas");
  for (const ev of ["mousedown", "touchstart"]) {
    canvas.addEventListener(ev, (e) => e.target.closest(".fx-plus") && e.stopPropagation(), { capture: true });
  }
  canvas.addEventListener("click", (e) => {
    const b = e.target.closest(".fx-plus");
    if (b) openPicker(b);
  });
}

function addNode(type, x, y, data = {}) {
  const id = String(df.addNode(type, type === "trigger" ? 0 : 1, outPorts(type), x, y, `t-${type}`, data, `<div class="fx-node">${nodeInner(type, data)}</div>`));
  $$(`#node-${id} .output`).forEach((o) =>
    o.insertAdjacentHTML("beforeend", `<button type="button" class="fx-plus" data-node="${id}" data-port="${o.classList[1]}" aria-label="Tambah node berikutnya">+</button>`),
  );
  return id;
}
const refreshNode = (id) => {
  const n = df.drawflow.drawflow.Home.data[id];
  $(`#node-${id} .fx-node`).innerHTML = nodeInner(n.name, n.data);
  df.updateConnectionNodes(`node-${id}`); // tinggi node bisa berubah, garis ikut
};

function loadGraph(g) {
  loading = true;
  df.clear();
  const ids = {};
  for (const { id, type, x, y, ...data } of g.nodes) if (NODE_TYPES[type]) ids[id] = addNode(type, x, y, data);
  for (const e of g.edges) {
    if (ids[e.from] && ids[e.to]) df.addConnection(ids[e.from], ids[e.to], e.port === "false" ? "output_2" : "output_1", "input_1");
  }
  loading = false;
}

function exportGraph() {
  const nodes = [];
  const edges = [];
  for (const n of Object.values(df.export().drawflow.Home.data)) {
    nodes.push({ ...n.data, id: `n${n.id}`, type: n.name, x: n.pos_x, y: n.pos_y });
    for (const [out, { connections }] of Object.entries(n.outputs)) {
      const port = BRANCHES[n.name] ? (out === "output_1" ? "true" : "false") : "out";
      for (const c of connections) edges.push({ from: `n${n.id}`, to: `n${c.node}`, port });
    }
  }
  return { nodes, edges };
}

// Area canvas yang tidak tertutup palette / panel samping / panel tes
function freeArea() {
  const W = df.precanvas.clientWidth;
  const H = df.precanvas.clientHeight;
  const left = $("#ccAdd").offsetWidth + 32;
  const right = W - ($("#ccDrawer").hidden ? 0 : $("#ccDrawer").offsetWidth) - 24;
  const bottom = H - ($("#ccTest").hidden ? 0 : $("#ccTest").offsetHeight) - 24;
  return { W, H, left: Math.min(left, right / 2), right, top: 24, bottom };
}

function fitView() {
  const nodes = liveNodes();
  if (!nodes.length) return;
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const n of nodes) {
    const el = $(`#node-${n.id}`);
    [x1, y1] = [Math.min(x1, n.pos_x), Math.min(y1, n.pos_y)];
    [x2, y2] = [Math.max(x2, n.pos_x + el.offsetWidth + 30), Math.max(y2, n.pos_y + el.offsetHeight)];
  }
  const a = freeArea();
  const z = Math.max(df.zoom_min, Math.min(1, (a.right - a.left - 40) / (x2 - x1), (a.bottom - a.top - 40) / (y2 - y1)));
  // transform-origin precanvas = tengah, jadi titik p tampil di W/2 + (p - W/2)·z + translate
  df.zoom = df.zoom_last_value = z;
  df.canvas_x = (a.left + a.right) / 2 - a.W / 2 - ((x1 + x2) / 2 - a.W / 2) * z;
  df.canvas_y = (a.top + a.bottom) / 2 - a.H / 2 - ((y1 + y2) / 2 - a.H / 2) * z;
  applyTransform();
}

// Geser canvas seperlunya supaya node terlihat (tidak tertutup panel)
function reveal(id) {
  const n = $(`#node-${id}`).getBoundingClientRect();
  const c = $("#ccCanvas").getBoundingClientRect();
  const a = freeArea();
  const dx = Math.min(0, c.left + a.right - n.right) || Math.max(0, c.left + a.left - n.left);
  const dy = Math.min(0, c.top + a.bottom - n.bottom) || Math.max(0, c.top + a.top - n.top);
  if (!dx && !dy) return;
  df.canvas_x += dx;
  df.canvas_y += dy;
  applyTransform();
}

const selectOnCanvas = (id) => {
  const el = $(`#node-${id}`);
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  reveal(id);
};
const unselect = () => {
  df.node_selected?.classList.remove("selected");
  df.node_selected = null;
  closeDrawer();
};

const newData = (type) =>
  ({
    http: { method: "GET", save_as: "res" },
    code: { code: CODE_SAMPLE, save_as: "out" },
    db: { op: "insert", save_as: "db" },
    ask: { save_as: "jawaban", menit: "5" },
    each: { list: "db.rows", save_as: "item" },
    delay: { op: "mengetik", detik: "3" },
    respond: { status: "200", body: '{"ok": true}' },
  })[type] ?? {};

// Node baru di kanan node asal, langsung tersambung dari port tsb
function addAfter(fromId, port, type) {
  const from = df.getNodeFromId(fromId);
  const taken = from.outputs[port]?.connections.length ?? 0;
  const id = addNode(type, from.pos_x + 260, from.pos_y + (port === "output_2" ? 110 : 0) + taken * 110, newData(type));
  df.addConnection(fromId, id, port, "input_1");
  selectOnCanvas(id);
  renderVars();
}

const hidePops = () => {
  $("#ccPicker").hidden = true;
  $("#ccMenu").hidden = true;
};

function openPicker(btn) {
  pickFrom = { node: btn.dataset.node, port: btn.dataset.port };
  const pk = $("#ccPicker");
  const label = BRANCHES[df.getNodeFromId(pickFrom.node).name]?.[pickFrom.port === "output_1" ? 0 : 1] ?? "Lanjut ke";
  pk.innerHTML =
    `<span class="fx-label">${label}</span>` +
    Object.entries(NODE_TYPES)
      .filter(([t, d]) => t !== "trigger" && allowedIn(d))
      .map(([t, d]) => `<button type="button" data-pick="${t}" class="t-${t}"><span class="fx-pal-ico">${d.icon}</span>${d.label}</button>`)
      .join("");
  pk.hidden = false;
  const r = btn.getBoundingClientRect();
  const body = $("#ccBody").getBoundingClientRect();
  pk.style.left = `${Math.max(8, Math.min(r.right - body.left + 8, body.width - pk.offsetWidth - 8))}px`;
  pk.style.top = `${Math.max(8, Math.min(r.top - body.top - 20, body.height - pk.offsetHeight - 8))}px`;
}

// Tombol di bawah textarea: format teks WhatsApp (pesan & caption) + sisip hitungan
const toolbar = (key) => {
  const wa = [["*", "<b>B</b>", "Tebal (Ctrl+B)"], ["_", "<i>I</i>", "Miring (Ctrl+I)"], ["~", "<s>S</s>", "Coret"], ["```", "&lt;/&gt;", "Monospace"]];
  return `<div class="fx-tools">${(["text", "caption"].includes(key) ? wa : [])
    .map(([w, html, title]) => `<button type="button" data-wrap="${w}" title="${title}" aria-label="${title}">${html}</button>`)
    .join("")}<button type="button" data-calc title="Sisipkan hitungan + - * / %">Hitung</button></div>`;
};

function openDrawer(id) {
  hidePops();
  curNode = id;
  const n = df.getNodeFromId(id);
  const def = NODE_TYPES[n.name];
  const isTrig = n.name === "trigger";
  $("#ccDrawerTitle").innerHTML = `<span class="fx-ico t-${n.name}">${def.icon}</span>${isTrig ? "Pengaturan command" : def.label}`;
  $("#ccTrigPanel").hidden = !isTrig;
  $("#ccNodeFields").hidden = isTrig;
  $("#ccNodeDel").hidden = isTrig;
  $("#ccNodeWide").hidden = isTrig;
  $("#ccDrawer").classList.toggle("wide", n.name === "code");
  if (!isTrig) {
    $("#ccNodeFields").innerHTML =
      def.fields
        .filter(([, , , , ops]) => !ops || ops.includes(n.data.op || def.fields[0][2][0]))
        .map(([key, label, kind, ph]) => {
          const v = esc(n.data[key] ?? "");
          const input = Array.isArray(kind)
            ? `<select class="select select-field" data-f="${key}">${kind.map((o) => `<option ${o === (n.data[key] || kind[0]) ? "selected" : ""}>${o}</option>`).join("")}</select>`
            : kind === "code"
              ? `<textarea data-f="${key}" aria-label="Kode JavaScript">${v}</textarea>`
              : kind === "textarea"
              ? `<textarea rows="${key === "text" ? 6 : 3}" data-f="${key}" placeholder="${esc(ph)}" class="${["headers", "body", "data", "where"].includes(key) ? "mono" : ""}">${v}</textarea>${toolbar(key)}`
              : `<input data-f="${key}" value="${v}" placeholder="${esc(key === "to" && ccKind === "group" ? "kosong = balas ke grup · 08xxx · 1203…@g.us" : key === "to" && !hasChat() ? "08xxx · {{body.phone}} · 1203…@g.us" : ph)}" class="${["url", "cond", "table", "list"].includes(key) ? "mono" : ""}" />`;
          const required = requiredFields(n.name, n.data).some(([k]) => k === key) || (key === "to" && !hasChat());
          const lbl = key === "to" && !hasChat() ? "Kirim ke (nomor / grup)" : label;
          if (kind === "code") return codeBox(input);
          return `<label class="field"><span>${lbl}${required ? ' <small class="muted">wajib</small>' : ""}</span>${input}</label>`;
        })
        .join("") +
      (def.snippet ? `<div><button type="button" class="btn btn-ghost btn-sm" data-snippet>Sisipkan loop daftar</button></div>` : "") +
      (n.name === "db" ? `<div><button type="button" class="btn btn-ghost btn-sm" data-db-view>Lihat isi tabel</button><div class="db-view" id="ccDbView"></div></div>` : "") +
      (def.hint ? `<p class="muted cc-hint">${def.hint}</p>` : "");
  }
  $("#ccDrawer").hidden = false;
  $("#ccBody").classList.add("has-drawer");
  codeEd = n.name === "code" ? mountCode(id) : null;
  renderNodeOut();
  renderVars(); // chip di node Code ditulis vars.x
}

// Dipisah dari openDrawer supaya setelah tes, kursor & undo di editor kode tidak hilang
function renderNodeOut() {
  const n = df.getNodeFromId(curNode);
  const key = n.name === "set" ? n.data.name : SAVE_AS[n.name] && (n.data.save_as || SAVE_AS[n.name]);
  const out = key ? lastVars?.[key] : undefined;
  $("#ccNodeOutBox").hidden = out === undefined;
  if (out !== undefined) $("#ccNodeOut").textContent = JSON.stringify(out, null, 2).slice(0, 5000);
  if (codeEd) showCodeError();
}

function closeDrawer() {
  curNode = null;
  codeEd = null;
  $("#ccDrawer").hidden = true;
  $("#ccBody").classList.remove("has-drawer");
}

// Selain trigger dan parameter: variabel dari node Hit API & Set variabel ikut jadi chip
function renderVars() {
  const params = ccKind === "chat" ? draftParams() : [];
  const made = df
    ? liveNodes().flatMap((n) =>
        n.name === "http"
          ? [[`${n.data.save_as || "res"}.data`, "hasil API"]]
          : n.name === "code"
            ? [[n.data.save_as || "out", "hasil code"]]
            : n.name === "db"
              ? ["rows", "count"].map((k) => [`${n.data.save_as || "db"}.${k}`, "hasil database"])
            : n.name === "ask"
              ? [[n.data.save_as || "jawaban", "jawaban user"]]
            : n.name === "each"
              ? [[n.data.save_as || "item", "item yang sedang diulang"]]
            : n.name === "set" && n.data.name
              ? [[n.data.name, "variabel"]]
              : [],
      )
    : [];
  // Field dari request webhook yang tertangkap / body contoh
  const sample = ccKind === "webhook" ? lastRequest?.body : null;
  const fromBody = sample && typeof sample === "object" ? Object.keys(sample).slice(0, 12).map((k) => [`body.${k}`, "dari request"]) : [];
  const inCode = Boolean(codeEd);
  $("#ccVars").innerHTML = [...params.map((p) => [p, "parameter"]), ...BASE_VARS[ccKind], ...fromBody, ...made]
    .map(([v, hint]) => `<button type="button" class="var-chip ${hint === "parameter" ? "is-param" : ""}" data-var="${esc(v)}" title="${esc(hint)}">${esc(inCode ? codeVar(v) : `{{${v}}}`)}</button>`)
    .join("");
}

function renderParams() {
  const params = draftParams();
  $("#ccParams").hidden = ccKind !== "chat";
  $("#ccParams").innerHTML = params.length
    ? `<span class="muted">Contoh pesan user:</span> <code>!${esc(triggerWord())} ${params.map((p) => `<b>${esc(p)}</b>`).join(" ")}</code>
       <span class="muted">· parameter terakhir mengambil sisa teks</span>`
    : `<span class="muted">Tanpa parameter. Tambahkan misalnya <code>{id}</code> setelah nama command di bar atas.</span>`;
  $("#ccTestPrefix").textContent = ccKind === "group" ? "👥 Tester:" : `!${triggerWord()}`;
  $$("#ccCanvas .t-trigger .fx-sum").forEach((el) => (el.textContent = nodeSummary("trigger", {})));
  renderVars();
}

const CHAT_EMPTY = `<p class="chat-empty">Ketik argumen lalu tekan Kirim. Node yang dijalankan menyala di canvas.</p>`;

function openCcEditor(c) {
  editingCc = c ?? null;
  ccKind = c?.kind ?? "chat";
  lastRequest = null;
  regenToken = false;
  $("#ccHookSecret").value = c?.hook_secret ?? "";
  $("#ccCron").value = c?.schedule ?? "0 7 * * *";
  loadPreset();
  $("#ccTestBody").value = "";
  $("#ccListenInfo").textContent = "";
  $("#ccTrigger").value = c ? signature(c) : "";
  $("#ccDesc").value = c?.description ?? "";
  $("#ccFolder").value = c?.folder ?? "";
  $("#ccUsage").value = c?.usage ?? "";
  $("#ccCost").value = c?.cost ?? 0;
  $("#ccActive").checked = c?.active ?? true;
  $("#ccOwner").checked = c?.owner_only ?? false;
  $("#ccDelete").hidden = !c;
  lastField = null;
  lastVars = null;
  $("#ccTestArgs").value = "";
  $("#ccChat").innerHTML = CHAT_EMPTY;
  $("#ccTest").hidden = true;
  hidePops();
  ccOpen = true;
  VIEWS.ccedit.title = c ? `!${c.trigger}` : "Command baru";
  setView("ccedit");
  if (!df) initCanvas();
  $("#ccAdd").classList.toggle("collapsed", matchMedia("(max-width: 860px)").matches);
  loadGraph(c ? c.steps : NEW_FLOW[ccKind]);
  closeDrawer();
  applyKind();
  setClean();
  requestAnimationFrame(fitView);
  if (!c) $("#ccTrigger").focus();
}

const ccBody = () => ({
  kind: ccKind,
  schedule: $("#ccCron").value.trim(),
  hook_secret: $("#ccHookSecret").value.trim(),
  regenerate_token: regenToken,
  trigger: $("#ccTrigger").value.trim(),
  description: $("#ccDesc").value.trim(),
  folder: $("#ccFolder").value.trim(),
  usage: $("#ccUsage").value.trim(),
  cost: Number($("#ccCost").value) || 0,
  active: $("#ccActive").checked,
  owner_only: $("#ccOwner").checked,
  steps: exportGraph(),
});

// Cek kolom wajib sebelum kirim ke server: node yang kurang langsung dibuka
function checkGraph() {
  if (!$("#ccTrigger").value.trim()) {
    $("#ccTrigger").focus();
    toast("Nama command wajib diisi", "error");
    return false;
  }
  const bad = liveNodes().find((n) => incomplete(n.name, n.data));
  if (!bad) return true;
  const [field, msg] = nodeProblem(bad.name, bad.data);
  markTrace();
  selectOnCanvas(bad.id);
  $(`#node-${bad.id}`).classList.add("fx-err");
  if (field === "code") codeEd?.focus();
  else if (field) $(`#ccNodeFields [data-f="${field}"]`)?.focus();
  toast(`${NODE_TYPES[bad.name].label}: ${msg}`, "error");
  return false;
}

/* ── Trigger: Pesan WA / Webhook ── */
let regenToken = false; // minta token webhook baru saat simpan berikutnya
const hookUrl = () => (editingCc?.hook_token && editingCc.kind === "webhook" ? `${location.origin}/api/hook/${editingCc.hook_token}` : "");

function applyKind() {
  const hook = ccKind === "webhook";
  const chat = ccKind === "chat";
  $$("#ccKind [data-kind]").forEach((b) => b.classList.toggle("active", b.dataset.kind === ccKind));
  $("#ccHookBox").hidden = !hook;
  $("#ccSchedBox").hidden = ccKind !== "schedule";
  $("#ccGroupBox").hidden = ccKind !== "group";
  $$("#ccTrigPanel .fx-chat-only").forEach((el) => (el.hidden = !chat));
  $("#ccSigPrefix").textContent = { webhook: "webhook", schedule: "jadwal", group: "grup" }[ccKind] ?? "!";
  $("#ccTrigger").placeholder = { webhook: "notif-bayar", schedule: "sapa-pagi", group: "log-chat" }[ccKind] ?? "deletetask {id} {alasan}";
  $("#ccHookTest").hidden = hasChat();
  $("#ccTestBody").hidden = !hook;
  $("#ccHookRun").textContent = hook ? "Jalankan" : "Jalankan sekarang";
  $("#ccChatInput").hidden = !hasChat();
  if (ccKind === "schedule") previewCron();
  $$("#ccAdd [data-add]").forEach((b) => (b.hidden = !allowedIn(NODE_TYPES[b.dataset.add])));
  const url = hookUrl();
  $("#ccHookUrl").value = url;
  $("#ccListen").disabled = !url;
  $("#ccRegen").hidden = !url;
  const secret = $("#ccHookSecret").value.trim();
  $("#ccHookCurl").textContent = [
    `curl -X POST "${url || "https://domain/api/hook/<token>"}"`,
    `  -H "Content-Type: application/json"`,
    ...(secret ? [`  -H "x-webhook-secret: ${secret}"`] : []),
    `  -d '{"nomor": "08123456789", "pesan": "Halo dari webhook"}'`,
  ].join(" \\\n");
  liveNodes().forEach((n) => refreshNode(n.id)); // tanda ⚠️ ikut jenis trigger
  renderParams();
}

$("#ccKind").addEventListener("click", (e) => {
  const k = e.target.closest("[data-kind]")?.dataset.kind;
  if (!k || k === ccKind) return;
  // Command baru yang flow-nya belum diubah: ganti ke contoh flow jenis trigger ini
  const tpl = (g) => JSON.stringify(g.nodes.map(({ id, x, y, ...d }) => Object.entries(d).sort()));
  if (!editingCc && tpl(exportGraph()) === tpl(NEW_FLOW[ccKind])) {
    loadGraph(NEW_FLOW[k]);
    requestAnimationFrame(fitView);
  }
  ccKind = k;
  markDirty();
  applyKind();
});
$("#ccHookSecret").addEventListener("input", () => applyKind());
$("#ccHookCopy").addEventListener("click", () => hookUrl() && copyText(hookUrl(), "URL webhook"));
$("#ccRegen").addEventListener("click", async () => {
  if (!(await confirmDialog("Ganti URL webhook?", "URL lama langsung tidak berlaku. Aplikasi yang memakai URL lama harus diperbarui."))) return;
  regenToken = true;
  $("#ccForm").requestSubmit();
});

// Tunggu 1 request ke URL webhook (long-poll), lalu pakai body-nya sebagai data tes
$("#ccListen").addEventListener("click", async () => {
  if (!editingCc || dirty) return toast("Simpan dulu perubahan sebelum menunggu request tes", "error");
  const btn = $("#ccListen");
  btn.disabled = true;
  btn.textContent = "Menunggu request… (50 detik)";
  $("#ccListenInfo").textContent = "Kirim request ke URL di atas sekarang. Request ini hanya ditangkap, flow tidak dijalankan.";
  try {
    const req = await api(`/custom-commands/${encodeURIComponent(editingCc.id)}/listen`);
    if (req?.method) {
      lastRequest = req;
      $("#ccTestBody").value = JSON.stringify(req.body ?? {}, null, 2);
      $("#ccListenInfo").textContent = `✅ Request ${req.method} diterima. Body sudah diisi di panel Tes, field-nya muncul di daftar variabel.`;
      $("#ccTest").hidden = false;
      renderVars();
    } else $("#ccListenInfo").textContent = "Tidak ada request masuk dalam 50 detik.";
  } catch (error) {
    $("#ccListenInfo").textContent = `Gagal: ${error.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Tunggu request tes";
  }
});
$("#ccHookRun").addEventListener("click", runTest);

// Cari array pertama di hasil tes terakhir untuk contoh loop
function loopSnippet() {
  const src = { ...(lastVars ?? {}), ...(lastRequest ? { body: lastRequest.body } : {}) };
  for (const [k, v] of Object.entries(src)) {
    const [path, arr] = Array.isArray(v?.data) ? [`${k}.data`, v.data] : Array.isArray(v?.rows) ? [`${k}.rows`, v.rows] : Array.isArray(v) ? [k, v] : [];
    if (!arr?.length) continue;
    const first = arr[0];
    const field = first && typeof first === "object" ? Object.keys(first).find((f) => typeof first[f] === "string") ?? Object.keys(first)[0] : "this";
    return `{{#each ${path} limit=20}}\n{{@no}}. {{${field ?? "this"}}}\n{{else}}\nData kosong\n{{/each}}`;
  }
  return "{{#each res.data limit=20}}\n{{@no}}. {{title}}\n{{else}}\nData kosong\n{{/each}}";
}
const insertAt = (field, text) => {
  field.focus();
  document.execCommand("insertText", false, text); // bukan field.value = …, supaya Ctrl+Z tetap jalan
};
// Teks yang diblok dibungkus tanda format WA; tanpa blok, kursor ditaruh di tengah
const wrapSelection = (field, mark) => {
  const sel = field.value.slice(field.selectionStart, field.selectionEnd);
  insertAt(field, mark + sel + mark);
  if (!sel) field.setSelectionRange(field.selectionEnd - mark.length, field.selectionEnd - mark.length);
};

/* ── Saran variabel saat mengetik {{ ── */
const acBox = document.createElement("div");
acBox.className = "fx-pop fx-ac";
// Kata yang sedang diketik di dalam {{ … yang belum ditutup, null kalau kursor di luar
const openWord = (field) => {
  const inner = field.value.slice(0, field.selectionStart).match(/\{\{([^{}|]*)$/)?.[1];
  return inner === undefined || /^\s*[#/]\w*$/.test(inner) ? null : inner.match(/[\w.@]*$/)[0];
};
const insertVar = (field, name) => {
  const cm = field.closest(".CodeMirror")?.CodeMirror;
  if (cm) return cm.replaceSelection(codeVar(name)), cm.focus();
  const word = openWord(field);
  if (word === null) return insertAt(field, `{{${name}}}`);
  const closed = /^[^{}]*\}\}/.test(field.value.slice(field.selectionEnd));
  field.setSelectionRange(field.selectionStart - word.length, field.selectionEnd);
  insertAt(field, name + (closed ? "" : "}}"));
};
// Jalur semua nilai dari tes terakhir: res.data.0.title, db.rows, …
const varPaths = (v, prefix = "", depth = 0) =>
  v && typeof v === "object" && depth < 5
    ? (Array.isArray(v) ? [["0", v[0]]].filter(() => v.length) : Object.entries(v).filter(([k]) => /^\w+$/.test(k)).slice(0, 40)).flatMap(([k, x]) => [prefix + k, ...varPaths(x, `${prefix}${k}.`, depth + 1)])
    : [];
function showSuggest(field) {
  acBox.remove();
  const word = openWord(field);
  if (word === null || /^\d/.test(word)) return;
  const q = word.toLowerCase();
  const names = new Set([...$$("#ccVars [data-var]").map((b) => b.dataset.var), ...varPaths(lastVars)]);
  const list = [...names].filter((n) => n !== word && n.toLowerCase().includes(q)).sort((a, b) => b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q)).slice(0, 8);
  if (!list.length || names.has(word)) return;
  acBox.innerHTML = list.map((n, i) => `<button type="button" tabindex="-1" class="mono ${i ? "" : "active"}" data-ac="${esc(n)}">${esc(n)}</button>`).join("");
  acBox.style.top = `${field.offsetTop + field.offsetHeight + 4}px`;
  field.closest(".field").append(acBox);
}
acBox.addEventListener("mousedown", (e) => e.preventDefault());
acBox.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ac]");
  if (b) insertVar(lastField, b.dataset.ac);
});
$("#ccNodeFields").addEventListener("focusout", () => acBox.remove());
$("#ccNodeFields").addEventListener("keydown", (e) => {
  const mark = (e.ctrlKey || e.metaKey) && { b: "*", i: "_" }[e.key.toLowerCase()];
  if (mark && e.target.matches('[data-f="text"], [data-f="caption"]')) {
    e.preventDefault();
    return wrapSelection(e.target, mark);
  }
  if (!acBox.isConnected || e.isComposing) return;
  const items = [...acBox.children];
  const at = items.findIndex((b) => b.classList.contains("active"));
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    items[at].classList.remove("active");
    items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].classList.add("active");
  } else if (e.key === "Enter" || e.key === "Tab") insertVar(e.target, items[at].dataset.ac);
  else if (e.key === "Escape") acBox.remove();
  else return;
  e.preventDefault();
  e.stopPropagation(); // Escape jangan ikut menutup panel
});

$("#ccNodeFields").addEventListener("mousedown", (e) => e.target.closest(".fx-tools") && e.preventDefault());
$("#ccNodeFields").addEventListener("click", async (e) => {
  const tool = e.target.closest(".fx-tools button");
  if (tool) {
    const field = tool.closest(".field").querySelector("textarea");
    if (tool.dataset.wrap) return wrapSelection(field, tool.dataset.wrap);
    insertAt(field, "{{angka * 2}}");
    const end = field.selectionEnd;
    return field.setSelectionRange(end - 11, end - 6); // blok kata "angka" supaya langsung bisa diganti
  }
  if (e.target.closest("[data-db-view]")) return viewTable();
  if (!e.target.closest("[data-snippet]")) return;
  const field = $('#ccNodeFields [data-f="text"]');
  if (field) insertAt(field, loopSnippet());
});
async function viewTable() {
  const table = $('#ccNodeFields [data-f="table"]').value.trim();
  const box = $("#ccDbView");
  if (!table) return toast("Isi nama tabel dulu", "error");
  try {
    const { count, rows } = await api(`/custom-db/${encodeURIComponent(table)}`);
    const cols = tableCols(rows);
    box.innerHTML = count
      ? `<p class="muted cc-hint">${num(count)} baris${count > rows.length ? `, ditampilkan ${rows.length} terbaru` : ""}</p>
         <table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
         <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${cellText(r, c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
      : `<p class="muted cc-hint">Tabel masih kosong.</p>`;
  } catch (error) {
    toast(error.message, "error");
  }
}
/* ── Editor kode (CodeMirror): node Code & Edit sebagai JSON ── */
let codeEd = null; // editor node Code yang sedang terbuka
let codeError = null; // { node, line, message } dari tes terakhir
const codeVar = (name) => `vars.${name}`.replace(/\.(\d+)/g, "[$1]");
const codeBox = (textarea) => `<div class="code-box">
  <div class="code-bar"><span class="mono">JavaScript</span>
    <button type="button" data-code="indent" title="Rapikan indentasi">${icon("indent")}<span class="hide-sm">Rapikan</span></button>
    <button type="button" data-code="copy" title="Salin kode">${icon("copy")}<span class="hide-sm">Salin</span></button>
    <button type="button" data-code="run" class="is-run" title="Jalankan tes (Ctrl+Enter)">${icon("play")}Tes</button></div>
  ${textarea}</div>`;

const makeEditor = (textarea, mode) =>
  CodeMirror.fromTextArea(textarea, {
    mode,
    lineNumbers: true,
    lineWrapping: true,
    tabSize: 2,
    matchBrackets: true,
    autoCloseBrackets: true,
    styleActiveLine: true,
    viewportMargin: Infinity, // semua baris digambar supaya Ctrl+F browser menemukan semuanya
    extraKeys: {
      Tab: (cm) => cm.execCommand(cm.somethingSelected() ? "indentMore" : "insertSoftTab"),
      "Shift-Tab": "indentLess",
      "Ctrl-/": "toggleComment",
      "Cmd-/": "toggleComment",
    },
  });

/** Tandai baris yang salah + pesannya; hilang begitu isinya diubah. */
function markLine(cm, line, message) {
  if (line < 0 || line >= cm.lineCount()) return;
  const note = document.createElement("div");
  note.className = "cm-note";
  note.textContent = message;
  const mark = cm.addLineClass(line, "wrap", "cm-bad");
  const widget = cm.addLineWidget(line, note);
  const clear = () => {
    cm.removeLineClass(mark, "wrap", "cm-bad");
    widget.clear();
    cm.off("change", clear);
  };
  cm.on("change", clear);
  cm.scrollIntoView({ line, ch: 0 }, 60);
  return clear;
}

let clearCodeError = null;
function showCodeError() {
  clearCodeError?.();
  clearCodeError = codeError?.node === curNode ? markLine(codeEd, codeError.line, codeError.message) : null;
}

// Saran setelah "vars": nama variabel flow + isi hasil tes terakhir
const hintVars = (cm) => {
  const cur = cm.getCursor();
  const typed = cm.getLine(cur.line).slice(0, cur.ch).match(/\bvars[\w.[\]]*$/)?.[0];
  if (!typed) return null;
  const names = new Set([...$$("#ccVars [data-var]").map((b) => b.dataset.var), ...varPaths(lastVars)].map(codeVar));
  const list = [...names].filter((n) => n !== typed && n.toLowerCase().startsWith(typed.toLowerCase())).slice(0, 30);
  return { list, from: { line: cur.line, ch: cur.ch - typed.length }, to: cur };
};

function mountCode(id) {
  const cm = makeEditor($('#ccNodeFields [data-f="code"]'), "javascript");
  clearCodeError = null; // milik editor sebelumnya
  cm.on("change", () => {
    df.drawflow.drawflow.Home.data[id].data.code = cm.getValue();
    codeError = null;
    refreshNode(id);
    $(`#node-${id}`).classList.remove("fx-err");
    markDirty();
  });
  cm.on("inputRead", (_, ch) => /[\w.]$/.test(ch.text.at(-1)) && cm.showHint({ hint: hintVars, completeSingle: false }));
  cm.addKeyMap({ "Ctrl-Space": () => cm.showHint({ hint: hintVars, completeSingle: false }) });
  return cm;
}
$("#ccNodeFields").addEventListener("click", (e) => {
  const act = e.target.closest("[data-code]")?.dataset.code;
  if (act === "run") openTest(true);
  if (act === "copy") copyText(codeEd.getValue(), "Kode");
  if (act === "indent") codeEd.operation(() => codeEd.eachLine((l) => codeEd.indentLine(l.lineNo())));
});
$("#ccNodeWide").addEventListener("click", () => {
  $("#ccDrawer").classList.toggle("full");
  codeEd?.refresh();
});

/* ── Trigger jadwal: preset → cron ── */
const DAYS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const PRESETS = [
  ["minutes", /^\*\/(\d+) \* \* \* \*$/],
  ["hourly", /^(\d+) \* \* \* \*$/],
  ["daily", /^(\d+) (\d+) \* \* \*$/],
  ["weekly", /^(\d+) (\d+) \* \* ([\d,]+)$/],
  ["monthly", /^(\d+) (\d+) (\d+) \* \*$/],
];
const pad2 = (n) => String(n).padStart(2, "0");
const timeInput = (h, m) => `<label class="field"><span>Jam (WIB)</span><input type="time" data-p="time" value="${pad2(h)}:${pad2(m)}" /></label>`;

// Isi kolom preset dari cron yang ada (kalau bentuknya cocok salah satu preset)
function loadPreset() {
  const cron = $("#ccCron").value.trim();
  const [preset, m] = PRESETS.map(([p, re]) => [p, cron.match(re)]).find(([, m]) => m) ?? ["custom", null];
  $("#ccPreset").value = preset;
  const v = m ? m.slice(1).map(Number) : [];
  $("#ccPresetFields").innerHTML = {
    minutes: `<label class="field"><span>Setiap … menit</span><input type="number" min="1" max="59" data-p="n" value="${v[0] ?? 15}" /></label>`,
    hourly: `<label class="field"><span>Pada menit ke-</span><input type="number" min="0" max="59" data-p="min" value="${v[0] ?? 0}" /></label>`,
    daily: timeInput(v[1] ?? 7, v[0] ?? 0),
    weekly:
      `<div class="field"><span>Hari</span><div class="fx-days">${DAYS.map((d, i) => `<label><input type="checkbox" data-p="day" value="${i}" ${(m?.[3] ? m[3].split(",").map(Number) : [1, 2, 3, 4, 5]).includes(i) ? "checked" : ""}/><span>${d}</span></label>`).join("")}</div></div>` +
      timeInput(v[1] ?? 7, v[0] ?? 0),
    monthly: `<label class="field"><span>Tanggal</span><input type="number" min="1" max="31" data-p="date" value="${v[2] ?? 1}" /></label>` + timeInput(v[1] ?? 8, v[0] ?? 0),
    custom: "",
  }[preset];
}

// Kolom preset → tulis cron
function buildCron() {
  const get = (k) => $(`#ccPresetFields [data-p="${k}"]`)?.value;
  const [h, mi] = (get("time") || "07:00").split(":").map(Number);
  const days = $$('#ccPresetFields [data-p="day"]:checked').map((c) => c.value);
  const cron = {
    minutes: `*/${Math.min(59, Math.max(1, Number(get("n")) || 15))} * * * *`,
    hourly: `${Number(get("min")) || 0} * * * *`,
    daily: `${mi} ${h} * * *`,
    weekly: `${mi} ${h} * * ${days.join(",") || "1"}`,
    monthly: `${mi} ${h} ${Number(get("date")) || 1} * *`,
  }[$("#ccPreset").value];
  if (cron) $("#ccCron").value = cron;
  previewCron();
  markDirty();
}

let cronTimer;
function previewCron() {
  clearTimeout(cronTimer);
  cronTimer = setTimeout(async () => {
    const expr = $("#ccCron").value.trim();
    $$("#ccCanvas .t-trigger .fx-sum").forEach((el) => (el.textContent = nodeSummary("trigger", {})));
    try {
      const { next } = await api(`/custom-commands/cron-preview?expr=${encodeURIComponent(expr)}`);
      const fmt = (iso) => new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      $("#ccCronNext").className = "cc-hint fx-next";
      $("#ccCronNext").textContent = next.length ? `Jalan berikutnya: ${next.map(fmt).join(" · ")} WIB` : "Tidak ada jadwal dalam 1 tahun ke depan";
    } catch (error) {
      $("#ccCronNext").className = "cc-hint fx-next danger-text";
      $("#ccCronNext").textContent = `⚠️ ${error.message}`;
    }
  }, 250);
}

const PRESET_DEFAULT = { minutes: "*/15 * * * *", hourly: "0 * * * *", daily: "0 7 * * *", weekly: "0 7 * * 1,2,3,4,5", monthly: "0 8 1 * *" };
$("#ccPreset").addEventListener("change", () => {
  const preset = $("#ccPreset").value;
  if (preset === "custom") {
    $("#ccPresetFields").innerHTML = "";
    $("#ccCron").focus();
  } else {
    $("#ccCron").value = PRESET_DEFAULT[preset];
    loadPreset(); // kolom preset diisi dari cron bawaan
  }
  previewCron();
  markDirty();
});
$("#ccPresetFields").addEventListener("input", buildCron);
$("#ccCron").addEventListener("input", () => {
  $("#ccPreset").value = "custom";
  $("#ccPresetFields").innerHTML = "";
  previewCron();
});

$("#addCcBtn").addEventListener("click", () => openCcEditor());
$("[data-new-cc]").addEventListener("click", () => openCcEditor());
$("#ccSearch").addEventListener("input", renderCustom);

/* ── Folder ── */
let editingFolder = ""; // "" = folder baru
function openFolderModal(folder = "") {
  if (!state.custom.length) return toast("Buat command dulu, baru dikelompokkan ke folder", "error");
  editingFolder = folder;
  $("#folderTitle").textContent = folder ? "Atur folder" : "Buat folder";
  $("#folderName").value = folder;
  $("#folderDel").hidden = !folder;
  $("#folderItems").innerHTML = state.custom
    .map((c) => `<label><input type="checkbox" value="${esc(c.id)}" ${folder && c.folder === folder ? "checked" : ""} /><span class="mono">${esc(c.kind === "chat" ? `!${c.trigger}` : c.trigger)}</span>${c.folder && c.folder !== folder ? `<small class="muted">di ${esc(c.folder)}</small>` : ""}</label>`)
    .join("");
  $("#folderModal").showModal();
}
async function saveFolder(folder, ids) {
  try {
    await api("/custom-folders", { method: "PUT", body: { from: editingFolder, folder, ids } });
    openFolders.delete(editingFolder);
    openFolders.add(folder);
    $("#folderModal").close();
    toast(ids.length ? "Folder disimpan" : "Folder dihapus, command-nya tetap ada");
    loadAll({ silent: true });
  } catch (error) {
    toast(error.message, "error");
  }
}
$("#ccFolderNew").addEventListener("click", () => openFolderModal());
$("#folderDel").addEventListener("click", () => saveFolder(editingFolder, []));
$("#folderForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const ids = $$("#folderItems input:checked").map((i) => i.value);
  if (!ids.length) return toast(editingFolder ? "Pilih minimal 1 command, atau klik Hapus folder" : "Pilih minimal 1 command", "error");
  saveFolder($("#folderName").value.trim(), ids);
});
$("#ccGrid").addEventListener("click", (e) => {
  if (e.target.closest("[data-edit-folder]")) {
    e.preventDefault(); // jangan ikut buka/tutup folder
    return openFolderModal(e.target.closest(".cc-folder").dataset.folder);
  }
  const folder = e.target.closest(".cc-folder > summary")?.parentElement;
  if (folder) return openFolders[folder.open ? "delete" : "add"](folder.dataset.folder); // open = keadaan sebelum klik ini
  const el = e.target.closest("[data-edit-cc]");
  if (el) openCcEditor(state.custom.find((c) => c.id === el.dataset.editCc));
});
$("#ccBack").addEventListener("click", () => setView("custom"));

/* ── Ekspor / impor JSON ── */
const toJson = (list) => {
  // hook_token & hook_secret sengaja tidak ikut: file ini biasa dibagikan
  const commands = list.map(({ kind, trigger, folder, description, usage, cost, owner_only, schedule, steps }) => ({
    kind, trigger, folder: folder || undefined, description, usage, cost, owner_only, schedule: kind === "schedule" ? schedule : undefined, steps,
  }));
  return JSON.stringify({ version: 1, commands }, null, 2);
};

function exportCommands(list, name) {
  const url = URL.createObjectURL(new Blob([toJson(list)], { type: "application/json" }));
  Object.assign(document.createElement("a"), { href: url, download: `${name}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Diekspor. Cek dulu API key di node Hit API / Code sebelum file dibagikan");
}

const JSON_START = /\{\s*"/;
function parseJson(text) {
  try {
    // Jawaban AI sering dibungkus kalimat / ```json: ambil dari `{ "` pertama sampai } terakhir
    return JSON.parse(text.slice(text.search(JSON_START), text.lastIndexOf("}") + 1));
  } catch (error) {
    throw new Error(`JSON tidak valid: ${error.message}`);
  }
}

/** Teks JSON → daftar command; throw dengan pesan untuk user kalau formatnya salah. */
function parseCommands(text) {
  const data = parseJson(text);
  if (data?.version !== 1 || !Array.isArray(data.commands)) throw new Error('Format salah: harus berisi "version": 1 dan "commands"');
  return data.commands;
}

async function importCommands(text) {
  let commands;
  try {
    commands = parseCommands(text);
  } catch (error) {
    return error.message;
  }
  const failed = [];
  for (const c of commands) {
    try {
      // Nonaktif dulu: jadwal & trigger grup dari file orang lain tidak boleh langsung jalan
      await api("/custom-commands", { method: "POST", body: { ...c, active: false } });
    } catch (error) {
      failed.push(`${c?.trigger ?? "?"}: ${error.message}`);
    }
  }
  const ok = commands.length - failed.length;
  loadAll({ silent: true });
  return [
    `${ok} command diimpor${ok ? " (nonaktif, cek dulu lalu aktifkan di editor)" : ""}.`,
    ...(failed.length ? [`${failed.length} dilewati → ${failed.join("; ")}`] : []),
  ].join(" ");
}

/** Cek yang bisa merusak canvas; isi kolom node dicek saat simpan seperti biasa. */
function graphError(steps) {
  const { nodes, edges = [] } = steps ?? {};
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return 'steps harus berisi "nodes" dan "edges"';
  const types = new Map();
  for (const n of nodes) {
    if (!Object.hasOwn(NODE_TYPES, n?.type)) return `Tipe node "${n?.type}" tidak dikenal`;
    if (n.id === undefined || types.has(String(n.id))) return `ID node "${n.id}" kosong atau dipakai dua kali`;
    types.set(String(n.id), n.type);
  }
  if (nodes.filter((n) => n.type === "trigger").length !== 1) return "Harus ada tepat 1 node trigger";
  for (const e of edges) {
    const [from, to] = [types.get(String(e?.from)), types.get(String(e?.to))];
    if (!from || !to || from === "stop" || to === "trigger") return `Garis "${e?.from}" → "${e?.to}" tidak valid`;
    if (!(BRANCHES[from] ? ["true", "false"] : ["out", undefined]).includes(e.port)) return `Port garis "${e.from}" → "${e.to}" harus ${BRANCHES[from] ? '"true" atau "false"' : '"out"'}`;
  }
  return null;
}

/** Ganti isi editor dengan satu command dari JSON (belum disimpan). */
function applyJson(text) {
  const commands = parseCommands(text);
  if (commands.length !== 1) throw new Error("Editor ini hanya untuk 1 command. Untuk beberapa sekaligus, pakai Impor di daftar command");
  const c = commands[0];
  const kind = c?.kind ?? ccKind;
  if (!Object.hasOwn(NEW_FLOW, kind)) throw new Error(`kind "${kind}" tidak dikenal`);
  const error = graphError(c?.steps);
  if (error) throw new Error(error);
  // Yang tidak ditulis di JSON tetap seperti sebelumnya, supaya "khusus owner" / biaya tidak hilang diam-diam
  for (const [key, sel] of [["trigger", "#ccTrigger"], ["folder", "#ccFolder"], ["description", "#ccDesc"], ["usage", "#ccUsage"], ["cost", "#ccCost"], ["schedule", "#ccCron"]]) {
    if (c[key] !== undefined) $(sel).value = c[key] ?? "";
  }
  if (c.owner_only !== undefined) $("#ccOwner").checked = Boolean(c.owner_only);
  ccKind = kind;
  loadPreset();
  loadGraph({
    nodes: c.steps.nodes.map(({ id, type, x, y, ...data }) => ({
      ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v !== null && typeof v === "object" ? JSON.stringify(v) : String(v ?? "")])),
      id, type, x: Number(x) || 0, y: Number(y) || 0,
    })),
    edges: c.steps.edges ?? [],
  });
  closeDrawer();
  applyKind();
  renderVars();
  markDirty();
  requestAnimationFrame(fitView);
}

let jsonEd = null; // dibuat saat "Edit sebagai JSON" pertama dibuka
let clearJsonError = null;
$("#jsonForm").addEventListener("submit", (e) => {
  e.preventDefault();
  clearJsonError?.();
  const text = jsonEd.getValue();
  try {
    applyJson(text);
    $("#jsonModal").close();
    toast("JSON diterapkan. Cek flow-nya, lalu Simpan");
  } catch (error) {
    $("#ccEditInfo").textContent = error.message;
    // Nomor baris dari browser dihitung dari awal JSON, bukan awal teks (jawaban AI bisa berkalimat pembuka)
    const line = error.message.match(/\bline (\d+)/)?.[1];
    const skipped = text.slice(0, Math.max(0, text.search(JSON_START))).split("\n").length;
    clearJsonError = line ? markLine(jsonEd, skipped + Number(line) - 2, "JSON salah di sekitar baris ini") : null;
  }
});
$("#ccEditCopy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(jsonEd.getValue());
    $("#ccEditInfo").textContent = "Disalin. Hapus API key asli sebelum ditempel ke AI.";
  } catch {
    $("#ccEditInfo").textContent = "Gagal menyalin, pilih teksnya lalu salin manual.";
  }
});

$("#ccExport").addEventListener("click", () =>
  state.custom.length ? exportCommands(state.custom.map((c) => ({ ...c, trigger: signature(c) })), "semua-command") : toast("Belum ada command untuk diekspor", "error"),
);
$("#ccImport").addEventListener("click", () => {
  $("#importForm").reset();
  $("#ccImportInfo").textContent = "";
  $("#importModal").showModal();
});
$("#ccFile").addEventListener("change", async (e) => {
  if (e.target.files[0]) $("#ccJson").value = await e.target.files[0].text();
});
$("#importForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#ccImportOk").disabled = true;
  $("#ccImportInfo").textContent = await importCommands($("#ccJson").value);
  $("#ccImportOk").disabled = false;
});
async function copyGuide(file, info, extra = "") {
  try {
    const res = await fetch(file);
    if (!res.ok) throw new Error();
    const [head, tail] = (await res.text()).split("## Permintaan saya");
    await navigator.clipboard.writeText(`${head}${extra}## Permintaan saya${tail}`);
    info.textContent = "Panduan disalin. Tempel ke AI, lalu tulis permintaanmu di bawahnya.";
  } catch {
    info.textContent = "Gagal menyalin, pakai Unduh .md.";
  }
}
$("#ccGuide").addEventListener("click", () => copyGuide("workflow-ai.md", $("#ccImportInfo")));
$("#ccTrigger").addEventListener("input", renderParams);
$("#ccForm").addEventListener("input", (e) => !e.target.closest("#ccTest") && markDirty());

// Palette: tarik ke canvas, atau klik → node baru setelah node terpilih (atau node terakhir)
$("#ccPalToggle").addEventListener("click", () => {
  const collapsed = $("#ccAdd").classList.toggle("collapsed");
  $("#ccPalToggle").setAttribute("aria-expanded", String(!collapsed));
});
$("#ccAdd").addEventListener("dragstart", (e) => {
  const b = e.target.closest("[data-add]");
  if (b) e.dataTransfer.setData("text/x-node", b.dataset.add);
});
$("#ccCanvas").addEventListener("dragover", (e) => e.preventDefault());
$("#ccCanvas").addEventListener("drop", (e) => {
  const type = e.dataTransfer.getData("text/x-node");
  if (!NODE_TYPES[type]) return;
  e.preventDefault();
  const r = df.precanvas.getBoundingClientRect();
  const id = addNode(type, (e.clientX - r.x) / df.zoom - 20, (e.clientY - r.y) / df.zoom - 20, newData(type));
  selectOnCanvas(id);
  renderVars();
});
$("#ccAdd").addEventListener("click", (e) => {
  const b = e.target.closest("[data-add]");
  if (!b) return;
  const nodes = liveNodes();
  const from = nodes.find((n) => String(n.id) === curNode && Object.keys(n.outputs).length) || nodes.filter((n) => Object.keys(n.outputs).length).at(-1);
  if (from) return addAfter(String(from.id), "output_1", b.dataset.add);
  selectOnCanvas(addNode(b.dataset.add, 300, 160, newData(b.dataset.add)));
});
$("#ccPicker").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pick]");
  if (!b) return;
  hidePops();
  addAfter(pickFrom.node, pickFrom.port, b.dataset.pick);
});
$(".fx-zoom").addEventListener("click", (e) => {
  const z = e.target.closest("[data-zoom]")?.dataset.zoom;
  if (z === "fit") fitView();
  else if (z) df[`zoom_${z}`]();
});

$("#ccMenuBtn").addEventListener("click", () => {
  $("#ccPicker").hidden = true;
  $("#ccMenu").hidden = !$("#ccMenu").hidden;
});
$("#ccMenu").addEventListener("click", (e) => {
  const m = e.target.closest("[data-menu]")?.dataset.menu;
  hidePops();
  if (m === "settings") selectOnCanvas(liveNodes().find((n) => n.name === "trigger").id);
  if (m === "fit") fitView();
  if (m === "json") {
    $("#ccEditInfo").textContent = "";
    $("#jsonModal").showModal();
    jsonEd ??= makeEditor($("#ccEditJson"), { name: "javascript", json: true });
    jsonEd.setValue(toJson([ccBody()]));
    jsonEd.clearHistory();
    jsonEd.refresh();
    jsonEd.focus();
  }
  if (m === "export" && checkGraph()) exportCommands([ccBody()], `command-${triggerWord()}`);
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".fx-menu, #ccPicker, .fx-plus")) hidePops();
});

// Panel node → simpan ke data node + perbarui tampilan node di canvas
$("#ccNodeFields").addEventListener("input", (e) => {
  const f = e.target.dataset.f;
  if (!f || !curNode) return;
  const n = df.drawflow.drawflow.Home.data[curNode];
  n.data[f] = e.target.value;
  refreshNode(curNode);
  $(`#node-${curNode}`).classList.remove("fx-err");
  if (["save_as", "name"].includes(f)) renderVars();
  if (f === "op") return openDrawer(curNode); // kolom yang tampil ikut operasi
  if (e.target.matches("input, textarea")) showSuggest(e.target);
});
$("#ccNodeDel").addEventListener("click", () => curNode && df.removeNodeId(`node-${curNode}`));
$("#ccDrawerClose").addEventListener("click", unselect);

function openTest(run) {
  $("#ccTest").hidden = false;
  if (run) runTest();
}
$("#ccTestToggle").addEventListener("click", () => {
  $("#ccTest").hidden = !$("#ccTest").hidden;
  if (!$("#ccTest").hidden) $("#ccTestArgs").focus();
});
$("#ccTestClose").addEventListener("click", () => ($("#ccTest").hidden = true));

document.addEventListener("keydown", (e) => {
  if (state.view !== "ccedit" || e.defaultPrevented) return;
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !$("dialog[open]")) {
    e.preventDefault();
    openTest(true);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    $($("#jsonModal").open ? "#jsonForm" : "#ccForm").requestSubmit();
  } else if (e.key === "Escape") {
    if (!$("#ccPicker").hidden || !$("#ccMenu").hidden) hidePops();
    else if (!$("#ccDrawer").hidden) unselect();
    else $("#ccTest").hidden = true;
  }
});
window.addEventListener("beforeunload", (e) => state.view === "ccedit" && dirty && e.preventDefault());

// Ingat kolom teks terakhir yang fokus supaya chip variabel bisa disisipkan ke sana
$("#ccForm").addEventListener("focusin", (e) => {
  if (e.target.matches("#ccNodeFields input, #ccNodeFields textarea, #ccUsage")) lastField = e.target;
});
// mousedown dicegah supaya fokus kolom tidak hilang saat chip diklik
$("#ccVars").addEventListener("mousedown", (e) => e.target.closest("[data-var]") && e.preventDefault());
$("#ccVars").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-var]");
  if (!chip) return;
  if (!lastField || !document.contains(lastField)) return copyText(`{{${chip.dataset.var}}}`, "Variabel");
  insertVar(lastField, chip.dataset.var);
});

const toLabel = (to) => (to ? `<div class="bubble-to">→ ${esc(to.replace("@s.whatsapp.net", ""))}</div>` : "");
const bubble = (o) =>
  ({
    reply: () => `<div class="bubble bot">${toLabel(o.to)}${esc(o.text)}</div>`,
    image: () =>
      `<div class="bubble bot">${toLabel(o.to)}<img src="${esc(o.url)}" alt=""${o.sticker ? ' class="sticker"' : ""} loading="lazy" onerror="this.replaceWith('🖼️ ' + this.src)" />${o.caption ? `<div>${esc(o.caption)}</div>` : ""}</div>`,
    file: () => `<div class="bubble bot">${toLabel(o.to)}📎 ${esc(o.op)}: ${esc(o.name || o.url)}${o.caption && o.op !== "audio" ? `<div>${esc(o.caption)}</div>` : ""}</div>`,
    delay: () => `<div class="bubble sys">${o.typing ? "✍️ sedang mengetik…" : "⏳ jeda"} ${esc(o.seconds)} detik</div>`,
    answer: () => `<div class="bubble user">${esc(o.text)}</div>`,
    react: () => `<div class="bubble react">${esc(o.emoji)}</div>`,
    respond: () => `<div class="bubble sys"><b>↩️ Respon ${esc(o.status)}</b>\n${esc(o.body)}</div>`,
    log: () => `<div class="bubble sys mono"><b>💻 console.log</b>\n${esc(o.lines.join("\n"))}</div>`,
  })[o.type]?.() ?? "";

function markTrace(trace = [], failed = false) {
  $$("#ccCanvas .fx-ran, #ccCanvas .fx-err").forEach((el) => el.classList.remove("fx-ran", "fx-err"));
  trace.forEach((id, i) => $(`#node-${id.slice(1)}`)?.classList.add(failed && i === trace.length - 1 ? "fx-err" : "fx-ran"));
}

async function runTest() {
  if (!checkGraph()) return;
  const hook = ccKind === "webhook";
  const btn = hasChat() ? $("#ccTestBtn") : $("#ccHookRun");
  if (btn.disabled) return; // tes sebelumnya masih jalan
  const args = $("#ccTestArgs").value.trim();
  let request;
  if (hook) {
    try {
      const raw = $("#ccTestBody").value.trim();
      request = { body: raw ? JSON.parse(raw) : {}, query: lastRequest?.query ?? {}, headers: lastRequest?.headers ?? {}, method: lastRequest?.method ?? "POST" };
    } catch {
      return toast("Body contoh harus JSON yang valid", "error");
    }
  }
  const sent = hook
    ? `🪝 ${request.method} ${JSON.stringify(request.body)}`
    : ccKind === "schedule"
      ? `⏰ Jalankan sekarang (${$("#ccCron").value.trim()})`
      : `${$("#ccTestPrefix").textContent} ${args}`.trim();
  btn.disabled = true;
  codeError = null;
  markTrace();
  $("#ccChat").innerHTML = `<div class="bubble user">${esc(sent)}</div><div class="bubble bot typing">mengetik…</div>`;
  try {
    const r = await api("/custom-commands/test", { method: "POST", body: { ...ccBody(), args, request } });
    $("#ccChat").innerHTML =
      `<div class="bubble user">${esc(sent)}</div>` +
      (r.output.map(bubble).join("") || `<p class="chat-empty">Bot tidak mengirim apa-apa.</p>`) +
      (r.error ? `<div class="bubble error">❌ ${esc(r.error)}</div>` : "") +
      (r.trace.length ? `<p class="chat-empty">Klik node yang menyala untuk melihat datanya.</p>` : "");
    markTrace(r.trace, Boolean(r.error));
    lastVars = r.vars;
    const bad = r.error?.match(/^Code baris (\d+): ([\s\S]*)/);
    if (bad) codeError = { node: r.trace.at(-1).slice(1), line: bad[1] - 1, message: bad[2] };
    if (curNode) renderNodeOut();
  } catch (error) {
    $("#ccChat").innerHTML = `<div class="bubble user">${esc(sent)}</div><div class="bubble error">❌ ${esc(error.message)}</div>`;
  } finally {
    btn.disabled = false;
  }
}
$("#ccTestBtn").addEventListener("click", runTest);
$("#ccTestArgs").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runTest();
  }
});

$("#ccForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!checkGraph()) return;
  try {
    const saved = editingCc
      ? await api(`/custom-commands/${encodeURIComponent(editingCc.id)}`, { method: "PUT", body: ccBody() })
      : await api("/custom-commands", { method: "POST", body: ccBody() });
    toast(saved.kind === "webhook" ? "Webhook disimpan, URL langsung aktif" : "Command disimpan, langsung aktif di bot");
    editingCc = saved;
    regenToken = false;
    applyKind();
    setClean();
    $("#ccDelete").hidden = false;
    VIEWS.ccedit.title = `!${saved.trigger}`;
    loadAll({ silent: true });
  } catch (error) {
    toast(error.message, "error");
  }
});

$("#ccDelete").addEventListener("click", async () => {
  if (!editingCc) return;
  if (!(await confirmDialog("Hapus command?", `!${editingCc.trigger} akan dihapus dan bot langsung berhenti merespon command ini.`))) return;
  try {
    await api(`/custom-commands/${encodeURIComponent(editingCc.id)}`, { method: "DELETE" });
    toast("Command dihapus");
    setClean();
    setView("custom");
    loadAll({ silent: true });
  } catch (error) {
    toast(error.message, "error");
  }
});

/* ═══════════════ Tabel (database mini) ═══════════════ */
const MAX_SHOWN = 200; // baris yang digambar sekaligus; sisanya lewat pencarian
let tables = []; // [{ name, count }]
let curTable = null;
let tableRows = [];
let editingRow = null;

// Nilai kolom selalu teks; objek = baris tabel lain hasil relasi, bukan kolom
function tableCols(rows) {
  const cols = new Set(rows.flatMap((r) => Object.keys(r).filter((c) => typeof r[c] !== "object")));
  ["id", "dibuat"].forEach((c) => cols.delete(c));
  return ["id", ...cols, "dibuat"];
}
const rowLabel = (row) => Object.entries(row).find(([c, v]) => !["id", "dibuat"].includes(c) && typeof v !== "object" && v)?.[1] ?? "";
// Kolom relasi: "3 · Makanan"
const cellText = (r, c) => {
  const target = c.endsWith("_id") && r[c.slice(0, -3)];
  return esc(r[c] ?? "") + (target && typeof target === "object" ? ` <span class="muted">· ${esc(rowLabel(target))}</span>` : "");
};
const tablePath = (name, id) => `/custom-db/${encodeURIComponent(name)}${id === undefined ? "" : `/${id}`}`;

async function loadTables(select = curTable) {
  try {
    tables = await api("/custom-db");
    curTable = tables.find((t) => t.name === select)?.name ?? tables[0]?.name ?? null;
    const name = curTable;
    const { rows } = name ? await api(`${tablePath(name)}?limit=5000`) : { rows: [] };
    if (name !== curTable) return; // tabel lain sudah dipilih selagi menunggu
    tableRows = rows;
    renderTable();
  } catch (error) {
    toast(error.message, "error");
  }
}

function renderTable() {
  $("#tbSelect").innerHTML = tables.map((t) => `<option value="${esc(t.name)}" ${t.name === curTable ? "selected" : ""}>${esc(t.name)} (${num(t.count)})</option>`).join("");
  $("#tbSelect").hidden = $("#tbAdd").hidden = $("#tbDrop").hidden = !curTable;
  const q = $("#tbSearch").value.trim().toLowerCase();
  const cols = tableCols(tableRows);
  const list = tableRows.filter((r) => !q || cols.some((c) => cellText(r, c).toLowerCase().includes(esc(q))));
  const shown = list.slice(0, MAX_SHOWN);
  $("#tbHead").innerHTML = curTable ? `<tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}<th class="actions-col"></th></tr>` : "";
  $("#tbBody").innerHTML = shown
    .map(
      (r) => `<tr>${cols.map((c) => `<td class="${c === "id" ? "mono" : c === "dibuat" ? "muted" : ""}" data-label="${esc(c)}"><div class="tb-cell">${cellText(r, c)}</div></td>`).join("")}
        <td class="cell-actions-td"><div class="cell-actions">
          <button class="icon-btn" data-edit-row="${r.id}" title="Edit" aria-label="Edit baris ${r.id}"><svg><use href="#i-edit"/></svg></button>
          <button class="icon-btn danger" data-del-row="${r.id}" title="Hapus" aria-label="Hapus baris ${r.id}"><svg><use href="#i-trash"/></svg></button>
        </div></td></tr>`,
    )
    .join("");
  $("#tbEmpty").hidden = list.length > 0;
  $("#tbEmpty").textContent = curTable ? "Tidak ada baris yang cocok." : "Belum ada tabel. Klik “Tabel baru”, atau pakai node Database di command.";
  $("#tbCount").textContent = curTable ? `Menampilkan ${num(shown.length)} dari ${num(list.length)} baris${list.length > shown.length ? ", pakai pencarian untuk sisanya" : ""}` : "";
}

const newColField = () =>
  `<div class="row-2"><label class="field"><span>Nama kolom</span><input class="mono" data-new-col placeholder="nama" autocomplete="off" /></label>
    <label class="field"><span>Isi</span><textarea rows="1"></textarea></label></div>`;

// row kosong = baris baru; isNew = sekalian bikin tabel baru
async function openRowModal(row, isNew = false) {
  editingRow = row ?? null;
  const name = curTable;
  const cols = isNew ? [] : tableCols(tableRows).filter((c) => !["id", "dibuat"].includes(c));
  // Kolom xxx_id yang tabelnya ada → pilihan dari isi tabel itu
  const options = {};
  try {
    for (const c of cols) {
      const target = c.endsWith("_id") && tables.find((t) => t.name === c.slice(0, -3));
      if (target) options[c] = (await api(`${tablePath(target.name)}?limit=5000`)).rows;
    }
  } catch (error) {
    return toast(error.message, "error");
  }
  if (name !== curTable) return;
  $("#rowModalTitle").textContent = isNew ? "Tabel baru" : row ? `Edit ${name} #${row.id}` : `Tambah ke ${name}`;
  $("#rowTableBox").hidden = !isNew;
  $("#rowTable").value = isNew ? "" : name;
  $("#rowFields").innerHTML =
    cols
      .map((c) => {
        const v = String(row?.[c] ?? "");
        const opts = options[c];
        const input = opts
          ? `<select class="select select-field" data-col="${esc(c)}"><option value="">(kosong)</option>${v && !opts.some((o) => String(o.id) === v) ? `<option value="${esc(v)}" selected>${esc(v)} (tidak ditemukan)</option>` : ""}${opts.map((o) => `<option value="${o.id}" ${String(o.id) === v ? "selected" : ""}>${o.id} · ${esc(rowLabel(o))}</option>`).join("")}</select>`
          : `<textarea rows="1" data-col="${esc(c)}">\n${esc(v)}</textarea>`;
        return `<label class="field"><span>${esc(c)}</span>${input}</label>`;
      })
      .join("") + (cols.length ? "" : newColField());
  $("#rowModal").showModal();
  (isNew ? $("#rowTable") : $("#rowFields").querySelector("textarea, select, input")).focus();
}

$("#tbSelect").addEventListener("change", (e) => {
  $("#tbSearch").value = "";
  loadTables(e.target.value);
});
$("#tbSearch").addEventListener("input", renderTable);
$("#tbNew").addEventListener("click", () => openRowModal(null, true));
$("#tbAdd").addEventListener("click", () => openRowModal());
$("#rowAddCol").addEventListener("click", () => {
  $("#rowFields").insertAdjacentHTML("beforeend", newColField());
  $$("#rowFields [data-new-col]").at(-1).focus();
});

$("#rowForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#rowTable").value.trim();
  if (!name) return toast("Nama tabel wajib diisi", "error");
  const data = {};
  for (const el of $$("#rowFields [data-col]")) {
    // Edit: kirim kolom yang berubah saja, supaya tidak menimpa kolom lain yang baru diubah bot
    if (!editingRow || el.value !== String(editingRow[el.dataset.col] ?? "").replace(/\r\n?/g, "\n")) data[el.dataset.col] = el.value;
  }
  for (const el of $$("#rowFields [data-new-col]")) {
    const col = el.value.trim();
    const value = el.closest(".row-2").querySelector("textarea").value;
    if (!col && !value) continue;
    if (!col) return toast("Nama kolom wajib diisi", "error");
    if (col in data || $$("#rowFields [data-col]").some((x) => x.dataset.col === col)) return toast(`Kolom "${col}" sudah ada`, "error");
    data[col] = value;
  }
  if (editingRow && !Object.keys(data).length) return $("#rowModal").close();
  try {
    await api(tablePath(name, editingRow?.id), { method: editingRow ? "PUT" : "POST", body: { data } });
    $("#rowModal").close();
    toast("Baris disimpan");
    loadTables(name);
  } catch (error) {
    toast(error.message, "error");
  }
});

async function deleteFromTable(path, message) {
  try {
    await api(path, { method: "DELETE" });
    toast(message);
    loadTables();
  } catch (error) {
    toast(error.message, "error");
  }
}
$("#tbBody").addEventListener("click", async (e) => {
  const edit = e.target.closest("[data-edit-row]");
  const del = e.target.closest("[data-del-row]");
  if (edit) openRowModal(tableRows.find((r) => String(r.id) === edit.dataset.editRow));
  if (del) {
    const path = tablePath(curTable, del.dataset.delRow);
    if (await confirmDialog("Hapus baris?", `Baris #${del.dataset.delRow} di tabel ${curTable} akan dihapus permanen.`)) deleteFromTable(path, "Baris dihapus");
  }
});
$("#tbDrop").addEventListener("click", async () => {
  const name = curTable;
  if (await confirmDialog("Hapus tabel?", `Semua isi tabel ${name} akan dihapus permanen, termasuk baris yang dibuat command.`)) deleteFromTable(tablePath(name), "Tabel dihapus");
});

/* ── Ubah massal lewat JSON ── */
const OP_LABEL = { insert: ["Tambah", "badge-green"], update: ["Ubah", "badge-blue"], delete: ["Hapus", "badge-red"] };
let bulkEd = null; // dibuat saat "Ubah massal" pertama dibuka
let bulkOps = null; // operasi yang lolos Periksa; null = belum boleh diterapkan
const setBulkOps = (ops) => {
  bulkOps = ops;
  $("#bulkApply").disabled = !ops;
};

async function runBulkOps(dry) {
  const { results } = await api("/custom-db", { method: "POST", body: { operations: bulkOps, dry } });
  $("#bulkInfo").innerHTML =
    `<p><b>${dry ? "Belum disimpan. Yang akan terjadi:" : "Tersimpan:"}</b></p><ul class="bulk-list">` +
    results
      .map(({ op, table, count }) => `<li><span class="badge ${OP_LABEL[op][1]}">${OP_LABEL[op][0]}</span> ${num(count)} baris di <code>${esc(table)}</code>${count ? "" : ' <span class="danger-text">tidak ada yang cocok</span>'}</li>`)
      .join("") +
    "</ul>";
}

$("#tbBulk").addEventListener("click", () => {
  $("#bulkInfo").textContent = "";
  $("#bulkModal").showModal();
  if (!bulkEd) {
    bulkEd = makeEditor($("#bulkJson"), { name: "javascript", json: true });
    bulkEd.on("change", () => setBulkOps(null)); // isi berubah: harus diperiksa ulang
  }
  bulkEd.setValue("");
  setBulkOps(null);
  bulkEd.refresh();
  bulkEd.focus();
});
$("#bulkForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = bulkEd.getValue();
  try {
    const data = parseJson(text);
    if (data?.version !== 1 || !Array.isArray(data.operations)) throw new Error('Format salah: harus berisi "version": 1 dan "operations"');
    bulkOps = data.operations;
    await runBulkOps(true);
    setBulkOps(bulkEd.getValue() === text ? data.operations : null); // diedit selagi menunggu
  } catch (error) {
    setBulkOps(null);
    $("#bulkInfo").textContent = error.message;
  }
});
$("#bulkApply").addEventListener("click", async () => {
  $("#bulkApply").disabled = true; // klik dua kali = data dobel
  try {
    await runBulkOps(false);
    loadTables(bulkOps[0].table);
  } catch (error) {
    $("#bulkInfo").textContent = error.message;
  }
  setBulkOps(null);
});
$("#bulkGuide").addEventListener("click", async () => {
  const list = await Promise.all(
    tables.map(async ({ name }) => {
      const { rows } = await api(`${tablePath(name)}?limit=50`);
      return `- \`${name}\`: ${tableCols(rows).map((c) => `\`${c}\``).join(", ")}\n`;
    }),
  ).catch(() => []);
  copyGuide("tabel-ai.md", $("#bulkInfo"), list.length ? `## Tabel saya saat ini\n\n${list.join("")}\n` : "");
});

/* ═══════════════ Dokumentasi API ═══════════════ */
const MASTER = { header: "x-api-key", value: "API_KEY_KAMU", label: "API key master (API_KEY di .env)" };
const BISNIS = { header: "x-api-key", value: "KEY_BISNIS", label: "API key bisnis (menu API Keys), 1 token per request" };

const DOCS = [
  {
    id: "v1-messages",
    tenant: true,
    method: "POST",
    path: "/api/v1/messages",
    title: "Kirim pesan",
    desc: "Kirim teks ke nomor atau grup dari WhatsApp yang kamu hubungkan.",
    auth: { header: "x-api-key", value: "API_KEY_KAMU", label: "API key di atas" },
    kind: "json",
    params: [
      ["nomor", "string", true, "Nomor tujuan (081234567890 atau 6281234567890), atau ID grup lengkap (1203…@g.us). ID grup didapat dengan mengirim !grub di grup itu"],
      ["pesan", "string", true, "Isi pesan, maksimal 4000 karakter. Mendukung format WhatsApp (*tebal*, _miring_)"],
    ],
    example: { nomor: "6281234567890", pesan: "Halo, pesanan kamu sudah dikirim" },
    responses: [
      [200, { message: "Pesan berhasil dikirim" }],
      [400, { message: "nomor dan pesan wajib diisi" }],
      [401, { message: "API key tidak valid" }],
      [429, { message: "Terlalu banyak request, maksimal 30 pesan per menit." }],
      [503, { message: "WhatsApp belum terhubung, scan QR dulu di panel" }],
    ],
    notes: ["Maksimal 30 request per menit.", "Jangan dipakai untuk pesan massal ke orang yang tidak kenal nomor kamu, karena nomor bisa diblokir WhatsApp."],
  },
  {
    id: "kirim",
    method: "POST",
    path: "/api/kirim",
    title: "Kirim pesan ke nomor",
    desc: "Kirim teks ke satu nomor WhatsApp. Untuk website atau sistem milik sendiri.",
    auth: MASTER,
    kind: "json",
    params: [
      ["nomor", "string", true, "Nomor tujuan format internasional tanpa + / spasi, misal 6281234567890"],
      ["pesan", "string", true, "Isi pesan. Mendukung format WhatsApp (*tebal*, _miring_)"],
    ],
    example: { nomor: "6281234567890", pesan: "Halo dari website 👋" },
    responses: [
      [200, { message: "Pesan berhasil dikirim" }],
      [403, { error: "masukkan api key yang valid!" }],
      [500, { message: "Pesan gagal dikirim" }],
    ],
    notes: ["Kalau bot sedang terputus, request menunggu ±15 detik (5× percobaan) sebelum membalas 500."],
  },
  {
    id: "kirim-pdf",
    method: "POST",
    path: "/api/kirim/pdf",
    title: "Kirim dokumen / PDF",
    desc: "Kirim file sebagai dokumen WhatsApp, dengan caption opsional.",
    auth: MASTER,
    kind: "form",
    params: [
      ["file", "file", true, "File yang dikirim, maksimal 20 MB"],
      ["nomor", "string", true, "Nomor tujuan format 62, misal 6281234567890"],
      ["pesan", "string", false, "Caption dokumen"],
    ],
    example: { nomor: "6281234567890", pesan: "Invoice bulan ini", file: "@invoice.pdf" },
    responses: [
      [200, { message: "PDF berhasil dikirim" }],
      [400, { message: "File tidak ditemukan" }],
      [500, { message: "Gagal kirim PDF" }],
    ],
    notes: ["Body memakai multipart/form-data, bukan JSON."],
  },
  {
    id: "grub",
    method: "POST",
    path: "/api/grub",
    title: "Kirim pesan ke grup",
    desc: "Kirim teks ke grup WhatsApp. Bot harus menjadi anggota grup tersebut.",
    auth: MASTER,
    kind: "json",
    params: [
      ["nomor", "string", true, "ID grup TANPA @g.us, misal 120363405146206045"],
      ["pesan", "string", true, "Isi pesan"],
    ],
    example: { nomor: "120363405146206045", pesan: "Pengumuman: rapat jam 3 sore" },
    responses: [
      [200, { message: "Pesan berhasil dikirim" }],
      [403, { error: "masukkan api key yang valid!" }],
      [500, { message: "Pesan gagal dikirim" }],
    ],
    notes: ["Field-nya bernama nomor tapi isinya ID grup."],
  },
  {
    id: "broadcast",
    method: "POST",
    path: "/api/broadcast",
    title: "Broadcast ke anggota grup",
    desc: "Kirim pesan pribadi ke setiap anggota grup satu per satu (jeda 2 detik). Diproses di background.",
    auth: MASTER,
    kind: "json",
    params: [
      ["tujuan", "string", true, "ID grup LENGKAP dengan @g.us, misal 120363405146206045@g.us"],
      ["pesan", "string", true, "Isi pesan"],
    ],
    example: { tujuan: "120363405146206045@g.us", pesan: "Halo semua!" },
    responses: [[200, { message: "Broadcast sedang diproses di latar belakang..." }]],
    notes: [
      "Respon 200 langsung dikirim sebelum pesan terkirim. Hasil per anggota hanya ada di log server.",
      "Mengirim ke banyak orang sekaligus berisiko nomor bot diblokir WhatsApp.",
    ],
  },
  {
    id: "kirim-pesan",
    method: "POST",
    path: "/api/kirim-pesan",
    title: "Kirim pesan (klien bisnis)",
    desc: "Versi berbayar untuk klien: setiap request memotong 1 token API key.",
    auth: BISNIS,
    kind: "json",
    params: [
      ["nomor", "string", true, "Nomor tujuan, boleh 0812… atau 62812…"],
      ["pesan", "string", true, "Isi pesan, maksimal 300 karakter"],
    ],
    example: { nomor: "081234567890", pesan: "Kode OTP kamu 123456" },
    responses: [
      [200, { message: "Pesan berhasil dikirim" }],
      [400, { message: "Pesan terlalu panjang! Maksimal 300 karakter." }],
      [403, { error: "Token API key sudah habis, silahkan chat alip!" }],
      [429, "Terlalu banyak request, coba lagi nanti."],
      [500, { message: "Pesan gagal dikirim" }],
    ],
    notes: ["Batas 15 request per menit per API key. Respon 429 berupa teks biasa, bukan JSON."],
  },
  {
    id: "hook",
    method: "POST",
    path: "/api/hook/<token>",
    title: "Webhook custom command",
    desc: "Menjalankan flow di menu Command yang triggernya Webhook. URL lengkap (dengan token) ada di editor command → Trigger. GET/PUT/PATCH/DELETE juga diterima.",
    auth: null,
    kind: "json",
    params: [
      ["(bebas)", "JSON / form", false, "Body bebas, dibaca di flow sebagai {{body.xxx}}. Query string → {{query.xxx}}, header → {{headers.xxx}}"],
      ["x-webhook-secret", "header", false, "Wajib kalau secret diisi di editor"],
    ],
    example: { nomor: "08123456789", pesan: "Halo dari webhook" },
    responses: [
      [202, { ok: true }],
      [401, { ok: false, message: "x-webhook-secret salah" }],
      [404, { ok: false, message: "Webhook tidak ditemukan" }],
      [429, { ok: false, message: "Terlalu banyak request ke webhook ini, coba lagi nanti." }],
      [503, { ok: false, message: "Bot WhatsApp sedang offline" }],
    ],
    notes: [
      "Tanpa node Respon webhook: dibalas 202 langsung, flow jalan di belakang. Dengan node Respon: status & body sesuai node itu (maks tunggu 15 detik).",
      "Batas 30 request per menit per webhook, body maksimal 100 KB.",
    ],
  },
  {
    id: "cek-token",
    method: "GET",
    path: "/api/cek-token",
    title: "Cek sisa token API key",
    desc: "Cek apakah API key bisnis valid dan berapa sisa tokennya. Hasil di-cache 8 detik.",
    auth: null,
    kind: "query",
    params: [["key", "string", true, "API key bisnis (query string)"]],
    example: { key: "KEY_BISNIS" },
    responses: [
      [200, { success: true, message: "Token valid!", cached: false, data: { id: "tokoku", owner: "Toko Ku", token: 120 } }],
      [403, { error: "API key tidak valid!" }],
    ],
    notes: [],
  },
];

let docsLang = storage.get("sendwa_docs_lang") || "curl";

const docsCode = (d, base) => {
  const url = base + d.path;
  if (d.kind === "query") {
    const qs = new URLSearchParams(d.example).toString();
    return docsLang === "curl"
      ? `curl "${url}?${qs}"`
      : `const res = await fetch("${url}?${qs}");\nconsole.log(await res.json());`;
  }
  const auth = d.auth ? { [d.auth.header]: d.auth.value } : {};
  if (d.kind === "form") {
    if (docsLang === "curl") {
      const parts = Object.entries(d.example).map(([k, v]) => `  -F "${k}=${v}"`);
      return [`curl -X POST "${url}"`, ...Object.entries(auth).map(([k, v]) => `  -H "${k}: ${v}"`), ...parts].join(" \\\n");
    }
    const lines = Object.entries(d.example).map(([k, v]) =>
      k === "file" ? `form.append("file", fileInput.files[0]);` : `form.append("${k}", ${JSON.stringify(v)});`,
    );
    return `const form = new FormData();\n${lines.join("\n")}\n\nconst res = await fetch("${url}", {\n  method: "POST",\n  headers: ${JSON.stringify(auth)},\n  body: form,\n});\nconsole.log(await res.json());`;
  }
  const body = JSON.stringify(d.example, null, 2);
  if (docsLang === "curl") {
    return [
      `curl -X POST "${url}"`,
      `  -H "Content-Type: application/json"`,
      ...Object.entries(auth).map(([k, v]) => `  -H "${k}: ${v}"`),
      `  -d '${JSON.stringify(d.example)}'`,
    ].join(" \\\n");
  }
  const headers = JSON.stringify({ "Content-Type": "application/json", ...auth }, null, 2).replace(/\n/g, "\n  ");
  return `const res = await fetch("${url}", {\n  method: "POST",\n  headers: ${headers},\n  body: JSON.stringify(${body.replace(/\n/g, "\n  ")}),\n});\nconsole.log(await res.json());`;
};

function renderDocs() {
  const docs = DOCS.filter((d) => Boolean(d.tenant) === !isAdmin);
  const base = location.origin;
  $("#docsBase").textContent = base;
  $$("#docsLang button").forEach((b) => b.classList.toggle("active", b.dataset.lang === docsLang));
  $("#docsToc").innerHTML = docs.map(
    (d) => `<a href="#doc-${d.id}" class="toc-link"><span class="method m-${d.method}">${d.method}</span><span class="mono">${esc(d.path)}</span></a>`,
  ).join("");
  $("#docsList").innerHTML = docs.map(
    (d) => `<article class="panel doc" id="doc-${d.id}">
      <div class="doc-head">
        <span class="method m-${d.method}">${d.method}</span>
        <code class="doc-path">${esc(d.path)}</code>
      </div>
      <h3>${esc(d.title)}</h3>
      <p class="muted">${esc(d.desc)}</p>
      <div class="doc-auth">${
        d.auth
          ? `🔑 Header <code>${d.auth.header}</code> · ${esc(d.auth.label)}`
          : "🔓 Tanpa header, key dikirim lewat query string"
      }</div>
      <div class="table-wrap"><table class="table doc-params">
        <thead><tr><th>Field</th><th>Tipe</th><th>Wajib</th><th>Keterangan</th></tr></thead>
        <tbody>${d.params
          .map(
            ([n, t, req, info]) => `<tr><td class="mono"><b>${n}</b></td><td data-label="Tipe">${t}</td>
              <td data-label="Wajib">${req ? '<span class="badge badge-green">Ya</span>' : '<span class="badge badge-gray">Tidak</span>'}</td>
              <td data-label="Keterangan" class="doc-info">${esc(info)}</td></tr>`,
          )
          .join("")}</tbody>
      </table></div>
      <div class="code-block">
        <div class="code-head"><span>${docsLang === "curl" ? "cURL" : "JavaScript"}</span>
          <button type="button" class="icon-btn" data-copy-code title="Salin" aria-label="Salin contoh"><svg><use href="#i-copy"/></svg></button></div>
        <pre class="mono">${esc(docsCode(d, base))}</pre>
      </div>
      <details class="doc-res"><summary>Contoh respon</summary>
        ${d.responses
          .map(
            ([code, body]) => `<div class="res-row"><span class="status s-${String(code)[0]}">${code}</span>
              <pre class="mono">${esc(typeof body === "string" ? body : JSON.stringify(body, null, 2))}</pre></div>`,
          )
          .join("")}
      </details>
      ${d.notes.length ? `<ul class="doc-notes">${d.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    </article>`,
  ).join("");
}

/* API key user panel */
let apiKey = null;
const showApiKey = (key) => {
  apiKey = key;
  $("#apiKeyText").textContent = key ? maskKey(key) : "Belum dibuat";
  $("#apiKeyCopy").hidden = !key;
  $("#apiKeyNew").textContent = key ? "Ganti API key" : "Buat API key";
};
async function loadApiKey(method = "GET") {
  try {
    showApiKey((await api("/api-key", { method })).api_key);
  } catch (error) {
    toast(error.message, "error");
  }
}
$("#apiKeyCopy").addEventListener("click", () => copyText(apiKey, "API key"));
$("#apiKeyNew").addEventListener("click", async () => {
  if (!apiKey || (await confirmDialog("Ganti API key?", "Key lama langsung tidak berlaku. Aplikasi yang memakainya harus diperbarui.", "Ganti"))) loadApiKey("POST");
});

$("#docsLang").addEventListener("click", (e) => {
  const b = e.target.closest("[data-lang]");
  if (!b) return;
  docsLang = b.dataset.lang;
  storage.set("sendwa_docs_lang", docsLang);
  renderDocs();
});
$("#docsList").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-copy-code]");
  if (btn) copyText(btn.closest(".code-block").querySelector("pre").textContent, "Contoh kode");
});
$("#docsToc").addEventListener("click", (e) => {
  const a = e.target.closest("a");
  if (!a) return;
  e.preventDefault(); // hash dipakai untuk navigasi view
  $(a.getAttribute("href")).scrollIntoView({ behavior: "smooth", block: "start" });
});
renderDocs();

/* ═══════════════ Dialogs ═══════════════ */
$$("[data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
$$("dialog.modal").forEach((d) =>
  d.addEventListener("click", (e) => {
    if (e.target === d) d.close(); // klik backdrop
  }),
);

function confirmDialog(title, text, ok = "Hapus") {
  const dlg = $("#confirmModal");
  $("#confirmTitle").textContent = title;
  $("#confirmText").textContent = text;
  $("#confirmOk").textContent = ok;
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((resolve) => {
    dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true });
  });
}

/* ═══════════════ Boot ═══════════════ */
let statusTimer;
async function startApp() {
  try {
    const me = await api("/me");
    isAdmin = me.admin;
    $("#brandRole").textContent = isAdmin ? "Admin" : me.username;
  } catch (error) {
    showLogin(); // sesi tetap disimpan kalau cuma server yang sedang mati
    return toast(error.message, "error");
  }
  document.body.classList.toggle("is-tenant", !isAdmin);
  renderDocs();
  $("#login").hidden = true;
  $("#app").hidden = false;
  setView(location.hash.slice(1));
  loadAll({ silent: true });
  loadStatus();
  clearInterval(statusTimer);
  statusTimer = setInterval(loadStatus, 15000);
}

if (adminKey) startApp();
else showLogin();
