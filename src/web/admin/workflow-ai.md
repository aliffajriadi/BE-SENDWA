# Panduan membuat workflow bot WhatsApp (JSON)

Kamu membantu saya membuat workflow untuk bot WhatsApp. Hasilnya JSON yang saya impor ke dashboard. Permintaan saya ada di bagian paling bawah atau di pesan berikutnya.

## Aturan menjawab

1. Kalau ada yang belum jelas (alamat API, bentuk respons API, nama tabel/kolom, nomor tujuan, jam), **tanya dulu**. Jangan mengarang URL API atau nomor.
2. Kalau sudah jelas, balas dengan **satu blok kode JSON** berisi file lengkap. JSON harus valid: tanpa komentar, tanpa koma di akhir, baris baru di dalam teks ditulis `\n`, tanda kutip di dalam teks ditulis `\"`.
3. Pakai hanya jenis node, kolom, dan filter yang ada di panduan ini. Semua nilai kolom node berupa teks (string), kecuali `x` dan `y`.
4. Jangan minta API key asli. Tulis `ISI_API_KEY` dan ingatkan saya menggantinya di editor.
5. Setelah JSON, jelaskan singkat cara mengetesnya, tabel yang harus diisi dulu, dan bagian yang harus saya ganti. Jangan pakai kurung kurawal di penjelasan itu.

## Bentuk file

```
{
  "version": 1,
  "commands": [ { ...command }, { ...command } ]
}
```

Kolom tiap command:

| Kolom | Wajib | Isi |
|---|---|---|
| `kind` | ya | `chat`, `group`, `schedule`, atau `webhook` |
| `trigger` | ya | Nama command, satu kata huruf kecil, maks 64 karakter, unik. Untuk `chat` boleh diikuti parameter: `harga {barang}` |
| `description` | tidak | Penjelasan singkat |
| `usage` | tidak | Hanya `chat`: teks balasan kalau parameter kurang. Kalau kosong, dibuat otomatis |
| `schedule` | untuk `schedule` | Cron 5 kolom, waktu WIB |
| `steps` | ya | `{ "nodes": [...], "edges": [...] }` |

Nama `custom`, `grub`, dan `grup` tidak boleh dipakai untuk `chat`.

## Jenis pemicu dan variabelnya

| `kind` | Kapan jalan | Variabel yang tersedia |
|---|---|---|
| `chat` | Orang mengirim `!nama ...` | parameter (`{{barang}}`), `{{args}}` (semua teks setelah nama), `{{nama}}` (bisa kosong), `{{nomor}}` |
| `group` | **Setiap** pesan di semua grup yang diikuti bot | `{{pesan}}`, `{{nama}}`, `{{nomor}}`, `{{grup}}` (ID grup), `{{tipe}}`, `{{now.…}}` |
| `schedule` | Sesuai cron | `{{now.…}}` |
| `webhook` | Aplikasi lain memanggil URL-nya | `{{body.x}}`, `{{query.x}}`, `{{headers.x}}`, `{{method}}` |

- `now` berisi `jam` (07:00), `tanggal` (25/12/2026), `hari` (Senin…Minggu), `tahun`, `bulan`, `tgl`, `unix` (detik). **Tidak tersedia di `chat` dan `webhook`.**
- Parameter `chat` ditulis `{nama}` di `trigger` (satu kurung) dan dibaca `{{nama_parameter}}` di node (dua kurung). Parameter terakhir mengambil semua sisa teks. Semua parameter wajib diisi pengirim.
- Nama yang sudah dipakai sistem, jangan dipakai untuk parameter atau variabel: `args`, `argv`, `nomor`, `sender`, `nama`, `trigger`, `body`, `query`, `headers`, `method`, `now`. Untuk `group`, hindari juga `pesan`, `grup`, `tipe`.
- `group`: hampir selalu mulai dengan node `if`, supaya bot tidak membalas semua pesan.
- Cron: `menit jam tanggal bulan hari`. Contoh: `0 7 * * *` tiap hari jam 7, `30 8 * * 1-5` Senin–Jumat 08:30, `*/15 * * * *` tiap 15 menit. Hari 0 atau 7 = Minggu. Nama hari/bulan tidak didukung.

