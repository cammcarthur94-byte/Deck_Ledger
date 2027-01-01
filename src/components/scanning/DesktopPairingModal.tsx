import {Check, Copy, QrCode, RefreshCw, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {buildQrCodeMatrix} from '@/src/lib/catalog/qrSvg';
import {
  buildPairingUrl,
  type MobilePairingSessionRecord,
} from '@/src/lib/scanning/pairing';

interface DesktopPairingModalProps {
  open: boolean;
  session: MobilePairingSessionRecord | null;
  creating?: boolean;
  onClose: () => void;
  onRegenerate: () => void;
}

export function DesktopPairingModal({
  open,
  session,
  creating = false,
  onClose,
  onRegenerate,
}: DesktopPairingModalProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const pairingUrl = useMemo(() => {
    if (!session) return '';
    return buildPairingUrl({
      token: session.pairing_token,
      publicAppUrl: (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined) ?? null,
      currentOrigin: typeof window !== 'undefined' ? window.location.origin : null,
    });
  }, [session]);

  const qrMatrix = useMemo(
    () => (pairingUrl ? buildQrCodeMatrix(pairingUrl) : []),
    [pairingUrl],
  );

  if (!open) return null;

  const handleCopy = async () => {
    if (!pairingUrl) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(pairingUrl);
      setCopyError(null);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
      setCopyError('Could not copy the link. Select the pairing link and copy it manually.');
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pair-phone-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <QrCode className="h-5 w-5" />
            </span>
            <div>
              <h2 id="pair-phone-modal-title" className="text-base font-bold text-slate-900">
                Pair Mobile Camera
              </h2>
              <p className="text-xs text-slate-500">
                Scan with your phone camera or enter the 6-digit code at <span className="font-semibold text-slate-700">/pair</span>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pairing modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {creating || !session ? (
          <div className="h-64 flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 text-xs text-slate-500">
            <RefreshCw className="h-5 w-5 animate-spin text-emerald-600" />
            <span>Generating secure pairing session…</span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4">
            {/* Minimum 240x240px crisp #000 on #FFF QR SVG with 4-module quiet zone */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
              <svg
                width={240}
                height={240}
                viewBox={`-4 -4 ${qrMatrix.length + 8} ${qrMatrix.length + 8}`}
                shapeRendering="crispEdges"
                aria-label="Mobile pairing QR code"
                className="h-[240px] w-[240px]"
              >
                <rect
                  x={-4}
                  y={-4}
                  width={qrMatrix.length + 8}
                  height={qrMatrix.length + 8}
                  fill="#FFFFFF"
                />
                {qrMatrix.map((rowArr, rIdx) =>
                  rowArr.map((cell, cIdx) =>
                    cell ? (
                      <rect
                        key={`${rIdx}-${cIdx}`}
                        x={cIdx}
                        y={rIdx}
                        width={1}
                        height={1}
                        fill="#000000"
                      />
                    ) : null,
                  ),
                )}
              </svg>
            </div>

            {/* 6-Digit Short Code Fallback */}
            <div className="w-full rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-center">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                6-Digit Manual Pairing Code
              </div>
              <div className="mt-1 text-2xl font-bold tracking-[0.22em] tabular-nums text-slate-900">
                {session.short_code}
              </div>
            </div>

            <div className="flex w-full flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                <span>{copied ? 'Pairing Link Copied' : 'Copy Pairing Link'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCopied(false);
                  setCopyError(null);
                  onRegenerate();
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>New Code</span>
              </button>
            </div>
            {copyError && (
              <p role="alert" className="w-full text-center text-[11px] font-medium text-rose-700">
                {copyError}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
