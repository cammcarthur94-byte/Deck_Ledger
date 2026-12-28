import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Flashlight,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {
  AutoCaptureDetector,
  playCaptureChime,
  rgbaToGrayscale,
  SAMPLE_INTERVAL_MS,
  type AutoCaptureQualityHint,
  type AutoCaptureState,
} from '@/src/lib/scanning/autoCapture';
import {
  CODE_STRIP_WEBP_QUALITY,
  preprocessCodeStripCanvas,
} from '@/src/lib/scanning/enhanceCodeStrip';
import type {MobilePairingSessionRecord} from '@/src/lib/scanning/pairing';
import {
  computeBottom20StripSourceRect,
  computeReticleSourceRect,
  computeTargetDimensions,
  MOBILE_CAPTURE_WEBP_QUALITY,
} from '@/src/lib/scanning/reticleCrop';
import {cropRoiRegionsFromSource} from '@/src/lib/scanning/roiProfiles';

const PAIR_CAMERA_MAX_EDGE = 1024;
const SAMPLE_WIDTH = 160;
const SAMPLE_HEIGHT = 120;
const MAX_UPLOAD_CONCURRENCY = 2;
const TWO_SIDED_STORAGE_KEY = 'deckledger.mobilePair.twoSided';

export type CaptureSide = 'front' | 'back';

export interface PendingFrontCapture {
  blob: Blob;
  objectUrl: string;
  base64Data: string;
  mimeType: 'image/webp' | 'image/jpeg';
  bottomStripBase64?: string;
  bottomStripMimeType?: 'image/webp' | 'image/jpeg';
  previewUrl: string;
  width: number;
  height: number;
  byteLength: number;
}

export interface PairUploadJob {
  id: string;
  base64Data: string;
  mimeType: 'image/webp' | 'image/jpeg';
  bottomStripBase64?: string;
  bottomStripMimeType?: 'image/webp' | 'image/jpeg';
  backBase64Data?: string;
  backMimeType?: 'image/webp' | 'image/jpeg';
  backRoiStripBase64?: string;
  backRoiStripMimeType?: 'image/webp' | 'image/jpeg';
  previewUrl: string;
  width: number;
  height: number;
  byteLength: number;
  status: 'queued' | 'processing' | 'done' | 'failed';
  title?: string;
  subtitle?: string;
  error?: string;
}

interface MobilePairPageProps {
  initialToken?: string | null;
  enhanceCodeStrip?: boolean;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result ?? '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('Failed to encode image'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), mimeType, quality));
}

