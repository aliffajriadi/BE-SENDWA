import crypto from "node:crypto";
import { promisify } from "node:util";
import prisma from "../config/db.js";
import { env } from "../config/env.js";
import { safeEqual } from "../api/middleware/auth.js";

const scrypt = promisify(crypto.scrypt);
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${(await scrypt(password, salt, 32)).toString("hex")}`;
};

const checkPassword = async (password, stored) => {
  const [salt, hash] = stored.split(":");
  return safeEqual((await scrypt(password, salt, 32)).toString("hex"), hash);
};

// Hash password ikut ditandatangani: ganti password = semua sesi lama gugur
const sign = (account, exp) =>
  crypto.createHmac("sha256", env.API_KEY).update(`${account.id}.${exp}.${account.password}`).digest("base64url");

/** Token sesi panel, atau null kalau username/password salah atau akun nonaktif. */
export const loginAccount = async (username, password) => {
  if (!env.API_KEY || typeof username !== "string" || typeof password !== "string") return null;
  const account = await prisma.account.findUnique({ where: { username: username.trim().toLowerCase() } });
  if (!account?.active || !(await checkPassword(password, account.password))) return null;
  const exp = Date.now() + SESSION_MS;
  return `${account.id}.${exp}.${sign(account, exp)}`;
};

/** Akun aktif pemilik token sesi, atau null. */
export const sessionAccount = async (token) => {
  const [id, exp, mac] = String(token ?? "").split(".");
  if (!env.API_KEY || !mac || !(Number(exp) > Date.now())) return null;
  const account = await prisma.account.findUnique({ where: { id } });
  return account?.active && safeEqual(mac, sign(account, exp)) ? account : null;
};

/** Validasi input admin. Mengembalikan pesan error atau null. */
export const passwordError = (p) => (typeof p !== "string" || p.length < 8 || p.length > 200 ? "Password minimal 8 karakter" : null);
export const usernameError = (u) => (/^[a-z0-9_.-]{3,32}$/.test(u) ? null : "Username 3–32 karakter: huruf, angka, titik, _ atau -");