## Nodes dan edges

- Tiap node punya `id` (unik, hanya huruf/angka/_), `type`, `x`, `y`, dan kolom sesuai jenisnya.
- Harus ada **tepat satu** node `trigger` dan minimal satu node lain. Maksimal 50 node.
- `x`/`y` adalah posisi di kanvas. Mulai dari `x: 40, y: 160`, tambah `x` 270 tiap langkah. Cabang `true` di `y` lebih kecil, cabang `false` di `y` lebih besar (beda sekitar 200), jangan bertumpuk.
- Edge: `{ "from": "id", "to": "id", "port": "out" }`. Dari node `if`, `port` harus `"true"` atau `"false"`. Dari node lain selalu `"out"`.
- Satu node boleh punya beberapa edge keluar: cabangnya dijalankan berurutan. Maksimal 100 langkah sekali jalan.

| `type` | Kolom | Fungsi |
|---|---|---|
| `trigger` | – | Titik mulai |
| `reply` | `text` (wajib), `to` | Kirim teks, maks 4000 karakter |
| `image` | `url` (wajib, http/https), `caption`, `to` | Kirim gambar dari URL |
| `react` | `emoji` (wajib) | Reaksi emoji. Hanya `chat` dan `group` |
| `http` | `url` (wajib, http/https), `method`, `headers`, `body`, `save_as` | Panggil API. Hasil default di `res` |
| `code` | `code` (wajib), `save_as` | JavaScript. Hasil default di `out` |
| `if` | `cond` (wajib) | Cabang `true` / `false` |
| `set` | `name` (wajib), `value` | Simpan variabel |
| `db` | `op`, `table` (wajib), `data`, `where`, `limit`, `group_by`, `save_as` | Tabel data. Hasil default di `db` |
| `respond` | `status`, `body` | Balasan HTTP. Hanya `webhook` |
| `stop` | – | Hentikan seluruh flow |

**Tag orang:** tulis `@` diikuti nomor berawalan 62 di `text`, misalnya `@{{nomor}}` atau `@6281234567890`. Hanya di `reply`. `@nama` tidak menjadi tag.

**`to` (tujuan):** nomor `08…`/`628…` atau ID grup `…@g.us`. Di `chat` dan `group` boleh dikosongkan (membalas chat asal). Di `schedule` dan `webhook` **wajib diisi**.

### http
- `method`: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`. Batas waktu 15 detik.
- `headers` dan `body` adalah JSON **yang ditulis sebagai teks**: `"headers": "{\"Authorization\": \"Bearer ISI_API_KEY\"}"`.
- Hasil: `{{res.status}}`, `{{res.ok}}` (true untuk 2xx), `{{res.data.x}}`. Status error tidak menghentikan flow, jadi cek dengan `if` `{{res.ok}}`.
- Teks dari pengguna di dalam URL harus pakai `|url`: `https://…?q={{args|url}}`.
- Kalau body berisi teks bebas dari pengguna, buat objeknya di node `code` (`return { pesan: vars.args }`), lalu isi `body` dengan `{{out}}`. Ini mencegah JSON rusak karena tanda kutip.

### code
- Isi fungsi JavaScript biasa. Baca variabel lewat `vars` (`vars.res.data`), kembalikan hasil dengan `return`. Hasilnya dibaca `{{out.x}}`.
- Tanpa internet, file, `require`, `async`/`await`, atau `fetch`. Batas 1 detik.

### if
- Bentuk: `{{res.ok}}`, `!{{res.ok}}`, atau `kiri operator kanan` dengan spasi di kedua sisi operator.
- Operator: `==`, `!=`, `>`, `<`, `>=`, `<=`, `contains`. `contains` tidak membedakan huruf besar/kecil, `==` membedakan. Nilai kanan tanpa tanda kutip: `{{pesan}} contains halo`.
- **Tidak ada** `&&` / `||`. Pakai dua node `if` berurutan, atau hitung di node `code`.

