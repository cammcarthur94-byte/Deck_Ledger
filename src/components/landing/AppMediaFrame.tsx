import {Maximize2, X} from 'lucide-react';
import {useEffect, useState, type ReactNode} from 'react';

interface AppMediaFrameProps {
  title: string;
  urlPath: string;
  imageSrc?: string;
  videoSrc?: string;
  posterSrc?: string;
  alt: string;
  priority?: boolean;
  aspectClass?: string;
  fallbackPreview: ReactNode;
}

/**
 * Browser-window frame for real DeckLedger screenshots/videos with click-to-zoom lightbox
 * and automatic fallback to a code-rendered live preview if the media file is not yet in public/landing/.
 */
export function AppMediaFrame({
  title,
  urlPath,
  imageSrc,
  videoSrc,
  posterSrc,
  alt,
  priority = false,
  aspectClass = 'aspect-[16/10]',
  fallbackPreview,
}: AppMediaFrameProps) {
  const [videoFailed, setVideoFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const showVideo = Boolean(videoSrc) && !videoFailed;
  const showImage = !showVideo && Boolean(imageSrc) && !imageFailed;
  const hasRealMedia = showVideo || showImage;

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen]);

  const renderMediaContent = (inLightbox: boolean) => {
    if (showVideo && videoSrc) {
      return (
        <video
          autoPlay
          muted
          loop
          playsInline
          poster={posterSrc}
          onError={() => setVideoFailed(true)}
          className={`w-full h-full object-cover object-top ${
            inLightbox ? 'max-h-[82vh] object-contain bg-slate-950' : ''
          }`}
        >
          <source src={videoSrc} type={videoSrc.endsWith('.webm') ? 'video/webm' : 'video/mp4'} />
        </video>
      );
    }

    if (showImage && imageSrc) {
      return (
        <img
          src={imageSrc}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding={priority ? 'sync' : 'async'}
          fetchPriority={priority ? 'high' : 'auto'}
          onError={() => setImageFailed(true)}
          className={`w-full h-full object-cover object-top ${
            inLightbox ? 'max-h-[82vh] object-contain bg-slate-50' : ''
          }`}
        />
      );
    }

    return fallbackPreview;
  };

  return (
    <>
      <div className="group relative rounded-2xl border border-slate-200/90 bg-white shadow-[0_18px_45px_-20px_rgba(15,23,42,0.18)] overflow-hidden motion-safe:transition-shadow hover:shadow-[0_24px_55px_-20px_rgba(15,23,42,0.24)]">
        {/* Crisp Browser Window Chrome */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/90 px-3.5 py-2.5">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          </div>
          <div className="flex-1 max-w-xs mx-auto rounded-md border border-slate-200/80 bg-white px-2.5 py-0.5 text-center text-[11px] font-medium text-slate-500 truncate">
            app.deckledger.com{urlPath}
          </div>
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label={`Expand ${title} preview`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 hover:text-slate-900 motion-safe:transition-colors"
            title="Expand preview"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Content Viewport */}
        <div
          onClick={() => setLightboxOpen(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setLightboxOpen(true);
            }
          }}
          aria-label={`Zoom ${title} screenshot`}
          className={`relative w-full ${hasRealMedia ? aspectClass : ''} bg-slate-50 cursor-zoom-in overflow-hidden`}
        >
          {renderMediaContent(false)}
        </div>
      </div>

      {/* Click-to-Zoom Lightbox */}
      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${title} expanded preview`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 sm:p-6 backdrop-blur-xs"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative w-full max-w-5xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
              <div>
                <p className="text-xs font-semibold text-slate-900">{title}</p>
                <p className="text-[11px] text-slate-500">app.deckledger.com{urlPath}</p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close preview"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[82vh] overflow-auto bg-slate-50">
              {renderMediaContent(true)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
