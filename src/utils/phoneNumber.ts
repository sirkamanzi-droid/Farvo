export function normalizePhoneNumber(value: string): string {
  const cleaned = value.normalize('NFKC').trim().replace(/[\\s().-]/g, '');

  // Uganda is the first supported market. Accept the common local 07… form
  // and convert it to E.164 before sending it to Supabase Auth.
  if (/^0[0-9]{9}$/.test(cleaned)) return `+256${cleaned.slice(1)}`;
  if (/^256[0-9]{9}$/.test(cleaned)) return `+${cleaned}`;
  return cleaned;
}

export function isValidE164PhoneNumber(value: string): boolean {
  return /^\\+[1-9][0-9]{7,14}$/.test(value);
}
