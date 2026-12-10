/* Impor analisis kulit (views/analisis_kulit/tambah.php): baca laporan PDF LineVu di browser lalu isi form untuk ditinjau BA.
 * Halaman PDF LineVu = gambar penuh (tanpa teks), tata letak tetap → semua posisi memakai template.
 * Satuan template: halaman dirender selebar 952 px (tinggi 1235) — diskalakan ke resolusi render sebenarnya.
 * PDF tidak diunggah: yang dikirim hanya angka (setelah ditinjau) + 11 foto WebP + sidik SHA-256 PDF (cegah impor ganda).
 * Nilai per zona wajah sengaja tidak dibaca/disimpan. Akurasi diuji terhadap laporan contoh (semua angka & centang benar);
 * angka dengan keyakinan OCR < 80% dan centang yang tidak jelas ditandai oranye.
 * Kecepatan (diukur dengan profil CPU; ±3,5 dtk → ±1,5 dtk):
 *  - PDF.js & mesin OCR dipanaskan saat halaman dibuka (unduhan & inisialisasi tidak ditunggu BA);
 *  - hanya area yang dibaca yang dirender (REGIONS), resolusi & grid piksel tetap sama → hasil OCR identik;
 *  - JPEG halaman di-decode GPU (ImageDecoder PDF.js); piksel dibaca LOOKAHEAD halaman kemudian lewat createImageBitmap
 *    agar thread utama tidak menunggu GPU — pembacaan piksel sinkron adalah biaya terbesar sebelumnya;
 *  - render dan OCR berjalan bersamaan (pipeline), OCR memakai 2 worker bila CPU ≥ 4 inti;
 *  - foto diperkecil lewat createImageBitmap & di-encode WebP di OffscreenCanvas (di luar thread utama). */
