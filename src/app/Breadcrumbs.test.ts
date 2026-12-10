import { describe, it, expect } from 'vitest';
import { crumbsFor } from './routes.ts';

describe('breadcrumbs', () => {
  it('home, single-page menu items, and pages inside a menu item', () => {
    expect(crumbsFor('/', 'ba')).toEqual([{ label: 'Ringkasan' }]);
    expect(crumbsFor('/tugas', 'ba')).toEqual([{ label: 'Ringkasan', to: '/' }, { label: 'Tugas Hari Ini' }]);
    expect(crumbsFor('/pelanggan', 'ba')).toEqual([{ label: 'Ringkasan', to: '/' }, { label: 'Pelanggan' }]);
    expect(crumbsFor('/isian-qr', 'ba')).toEqual([{ label: 'Ringkasan', to: '/' }, { label: 'Pelanggan', to: '/pelanggan' }, { label: 'Isian formulir QR' }]);
    expect(crumbsFor('/template', 'ba')).toEqual([{ label: 'Ringkasan', to: '/' }, { label: 'Pengaturan', to: '/template' }, { label: 'Template WA' }]);
  });
  it('a customer profile ends with the name (or a placeholder while loading)', () => {
    expect(crumbsFor('/pelanggan/abc', 'ba', 'Siti Aminah')).toEqual([{ label: 'Ringkasan', to: '/' }, { label: 'Pelanggan', to: '/pelanggan' }, { label: 'Siti Aminah' }]);
    expect(crumbsFor('/pelanggan/abc', 'ba').at(-1)).toEqual({ label: 'Profil pelanggan' });
  });
  it('the menu item links to the first page the role may open; unknown paths', () => {
    expect(crumbsFor('/review', 'developer')[1]).toEqual({ label: 'Analisis Kulit', to: '/analisis-kulit' });
    expect(crumbsFor('/review', 'ba')[1]).toEqual({ label: 'Analisis Kulit', to: '/analisis-kulit' });
    expect(crumbsFor('/analisis-kulit/tambah', 'ba')).toEqual([{ label: 'Ringkasan', to: '/' }, { label: 'Analisis Kulit', to: '/analisis-kulit' }, { label: 'Impor LineVu' }]);
    expect(crumbsFor('/analisis-kulit/abc', 'ba')).toEqual([{ label: 'Ringkasan', to: '/' }, { label: 'Analisis Kulit', to: '/analisis-kulit' }, { label: 'Hasil analisis kulit' }]);
    expect(crumbsFor('/tidak-ada', 'ba')).toEqual([{ label: 'Ringkasan', to: '/' }, { label: 'Halaman tidak ditemukan' }]);
  });
});
