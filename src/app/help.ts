// E19: short help per page (top bar "Bantuan" / key ?) and the first-time tour per role.
import type { Role } from '../lib/username';

export interface PageHelp { title: string; intro: string; tips: string[] }

const HELP: Record<string, PageHelp> = {
  '/tugas': {
    title: 'Tugas Hari Ini',
    intro: 'Daftar orang yang sebaiknya dihubungi hari ini, disusun otomatis dari data toko.',
    tips: [
      'Bagian: follow up jatuh tempo, ulang tahun 7 hari ke depan, member baru, saran follow up otomatis, cek kulit belum belanja, dan pelanggan yang mulai jarang datang.',
      'Tekan nama untuk membuka kartu pelanggan; tombol Follow up menyiapkan pesan WhatsApp.',
      'Lewati menyembunyikan tugas itu. Jangan dihubungi menandai pelanggan agar tidak muncul lagi.',
      'BA melihat pelanggannya sendiri bila akunnya sudah ditautkan ke nama penjual di Jubelio.',
    ],
  },
  '/': {
    title: 'Ringkasan',
    intro: 'Gambaran toko: pelanggan, member, penjualan, kinerja BA, segmen pelanggan, dan hasil follow up.',
    tips: [
      'Angka belanja dihitung dari order berstatus Selesai di Jubelio.',
      'Segmen (Loyal, Potensial, Baru, Perlu perhatian, Hampir hilang, Tidak aktif) dihitung dari jarak belanja terakhir dan seberapa sering belanja.',
      'Tekan nama di daftar untuk membuka kartu pelanggan.',
    ],
  },
  '/pelanggan': {
    title: 'Pelanggan',
    intro: 'Semua pelanggan dari Jubelio dan LineVu. Tab Toko berisi pelanggan Primaderma Center.',
    tips: [
      'Cari nama atau nomor HP; buka Filter untuk member, BA, segmen, tipe kulit, belanja, dan tanggal transaksi.',
      'Pelanggan saya: pelanggan yang pernah dilayani BA yang sedang masuk di kasir (perlu akun yang sudah ditautkan ke nama penjual Jubelio).',
      'Admin bisa Ekspor CSV hasil filter (tercatat di Audit Log). Simpan file dengan aman: berisi nomor HP.',
    ],
  },
  '/pelanggan/:id': {
    title: 'Profil pelanggan',
    intro: 'Semua tentang satu pelanggan: ringkasan, linimasa, transaksi, hasil kulit, dan follow up.',
    tips: [
      'Saran produk muncul dari hasil LineVu terakhir dan Aturan Otomatis; BA tetap yang memilih.',
      'Buat follow up menyiapkan pesan WhatsApp dari template; kirim dari HP lalu tandai Terkirim.',
      'Gabungkan dipakai bila orang yang sama tercatat dua kali. Bisa dibatalkan dari Riwayat penggabungan.',
      'Data kontak berasal dari Jubelio. Perbaiki di Jubelio; perubahan masuk lewat sync berikutnya.',
    ],
  },
  '/unggah-linevu': {
    title: 'Unggah LineVu',
    intro: 'Masukkan hasil analisis kulit dari PDF LineVu.',
    tips: [
      'Seret PDF ke kotak unggah. PDF dibaca di perangkat ini dan tidak dikirim ke server.',
      'Periksa angka yang terbaca sebelum menyimpan; angka yang ragu ditandai.',
      'Tautkan ke pelanggan: pilih kandidat yang diusulkan atau cari manual. Yang belum yakin masuk Review Penggabungan.',
    ],
  },
  '/review': {
    title: 'Review Penggabungan',
    intro: 'Hasil LineVu yang belum tertaut ke pelanggan.',
    tips: ['Sistem hanya mengusulkan kandidat berdasarkan nama dan nomor HP; Anda yang memutuskan.', 'Tolak kandidat yang salah agar tidak diusulkan lagi.'],
  },
  '/followup': {
    title: 'Follow Up',
    intro: 'Semua follow up WhatsApp dan statusnya.',
    tips: [
      'Buat follow up dari profil pelanggan atau dari Tugas Hari Ini.',
      'WhatsApp dibuka di perangkat Anda; tekan kirim sendiri lalu tandai Terkirim. Setelah itu catat Dibalas, Membeli, atau Tidak merespons.',
      'Pembelian dalam 14 hari setelah pesan terkirim dihitung sebagai hasil follow up.',
    ],
  },
  '/template': {
    title: 'Template WA',
    intro: 'Pesan siap pakai untuk follow up.',
    tips: ['Pakai variabel seperti {nama} agar pesan terisi otomatis.', 'Pratinjau menampilkan contoh hasil pesan sebelum disimpan.'],
  },
  '/aturan': {
    title: 'Aturan Otomatis',
    intro: 'Aturan yang menghasilkan saran produk dan saran follow up.',
    tips: ['Aturan hanya membuat saran: tidak ada pesan yang terkirim otomatis.', 'Hanya admin yang bisa mengubah aturan.'],
  },
  '/sinkronisasi': {
    title: 'Sinkronisasi Jubelio',
    intro: 'Data order, pelanggan, dan produk diambil dari Jubelio (Jubelio tetap sumber utama).',
    tips: ['Sync lengkap setiap hari pukul 02.00 WIB; sync ringan setiap jam pukul 09.00–18.00 WIB.', 'Sync Sekarang menjalankan sync di luar jadwal.'],
  },
  '/kualitas-data': {
    title: 'Kualitas Data',
    intro: 'Data yang perlu dirapikan agar laporan dan follow up tepat.',
    tips: ['Setiap pemeriksaan menjelaskan alasannya dan cara memperbaikinya.', 'Kemungkinan pelanggan ganda bisa langsung digabungkan dari sini.'],
  },
  '/pengguna': {
    title: 'Pengguna',
    intro: 'Akun admin, BA, dan developer.',
    tips: ['Tautkan akun BA ke nama penjual di Jubelio agar BA melihat pelanggan dan kinerjanya sendiri.', 'Nonaktifkan akun yang tidak dipakai lagi; reset kata sandi bila lupa.'],
  },
  '/penyimpanan': {
    title: 'Penyimpanan',
    intro: 'Pemakaian ruang foto kulit dibanding kuota.',
    tips: ['Foto dikompres sebelum diunggah. Backup foto berjalan bulanan.'],
  },
  '/audit': {
    title: 'Audit Log',
    intro: 'Siapa melakukan apa dan kapan, serta error yang dialami pengguna.',
    tips: ['Filter menurut aktivitas, pengguna, dan tanggal.', 'Tab Error aplikasi terisi otomatis saat pengguna mengalami gangguan.'],
  },
};

