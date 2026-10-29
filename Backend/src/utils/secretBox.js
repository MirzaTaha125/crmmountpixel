import crypto from 'crypto';

// Symmetric encryption for secrets we must be able to read back — shared
// credentials, and the Stripe keys assigned to payment accounts.
//
// This was written inside AdminAssetController and is now shared, because a
// second thing needs it and two copies of a crypto routine is one copy too
// many. The stored format is unchanged, so existing records still decrypt.
const ALGORITHM = 'aes-256-cbc';

function getKey() {
  const hex = process.env.ASSET_ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error('ASSET_ENCRYPTION_KEY must be a 64-character hex string in .env');
  }
  return Buffer.from(hex, 'hex');
}

// A fresh IV per record, stored alongside the ciphertext as "iv:ciphertext".
export function encryptSecret(plainText) {
  const key = getKey();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(stored) {
  try {
    const [ivHex, encHex] = String(stored).split(':');
    if (!ivHex || !encHex) return stored; // not encrypted (legacy rows)
    const key = getKey();
    const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
    return Buffer.concat([
      decipher.update(Buffer.from(encHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // A key that cannot be read must not crash the request that wanted it.
    // Callers treat an empty string as "no usable secret".
    return '';
  }
}

// What is safe to show on screen. Never send the key itself back to a browser:
// anyone who can read it can act on that Stripe account.
export const maskSecret = (plainText) => {
  const s = String(plainText || '');
  if (s.length <= 8) return s ? '••••' : '';
  return `${s.slice(0, 7)}…${s.slice(-4)}`;
};
