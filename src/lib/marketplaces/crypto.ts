import crypto from 'crypto';
import {
  decryptToken,
  encryptToken,
  isEncryptedToken,
  parseMarketplaceEncryptionKey,
} from '@/src/lib/security/marketplaceCrypto';

const LEGACY_CIPHER_PREFIX = 'enc:v1';

export function parseEncryptionKey(rawKey?: string | null): Buffer {
  return parseMarketplaceEncryptionKey(rawKey);
}

export function encryptSecret(plaintext: string, rawKey?: string | null): string {
  return encryptToken(plaintext, rawKey);
}

export function decryptSecret(ciphertextPayload: string, rawKey?: string | null): string {
  if (isEncryptedToken(ciphertextPayload)) {
    return decryptToken(ciphertextPayload, rawKey);
  }
  const key = parseMarketplaceEncryptionKey(rawKey);
  const parts = ciphertextPayload.split(':');
  if (parts.length !== 5 || `${parts[0]}:${parts[1]}` !== LEGACY_CIPHER_PREFIX) {
    throw new Error('Unsupported encrypted payload format');
  }

  const iv = Buffer.from(parts[2], 'hex');
  const authTag = Buffer.from(parts[3], 'hex');
  const encrypted = Buffer.from(parts[4], 'hex');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Malformed AES-GCM envelope');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyHmacSha256(params: {
  rawBody: Buffer | string;
  secret: string;
  signature: string | null | undefined;
  encoding?: 'hex' | 'base64';
  stripPrefix?: string;
}): boolean {
  const {rawBody, secret, signature, encoding = 'base64', stripPrefix} = params;
  if (!secret || !signature) {
    return false;
  }
  let candidate = signature.trim();
  if (stripPrefix && candidate.toLowerCase().startsWith(stripPrefix.toLowerCase())) {
    candidate = candidate.slice(stripPrefix.length).trim();
  }
  const bodyBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const expected = crypto.createHmac('sha256', secret).update(bodyBuffer).digest(encoding);
  return timingSafeEqualString(expected, candidate);
}

export function verifyShopifyHmac(
  rawBody: Buffer | string,
  secret: string,
  headerSignature: string | null | undefined,
): boolean {
  return verifyHmacSha256({
    rawBody,
    secret,
    signature: headerSignature,
    encoding: 'base64',
  });
}

export function verifySquareHmac(
  rawBody: Buffer | string,
  secret: string,
  headerSignature: string | null | undefined,
  notificationUrl: string,
): boolean {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  return verifyHmacSha256({
    rawBody: `${notificationUrl}${bodyStr}`,
    secret,
    signature: headerSignature,
    encoding: 'base64',
  });
}

export function verifyWixHmac(
  rawBody: Buffer | string,
  secret: string,
  headerSignature: string | null | undefined,
): boolean {
  if (!headerSignature) {
    return false;
  }
  const trimmed = headerSignature.trim().replace(/^sha256=/i, '');
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return verifyHmacSha256({
      rawBody,
      secret,
      signature: trimmed.toLowerCase(),
      encoding: 'hex',
    });
  }
  return verifyHmacSha256({
    rawBody,
    secret,
    signature: trimmed,
    encoding: 'base64',
  });
}

export function verifyEbayHmac(
  rawBody: Buffer | string,
  secret: string,
  headerSignature: string | null | undefined,
): boolean {
  if (!headerSignature) {
    return false;
  }
  const trimmed = headerSignature.trim().replace(/^sha256=/i, '');
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return verifyHmacSha256({
      rawBody,
      secret,
      signature: trimmed.toLowerCase(),
      encoding: 'hex',
    });
  }
  return verifyHmacSha256({
    rawBody,
    secret,
    signature: trimmed,
    encoding: 'base64',
  });
}
