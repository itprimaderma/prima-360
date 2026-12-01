// E19: short help per page (top bar "Bantuan" / key ?) and the first-time tour per role.
import type { Role } from '../domain/username';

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
    intro: 'Pelanggan toko Primaderma Center: yang belanja di Jubelio POS atau cek kulit LineVu. Pembeli yang hanya belanja online tidak ditampilkan.',
    tips: [
      'Cari nama atau nomor HP; buka Filter untuk member, BA, segmen, tipe kulit, belanja, dan tanggal transaksi.',
      'Pelanggan saya: pelanggan yang pernah dilayani BA yang sedang masuk di kasir (perlu akun yang sudah ditautkan ke nama penjual Jubelio).',
      'Admin bisa Ekspor CSV daftar pelanggan sesuai filter; data penjualan ada di menu Penjualan. Semua ekspor tercatat di Audit Log.',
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
    intro: 'Semua follow up WhatsApp dan statusnya. Penjualan baru di toko otomatis mendapat follow up H+7 untuk BA yang melayani.',
    tips: [
      'Tambah follow up: pilih pelanggan lalu siapkan pesannya (selain dari profil atau Tugas Hari Ini).',
      'Follow up otomatis bertanda "Otomatis dari penjualan"; pesannya sudah disiapkan dari template. Atur di Pengaturan → Aturan.',
      'Buat follow up dari profil pelanggan atau dari Tugas Hari Ini.',
      'WhatsApp dibuka di perangkat Anda; tekan kirim sendiri lalu tandai Terkirim. Setelah itu catat Dibalas, Membeli, atau Tidak merespons.',
      'Pembelian dalam 14 hari setelah pesan terkirim dihitung sebagai hasil follow up.',
    ],
  },
  '/penjualan': {
    title: 'Penjualan Toko',
    intro: 'Transaksi Jubelio POS per periode, dirangkum di layar (supervisor ke atas) dan bisa diunduh sebagai Excel (admin ke atas).',
    tips: [
      'Pilih periode: hari ini, kemarin, minggu, bulan, tahun, atau tanggal bebas.',
      'File Excel berisi 7 sheet: Ringkasan, Per hari, Per BA, Metode bayar, Produk, Transaksi, dan Item.',
      'Omzet dan jumlah dihitung dari transaksi berstatus Selesai; transaksi batal tetap tercantum di sheet Transaksi.',
      'Setiap unduhan tercatat di Audit Log. File berisi nomor HP pelanggan: simpan dengan aman.',
    ],
  },
  '/isian-qr': {
    title: 'Isian formulir QR',
    intro: 'Data yang diisi pelanggan sendiri lewat QR di kasir atau tautan di pesan WhatsApp.',
    tips: [
      'Tampilkan QR di tablet atau cetak dan pasang di kasir.',
      'Masukkan tanggal lahir dan jenis kelamin ke kontak Jubelio, lalu tekan "Sudah di Jubelio". Sync berikutnya membawa datanya ke aplikasi.',
      'Persetujuan WhatsApp tersimpan di aplikasi saat isian ditandai selesai.',
      'Kirim tautan formulir lewat follow up "Lengkapi data member" dengan variabel {link_formulir}.',
    ],
  },
  '/aktivitas-followup': {
    title: 'Aktivitas follow up BA',
    intro: 'Follow up yang dibuat, dikirim, dibalas, dan berujung pembelian per BA. Bukan target.',
    tips: ['Pilih periode minggu, bulan, atau tahun.', '"Belanja ≤ 14 hr" = transaksi pertama pelanggan dalam 14 hari setelah pesan terkirim.'],
  },
  '/produk': {
    title: 'Produk & cara pakai',
    intro: 'Cara pakai singkat per produk, dipakai di pesan follow up lewat {cara_pakai}.',
    tips: ['Produk berasal dari Jubelio; hanya cara pakai yang diisi di sini (tidak tertimpa sync).', 'Hanya admin dan super admin yang bisa mengubah.'],
  },
  '/template': {
    title: 'Template WA',
    intro: 'Pesan siap pakai untuk follow up.',
    tips: ['Pakai variabel seperti {nama} agar pesan terisi otomatis.', 'Pratinjau menampilkan contoh hasil pesan sebelum disimpan.'],
  },
  '/aturan': {
    title: 'Aturan Otomatis',
    intro: 'Aturan yang menghasilkan saran produk dan saran follow up.',
    tips: ['Aturan hanya membuat saran: tidak ada pesan yang terkirim otomatis.', 'Hanya admin dan super admin yang bisa mengubah aturan.'],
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
    { title: 'Cari cepat dengan Ctrl + K', body: 'Tekan Ctrl + K (atau ikon perintah di atas) untuk mencari pelanggan dan membuka halaman mana pun. Kotak cari di atas juga menerima nama atau nomor HP. Ikon lonceng memberi tahu follow up yang terlambat dan isian formulir baru.' },
  ];
  if (role !== 'developer') steps.push({ title: 'Hasil kulit dan follow up', body: 'Di menu LineVu, unggah PDF dan tautkan ke pelanggan (tab Review untuk yang belum yakin). Follow up dibuat dari profil pelanggan; WhatsApp dibuka di perangkat Anda dan Anda sendiri yang menekan kirim.' });
  if (role === 'supervisor') steps.push({ title: 'Untuk supervisor', body: 'Anda melihat tugas dan kinerja semua BA, angka di menu Penjualan, dan Kualitas Data. Pelanggan yang tercatat ganda bisa Anda gabungkan (dan batalkan) dari profil atau Kualitas Data.' });
  if (role === 'admin' || role === 'super_admin') steps.push({ title: role === 'admin' ? 'Untuk admin' : 'Untuk super admin', body: `Menu Penjualan untuk laporan dan unduhan Excel. Di menu Pengaturan: Template WA dan Aturan Otomatis, Sinkronisasi, Kualitas Data, dan Audit Log${role === 'super_admin' ? ', serta Pengguna (akun dan peran) dan hapus permanen data pelanggan' : ''}.` });
  steps.push({ title: 'Butuh bantuan?', body: 'Tekan Bantuan di bagian atas (atau tombol ?) untuk penjelasan halaman yang sedang dibuka. Di tablet atau HP, pasang aplikasi lewat menu browser → Tambahkan ke layar utama.' });
  return steps;
}