export function MobilePairPage({
  initialToken = null,
  enhanceCodeStrip = true,
}: MobilePairPageProps) {
  const [session, setSession] = useState<MobilePairingSessionRecord | null>(null);
  const [validating, setValidating] = useState(Boolean(initialToken));
  const [pairError, setPairError] = useState<string | null>(null);
  const [shortCodeInput, setShortCodeInput] = useState('');

  // Camera & queue state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeInputRef = useRef<HTMLInputElement | null>(null);
  const detectorRef = useRef<AutoCaptureDetector>(new AutoCaptureDetector());
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'blocked'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [captureMode, setCaptureMode] = useState<'manual' | 'auto'>('manual');
  const [twoSided, setTwoSided] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage?.getItem(TWO_SIDED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [side, setSide] = useState<CaptureSide>('front');
  const [pendingFront, setPendingFront] = useState<PendingFrontCapture | null>(null);
  const pendingFrontRef = useRef<PendingFrontCapture | null>(null);
  pendingFrontRef.current = pendingFront;
  const sideRef = useRef<CaptureSide>('front');
  sideRef.current = side;
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);

  const [jobs, setJobs] = useState<PairUploadJob[]>([]);
  const jobsRef = useRef<PairUploadJob[]>([]);
  jobsRef.current = jobs;
  const activeWorkersRef = useRef(0);

  const [autoState, setAutoState] = useState<AutoCaptureState>('waiting_for_card');
  const [stabilityProgress, setStabilityProgress] = useState(0);
  const [qualityHint, setQualityHint] = useState<AutoCaptureQualityHint>('ok');
  const [codeGlareHint, setCodeGlareHint] = useState(false);
  const [captureFlash, setCaptureFlash] = useState(false);
  const [inspectOpen, setInspectOpen] = useState(false);
  const [lastDebug, setLastDebug] = useState<{
    previewUrl: string;
    width: number;
    height: number;
    sizeKb: number;
    streamW: number;
    streamH: number;
  } | null>(null);

  const validatePairing = useCallback(async (params: {token?: string; code?: string}) => {
    setValidating(true);
    setPairError(null);
    try {
      const qs = params.token
        ? `token=${encodeURIComponent(params.token)}`
        : `code=${encodeURIComponent(params.code ?? '')}`;
      const res = await fetch(`/api/scans/pair?${qs}`);
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        session?: MobilePairingSessionRecord;
        error?: string;
      };
      if (!res.ok || !json.session) {
        setSession(null);
        setPairError(json.error || 'Invalid or expired pairing code.');
        return;
      }
      setSession(json.session);
      setPaused(json.session.status === 'paused');
    } catch {
      setPairError('Could not reach DeckLedger server. Check your connection and try again.');
    } finally {
      setValidating(false);
    }
  }, []);

  useEffect(() => {
    if (initialToken) {
      void validatePairing({token: initialToken});
    }
  }, [initialToken, validatePairing]);

  const stopCameraTracks = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(async () => {
    if (!session || sessionEnded) return;
    stopCameraTracks();
    setCameraState('starting');
    setCameraError(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraState('blocked');
      setCameraError(
        typeof window !== 'undefined' && !window.isSecureContext
          ? 'Live viewfinder requires HTTPS. Use "Open Phone Camera" below or open the HTTPS pairing link.'
          : 'Camera API is unavailable in this browser.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: {ideal: 'environment'},
          width: {ideal: 1920},
          height: {ideal: 1080},
        },
      });
      streamRef.current = stream;

      const track = stream.getVideoTracks()[0];
      if (track) {
        const caps = track.getCapabilities?.() as
          | (MediaTrackCapabilities & {torch?: boolean; focusMode?: string[]})
          | undefined;
        setTorchSupported(Boolean(caps?.torch));
        if (caps?.focusMode?.includes('continuous') && track.applyConstraints) {
          await track
            .applyConstraints({advanced: [{focusMode: 'continuous'} as MediaTrackConstraintSet]})
            .catch(() => {});
        }
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraState('active');
    } catch (err) {
      setCameraState('blocked');
      setCameraError(
        `Could not open live camera (${err instanceof Error ? err.message : 'permission denied'}). Tap "Open Phone Camera" below.`,
      );
    }
  }, [session, sessionEnded, stopCameraTracks]);

  useEffect(() => {
    if (!session || sessionEnded) return;
    void startCamera();

    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        detectorRef.current.pause();
        stopCameraTracks();
      } else if (document.visibilityState === 'visible') {
        if (!paused) detectorRef.current.resume();
        void startCamera();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      detectorRef.current.reset();
      stopCameraTracks();
    };
  }, [session, sessionEnded, paused, startCamera, stopCameraTracks]);

  const clearPendingFront = useCallback(() => {
    const current = pendingFrontRef.current;
    if (current?.objectUrl) {
      try {
        URL.revokeObjectURL(current.objectUrl);
      } catch {
        // Ignore
      }
    }
    pendingFrontRef.current = null;
    setPendingFront(null);
    sideRef.current = 'front';
    setSide('front');
  }, []);

  useEffect(() => {
    return () => {
      if (pendingFrontRef.current?.objectUrl) {
        try {
          URL.revokeObjectURL(pendingFrontRef.current.objectUrl);
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  const handleToggleTwoSided = useCallback(() => {
    setTwoSided((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem(TWO_SIDED_STORAGE_KEY, String(next));
      } catch {
        // Ignore
      }
      if (!next) {
        clearPendingFront();
      }
      return next;
    });
  }, [clearPendingFront]);

  const handleSkipBack = useCallback(() => {
    const front = pendingFrontRef.current;
    if (!front) return;
    setJobs((prev) => [
      {
        id: crypto.randomUUID(),
        base64Data: front.base64Data,
        mimeType: front.mimeType,
        bottomStripBase64: front.bottomStripBase64,
        bottomStripMimeType: front.bottomStripMimeType,
        previewUrl: front.previewUrl,
        width: front.width,
        height: front.height,
        byteLength: front.byteLength,
        status: 'queued',
      },
      ...prev,
    ]);
    clearPendingFront();
  }, [clearPendingFront]);

  const uploadSingleJob = useCallback(
    async (job: PairUploadJob) => {
      if (!session) return;
      const resp = await fetch('/api/scans/upload', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          pairingToken: session.pairing_token,
          clientItemId: job.id,
          clientScanId: job.id,
          previewDataUrl: job.previewUrl,
          mode: job.bottomStripBase64 ? 'full_corners' : 'full_only',
          crops: [
            {
              region: 'full',
              mimeType: job.mimeType,
              base64Data: job.base64Data,
            },
            ...(job.bottomStripBase64
              ? [
                  {
                    region: 'bottomStrip',
                    mimeType: job.bottomStripMimeType ?? job.mimeType,
                    base64Data: job.bottomStripBase64,
                  },
                ]
              : []),
          ],
          ...(job.backBase64Data
            ? {
                backImage: {
                  mimeType: job.backMimeType ?? job.mimeType,
                  base64Data: job.backBase64Data,
                },
              }
            : {}),
          ...(job.backRoiStripBase64
            ? {
                backRoiStrip: {
                  mimeType: job.backRoiStripMimeType ?? job.mimeType,
                  base64Data: job.backRoiStripBase64,
                },
              }
            : {}),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        item?: {title?: string; category?: string; set_name?: string; status?: string};
      };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || `Upload failed (${resp.status})`);
      }
      setJobs((prev) =>
        prev.map((j) =>
          j.id === job.id
            ? {
                ...j,
                status: 'done',
                title: json.item?.title || 'Card Scanned',
                subtitle: [json.item?.category, json.item?.set_name].filter(Boolean).join(' · '),
                error: undefined,
              }
            : j,
        ),
      );
    },
    [session],
  );

  const pumpQueue = useCallback(() => {
    while (activeWorkersRef.current < MAX_UPLOAD_CONCURRENCY) {
      const next = jobsRef.current.find((j) => j.status === 'queued');
      if (!next) break;
      activeWorkersRef.current += 1;
      jobsRef.current = jobsRef.current.map((j) =>
        j.id === next.id ? {...j, status: 'processing', error: undefined} : j,
      );
      setJobs((prev) =>
        prev.map((j) => (j.id === next.id ? {...j, status: 'processing', error: undefined} : j)),
      );

      void uploadSingleJob(next)
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          setJobs((prev) =>
            prev.map((j) => (j.id === next.id ? {...j, status: 'failed', error: msg} : j)),
          );
        })
        .finally(() => {
          activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
          window.setTimeout(() => pumpQueue(), 0);
        });
    }
  }, [uploadSingleJob]);

  useEffect(() => {
    if (jobs.some((j) => j.status === 'queued')) {
      pumpQueue();
    }
  }, [jobs, pumpQueue]);

  // Immediate <300ms reticle crop -> 1024px WebP -> non-blocking queue
  const handleCaptureFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0 || paused || sessionEnded) {
      return;
    }

    setCaptureFlash(true);
    window.setTimeout(() => setCaptureFlash(false), 180);
    try {
      navigator.vibrate?.(40);
    } catch {
      // Ignore
    }
    if (!muted) playCaptureChime();

    const vW = video.videoWidth;
    const vH = video.videoHeight;
    const cropRect = computeReticleSourceRect({
      videoWidth: vW,
      videoHeight: vH,
      containerWidth: video.clientWidth || vW,
      containerHeight: video.clientHeight || vH,
    });
    const target = computeTargetDimensions(cropRect.sw, cropRect.sh, PAIR_CAMERA_MAX_EDGE);

    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      video,
      cropRect.sx,
      cropRect.sy,
      cropRect.sw,
      cropRect.sh,
      0,
      0,
      target.width,
      target.height,
    );

    const previewUrl = canvas.toDataURL('image/webp', MOBILE_CAPTURE_WEBP_QUALITY);
    const activeSide = twoSided ? sideRef.current : 'front';

    // Tight crop of the bottom code strip (collector number, set code, rarity symbol, copyright year)
    // On 2-sided back capture, use Sports bottom ROI profile + contrast enhancement
    let stripCanvas: HTMLCanvasElement | null = null;
    let stripCtx: CanvasRenderingContext2D | null = null;

    if (twoSided && activeSide === 'back') {
      const backRois = cropRoiRegionsFromSource({
        source: canvas,
        sourceWidth: target.width,
        sourceHeight: target.height,
        game: 'sports',
        mode: 'primary',
        maxLongEdge: PAIR_CAMERA_MAX_EDGE,
      });
      if (backRois[0]) {
        stripCanvas = backRois[0].canvas;
        stripCtx = stripCanvas.getContext('2d', {willReadFrequently: true});
        const stripStats = preprocessCodeStripCanvas(stripCanvas, {
          enhanceCodeStrip,
        });
        setCodeGlareHint(stripStats.hasGlareWarning);
      }
    } else {
      const stripRect = computeBottom20StripSourceRect(cropRect);
      const stripTarget = computeTargetDimensions(
        stripRect.sw,
        stripRect.sh,
        PAIR_CAMERA_MAX_EDGE,
      );
      stripCanvas = document.createElement('canvas');
      stripCanvas.width = stripTarget.width;
      stripCanvas.height = stripTarget.height;
      stripCtx = stripCanvas.getContext('2d', {willReadFrequently: true});
      if (stripCtx) {
        stripCtx.imageSmoothingEnabled = true;
        stripCtx.imageSmoothingQuality = 'high';
        stripCtx.drawImage(
          video,
          stripRect.sx,
          stripRect.sy,
          stripRect.sw,
          stripRect.sh,
          0,
          0,
          stripTarget.width,
          stripTarget.height,
        );
        const stripStats = preprocessCodeStripCanvas(stripCanvas, {
          enhanceCodeStrip,
        });
        setCodeGlareHint(stripStats.hasGlareWarning);
      }
    }

    if (twoSided && activeSide === 'front') {
      sideRef.current = 'back';
      setSide('back');
    }

    void (async () => {
      let blob = await canvasToBlobAsync(canvas, 'image/webp', MOBILE_CAPTURE_WEBP_QUALITY);
      let mimeType: 'image/webp' | 'image/jpeg' = 'image/webp';
      if (!blob) {
        blob = await canvasToBlobAsync(canvas, 'image/jpeg', 0.9);
        mimeType = 'image/jpeg';
      }
      if (!blob) return;

      const base64Data = await blobToBase64(blob);
      let stripBase64: string | undefined;
      let stripMimeType: 'image/webp' | 'image/jpeg' | undefined;
      if (stripCanvas && stripCtx) {
        let stripBlob = await canvasToBlobAsync(
          stripCanvas,
          'image/webp',
          CODE_STRIP_WEBP_QUALITY,
        );
        stripMimeType = 'image/webp';
        if (!stripBlob) {
          stripBlob = await canvasToBlobAsync(stripCanvas, 'image/jpeg', 0.9);
          stripMimeType = 'image/jpeg';
        }
        if (stripBlob) {
          stripBase64 = await blobToBase64(stripBlob);
        }
      }

      setLastDebug({
        previewUrl,
        width: target.width,
        height: target.height,
        sizeKb: Math.round((blob.size / 1024) * 10) / 10,
        streamW: vW,
        streamH: vH,
      });

      if (twoSided && activeSide === 'front') {
        const objectUrl = URL.createObjectURL(blob);
        if (pendingFrontRef.current?.objectUrl) {
          try {
            URL.revokeObjectURL(pendingFrontRef.current.objectUrl);
          } catch {
            // Ignore
          }
        }
        const pending: PendingFrontCapture = {
          blob,
          objectUrl,
          base64Data,
          mimeType,
          bottomStripBase64: stripBase64,
          bottomStripMimeType: stripMimeType,
          previewUrl,
          width: target.width,
          height: target.height,
          byteLength: blob.size,
        };
        pendingFrontRef.current = pending;
        setPendingFront(pending);
        return;
      }

      if (twoSided && activeSide === 'back' && pendingFrontRef.current) {
        const front = pendingFrontRef.current;
        const id = crypto.randomUUID();
        setJobs((prev) => [
          {
            id,
            base64Data: front.base64Data,
            mimeType: front.mimeType,
            bottomStripBase64: front.bottomStripBase64,
            bottomStripMimeType: front.bottomStripMimeType,
            backBase64Data: base64Data,
            backMimeType: mimeType,
            backRoiStripBase64: stripBase64,
            backRoiStripMimeType: stripMimeType,
            previewUrl: front.previewUrl,
            width: front.width,
            height: front.height,
            byteLength: front.byteLength + blob.size,
            status: 'queued',
          },
          ...prev,
        ]);
        clearPendingFront();
        return;
      }

      const id = crypto.randomUUID();
      setJobs((prev) => [
        {
          id,
          base64Data,
          mimeType,
          bottomStripBase64: stripBase64,
          bottomStripMimeType: stripMimeType,
          previewUrl,
          width: target.width,
          height: target.height,
          byteLength: blob.size,
          status: 'queued',
        },
        ...prev,
      ]);
    })();
  }, [muted, paused, sessionEnded, enhanceCodeStrip, twoSided, clearPendingFront]);

  // Continuous Auto-Capture loop
  useEffect(() => {
    if (captureMode !== 'auto' || cameraState !== 'active' || paused || sessionEnded) return;
    if (!sampleCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = SAMPLE_WIDTH;
      c.height = SAMPLE_HEIGHT;
      sampleCanvasRef.current = c;
    }

    const id = window.setInterval(() => {
      const video = videoRef.current;
      const canvas = sampleCanvasRef.current;
      if (!video || !canvas || video.videoWidth === 0 || video.videoHeight === 0) return;
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      const imgData = ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      const gray = rgbaToGrayscale(imgData.data, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      const nowMs = Date.now();
      const stepRes = detectorRef.current.step({
        gray,
        width: SAMPLE_WIDTH,
        height: SAMPLE_HEIGHT,
        nowMs,
      });
      setAutoState(stepRes.state);
      setStabilityProgress(stepRes.stabilityProgress);
      setQualityHint(stepRes.qualityHint);

      if (stepRes.shouldCapture) {
        detectorRef.current.markCaptured(nowMs);
        setAutoState('waiting_for_swap');
        setStabilityProgress(0);
        handleCaptureFrame();
      }
    }, SAMPLE_INTERVAL_MS);

    return () => window.clearInterval(id);
  }, [captureMode, cameraState, paused, sessionEnded, handleCaptureFrame]);

  const handleNativeCameraChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    for (const file of files) {
      void (async () => {
        const objUrl = URL.createObjectURL(file);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Failed to load photo'));
            el.src = objUrl;
          });
          const target = computeTargetDimensions(
            img.naturalWidth,
            img.naturalHeight,
            PAIR_CAMERA_MAX_EDGE,
          );
          const canvas = document.createElement('canvas');
          canvas.width = target.width;
          canvas.height = target.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, target.width, target.height);

          const previewUrl = canvas.toDataURL('image/webp', MOBILE_CAPTURE_WEBP_QUALITY);
          const blob =
            (await canvasToBlobAsync(canvas, 'image/webp', MOBILE_CAPTURE_WEBP_QUALITY)) ??
            (await canvasToBlobAsync(canvas, 'image/jpeg', 0.9));
          if (!blob) return;
          const base64Data = await blobToBase64(blob);
          const mimeType: 'image/webp' | 'image/jpeg' = blob.type.includes('jpeg')
            ? 'image/jpeg'
            : 'image/webp';

          setLastDebug({
            previewUrl,
            width: target.width,
            height: target.height,
            sizeKb: Math.round((blob.size / 1024) * 10) / 10,
            streamW: img.naturalWidth,
            streamH: img.naturalHeight,
          });
          setJobs((prev) => [
            {
              id: crypto.randomUUID(),
              base64Data,
              mimeType,
              previewUrl,
              width: target.width,
              height: target.height,
              byteLength: blob.size,
              status: 'queued',
            },
            ...prev,
          ]);
        } finally {
          URL.revokeObjectURL(objUrl);
        }
      })();
    }
  };

  const handleTogglePause = async () => {
    const next = !paused;
    setPaused(next);
    if (next) detectorRef.current.pause();
    else detectorRef.current.resume();
    if (session) {
      await fetch('/api/scans/pair', {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          pairingToken: session.pairing_token,
          status: next ? 'paused' : 'active',
        }),
      }).catch(() => {});
    }
  };

  const handleEndSession = async () => {
    detectorRef.current.reset();
    clearPendingFront();
    stopCameraTracks();
    setSessionEnded(true);
    if (session) {
      await fetch('/api/scans/pair', {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({pairingToken: session.pairing_token, status: 'ended'}),
      }).catch(() => {});
    }
  };

  const handleManualCodeSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = shortCodeInput.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setPairError('Enter the 6-digit pairing code shown on your desktop screen.');
      return;
    }
    void validatePairing({code: cleaned});
  };

  // 1. Unpaired / Expired / Manual 6-digit code screen
  if (!session || sessionEnded) {
    return (
      <div className="min-h-screen bg-slate-50 p-4 flex items-center justify-center">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
          <div>
            <div className="text-xs font-semibold text-emerald-700">DeckLedger Mobile Scanner</div>
            <h1 className="text-lg font-bold text-slate-900 mt-0.5">
              {sessionEnded ? 'Scan Session Ended' : 'Pair With Your Shop Desktop'}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              {sessionEnded
                ? 'Your scanned cards have been sent to your desktop session.'
                : 'Enter the 6-digit pairing code shown in the Pair Mobile Camera modal on desktop.'}
            </p>
          </div>

          {pairError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{pairError}</span>
            </div>
          )}

          {validating ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
              <span>Verifying pairing link…</span>
            </div>
          ) : (
            <form onSubmit={handleManualCodeSubmit} className="space-y-3">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={shortCodeInput}
                onChange={(e) => setShortCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                aria-label="6-digit pairing code"
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-4 text-center text-2xl font-bold tracking-[0.25em] tabular-nums focus:border-emerald-600 focus:outline-none"
              />
              <button
                type="submit"
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                Connect Camera
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const queuedCount = jobs.filter((j) => j.status === 'queued').length;
  const processingCount = jobs.filter((j) => j.status === 'processing').length;
  const doneCount = jobs.filter((j) => j.status === 'done').length;
  const failedCount = jobs.filter((j) => j.status === 'failed').length;

  let frameClass = 'border-2 border-dashed border-slate-300/90';
  let frameText = 'Place card inside frame';
  if (captureFlash) {
    frameClass = 'border-[3px] border-emerald-400 bg-emerald-400/15';
    frameText = twoSided && side === 'back' ? 'Front captured — flip for back' : 'Captured — swap card';
  } else if (paused) {
    frameClass = 'border-2 border-dashed border-slate-400/70';
    frameText = 'Paused';
  } else if (captureMode === 'auto') {
    if (autoState === 'waiting_for_swap') {
      frameClass = 'border-2 border-slate-400/80';
      frameText = twoSided && side === 'back' ? 'Step 2/2: Flip for Back' : 'Swap card to continue';
    } else if (autoState === 'stabilizing') {
      frameClass = 'border-2 border-amber-400';
      frameText =
        qualityHint === 'too_much_glare'
          ? 'Too much glare — tilt slightly'
          : qualityHint === 'too_blurry'
            ? 'Hold steady — blurry'
            : 'Hold steady…';
    }
  } else {
    frameClass = 'border-2 border-emerald-400/90';
    if (twoSided && side === 'back') {
      frameText = 'Step 2/2: Flip for Back';
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 p-3 sm:p-4 space-y-3.5 max-w-xl mx-auto">
      {/* Header & Live Queue Counter */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-emerald-700">Paired Mobile Scanner</div>
            <div className="mt-1 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700 inline-block">
              Queued: {queuedCount} · Processing: {processingCount} · Done: {doneCount} · Failed:{' '}
              {failedCount}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTogglePause()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
            >
              {paused ? (
                <>
                  <Play className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 text-amber-600" />
                  <span>Pause</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleEndSession()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
              <span>End Session</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setCaptureMode('manual');
                  detectorRef.current.reset();
                }}
                className={`min-h-[38px] rounded-full px-3.5 py-1 text-xs font-semibold transition-colors duration-200 motion-reduce:transition-none ${
                  captureMode === 'manual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Manual
              </button>
              <button
                type="button"
                onClick={() => {
                  setCaptureMode('auto');
                  detectorRef.current.reset();
                }}
                className={`min-h-[38px] rounded-full px-3.5 py-1 text-xs font-semibold transition-colors duration-200 motion-reduce:transition-none ${
                  captureMode === 'auto'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Auto-Capture
              </button>
            </div>

            <button
              type="button"
              aria-pressed={twoSided}
              onClick={handleToggleTwoSided}
              className={`min-h-[44px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors duration-200 motion-reduce:transition-none ${
                twoSided
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              2-Sided
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute capture sound' : 'Mute capture sound'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>

        {twoSided && side === 'back' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2">
            <div className="flex items-center gap-2.5">
              {pendingFront && (
                <img
                  src={pendingFront.objectUrl}
                  alt="Pending front capture"
                  className="h-11 w-8 rounded-md border border-emerald-300 object-cover bg-white"
                />
              )}
              <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                Step 2/2: Flip for Back
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSkipBack}
                className="min-h-[44px] rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 transition-colors duration-200 motion-reduce:transition-none"
              >
                Skip Back
              </button>
              <button
                type="button"
                aria-label="Discard front capture"
                onClick={clearPendingFront}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors duration-200 motion-reduce:transition-none"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Camera Viewfinder */}
      <div className="rounded-2xl border border-slate-200 bg-slate-950 overflow-hidden shadow-md">
        {cameraState !== 'blocked' ? (
          <div className="relative aspect-[3/4] w-full bg-black flex items-center justify-center overflow-hidden">
            <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div
                className={`aspect-[5/7] h-[82%] max-w-[82%] rounded-2xl shadow-[0_0_0_9999px_rgba(15,23,42,0.38)] relative ${frameClass}`}
              >
                <span className="absolute -top-7 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/85 px-3 py-0.5 text-[11px] font-semibold text-white whitespace-nowrap">
                  {frameText}
                </span>
                {captureMode === 'auto' && autoState === 'stabilizing' && !paused && !captureFlash && (
                  <div className="absolute bottom-3 left-3 right-3 h-1.5 rounded-full bg-slate-900/60 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-400"
                      style={{width: `${Math.round(stabilityProgress * 100)}%`}}
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="absolute top-3 right-3 flex items-center gap-2">
              {torchSupported && (
                <button
                  type="button"
                  onClick={async () => {
                    const track = streamRef.current?.getVideoTracks()[0];
                    if (!track) return;
                    const next = !torchOn;
                    await track
                      .applyConstraints({advanced: [{torch: next} as MediaTrackConstraintSet]})
                      .catch(() => {});
                    setTorchOn(next);
                  }}
                  aria-label="Toggle flashlight"
                  className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border backdrop-blur-sm ${
                    torchOn ? 'border-amber-300 bg-amber-500 text-white' : 'border-white/30 bg-slate-900/60 text-white'
                  }`}
                >
                  <Flashlight className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void startCamera()}
                aria-label="Restart camera"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/30 bg-slate-900/60 text-white backdrop-blur-sm"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 text-center space-y-2 bg-slate-900 text-white">
            <AlertTriangle className="h-8 w-8 mx-auto text-amber-300" />
            <p className="text-xs text-slate-200">{cameraError}</p>
          </div>
        )}

        <div className="bg-white p-3.5 flex flex-wrap items-center gap-2.5 border-t border-slate-200">
          {twoSided && side === 'back' && (
            <div className="w-full rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
              Step 2/2: Flip for Back
            </div>
          )}
          {codeGlareHint && (
            <div
              role="status"
              className="w-full rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 flex items-center gap-2"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>Glare over card code — tilt slightly</span>
            </div>
          )}
          {cameraState === 'active' && (
            <button
              type="button"
              disabled={paused}
              onClick={handleCaptureFrame}
              className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Camera className="h-4 w-4" />
              <span>
                {twoSided && side === 'back'
                  ? 'Capture Back'
                  : captureMode === 'auto'
                    ? 'Snap Now'
                    : 'Capture Card'}
              </span>
            </button>
          )}
          <input
            ref={nativeInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleNativeCameraChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={paused}
            onClick={() => nativeInputRef.current?.click()}
            className={`min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs font-semibold disabled:opacity-50 ${
              cameraState === 'blocked'
                ? 'w-full bg-emerald-600 text-white text-sm font-bold'
                : 'border border-slate-200 bg-white text-slate-700'
            }`}
          >
            <Upload className="h-4 w-4" />
            <span>{cameraState === 'blocked' ? 'Open Phone Camera' : 'Native Camera'}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Inspect Last Capture */}
      {lastDebug && (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setInspectOpen((v) => !v)}
            className="w-full min-h-[44px] px-4 py-2 flex items-center justify-between text-xs font-semibold text-slate-700"
          >
            <span className="tabular-nums">
              Inspect Last Capture ({lastDebug.width}×{lastDebug.height} px · {lastDebug.sizeKb} KB)
            </span>
            {inspectOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {inspectOpen && (
            <div className="border-t border-slate-100 p-4 bg-slate-50 space-y-2">
              <img
                src={lastDebug.previewUrl}
                alt="Last cropped capture"
                className="h-40 rounded-xl border border-slate-200 bg-white object-contain"
              />
              <div className="text-[11px] text-slate-500 tabular-nums">
                Raw stream: {lastDebug.streamW}×{lastDebug.streamH} px · Cropped: {lastDebug.width}×
                {lastDebug.height} px · {lastDebug.sizeKb} KB WebP
              </div>
            </div>
          )}
        </div>
      )}

      {/* Upload Queue List with Inline Error + Retry */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
        <div className="text-xs font-semibold text-slate-900">
          Upload Queue ({jobs.length})
        </div>
        {jobs.length === 0 ? (
          <p className="text-xs text-slate-500">
            Captured cards appear here and sync live to your desktop table.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {jobs.map((job) => (
              <div key={job.id} className="py-2.5 flex items-center gap-3">
                <img
                  src={job.previewUrl}
                  alt={job.title || 'Card'}
                  className="h-14 w-10 rounded-lg border border-slate-200 object-cover shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    {job.title || (job.status === 'failed' ? 'Upload Failed' : 'Scanning card…')}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {job.status === 'failed' ? job.error : job.subtitle || 'Syncing to desktop'}
                  </div>
                </div>
                {job.status === 'done' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>Done</span>
                  </span>
                ) : job.status === 'failed' ? (
                  <button
                    type="button"
                    onClick={() =>
                      setJobs((prev) =>
                        prev.map((j) =>
                          j.id === job.id ? {...j, status: 'queued', error: undefined} : j,
                        ),
                      )
                    }
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Retry</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{job.status === 'queued' ? 'Queued' : 'Processing'}</span>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