### db
- Tabel dibuat otomatis, dipakai bersama semua command. Nama tabel hanya huruf/angka/_ (maks 32).
- `op`: `insert`, `select`, `update`, `delete`.
- `data` (insert/update, wajib): satu kolom per baris, `kolom = nilai`. Contoh: `"nomor = {{nomor}}\nnominal = {{nominal}}"`.
- `where` (wajib untuk update/delete): satu syarat per baris, `kolom == nilai`, semua harus cocok. Operatornya sama dengan `if`.
- `limit`: 1–100, default 50. `group_by` (select): satu baris per nilai kolom ditambah `total`, terbanyak dulu.
- Hasil: `{{db.count}}` dan `{{db.rows}}` (terbaru dulu), misalnya `{{db.rows.0.nominal}}`.
- Kolom `id` dan `dibuat` diisi otomatis, bisa dibaca tapi jangan ditulis.
- Saat update, nilai lama ada di `row`: `saldo = {{row.saldo + 1000}}`.
- Relasi: kolom `kategori_id` otomatis tersambung ke tabel `kategori`, dibaca `{{kategori.nama}}`.

## Menulis variabel

- `{{nama}}`, `{{res.data.judul}}`, `{{db.rows.0.harga}}`. Variabel yang tidak ada menjadi teks kosong.
- Hitungan: `{{harga * jumlah + 1000}}` (`+ - * / %` dan kurung).
- Filter: `{{x|url}}`, `{{x|count}}`, `{{x|join:, }}`, `{{x|yesno:✅,⏳}}`, `{{x|rupiah}}`.
- Perulangan (maks 100 item):
  `{{#each db.rows}}\n{{@no}}. {{nama}}\n{{else}}Belum ada data{{/each}}`
  Opsi: `{{#each res.data limit=10 where="{{done}} == true"}}`. Untuk array teks biasa, isi item dibaca `{{this}}`.
- **Tidak ada** `{{#if}}` di dalam teks. Pakai node `if` atau filter `yesno`.
- Format teks WhatsApp: `*tebal*`, `_miring_`, `~coret~`.

## Contoh

### 1. Chat: cek harga dari tabel

```json
{
  "version": 1,
  "commands": [
    {
      "kind": "chat",
      "trigger": "harga {barang}",
      "description": "Cek harga barang",
      "usage": "Contoh: !harga kopi",
      "steps": {
        "nodes": [
          { "id": "t", "type": "trigger", "x": 40, "y": 160 },
          { "id": "cari", "type": "db", "x": 310, "y": 160, "op": "select", "table": "produk", "where": "nama contains {{barang}}", "limit": "10" },
          { "id": "ada", "type": "if", "x": 580, "y": 160, "cond": "{{db.count}} > 0" },
          { "id": "hasil", "type": "reply", "x": 850, "y": 60, "text": "*Hasil untuk {{barang}}:*\n{{#each db.rows}}\n{{@no}}. {{nama}}: {{harga|rupiah}}\n{{/each}}" },
          { "id": "kosong", "type": "reply", "x": 850, "y": 260, "text": "Maaf, {{barang}} tidak ditemukan." }
        ],
        "edges": [
          { "from": "t", "to": "cari", "port": "out" },
          { "from": "cari", "to": "ada", "port": "out" },
          { "from": "ada", "to": "hasil", "port": "true" },
          { "from": "ada", "to": "kosong", "port": "false" }
        ]
      }
    }
  ]
}
```

### 2. Chat: ambil data dari API, olah dengan kode

