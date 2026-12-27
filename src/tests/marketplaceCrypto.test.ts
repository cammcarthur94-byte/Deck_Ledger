import crypto from 'crypto';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {
  decryptToken,
  encryptToken,
  isEncryptedToken,
  parseMarketplaceEncryptionKey,
} from '@/src/lib/security/marketplaceCrypto';

const TEST_HEX_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_BASE64_KEY = crypto.randomBytes(32).toString('base64');

describe('Marketplace AES-256-GCM Token Encryption', () => {
  const originalKey = process.env.MARKETPLACE_ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.MARKETPLACE_ENCRYPTION_KEY = TEST_HEX_KEY;
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.MARKETPLACE_ENCRYPTION_KEY;
    } else {
      process.env.MARKETPLACE_ENCRYPTION_KEY = originalKey;
    }
  });

  it('1. round-trip encryptToken -> decryptToken restores the exact original token (hex & base64 keys)', () => {
    const token = 'shpat_live_example_token_987654321';
    const encryptedHex = encryptToken(token);
    expect(isEncryptedToken(encryptedHex)).toBe(true);
    expect(decryptToken(encryptedHex)).toBe(token);

    process.env.MARKETPLACE_ENCRYPTION_KEY = TEST_BASE64_KEY;
    const encryptedB64 = encryptToken(token);
    expect(isEncryptedToken(encryptedB64)).toBe(true);
    expect(decryptToken(encryptedB64)).toBe(token);
  });

  it('2. encrypting the same token twice produces different ciphertexts (fresh random IV per call)', () => {
    const token = 'ebay_oauth_refresh_token_abc';
    const first = encryptToken(token);
    const second = encryptToken(token);

    expect(first).not.toBe(second);
    expect(decryptToken(first)).toBe(token);
    expect(decryptToken(second)).toBe(token);
  });

  it('3. tampering with ciphertext, IV, or auth tag causes decryptToken to throw', () => {
    const token = 'square_secret_token_xyz';
    const envelope = encryptToken(token);
    const [ver, iv, tag, cipher] = envelope.split(':');

    const flipFirstChar = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);

    expect(() => decryptToken(`${ver}:${iv}:${tag}:${flipFirstChar(cipher)}`)).toThrow();
    expect(() => decryptToken(`${ver}:${flipFirstChar(iv)}:${tag}:${cipher}`)).toThrow();
    expect(() => decryptToken(`${ver}:${iv}:${flipFirstChar(tag)}:${cipher}`)).toThrow();
    expect(() => decryptToken('not-an-envelope')).toThrow();
  });

  it('4. missing or wrong-length encryption key throws a clear startup error without leaking key contents', () => {
    delete process.env.MARKETPLACE_ENCRYPTION_KEY;
    expect(() => parseMarketplaceEncryptionKey()).toThrow(/MARKETPLACE_ENCRYPTION_KEY is missing/i);

    const badSecret = 'too-short-secret-value-123';
    process.env.MARKETPLACE_ENCRYPTION_KEY = badSecret;
    let caughtMsg = '';
    try {
      parseMarketplaceEncryptionKey();
    } catch (err) {
      caughtMsg = err instanceof Error ? err.message : '';
    }
    expect(caughtMsg).toMatch(/invalid length or format/i);
    expect(caughtMsg).not.toContain(badSecret);
  });

  it('5. isEncryptedToken distinguishes v1:... envelopes from plaintext strings', () => {
    const encrypted = encryptToken('wix_token_123');
    expect(isEncryptedToken(encrypted)).toBe(true);
    expect(isEncryptedToken('plaintext_token_123')).toBe(false);
    expect(isEncryptedToken('v1:missing_parts')).toBe(false);
    expect(isEncryptedToken('')).toBe(false);
  });
});
