export type PairingSessionStatus = 'active' | 'paused' | 'ended';

export interface MobilePairingSessionRecord {
  id: string;
  org_id: string;
  batch_id: string;
  pairing_token: string;
  short_code: string;
  expires_at: string;
  status: PairingSessionStatus;
  created_at: string;
  updated_at: string;
}

const LOCAL_DEV_HOST_RE = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/i;

export function isLocalDevOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return LOCAL_DEV_HOST_RE.test(parsed.host);
  } catch {
    return false;
  }
}

/**
 * Builds the pairing URL using VITE_PUBLIC_APP_URL (falling back to window.location.origin).
 * Enforces https:// outside local dev so mobile browsers allow getUserMedia camera access.
 */
export function buildPairingUrl(params: {
  token: string;
  publicAppUrl?: string | null;
  currentOrigin?: string | null;
}): string {
  const rawBase =
    params.publicAppUrl?.trim() ||
    params.currentOrigin?.trim() ||
    'https://deckledger.app';

  let normalizedBase = rawBase.replace(/\/+$/, '');
  try {
    const parsed = new URL(normalizedBase);
    if (!isLocalDevOrigin(normalizedBase) && parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
    }
    normalizedBase = parsed.origin;
  } catch {
    normalizedBase = 'https://deckledger.app';
  }

  return `${normalizedBase}/pair/${encodeURIComponent(params.token)}`;
}

export function generatePairingCredentials(): {
  pairingToken: string;
  shortCode: string;
} {
  const bytes = new Uint8Array(16);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const pairingToken = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const codeNum =
    typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues
      ? (globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % 900000) + 100000
      : Math.floor(100000 + Math.random() * 900000);
  const shortCode = String(codeNum);

  return {pairingToken, shortCode};
}
