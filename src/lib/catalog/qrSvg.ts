import QRCode from 'qrcode';

/**
 * Generates a standards-compliant ISO/IEC 18004 QR Code boolean matrix
 * using Reed-Solomon error correction (Level M) so any phone camera can scan it reliably.
 */
export function buildQrCodeMatrix(input: string, _legacySize?: number): boolean[][] {
  const payload = input?.trim() || 'https://deckledger.app';
  const qr = QRCode.create(payload, {errorCorrectionLevel: 'M'});
  const size = qr.modules.size;
  const data = qr.modules.data;

  const grid: boolean[][] = [];
  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) {
      row.push(Boolean(data[r * size + c]));
    }
    grid.push(row);
  }
  return grid;
}
