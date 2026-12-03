# Gesture FX

Efek kamera ala TikTok yang muncul dari gestur tangan. Semua berjalan di browser, video tidak diunggah ke mana pun.

**Coba langsung, tanpa install:** https://haidarhafiz21.github.io/trentiktok/
Buka di Chrome atau Edge (laptop maupun HP), izinkan kamera, lalu mainkan gesturnya.

| Gestur | Efek |
| --- | --- |
| 🫶 Love (dua tangan membentuk hati, jari melengkung) | Hati melayang keluar dari tangan, berdetak |
| 💎 Diamond (telunjuk lurus bertemu di atas, jempol di bawah, atau kebalikannya) | Berlian menyembur dari tangan, berputar dan berkilau |
| 👍 Jempol ke atas | Kembang api di belakang kamu |
| 🤘 Spiderman / metal | Lampu club: laser, lampu sorot, titik disco, ikut beat |
| 👎 Jempol ke bawah | Hujan, tetesannya memantul di kepala/bahu |
| ✌️ Peace | Salju turun, sebagian mendarat dan meleleh di badan |
| ☝️ Tunjuk | Menulis di udara: garis neon mengikuti ujung jari, bisa untuk menulis nama |
| 👌 Oke | Kilau emas di sekitar siluet |

Satu gestur = satu efek. Gambar kamera tidak diberi warna atau garis tambahan, hanya efeknya yang muncul.

## Di HP

- Buka link di atas pakai **Chrome (Android)** atau **Safari (iPhone, iOS 17 ke atas)**, lalu izinkan kamera. Kamera depan dipilih otomatis.
- Gestur satu tangan (👍 👎 🤘 ✌️ ☝️ 👌) bisa sambil memegang HP. Untuk 🫶 dan 💎 butuh dua tangan, jadi sandarkan HP atau pakai stand.
- Layar dijaga tetap menyala selama kamera aktif.
- Pertama kali buka mengunduh ±23 MB model AI, sebaiknya pakai Wi-Fi. Berikutnya lebih cepat.
- Kecepatan tergantung HP. Kalau HP lambat, jumlah partikel dikurangi otomatis supaya tetap lancar.

## Cara menjalankan

Butuh internet saat pertama kali (model AI ±23 MB dari CDN MediaPipe).

1. **Klik dua kali `start.bat`**. Browser terbuka di `http://127.0.0.1:5173`. Izinkan kamera.
2. **VS Code**: tekan **F5** (konfigurasi "Gesture FX (buka kamera)"), atau jalankan `npm start` di terminal.
3. Tanpa server: klik dua kali `index.html` (Chrome/Edge). Tetap jalan, tapi model diunduh ulang setiap buka.

Lewat `start.bat`/`npm start` lebih disarankan: model tersimpan di cache dan izin kamera diingat.

## Tombol

| Tombol | Fungsi |
| --- | --- |
| `1`–`8` / klik chip | Coba efek tanpa gestur (tekan lagi untuk mematikan), `0`/`Esc` matikan semua |
| `R` | Rekam video (tersimpan di Downloads, MP4 jika browser mendukung) |
| `S` | Simpan foto |
| `D` | Mode debug: titik tangan, nama gestur, FPS, waktu AI |
| `M` | Cermin on/off |
| `C` | Pilih kamera. Kamera virtual (Iriun, OBS, dll.) otomatis dilewati, pilihan manual diingat |
| `H` | Sembunyikan/tampilkan panduan |
| `F` | Layar penuh |

## Tips agar gestur terbaca

- Jarak ±50–100 cm dari kamera, kedua tangan terlihat utuh, cahaya cukup.
- Tahan gestur sebentar (±0,2 detik). Efek muncul dan hilang perlahan, jadi tidak berkedip.
- Untuk 🫶, bentuk hati di depan dada dengan jari **melengkung**: ujung telunjuk bertemu di atas, ujung jempol di bawah.
- Untuk 💎, bentuk yang sama tapi jari **lurus** (sudut tajam). Itu yang membedakan diamond dari love.
- Untuk ☝️ menulis nama: gerakkan jari pelan-pelan. Tekuk jari sebentar untuk "mengangkat pena" di antara huruf. Tulisan bertahan selama kamu menulis, lalu memudar setelah berhenti menunjuk.
- Kalau ragu, tekan `D` untuk melihat gestur apa yang terbaca di tiap tangan.

## Kalau ada masalah

- **Akses kamera ditolak**: klik ikon kamera/gembok di address bar, izinkan Kamera, lalu tekan "Coba lagi".
- **Kamera dipakai aplikasi lain**: tutup Zoom/Meet/OBS/Discord/aplikasi Kamera.
- **Model gagal diunduh**: cek internet, lalu tekan "Coba lagi" di kotak loading.
- **Terasa berat**: kualitas partikel turun otomatis bila FPS rendah. Di laptop dengan GPU NVIDIA, atur Chrome ke "High performance" (Settings Windows → System → Display → Graphics).

## Cara kerja singkat

- [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/gesture_recognizer/web_js) mendeteksi 21 titik tiap tangan dan memisahkan badan dari latar (segmentasi), keduanya di Web Worker supaya animasi tetap mulus.
- Gestur dihitung dari sudut sendi jari (3D), lalu distabilkan dengan jeda nyala/mati sehingga tidak berkedip.
- Efek digambar berlapis di Canvas: kamera → efek di belakang → kamu → efek di depan. Gambar kamera tidak diubah.

Catatan privasi: video diproses di perangkat. Library MediaPipe mengirim metrik penggunaan anonim ke Google (lihat catatan privasi MediaPipe).

```
index.html        halaman utama
serve.js          server lokal kecil (tanpa dependency)
start.bat         jalankan di Windows
src/vision/       loader MediaPipe, worker, pengenal gestur
src/render/       compositor (menyusun lapisan efek)
src/effects/      tiap efek di file sendiri
src/ui/           kamera, HUD, perekam
```
