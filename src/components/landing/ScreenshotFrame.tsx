import {ImageIcon, Maximize2, X} from 'lucide-react';
import {useState} from 'react';

export interface ScreenshotHotspot {
  id: string;
  xPct: number;
  yPct: number;
  label: string;
  detail: string;
}

interface ScreenshotFrameProps {
  src: string;
  alt: string;
  caption?: string;
  priority?: boolean;
  hotspots?: ScreenshotHotspot[];
  onZoom?: () => void;
  className?: string;
}

/**
 * Crisp 16:10 browser-framed screenshot container.
 * If the PNG at `src` is not yet present in `public/images/landing/`, renders a clean
 * labeled drop-in frame with the exact expected path so layout never breaks.
 */
export function ScreenshotFrame({
  src,
  alt,
  caption,
  priority = false,
  hotspots,
  onZoom,
  className = '',
}: ScreenshotFrameProps) {
  const [missing, setMissing] = useState(false);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(
    hotspots?.[0]?.id ?? null,
  );

  const activeHotspot = hotspots?.find((h) => h.id === activeHotspotId) ?? null;

  return (
    <div
      className={`group relative rounded-2xl border border-slate-200 bg-white shadow-[0_20px_50px_-15px_rgba(15,23,42,0.12)] overflow-hidden ${className}`}
    >
      {/* Minimal browser chrome */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50 px-3.5 py-2">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
        </div>
        <span className="truncate font-mono text-[11px] text-slate-500">
          {caption ?? 'app.deckledger.com'}
        </span>
        {onZoom ? (
          <button
            type="button"
            onClick={onZoom}
            aria-label={`Zoom ${alt}`}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 motion-safe:transition-colors"
          >
            <Maximize2 className="h-3 w-3" />
            <span className="hidden sm:inline">Zoom</span>
          </button>
        ) : (
          <span className="w-8" aria-hidden="true" />
        )}
      </div>

      {/* 16:10 image or clean drop-in placeholder */}
      <div className="relative aspect-[16/10] w-full bg-slate-50 overflow-hidden">
        {missing ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-200 bg-slate-50/90 p-6 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-emerald-700 shadow-xs">
              <ImageIcon className="h-5 w-5" />
            </span>
            <div className="text-sm font-semibold text-slate-800">{alt}</div>
            <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs text-slate-600">
              public{src}
            </div>
            <p className="max-w-sm text-xs text-slate-500">
              Drop a 16:10 screenshot PNG at this exact path to render it automatically.
            </p>
          </div>
        ) : (
          <img
            src={src}
            alt={alt}
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={priority ? 'high' : undefined}
            onError={() => setMissing(true)}
            onClick={onZoom}
            className={`h-full w-full object-cover object-top ${
              onZoom ? 'cursor-zoom-in' : ''
            }`}
          />
        )}

        {/* Interactive Hotspot Pins */}
        {!missing &&
          hotspots &&
          hotspots.map((spot) => {
            const isActive = spot.id === activeHotspotId;
            return (
              <button
                key={spot.id}
                type="button"
                aria-expanded={isActive}
                aria-label={`${spot.label}: ${spot.detail}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveHotspotId((curr) => (curr === spot.id ? null : spot.id));
                }}
                style={{left: `${spot.xPct}%`, top: `${spot.yPct}%`}}
                className={`absolute -translate-x-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white shadow-md motion-safe:transition-transform motion-safe:duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                  isActive
                    ? 'scale-110 bg-emerald-600 text-white'
                    : 'bg-slate-900/85 text-white hover:scale-110 hover:bg-emerald-600'
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-current" />
              </button>
            );
          })}
      </div>

      {/* Hotspot Detail Strip */}
      {activeHotspot && (
        <div className="flex items-start justify-between gap-3 border-t border-slate-200 bg-emerald-50/50 px-4 py-2.5 text-xs">
          <div>
            <span className="font-semibold text-emerald-800">{activeHotspot.label}: </span>
            <span className="text-slate-700">{activeHotspot.detail}</span>
          </div>
          <button
            type="button"
            aria-label="Close hotspot tooltip"
            onClick={() => setActiveHotspotId(null)}
            className="shrink-0 rounded p-0.5 text-slate-500 hover:bg-emerald-100 hover:text-slate-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
