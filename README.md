<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/eb5d2940-6cb1-4ef6-9d84-e435588a1959

## Run Locally

**Prerequisites:** Node.js

1. Install dependencies: `npm install`
2. Set `GEMINI_API_KEY` in `.env.local` if using Gemini features.
3. Run the app: `npm run dev`

## Mengelola frame, filter, dan stiker

Google sign-in melalui Firebase Authentication tidak dikenai biaya untuk metode sosial seperti Google. Frame dan stiker disimpan sebagai file di project dan ikut dikirim saat aplikasi di-deploy; aplikasi tidak mengunggah gambar ke Firebase Storage. Filter dapat dikelola lewat panel admin dan disimpan di Firestore.

### Akses panel admin

1. Publikasikan aturan dari `firestore.rules` melalui Firebase Console → Firestore Database → Rules.
2. Login menggunakan `cameiliadwiyanti@gmail.com`, atau akun dengan UID yang sudah terdaftar dalam koleksi `admins`.
3. Pilih **Admin** di header untuk mengelola filter. Pastikan metode Google aktif di Firebase Authentication.

### Menambahkan frame

1. Simpan file PNG/WebP transparan di `public/assets/frames/`, misalnya `public/assets/frames/my-frame.png`.
2. Tambahkan objek berikut ke array `TEMPLATES` di `src/data/templates.ts`. Sesuaikan `slots` agar setiap kotak menutupi lubang transparan pada frame; koordinat dihitung dari kiri atas gambar.

```ts
{
  id: 'my-frame',
  name: 'My Frame',
  category: 'Custom',
  width: 600,
  height: 1600,
  slots: [
    { x: 48, y: 132, width: 504, height: 312 },
    { x: 48, y: 472, width: 504, height: 312 },
    { x: 48, y: 812, width: 504, height: 312 },
    { x: 48, y: 1152, width: 504, height: 312 },
  ],
  frameImageUrl: '/assets/frames/my-frame.png',
  thumbnailUrl: '/assets/frames/my-frame.png',
}
```

3. Sesuaikan jumlah dan ukuran `slots` dengan desain frame, lalu jalankan `npm run build` dan deploy ulang aplikasi.

### Menambahkan stiker

1. Simpan PNG/WebP transparan di `public/assets/stickers/`, misalnya `public/assets/stickers/flower.png`.
2. Tambahkan item ke `EDITOR_STICKERS` di `src/data/editorAssets.ts`:

```ts
{ id: 'flower', name: 'Flower', category: 'Custom', url: '/assets/stickers/flower.png' }
```

3. Jalankan `npm run build` dan deploy ulang aplikasi.

### Filter

Kelola filter di panel admin. Contoh CSS filter: `sepia(.4) contrast(1.1)`. Pastikan aturan koleksi `filters` di `firestore.rules` sudah dipublikasikan. Batas gratis Firestore bergantung pada kuota pemakaian; cek Firebase Console jika trafik aplikasi bertambah.

### Foto bersama

Setiap jepretan kamera dipotong sesuai rasio area foto pada frame yang dipilih, sehingga hasil jepretan, preview, dan frame tetap sejajar. Saat host memulai sesi bersama, semua peserta memakai jadwal hitung mundur dan waktu jepret yang sama; setiap pose berikutnya dijadwalkan lima detik setelah pose sebelumnya.

### MediaPipe background removal

The app serves MediaPipe assets locally from `public/mediapipe/`. The WASM files are generated from the installed `@mediapipe/tasks-vision` package, and the small model is stored at `assets/mediapipe/selfie_segmenter.tflite`. `postinstall` and `prebuild` populate the ignored public directory automatically, including in Vercel builds. After upgrading `@mediapipe/tasks-vision`, refresh the files with:

```sh
npm run build
```

If replacing the model, update `assets/mediapipe/selfie_segmenter.tflite`; the copy script places it in the public directory at build time.

## Biaya

Firebase Authentication untuk Google login gratis. Firebase Storage memerlukan paket Blaze untuk akses bucket; Blaze adalah pay-as-you-go, jadi tautkan billing hanya jika memang menggunakan Storage dan sudah memahami potensi biaya. Mengirim gambar sebagai file statis bersama aplikasi menghindari Firebase Storage; biaya hosting dan trafik tetap mengikuti paket serta kuota layanan tempat aplikasi di-deploy.
