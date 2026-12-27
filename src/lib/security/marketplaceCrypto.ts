import crypto from 'crypto';

const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;

/**
 * Validates and decodes MARKETPLACE_ENCRYPTION_KEY into 32 raw bytes.
 * Accepts either a 64-character hex string or a 32-byte base64 string.
 * Never prints or leaks the key value in error messages.
 */
export function parseMarketplaceEncryptionKey(rawKey?: string | null): Buffer {
  const value = (rawKey ?? process.env.MARKETPLACE_ENCRYPTION_KEY ?? '').trim();
  if (!value) {
    throw new Error(
      'MARKETPLACE_ENCRYPTION_KEY is missing on the server. Provide a 64-char hex or 32-byte base64 key.',
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    return Buffer.from(value, 'hex');
  }

  if (/^[A-Za-z0-9+/=]+$/.test(value)) {
    const decoded = Buffer.from(value, 'base64');
    if (decoded.length === KEY_BYTES) {
      return decoded;
    }
  }

  throw new Error(
    'MARKETPLACE_ENCRYPTION_KEY has an invalid length or format. Expected a 64-character hex string or 32-byte base64 string.',
  );
}

/**
 * Lightweight check for the v1:<iv_base64>:<authTag_base64>:<ciphertext_base64> envelope format.
 */
export function isEncryptedToken(value: string): boolean {
  if (!value || typeof value !== 'string') {
    return false;
  }
  const parts = value.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    return false;
  }
  return Boolean(parts[1] && parts[2] && parts[3]);
}

/**
 * Encrypts a plaintext marketplace token using AES-256-GCM with a fresh random 12-byte IV.
 * Returns `v1:<iv_base64>:<authTag_base64>:<ciphertext_base64>`.
 */
export function encryptToken(plaintext: string, rawKey?: string | null): string {
  const key = parseMarketplaceEncryptionKey(rawKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts a `v1:` AES-256-GCM envelope back to UTF-8 plaintext.
 * Throws a descriptive error (without printing token contents) if malformed or tampered.
 */
export function decryptToken(value: string, rawKey?: string | null): string {
  const key = parseMarketplaceEncryptionKey(rawKey);
  if (!value || typeof value !== 'string') {
    throw new Error('Encrypted token payload is missing or empty.');
  }

  const parts = value.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error('Malformed encrypted token envelope: expected v1:<iv>:<tag>:<ciphertext>.');
  }

  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES || ciphertext.length === 0) {
    throw new Error('Truncated or malformed AES-256-GCM token envelope.');
  }

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new Error('Failed to authenticate or decrypt marketplace token.');
  }
}
