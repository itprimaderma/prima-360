// Backup file format helpers (PRD §8 Backup). Dependency-free so the restore needs nothing but Node.
//   encrypted file = "P360BK1" | salt(16) | iv(12) | tag(16) | AES-256-GCM(gzip(payload)), key = scrypt(passphrase, salt)
//   photo payload  = repeated [u32 path length | path utf8 | u32 data length | data]
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

const MAGIC = Buffer.from('P360BK1');
const key = (passphrase: string, salt: Buffer) => scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export function encrypt(payload: Buffer, passphrase: string): Buffer {
  if (passphrase.length < 16) throw new Error('BACKUP_PASSPHRASE minimal 16 karakter');
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(passphrase, salt), iv);
  const body = Buffer.concat([c.update(gzipSync(payload, { level: 9 })), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

export function decrypt(file: Buffer, passphrase: string): Buffer {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Bukan file backup Prima 360');
  let o = MAGIC.length;
  const salt = file.subarray(o, (o += 16)), iv = file.subarray(o, (o += 12)), tag = file.subarray(o, (o += 16));
  const d = createDecipheriv('aes-256-gcm', key(passphrase, salt), iv);
  d.setAuthTag(tag);
  try {
    return gunzipSync(Buffer.concat([d.update(file.subarray(o)), d.final()]));
  } catch {
    throw new Error('Passphrase salah atau file rusak');
  }
}

export function pack(files: { path: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  for (const f of files) {
    const p = Buffer.from(f.path, 'utf8');
    const h = Buffer.alloc(4); h.writeUInt32BE(p.length);
    const l = Buffer.alloc(4); l.writeUInt32BE(f.data.length);
    parts.push(h, p, l, f.data);
  }
  return Buffer.concat(parts);
}

export function unpack(buf: Buffer): { path: string; data: Buffer }[] {
  const out: { path: string; data: Buffer }[] = [];
  let o = 0;
  while (o < buf.length) {
    const pl = buf.readUInt32BE(o); o += 4;
    const path = buf.subarray(o, o + pl).toString('utf8'); o += pl;
    const dl = buf.readUInt32BE(o); o += 4;
    out.push({ path, data: buf.subarray(o, o + dl) }); o += dl;
  }
  return out;
}