(function () {
	'use strict';
	var root = document.querySelector('[data-linevu]');
	if (!root) return;
	var CFG = JSON.parse(document.getElementById('linevu-config').textContent);
	var RENDER_WIDTH = 2000;      // resolusi asli gambar di PDF (pita 2000 px)
	var UNIT = 952;               // lebar halaman pada satuan template
	var PHOTO_MAX = 720;          // sisi terpanjang foto yang disimpan
	var PHOTO_QUALITY = 0.7;      // kualitas WebP (resampling createImageBitmap lebih tajam; 0,7 ≈ ukuran 0,75 cara lama)

	var PHOTO = [125, 245, 522, 779];                       // foto wajah, halaman 4–14
	var AVG_BOX = [622, 434, 735, 455];                     // kotak "Avg."
	var STATUS3 = [[617, 532], [680, 532], [740, 532]];     // Good / Normal / Bad
	var SEBUM5 = [[598, 535], [638, 535], [680, 535], [720, 535], [762, 535]]; // Dry … Oily
	var STATUS_AREA = [585, 425, 780, 550];                 // kotak Avg. + baris status/sebum (disalin sekali per halaman)
	var DARK_CIRCLE_AREA = [325, 885, 505, 910];            // skala dark circle (halaman skin tone)
	var LOOKAHEAD = 2;                                      // halaman yang dirender lebih dulu sebelum halaman lama dibaca pikselnya
	var ANALYSES = [
		{ page: 4, key: 'pores', label: 'Pori-pori' },
		{ page: 5, key: 'wrinkles', label: 'Kerutan' },
		{ page: 6, key: 'hidden_wrinkles', label: 'Kerutan tersembunyi' },
		{ page: 7, key: 'pigmentation', label: 'Pigmentasi' },
		{ page: 8, key: 'melanin', label: 'Melanin' },
		{ page: 9, key: 'red', label: 'Kemerahan' },
		{ page: 10, key: 'brown', label: 'Flek coklat' },
		{ page: 11, key: 'sebum', label: 'Sebum', scale: 'sebum' },
		{ page: 12, key: 'porphyrin', label: 'Porfirin' },
		{ page: 13, key: 'skin_tone', label: 'Skin tone' },
		{ page: 14, key: 'radiance', label: 'Kilau kulit' },
	];
	var STATUS_LABEL = ['Baik', 'Normal', 'Buruk'];                              // = Skin_analysis_model::SCALES
	var SEBUM_LABEL = ['Kering', 'Level 2', 'Level 3', 'Level 4', 'Berminyak'];
	var SKIN_TYPE = { Normal: 'Normal', Dry: 'Kering', Oily: 'Berminyak', Combination: 'Kombinasi' };
	var SURE = 80;                                                                // keyakinan OCR minimum tanpa tanda "periksa"

	var $ = function (s) { return document.querySelector(s); };
	var fileInput = $('[data-linevu-file]'), statusEl = $('[data-linevu-status]'), bar = $('[data-linevu-bar]');
	var form = $('[data-analysis-form]');

	function setStatus(text, pct) {
		statusEl.textContent = text;
		if (pct !== undefined) bar.style.width = Math.round(pct) + '%';
	}

	/* ---------- PDF.js: dimuat sekali, dipanaskan saat halaman dibuka (lihat bagian bawah) ---------- */
	var pdfjsReady;
	function pdfjsLib() {
		pdfjsReady = pdfjsReady || import(CFG.vendor + 'pdfjs/pdf.min.js').then(function (lib) {
			lib.GlobalWorkerOptions.workerSrc = CFG.vendor + 'pdfjs/pdf.worker.min.js';
			return { lib: lib, worker: new lib.PDFWorker() };   // worker PDF.js ikut dimulai lebih awal & dipakai ulang
		}).catch(function (e) { pdfjsReady = null; throw e; });
		return pdfjsReady;
	}

	async function openPdf(data) {
		var p = await pdfjsLib();
		return p.lib.getDocument({ data: data, isEvalSupported: false, worker: p.worker }).promise;
	}

	/* Render hanya area yang dipakai (satuan template, lihat REGIONS) pada resolusi penuh. Rasterisasi canvas adalah
	 * biaya terbesar (±70 ms per halaman penuh); offset dibulatkan ke piksel utuh sehingga grid pikselnya identik dengan
	 * render satu halaman penuh — potongan untuk OCR tidak berubah sedikit pun. canvas.k = piksel per satuan template,
	 * canvas.ox/oy = titik awal area (satuan template). */
	async function renderPage(pdf, n, region) {
		var page = await pdf.getPage(n), k = RENDER_WIDTH / UNIT;
		var x0 = Math.floor(region[0] * k), y0 = Math.floor(region[1] * k);
		var viewport = page.getViewport({ scale: RENDER_WIDTH / page.getViewport({ scale: 1 }).width, offsetX: -x0, offsetY: -y0 });
		var canvas = document.createElement('canvas');
		canvas.width = Math.ceil(region[2] * k) - x0;
		canvas.height = Math.ceil(region[3] * k) - y0;
		canvas.k = k; canvas.ox = x0 / k; canvas.oy = y0 / k;
		await page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
		page.cleanup();
		return canvas;
	}

	/* Salin area dari canvas halaman ke canvas CPU kecil secara ASINKRON (createImageBitmap). Pembacaan piksel sinkron
	 * (getImageData/drawImage ke canvas CPU) membuat thread utama menunggu GPU selesai men-decode & menggambar potongan JPEG
	 * halaman (±45 ms per halaman); dengan createImageBitmap thread utama langsung merender halaman berikutnya selagi GPU
	 * bekerja. Semua baca piksel (centang, potongan angka) lalu dari salinan ini. Offset piksel utuh → piksel identik. */
	async function snapshot(page, box) {
		var x0 = Math.floor((box[0] - page.ox) * page.k), y0 = Math.floor((box[1] - page.oy) * page.k);
		var w = Math.min(page.width, Math.ceil((box[2] - page.ox) * page.k)) - x0, h = Math.min(page.height, Math.ceil((box[3] - page.oy) * page.k)) - y0;
		var bmp = await createImageBitmap(page, x0, y0, w, h), out = document.createElement('canvas');
		out.width = w;
		out.height = h;
		out.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0);
		bmp.close();
		out.k = page.k; out.ox = page.ox + x0 / page.k; out.oy = page.oy + y0 / page.k;
		return out;
	}

	/* Lepas memori canvas halaman (±20 MB per halaman) segera setelah semua potongannya diambil */
	function drop(canvas) {
		canvas.width = canvas.height = 0;
	}

	/* ---------- potong area (satuan template) ---------- */
	function crop(page, box, scale) {
		var k = page.k, s = scale || 1;
		var sx = (box[0] - page.ox) * k, sy = (box[1] - page.oy) * k, sw = (box[2] - box[0]) * k, sh = (box[3] - box[1]) * k;
		var out = document.createElement('canvas');
		out.width = Math.round(sw * s);
		out.height = Math.round(sh * s);
		var ctx = out.getContext('2d', { willReadFrequently: true });   // dibaca ulang oleh binarize/inkOnly
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, out.width, out.height);
		ctx.drawImage(page, sx, sy, sw, sh, 0, 0, out.width, out.height);
		return out;
	}

	/* Hitam-putih: hanya teks gelap (angka hitam) yang tersisa; huruf zona & garis wajah yang abu-abu hilang */
	function binarize(canvas, threshold) {
		var ctx = canvas.getContext('2d'), img = ctx.getImageData(0, 0, canvas.width, canvas.height), d = img.data;
		for (var i = 0; i < d.length; i += 4) {
			var lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
			var v = lum < threshold ? 0 : 255;
			d[i] = d[i + 1] = d[i + 2] = v;
		}
		ctx.putImageData(img, 0, 0);
		return canvas;
	}

	/* ---------- deteksi tanda centang: area tergelap di antara lingkaran ---------- */
	function checkedIndex(page, centers, radius) {
		var k = page.k, r = Math.round((radius || 9) * k), ctx = page.getContext('2d');
		var counts = centers.map(function (c) {
			var d = ctx.getImageData(Math.round((c[0] - page.ox) * k) - r, Math.round((c[1] - page.oy) * k) - r, r * 2, r * 2).data, dark = 0;
			for (var i = 0; i < d.length; i += 4) if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 90) dark++;
			return dark / (r * r * 4);
		});
		var best = counts.indexOf(Math.max.apply(null, counts));
		var sorted = counts.slice().sort(function (a, b) { return b - a; });
		var sure = sorted[0] > 0.06 && sorted[0] > sorted[1] * 2.5;
		return { index: sure ? best : -1, ratio: counts.map(function (x) { return Math.round(x * 100); }) };
	}

	/* ---------- titik merah tipe kulit (halaman 2) ---------- */
	function skinTypeDot(page) {
		var k = page.k, box = [333, 568, 675, 750], ctx = page.getContext('2d');
		var x0 = Math.round((box[0] - page.ox) * k), y0 = Math.round((box[1] - page.oy) * k), w = Math.round((box[2] - box[0]) * k), h = Math.round((box[3] - box[1]) * k);
		var d = ctx.getImageData(x0, y0, w, h).data, sx = 0, sy = 0, n = 0;
		for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
			var i = (y * w + x) * 4;
			if (d[i] > 180 && d[i + 1] < 70 && d[i + 2] < 70) { sx += x; sy += y; n++; }
		}
		if (!n) return { type: null };
		var cx = page.ox + (x0 + sx / n) / k, cy = page.oy + (y0 + sy / n) / k;
		var type = (cx >= 447 && cx <= 560 && cy >= 628 && cy <= 688) ? 'Normal'
			: cy < 658 ? (cx < 503 ? 'Combination' : 'Oily') : (cx < 503 ? 'Dry' : 'Combination');
		return { type: type, x: Math.round(cx), y: Math.round(cy) };
	}

	/* ---------- OCR: kumpulan worker Tesseract (2 bila CPU ≥ 4 inti), dipanaskan saat halaman dibuka ---------- */
	var OCR_WORKERS = (navigator.hardwareConcurrency || 2) >= 4 ? 2 : 1;
	var pool;
	function ocrPool() {
		if (pool) return pool.ready;
		pool = { idle: [], queue: [] };
		var jobs = [];
		for (var i = 0; i < OCR_WORKERS; i++) {
			jobs.push(Tesseract.createWorker('eng', 1, {
				workerPath: CFG.vendor + 'tesseract/worker.min.js',
				corePath: CFG.vendor + 'tesseract/core/tesseract-core-simd-lstm.wasm.js',
				langPath: CFG.vendor + 'tesseract/lang',
				workerBlobURL: false,
				gzip: true,
			}).then(function (w) { release({ w: w, params: '' }); }));
		}
		pool.ready = Promise.all(jobs).catch(function (e) { pool = null; throw e; });
		return pool.ready;
	}

	function acquire() {
		return ocrPool().then(function () {
			return new Promise(function (resolve) {
				var slot = pool.idle.pop();
				if (slot) resolve(slot); else pool.queue.push(resolve);
			});
		});
	}

	function release(slot) {
		var next = pool.queue.shift();
		if (next) next(slot); else pool.idle.push(slot);
	}

	function words(result) {
		var out = [];
		(result.data.blocks || []).forEach(function (b) {
			b.paragraphs.forEach(function (p) { p.lines.forEach(function (l) { l.words.forEach(function (w) { out.push(w); }); }); });
		});
		return out;
	}

	async function ocr(canvas, whitelist, psm) {
		var slot = await acquire(), params = (whitelist || '') + '|' + (psm || 7);
		try {
			if (slot.params !== params) {   // parameter melekat per worker: set ulang hanya bila berubah
				await slot.w.setParameters({ tessedit_char_whitelist: whitelist || '', tessedit_pageseg_mode: String(psm || 7) });
				slot.params = params;
			}
			var r = await slot.w.recognize(canvas, {}, { text: true, blocks: true });
			return { text: r.data.text.trim(), confidence: Math.round(r.data.confidence), words: words(r) };
		} finally {
			release(slot);
		}
	}

	/* Keyakinan terendah di antara karakter angka saja: tanda "%"/"/" sering berskor 0 walau terbaca benar */
	function digitConfidence(r) {
		var c = [];
		r.words.forEach(function (w) { (w.symbols || []).forEach(function (s) { if (/\d/.test(s.text)) c.push(s.confidence); }); });
		return c.length ? Math.round(Math.min.apply(null, c)) : r.confidence;
	}

	/* Potong ke kotak tinta hitam lalu skalakan ke tinggi huruf tetap + margin putih (ukuran ideal Tesseract).
	 * null bila tidak ada tinta (kotak kosong). out.glyphs = jumlah kelompok kolom bertinta (≈ jumlah karakter). */
	function inkOnly(canvas, glyph) {
		var w = canvas.width, h = canvas.height, d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
		var x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
		for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
			if (d[(y * w + x) * 4] !== 0) continue;
			n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
		}
		if (n < 20) return null;
		var s = (glyph || 40) / (y1 - y0 + 1), pad = 20, out = document.createElement('canvas');
		out.glyphs = 0;
		for (var cx = x0, prev = false; cx <= x1; cx++) {
			var ink = false;
			for (var cy = y0; cy <= y1 && !ink; cy++) ink = d[(cy * w + cx) * 4] === 0;
			if (ink && !prev) out.glyphs++;
			prev = ink;
		}
		out.width = Math.round((x1 - x0 + 1) * s) + pad * 2;
		out.height = Math.round((y1 - y0 + 1) * s) + pad * 2;
		var ctx = out.getContext('2d');
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, out.width, out.height);
		ctx.drawImage(canvas, x0, y0, x1 - x0 + 1, y1 - y0 + 1, pad, pad, out.width - pad * 2, out.height - pad * 2);
		return out;
	}

	/* Angka di kotak tetap: prepNumber memotong (sinkron, selagi canvas halaman masih ada), readNumber membaca (OCR, antre di pool).
	 * pattern memilih angka dari teks OCR (mis. moisture "14%/30%" → /(\d+)%/).
	 * Tanpa pattern: jumlah digit harus = jumlah glyph tinta; bila tidak, ulang dengan mode segmentasi lain,
	 * dan bila tetap tidak cocok keyakinan = 0 agar ditinjau BA (Tesseract kadang menambah/menghilangkan digit). */
	var PSM_TRIES = [7, 8, 13];
	function prepNumber(page, box, threshold) {
		return inkOnly(binarize(crop(page, box, 2), threshold || 140));
	}

	async function readNumber(c, whitelist, pattern) {
		var r, m, ok = false;
		if (!c) return { value: null, confidence: 0, raw: '' };
		for (var i = 0; i < PSM_TRIES.length && !ok; i++) {
			r = await ocr(c, whitelist || '0123456789', PSM_TRIES[i]);
			m = r.text.replace(/\s/g, '').match(pattern || /(\d+)/);
			ok = !!m && (!!pattern || m[1].length === c.glyphs);
		}
		return { value: m ? parseInt(m[1], 10) : null, confidence: ok ? digitConfidence(r) : 0, raw: r.text };
	}

	/* ---------- foto: potong → perkecil → WebP ---------- */
	/* Potong + perkecil asinkron dari canvas halaman (resampling kualitas tinggi) */
	function photoBitmap(page) {
		var k = page.k, sx = Math.round((PHOTO[0] - page.ox) * k), sy = Math.round((PHOTO[1] - page.oy) * k);
		var sw = Math.round((PHOTO[2] - PHOTO[0]) * k), sh = Math.round((PHOTO[3] - PHOTO[1]) * k), ratio = Math.min(1, PHOTO_MAX / Math.max(sw, sh));
		var size = { w: Math.round(sw * ratio), h: Math.round(sh * ratio) };
		return createImageBitmap(page, sx, sy, sw, sh, { resizeWidth: size.w, resizeHeight: size.h, resizeQuality: 'high' })
			.then(function (bmp) { return { bmp: bmp, w: size.w, h: size.h }; });
	}

	/* WebP: OffscreenCanvas.convertToBlob meng-encode di luar thread utama (toBlob biasa ±10 ms per foto di thread utama).
	 * Ukuran digambar ulang ke target agar tetap ≤ PHOTO_MAX walau browser mengabaikan opsi resize. */
	async function encodePhoto(p) {
		var blob = typeof OffscreenCanvas !== 'undefined' ? await encodeWith(new OffscreenCanvas(p.w, p.h), p) : null;
		if (!blob || blob.type !== 'image/webp') blob = await encodeWith(document.createElement('canvas'), p);   // sebagian browser diam-diam memberi PNG
		p.bmp.close();
		if (!blob || blob.type !== 'image/webp') throw new Error('browser ini tidak bisa membuat foto WebP — gunakan Chrome atau Edge terbaru.');
		return { blob: blob, width: p.w, height: p.h, url: URL.createObjectURL(blob) };
	}

	function encodeWith(c, p) {
		c.width = p.w;
		c.height = p.h;
		c.getContext('2d').drawImage(p.bmp, 0, 0, p.w, p.h);
		return c.convertToBlob ? c.convertToBlob({ type: 'image/webp', quality: PHOTO_QUALITY })
			: new Promise(function (resolve) { c.toBlob(resolve, 'image/webp', PHOTO_QUALITY); });
	}

	/* ---------- alur utama: PDF → angka + foto ---------- */
	async function sha256(bytes) {
		if (!window.crypto || !crypto.subtle) return '';   // http non-localhost: tanpa sidik (cegah impor ganda tidak aktif)
		var hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
		return Array.prototype.map.call(hash, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
	}

	/* Pipeline: tiap halaman dirender → potongannya diambil & dimasukkan antrean OCR (berjalan di worker) → canvas dilepas →
	 * halaman berikutnya langsung dirender. Render (thread utama + worker PDF.js) dan OCR (worker Tesseract) berjalan bersamaan. */
	async function read(file) {
		var bytes = new Uint8Array(await file.arrayBuffer());
		var sha = await sha256(bytes);                         // sebelum PDF.js: buffer dipindah ke worker-nya
		var pdf = await openPdf(bytes);
		try {
			if (pdf.numPages !== PAGES.length - 1) throw new Error('Laporan berisi ' + pdf.numPages + ' halaman — format LineVu yang dikenal 14 halaman.');
			var parts = [], ready = [];
			for (var n = 1; n < PAGES.length; n++) {
				setStatus('Membaca halaman ' + n + ' dari ' + (PAGES.length - 1) + '…', n / (PAGES.length - 1) * 90);
				ready.push({ n: n, canvas: await renderPage(pdf, n, REGIONS[n]) });
				// Piksel halaman baru dibaca LOOKAHEAD halaman kemudian: GPU sudah sempat men-decode & menggambarnya
				if (ready.length > LOOKAHEAD) { var r = ready.shift(); parts.push(PAGES[r.n](r.canvas)); }
			}
			ready.forEach(function (r) { parts.push(PAGES[r.n](r.canvas)); });
			setStatus('Menyelesaikan pembacaan angka…', 95);
			return assemble(sha, await Promise.all(parts));
		} finally {
			pdf.loadingTask.destroy();   // worker PDF.js milik kita tetap hidup untuk file berikutnya
		}
	}

	/* Objek berisi janji → janji berisi objek hasil */
	function settle(obj) {
		var keys = Object.keys(obj);
		return Promise.all(keys.map(function (k) { return obj[k]; })).then(function (vals) {
			var out = {};
			keys.forEach(function (k, i) { out[k] = vals[i]; });
			return out;
		});
	}

	/* Halaman 1: identitas (tanggal periksa, nama, gender, umur & tanggal lahir) */
	async function identityPage(p1) {
		var jobs = {}, w = await snapshot(p1, REGIONS[1]);
		drop(p1);
		[['tanggal', [655, 703, 765, 728], '0123456789/'], ['nama', [400, 785, 700, 812], ''], ['gender', [400, 830, 560, 856], ''], ['umur', [400, 878, 640, 906], '0123456789()/ ']]
			.forEach(function (f) { jobs[f[0]] = ocr(binarize(crop(w, f[1], 3), 140), f[2], 7).then(function (r) { return r.text; }); });
		return settle(jobs);
	}

	/* Halaman 2: usia kulit, kemerahan, jerawat, tipe kulit, kelembapan */
	async function summaryPage(p2) {
		var pct = '0123456789%/', first = /^(\d+)%/, w = await snapshot(p2, REGIONS[2]);
		drop(p2);
		var jobs = {
			usia_kulit: readNumber(prepNumber(w, [345, 203, 430, 232])),
			kemerahan: checkedIndex(w, [[383, 367], [443, 367], [503, 367], [563, 367], [622, 367]]),
			jerawat: checkedIndex(w, [[383, 433], [443, 433], [503, 433], [563, 433], [622, 433]]),
			tipe_kulit: skinTypeDot(w),
			kelembapan_total: readNumber(prepNumber(w, [612, 925, 655, 950]), pct, first),
			kelembapan_t: readNumber(prepNumber(w, [612, 975, 655, 1000]), pct, first),
			kelembapan_u: readNumber(prepNumber(w, [612, 1025, 655, 1050]), pct, first),
		};
		return settle(jobs);
	}

	/* Halaman 3: skin tone (Fitzpatrick) */
	async function tonePage(p3) {
		var out = { fitzpatrick: fitzpatrick(checkedIndex(await snapshot(p3, REGIONS[3]), [[305, 808], [375, 808], [450, 808], [525, 808], [597, 808], [670, 808]])) };
		drop(p3);
		return out;
	}

	/* Skala skin tone halaman 3 berjalan gelap ("easy to tan") → terang ("easy to burn"); Fitzpatrick sebaliknya:
	 * lingkaran paling kiri = Tipe VI, paling kanan = Tipe I. index → index Fitzpatrick (0 = Tipe I). */
	function fitzpatrick(r) {
		return { index: r.index >= 0 ? 5 - r.index : -1, ratio: r.ratio };
	}

	/* Halaman 4–14: satu analisis (rata-rata, status, foto); halaman skin tone juga dark circle */
	function analysisPage(a) {
		return async function (page) {
			var got = await Promise.all([snapshot(page, STATUS_AREA), a.key === 'skin_tone' ? snapshot(page, DARK_CIRCLE_AREA) : null, photoBitmap(page)]);
			drop(page);
			var w = got[0], sebum = a.scale === 'sebum', status = checkedIndex(w, sebum ? SEBUM5 : STATUS3, sebum ? 8 : 9);
			status.label = (sebum ? SEBUM_LABEL : STATUS_LABEL)[status.index] || '';
			var extra = got[1] ? { lingkar_hitam: checkedIndex(got[1], [[334, 897], [387, 897], [440, 897], [493, 897]], 7) } : {};
			var jobs = { key: a.key, avg: readNumber(prepNumber(w, AVG_BOX)), status: status, photo: encodePhoto(got[2]) };
			return settle(jobs).then(function (analysis) { return { analysis: analysis, extra: extra }; });
		};
	}

	/* indeks = nomor halaman laporan */
	var PAGES = [null, identityPage, summaryPage, tonePage].concat(ANALYSES.map(analysisPage));
	/* Area yang dirender per halaman (satuan template) = gabungan semua kotak yang dibaca + margin; ubah bila template diubah */
	var REGIONS = [null,
		[380, 690, 780, 915],      // 1: tanggal, nama, gender, umur
		[320, 190, 690, 1060],     // 2: usia kulit, kemerahan, jerawat, titik tipe kulit, kelembapan
		[285, 785, 695, 831],      // 3: skala skin tone
	].concat(ANALYSES.map(function (a) {
		return a.key === 'skin_tone' ? [115, 235, 775, 910] : [115, 235, 775, 790];   // foto, rata-rata, status (+ dark circle)
	}));

	function assemble(sha, parts) {
		var summary = Object.assign({}, parts[1], parts[2]), rest = parts.slice(3);
		rest.forEach(function (p) { Object.assign(summary, p.extra); });
		return { sha: sha, identity: parts[0], summary: summary, analyses: rest.map(function (p) { return p.analysis; }) };
	}

	/* ---------- isi form; kolom yang tidak yakin ditandai oranye (data-check) sampai diubah BA ---------- */
	var MARK = ['border-brand-peach-600', 'bg-brand-peach-50'];
	function field(key) { return form.querySelector('[data-value="' + key + '"]'); }
	function mark(el, on) {
		MARK.forEach(function (c) { el.classList.toggle(c, on); });
		if (on) el.setAttribute('data-check', ''); else el.removeAttribute('data-check');
	}
	function put(key, value, sure) {
		var el = field(key);
		el.value = value === null || value === undefined ? '' : value;
		mark(el, !sure || el.value === '');
	}
	function putNumber(key, r) { put(key, r.value, r.confidence >= SURE); }
	function putChoice(key, r) { put(key, r.index >= 0 ? r.index + 1 : '', r.index >= 0); }

	/* "11/13/2025" (bulan/tanggal/tahun, format LineVu) → "2025-11-13" */
	function isoDate(text) {
		var m = String(text || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
		return m ? m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2) : '';
	}

	var reportCustomer = {};
	function fill(r) {
		field('pdf_sha256').value = r.sha;
		reportCustomer = {
			nama_customer: r.identity.nama,
			tanggal_lahir: isoDate((r.identity.umur.match(/\((.*)\)/) || [])[1]),
			gender: /^f/i.test(r.identity.gender) ? 'Perempuan' : /^m/i.test(r.identity.gender) ? 'Laki-laki' : '',
		};
		if (!form.hasAttribute('data-known-customer')) applyCustomer(reportCustomer, true);
		put('tanggal_pemeriksaan', isoDate(r.identity.tanggal), !!isoDate(r.identity.tanggal));
		var s = r.summary, type = SKIN_TYPE[s.tipe_kulit.type] || '';
		putNumber('usia_kulit', s.usia_kulit);
		put('tipe_kulit_mesin', type, !!type);
		if (!field('tipe_kulit').value) field('tipe_kulit').value = type;
		['kemerahan', 'jerawat', 'fitzpatrick', 'lingkar_hitam'].forEach(function (k) { putChoice(k, s[k]); });
		['kelembapan_total', 'kelembapan_t', 'kelembapan_u'].forEach(function (k) { putNumber(k, s[k]); });
		r.analyses.forEach(fillAnalysis);
	}

	function fillAnalysis(a) {
		var card = form.querySelector('[data-metric="' + a.key + '"]');
		putNumber(a.key + '.avg', a.avg);
		put(a.key + '.status', a.status.label, !!a.status.label);
		var img = card.querySelector('[data-photo]');
		img.src = a.photo.url;
		img.width = a.photo.width;
		img.height = a.photo.height;
		img.hidden = false;
		card.querySelector('[data-photo-size]').textContent = '· foto ' + kb(a.photo.blob.size);
		attach(card.querySelector('[data-photo-input]'), a.photo.blob, a.key + '.webp');
	}

	/* Foto ikut terkirim bersama form biasa (data-ajax-form) lewat <input type=file> tersembunyi */
	function attach(input, blob, name) {
		var dt = new DataTransfer();
		dt.items.add(new File([blob], name, { type: 'image/webp' }));
		input.files = dt.files;
	}

	function applyCustomer(c, fromReport) {
		if (c.nama_customer) put('nama_customer', c.nama_customer, true);
		if (c.tanggal_lahir) put('tanggal_lahir', c.tanggal_lahir, true);
		if (c.tipe_kulit) field('tipe_kulit').value = c.tipe_kulit;
		form.querySelectorAll('input[name="gender"]').forEach(function (r) { r.checked = r.value === c.gender; });
		if (fromReport && c.nama_customer) mark(field('nama_customer'), true);   // nama hasil OCR → tetap diperiksa
	}

	function updateNote() {
		var n = form.querySelectorAll('[data-check]').length, note = form.querySelector('[data-review-note]');
		note.textContent = n ? n + ' kolom bertanda oranye perlu dicocokkan dengan PDF sebelum disimpan.' : 'Semua angka terbaca dengan yakin. Tetap periksa sekilas sebelum disimpan.';
	}
	['input', 'change'].forEach(function (type) {
		form.addEventListener(type, function (e) { if (e.target.hasAttribute('data-check')) { mark(e.target, false); updateNote(); } });
	});

	/* ---------- customer lama (dikenali dari no HP) ---------- */
	var lookupTimer, phone = form.querySelector('[data-phone]');
	phone.addEventListener('input', function () {
		clearTimeout(lookupTimer);
		var hp = phone.value.replace(/\D/g, '').replace(/^62/, '0');
		lookupTimer = setTimeout(function () { if (hp.length >= 10) lookup(hp); }, 400);
	});
	function lookup(hp) {
		fetch(CFG.lookup + '?hp=' + encodeURIComponent(hp), { headers: { 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'same-origin' })
			.then(function (r) { return r.json(); })
			.then(function (json) { showCustomer(json.customer); })
			.catch(function () {});
	}
	var known = null;
	function showCustomer(c) {
		var found = form.querySelector('[data-found]'), fresh = form.querySelector('[data-new]');
		known = c;
		found.classList.toggle('hidden', !c);
		fresh.classList.toggle('hidden', !!c);
		form.toggleAttribute('data-known-customer', !!c);
		form.dispatchEvent(new CustomEvent('customer:lookup', { detail: c }));   // analisis-produk.js: saran produk yang pernah dibeli
		if (!c) { applyCustomer(reportCustomer, true); updateNote(); return; }
		found.textContent = 'Customer lama: ' + c.nama + (c.analisis ? ' · ' + c.analisis + ' analisis sebelumnya' : '') + '. Data di bawah diisi dari profilnya (boleh diperbarui). ';
		if (c.riwayat) {   // tab baru: hasil baca PDF di halaman ini tidak hilang
			var link = document.createElement('a');
			link.href = c.riwayat; link.target = '_blank'; link.rel = 'noopener';
			link.className = 'font-semibold underline underline-offset-2';
			link.textContent = 'Lihat hasil sebelumnya';
			found.appendChild(link);
		}
		applyCustomer({ nama_customer: c.nama, tanggal_lahir: c.tanggal_lahir, gender: c.gender, tipe_kulit: c.tipe_kulit }, false);
		mark(field('nama_customer'), false);
		updateNote();
		sameDay();
	}

	/* Peringatan bila customer ini sudah punya pemeriksaan pada tanggal yang sama (mencegah simpan dobel tak sengaja) */
	function sameDay() {
		var el = form.querySelector('[data-same-day]'), date = field('tanggal_pemeriksaan').value;
		el.classList.toggle('hidden', !(known && date && (known.tanggal || []).indexOf(date) >= 0));
	}
	field('tanggal_pemeriksaan').addEventListener('change', sameDay);

	function kb(b) { return (b / 1024).toFixed(0) + ' KB'; }

	/* Pemanasan: unduh & siapkan PDF.js + mesin OCR selagi BA memilih file (pertama ±5 MB, berikutnya dari cache) */
	setTimeout(function () {
		pdfjsLib().catch(function () {});
		ocrPool().catch(function () {});
	}, 0);

	fileInput.addEventListener('change', function () {
		var file = fileInput.files[0];
		if (!file) return;
		fileInput.disabled = true;
		form.hidden = true;
		var t0 = performance.now();
		read(file).then(function (r) {
			fill(r);
			updateNote();
			form.hidden = false;
			var bytes = r.analyses.reduce(function (s, a) { return s + a.photo.blob.size; }, 0);
			setStatus('Selesai dibaca dalam ' + Math.round((performance.now() - t0) / 100) / 10 + ' detik (foto total ' + kb(bytes) + ', PDF ' + kb(file.size) + '). Lanjutkan dengan data customer di bawah.', 100);
			phone.focus();
		}).catch(function (e) {
			setStatus('Gagal membaca laporan: ' + e.message, 0);
			console.error(e);
		}).finally(function () { fileInput.disabled = false; });
	});
})();
