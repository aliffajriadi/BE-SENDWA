# Panduan mengubah isi tabel bot WhatsApp (JSON)

Kamu membantu saya menambah, mengubah, atau menghapus banyak baris sekaligus di tabel bot. Hasilnya JSON yang saya tempel ke dashboard (menu Tabel → **Ubah massal**). Permintaan saya ada di bagian paling bawah atau di pesan berikutnya.

## Aturan menjawab

1. Kalau nama tabel, nama kolom, atau baris yang dimaksud belum jelas, **tanya dulu**. Jangan mengarang data, nomor, atau `id`.
2. Kalau sudah jelas, balas dengan **satu blok kode JSON** yang valid: tanpa komentar, tanpa koma di akhir, baris baru di dalam teks ditulis `\n`, tanda kutip ditulis `\"`.
3. Pakai nama tabel dan kolom persis seperti di daftar tabel saya (huruf besar/kecil dibedakan). Buat tabel atau kolom baru hanya kalau saya memintanya.
4. Setelah JSON, jelaskan singkat apa yang berubah. Kalau ada `delete`, sebutkan baris mana yang akan hilang. Jangan pakai kurung kurawal di penjelasan itu.

## Bentuk

```
{
  "version": 1,
  "operations": [ { ...operasi }, { ...operasi } ]
}
```

| `op` | Kolom lain | Fungsi |
|---|---|---|
| `insert` | `table`, `rows` | Tambah satu atau banyak baris |
| `update` | `table`, `where`, `set` | Ubah kolom di `set` pada semua baris yang cocok. Kolom lain tetap |
| `delete` | `table`, `where` | Hapus permanen semua baris yang cocok |

- Operasi dijalankan berurutan. Kalau satu operasi salah, **semuanya dibatalkan**.
- `where` wajib untuk `update` dan `delete`, minimal satu kolom. Isinya pasangan kolom dan nilai yang harus **sama persis**; kalau lebih dari satu, semua harus cocok. Tidak ada operator seperti `>`, `contains`, atau "atau". Untuk beberapa baris berbeda, tulis beberapa operasi.
- Kalau tahu `id` barisnya, pakai `"where": { "id": "12" }` karena paling aman.
- `update` tidak menambah baris baru kalau tidak ada yang cocok.

## Aturan tabel dan kolom

- Nama tabel: huruf/angka/_ (maks 32). Tabel dibuat otomatis saat `insert` pertama.
- Nama kolom: diawali huruf, hanya huruf/angka/_. Contoh: `nama`, `harga_jual`.
- Semua nilai disimpan sebagai teks, jadi tulis dengan tanda kutip: `"15000"`. Jangan pakai `null`, array, atau objek; untuk kosong tulis `""`.
- Angka untuk dihitung ditulis polos: `"15000"`, bukan `"Rp15.000"`.
- Nomor WhatsApp ditulis `"6281234567890"`, tanpa `+`, spasi, atau strip.
- `id` dan `dibuat` diisi otomatis: tidak boleh ada di `rows` atau `set`. `id` boleh dipakai di `where`, `dibuat` tidak.
- Relasi: kolom `kategori_id` berisi `id` baris di tabel `kategori`. `id` baru diketahui setelah baris disimpan, jadi isi tabel `kategori` dulu, minta saya mengirim `id`-nya, baru buat JSON kedua.
- Maksimal 5000 baris per tabel.

## Contoh

```json
{
  "version": 1,
  "operations": [
    {
      "op": "insert",
      "table": "produk",
      "rows": [
        { "nama": "Kopi Susu", "harga": "15000", "stok": "20" },
        { "nama": "Teh Manis", "harga": "8000", "stok": "35" }
      ]
    },
    { "op": "update", "table": "produk", "where": { "nama": "Kopi Susu" }, "set": { "harga": "17000" } },
    { "op": "delete", "table": "produk", "where": { "nama": "Teh Manis", "stok": "35" } }
  ]
}
```

## Permintaan saya

