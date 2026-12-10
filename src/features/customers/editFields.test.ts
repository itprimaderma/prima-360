import { describe, expect, it } from 'vitest';
import { changedFields } from './editFields';

const base = { display_name: 'Sinta', phone: '081234567890', gender: 'female', birth_date: '1990-01-15', email: '', address_text: 'Jl. Mawar 1' };

describe('changedFields', () => {
  it('sends only what changed; the phone as 62…', () => {
    expect(changedFields(base, { ...base, display_name: 'Sinta Dewi ', phone: '0812 3456 7899' }))
      .toEqual({ patch: { display_name: 'Sinta Dewi', phone: '6281234567899' }, errors: {} });
  });
  it('the same number written differently is no change', () => {
    expect(changedFields(base, { ...base, phone: '+62 812-3456-7890' }).patch).toEqual({});
  });
  it('an emptied field is sent as empty (cleared)', () => {
    expect(changedFields(base, { ...base, phone: '', address_text: '  ' }).patch).toEqual({ phone: '', address_text: '' });
  });
  it('refuses an invalid phone and an empty name', () => {
    expect(changedFields(base, { ...base, phone: '12345', display_name: ' ' }).errors)
      .toEqual({ phone: 'Nomor HP tidak valid (mis. 0812…)', display_name: 'Nama wajib diisi' });
  });
});