/** Help for the current path; `/pelanggan/<id>` maps to the profile page. */
export function helpFor(pathname: string): PageHelp | null {
  if (HELP[pathname]) return HELP[pathname];
  if (/^\/pelanggan\/[^/]+$/.test(pathname)) return HELP['/pelanggan/:id'];
  return null;
}

export interface TourStep { title: string; body: string }

/** First-time tour (shown once per user per device). */
export function tourFor(role: Role): TourStep[] {
  const steps: TourStep[] = [
    { title: 'Selamat datang di Prima 360', body: 'Satu tempat untuk melihat pelanggan Primaderma Center: transaksi dari Jubelio, hasil kulit LineVu, dan follow up WhatsApp.' },
    { title: 'Mulai dari Tugas Hari Ini', body: 'Setiap hari aplikasi menyusun siapa yang perlu dihubungi: ulang tahun, member baru, follow up yang jatuh tempo, dan pelanggan yang mulai jarang datang.' },
    { title: 'Cari cepat dengan Ctrl + K', body: 'Tekan Ctrl + K (atau ikon perintah di atas) untuk mencari pelanggan dan membuka halaman mana pun. Kotak cari di atas juga menerima nama atau nomor HP.' },
  ];
  if (role !== 'developer') steps.push({ title: 'Hasil kulit dan follow up', body: 'Unggah PDF LineVu, tautkan ke pelanggan, lalu buat follow up dari profilnya. WhatsApp dibuka di perangkat Anda; Anda sendiri yang menekan kirim.' });
  if (role === 'admin') steps.push({ title: 'Untuk admin', body: 'Kualitas Data menunjukkan apa yang perlu dirapikan di Jubelio, Pengguna untuk akun BA, dan Audit Log untuk riwayat aktivitas serta error aplikasi.' });
  steps.push({ title: 'Butuh bantuan?', body: 'Tekan Bantuan di bagian atas (atau tombol ?) untuk penjelasan halaman yang sedang dibuka. Di tablet atau HP, pasang aplikasi lewat menu browser → Tambahkan ke layar utama.' });
  return steps;
}
