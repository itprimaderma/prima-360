import { describe, it, expect } from 'vitest';
import { decrypt, encrypt, pack, unpack } from './backup-lib.ts';

const PASS = 'kata-sandi-backup-uji-123';

describe('backup encryption', () => {
  it('round-trips and does not leak plaintext', () => {
    const sql = Buffer.from('COPY public.customers (id, display_name) FROM stdin;\nabc\tSinta\n\\.\n');
    const enc = encrypt(sql, PASS);
    expect(enc.includes(Buffer.from('Sinta'))).toBe(false);
    expect(decrypt(enc, PASS).equals(sql)).toBe(true);
  });
  it('rejects a wrong passphrase, tampering, foreign files and short passphrases', () => {
    const enc = encrypt(Buffer.from('data'), PASS);
    expect(() => decrypt(enc, 'salah-salah-salah-123')).toThrow('Passphrase salah');
    const bad = Buffer.from(enc); bad[bad.length - 1] ^= 1;
    expect(() => decrypt(bad, PASS)).toThrow('Passphrase salah atau file rusak');
    expect(() => decrypt(Buffer.from('hello world'), PASS)).toThrow('Bukan file backup');
    expect(() => encrypt(Buffer.from('x'), 'pendek')).toThrow('minimal 16');
  });
});

describe('photo archive', () => {
  it('pack/unpack keeps paths and bytes', () => {
    const files = [{ path: 'a1/pores.webp', data: Buffer.from([1, 2, 3]) }, { path: 'b2/sebum.webp', data: Buffer.alloc(0) }];
    expect(unpack(pack(files))).toEqual(files);
  });
});
