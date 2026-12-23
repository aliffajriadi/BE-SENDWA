import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import axios from "axios";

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
  if (!/^(https?:\/\/|data:)/.test(url)) throw new Error("URL gambar harus http/https");
  if (!account || url.startsWith("data:")) return { url };
  const { data } = await axios({ ...SAFE_AXIOS, url, responseType: "arraybuffer", timeout: 15000, maxContentLength: 10 * 1024 * 1024 });
  return data;
};
