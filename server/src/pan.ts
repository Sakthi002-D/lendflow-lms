// LendFlow LMS — client identity helpers and loan classification types.
// (Kept from the removed CIBIL / eligibility module: PAN is still a client identity field.)

export type LoanCategory = 'SECURED' | 'UNSECURED';
export type SecurityAssetType =
  | 'NONE'
  | 'PROPERTY_MORTGAGE'
  | 'GOLD_JEWELLERY'
  | 'VEHICLE'
  | 'FD_SHARES'
  | 'OTHER_COLLATERAL';

export const SECURITY_ASSET_TYPES: SecurityAssetType[] = [
  'PROPERTY_MORTGAGE',
  'GOLD_JEWELLERY',
  'VEHICLE',
  'FD_SHARES',
  'OTHER_COLLATERAL',
];

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

export function normalizePan(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .trim();
}

export function validatePan(raw: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = normalizePan(raw);
  if (!normalized) {
    return { valid: false, normalized: '', error: 'PAN number is required.' };
  }
  if (!PAN_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Invalid PAN format. Expected 10 characters like ABCPS4412K (5 letters, 4 digits, 1 letter).',
    };
  }
  return { valid: true, normalized };
}
