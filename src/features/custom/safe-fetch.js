import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import axios from "axios";
import sharp from "sharp";

/** Flow milik user panel tidak boleh menjangkau jaringan internal server (localhost, LAN, metadata cloud). */
const blocked = new net.BlockList();
for (const [ip, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]])
  blocked.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of [["::", 127], ["64:ff9b::", 96], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]]) blocked.addSubnet(ip, bits, "ipv6");

export const isInternal = (ip) => blocked.check(ip, net.isIPv6(ip) ? "ipv6" : "ipv4");
const denied = () => new Error("Alamat internal tidak boleh diakses");

const lookup = (host, opts, cb) =>
  dns.lookup(host, opts, (err, address, family) => {
    if (err) return cb(err);
    if ([].concat(address).some((a) => isInternal(a.address ?? a))) return cb(denied());
    cb(null, address, family);
  });

// Dicek saat koneksi dibuat, jadi redirect dan DNS yang berubah-ubah ikut tersaring.
// lookup tidak dipanggil untuk host berupa IP, jadi IP dicek langsung.
const guarded = (Agent) =>
  new (class extends Agent {
    createConnection(opts, cb) {
      if (net.isIP(opts.host) && isInternal(opts.host)) throw denied();
      return super.createConnection({ ...opts, lookup }, cb);
    }
  })();

/** Opsi axios untuk request milik user panel. */
export const SAFE_AXIOS = { httpAgent: guarded(http.Agent), httpsAgent: guarded(https.Agent), proxy: false };

/** Isi `image` untuk sendMessage. Tanpa cek ini, Baileys membaca nilai non-URL sebagai path file di server. */
export const imageSource = async (url, account = "") => {
  if (!/^(https?:\/\/|data:)/.test(url)) throw new Error("URL harus http/https");
  if (!account || url.startsWith("data:")) return { url };
  const { data } = await axios({ ...SAFE_AXIOS, url, responseType: "arraybuffer", timeout: 15000, maxContentLength: 10 * 1024 * 1024 });
  return data;
};

const MIME = {
  pdf: "application/pdf", zip: "application/zip", csv: "text/csv", txt: "text/plain", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp4: "video/mp4", mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg; codecs=opus",
};

/** Isi sendMessage untuk node file. Jenis file dibaca dari akhiran nama file, atau dari URL kalau namanya kosong. */
export const fileContent = async ({ op, url, name, caption }, account) => {
  const data = await imageSource(url, account);
  const fileName = name || new URL(url).pathname.split("/").pop() || "file";
  const mimetype = MIME[fileName.split(".").pop().toLowerCase()];
  if (op === "video") return { video: data, mimetype: "video/mp4", caption };
  if (op === "audio") return { audio: data, mimetype: mimetype?.startsWith("audio/") ? mimetype : "audio/mpeg" };
  return { document: data, mimetype: mimetype ?? "application/octet-stream", fileName, caption };
};

/** Isi sendMessage untuk node gambar: gambar + caption, atau stiker (WhatsApp tidak mendukung caption di stiker). `src` = URL atau Buffer foto chat. */
export const imageContent = async (src, caption, sticker, account) => {
  const image = Buffer.isBuffer(src) ? src : await imageSource(src, account);
  if (!sticker) return { image, caption };
  const data = image.url ? (await axios.get(image.url, { responseType: "arraybuffer", timeout: 15000, maxContentLength: 10 * 1024 * 1024 })).data : image;
  // sharp langsung, bukan wa-sticker-formatter: library itu menjalankan ffmpeg tanpa penanganan error untuk URL video
  const webp = sharp(data, { animated: true }).resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp();
  return { sticker: await webp.toBuffer() };
};