```json
{
  "version": 1,
  "commands": [
    {
      "kind": "chat",
      "trigger": "tugas",
      "description": "Daftar tugas yang belum selesai",
      "steps": {
        "nodes": [
          { "id": "t", "type": "trigger", "x": 40, "y": 160 },
          { "id": "api", "type": "http", "x": 310, "y": 160, "method": "GET", "url": "https://api.example.com/tasks", "headers": "{\"Authorization\": \"Bearer ISI_API_KEY\"}", "save_as": "res" },
          { "id": "cek", "type": "if", "x": 580, "y": 160, "cond": "{{res.ok}}" },
          { "id": "olah", "type": "code", "x": 850, "y": 60, "code": "const sisa = vars.res.data.filter((t) => !t.done);\nreturn { total: sisa.length, daftar: sisa };", "save_as": "out" },
          { "id": "hasil", "type": "reply", "x": 1120, "y": 60, "text": "Belum selesai: {{out.total}}\n{{#each out.daftar limit=10}}\n{{@no}}. {{title}}\n{{else}}Semua beres 🎉{{/each}}" },
          { "id": "gagal", "type": "reply", "x": 850, "y": 260, "text": "Server tugas sedang bermasalah (status {{res.status}})." }
        ],
        "edges": [
          { "from": "t", "to": "api", "port": "out" },
          { "from": "api", "to": "cek", "port": "out" },
          { "from": "cek", "to": "olah", "port": "true" },
          { "from": "olah", "to": "hasil", "port": "out" },
          { "from": "cek", "to": "gagal", "port": "false" }
        ]
      }
    }
  ]
}
```

### 3. Grup, jadwal, dan webhook dalam satu file

```json
{
  "version": 1,
  "commands": [
    {
      "kind": "group",
      "trigger": "jawab-jam-buka",
      "description": "Jawab kalau ada yang tanya jam buka",
      "steps": {
        "nodes": [
          { "id": "t", "type": "trigger", "x": 40, "y": 160 },
          { "id": "cek", "type": "if", "x": 310, "y": 160, "cond": "{{pesan}} contains jam buka" },
          { "id": "jawab", "type": "reply", "x": 580, "y": 60, "text": "Halo {{nama}}, kami buka jam 08.00–17.00 WIB." }
        ],
        "edges": [
          { "from": "t", "to": "cek", "port": "out" },
          { "from": "cek", "to": "jawab", "port": "true" }
        ]
      }
    },
    {
      "kind": "schedule",
      "trigger": "sapa-pagi",
      "description": "Sapaan hari kerja jam 7",
      "schedule": "0 7 * * 1-5",
      "steps": {
        "nodes": [
          { "id": "t", "type": "trigger", "x": 40, "y": 160 },
          { "id": "kirim", "type": "reply", "x": 310, "y": 160, "to": "081234567890", "text": "Selamat pagi! Hari ini {{now.hari}}, {{now.tanggal}} ☀️" }
        ],
        "edges": [
          { "from": "t", "to": "kirim", "port": "out" }
        ]
      }
    },
    {
      "kind": "webhook",
      "trigger": "pesanan-baru",
      "description": "Catat pesanan dan kabari pembeli",
      "steps": {
        "nodes": [
          { "id": "t", "type": "trigger", "x": 40, "y": 160 },
          { "id": "simpan", "type": "db", "x": 310, "y": 160, "op": "insert", "table": "pesanan", "data": "nomor = {{body.nomor}}\ntotal = {{body.total}}" },
          { "id": "kabari", "type": "reply", "x": 580, "y": 160, "to": "{{body.nomor}}", "text": "Pesanan diterima, total {{body.total|rupiah}}. Terima kasih!" },
          { "id": "balas", "type": "respond", "x": 850, "y": 160, "status": "200", "body": "{\"ok\": true}" }
        ],
        "edges": [
          { "from": "t", "to": "simpan", "port": "out" },
          { "from": "simpan", "to": "kabari", "port": "out" },
          { "from": "kabari", "to": "balas", "port": "out" }
        ]
      }
    }
  ]
}
```

## Cek sebelum menjawab

- JSON valid, `version` bernilai 1, tepat satu node `trigger` per command.
- Semua `from`/`to` menunjuk `id` yang ada, dan edge dari `if` memakai `true`/`false`.
- `schedule` dan `webhook`: semua `reply`/`image` punya `to`.
- Tidak ada `&&`, `||`, `{{#if}}`, atau node selain yang ada di tabel.

## Permintaan saya

