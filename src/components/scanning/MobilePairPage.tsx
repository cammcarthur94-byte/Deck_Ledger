import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flag,
  Flashlight,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
} from 'react';
import {
  useMobileCaptureQueue,
  type EnqueueCaptureInput,
  type PairUploadJob,
} from '@/src/hooks/useMobileCaptureQueue';
import {useWakeLock} from '@/src/hooks/useWakeLock';
import {
  AutoCaptureDetector,
  rgbaToGrayscale,
  SAMPLE_INTERVAL_MS,
  type AutoCaptureQualityHint,
  type AutoCaptureState,
} from '@/src/lib/scanning/autoCapture';
import {
  CODE_STRIP_WEBP_QUALITY,
  preprocessCodeStripCanvas,
} from '@/src/lib/scanning/enhanceCodeStrip';
import {
  analyzeFrameQualityData,
  evaluateCanvasFrameQuality,
  type FrameQualityReport,
} from '@/src/lib/scanning/frameQualityGate';
import {
  triggerCaptureFeedback,
  triggerFailureFeedback,
} from '@/src/lib/scanning/mobileFeedback';
import type {MobilePairingSessionRecord} from '@/src/lib/scanning/pairing';
import {
  computeBottom20StripSourceRect,
  computeReticleSourceRect,
  computeTargetDimensions,
  computeTopTitleBarSourceRect,
  MOBILE_CARD_MAX_CAP_EDGE,
} from '@/src/lib/scanning/reticleCrop';
import {cropRoiRegionsFromSource} from '@/src/lib/scanning/roiProfiles';

const PAIR_CAMERA_MAX_EDGE = MOBILE_CARD_MAX_CAP_EDGE;
const PAIR_CAMERA_QUALITY = 0.92;
const SAMPLE_WIDTH = 120;
const SAMPLE_HEIGHT = 168;
const TWO_SIDED_STORAGE_KEY = 'deckledger.mobilePair.twoSided';
const SOUND_STORAGE_KEY = 'deckledger.mobilePair.soundEnabled';
const HAPTICS_STORAGE_KEY = 'deckledger.mobilePair.hapticsEnabled';
const QUALITY_GATE_STORAGE_KEY = 'deckledger.mobilePair.qualityGateEnabled';
const DEBUG_INFO_STORAGE_KEY = 'deckledger.mobilePair.showCaptureDebug';
const CONDITIONS = ['NM', 'LP', 'MP', 'HP', 'DMG'] as const;

export type CaptureSide = 'front' | 'back';

export interface PendingFrontCapture {
  blob: Blob;
  objectUrl: string;
  mimeType: 'image/webp' | 'image/jpeg';
  bottomStripBlob?: Blob;
  bottomStripMimeType?: 'image/webp' | 'image/jpeg';
  previewUrl: string;
  width: number;
  height: number;
  byteLength: number;
}

interface PendingQualityReview {
  report: FrameQualityReport;
  input: EnqueueCaptureInput;
}

interface FocusIndicator {
  xPct: number;
  yPct: number;
  key: number;
}

interface CaptureDebugInfo {
  method: 'takePhoto' | 'video' | 'file';
  width: number;
  height: number;
  preCropWidth: number;
  preCropHeight: number;
  cropWidth: number;
  cropHeight: number;
  videoWidth: number;
  videoHeight: number;
  clientWidth: number;
  clientHeight: number;
  trackWidth?: number;
  trackHeight?: number;
  focusMode?: string;
  cameraLabel?: string;
  mimeType: string;
  quality: number;
  sizeKb: number;
  source: 'ImageCapture' | 'Video Frame' | 'Native Photo';
  laplacianVariance: number;
}

interface PhotoCapabilitiesLike {
  imageWidth?: {min?: number; max?: number; step?: number};
  imageHeight?: {min?: number; max?: number; step?: number};
}

interface PhotoSettingsLike {
  imageWidth?: number;
  imageHeight?: number;
}

interface ImageCaptureLike {
  takePhoto: (photoSettings?: PhotoSettingsLike) => Promise<Blob>;
  getPhotoCapabilities?: () => Promise<PhotoCapabilitiesLike>;
}

interface VideoInputDeviceOption {
  deviceId: string;
  label: string;
}

function sortRearVideoDevices(devices: MediaDeviceInfo[]): VideoInputDeviceOption[] {
  const rank = (label: string): number => {
    if (/back|rear|environment/i.test(label)) return 0;
    if (/front|user|selfie/i.test(label)) return 2;
    return 1;
  };
  return devices
    .filter((d) => d.kind === 'videoinput' && Boolean(d.deviceId))
    .map((d, idx) => ({
      deviceId: d.deviceId,
      label: d.label || `Camera ${idx + 1}`,
      order: idx,
    }))
    .sort((a, b) => rank(a.label) - rank(b.label) || a.order - b.order)
    .map(({deviceId, label}) => ({deviceId, label}));
}

async function decodeBlobToImageSource(
  blob: Blob,
): Promise<{source: CanvasImageSource; width: number; height: number; close: () => void}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close?.(),
    };
  }
  const objUrl = URL.createObjectURL(blob);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to decode captured photo'));
    el.src = objUrl;
  });
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => URL.revokeObjectURL(objUrl),
  };
}

interface MobilePairPageProps {
  initialToken?: string | null;
  enhanceCodeStrip?: boolean;
}

function readStoredBool(key: string, defaultValue: boolean): boolean {
  try {
    if (typeof window === 'undefined') return defaultValue;
    const raw = window.localStorage?.getItem(key);
    if (raw === null) return defaultValue;
    return raw === 'true';
  } catch {
    return defaultValue;
  }
}

function writeStoredBool(key: string, value: boolean): void {
  try {
    window.localStorage?.setItem(key, String(value));
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), mimeType, quality));
}

function formatPrice(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return '—';
  }
  return `$${value.toFixed(2)}`;
}

export function MobilePairPage({
  initialToken = null,
  enhanceCodeStrip = true,
}: MobilePairPageProps) {
  const [session, setSession] = useState<MobilePairingSessionRecord | null>(null);
  const [validating, setValidating] = useState(Boolean(initialToken));
  const [pairError, setPairError] = useState<string | null>(null);
  const [shortCodeInput, setShortCodeInput] = useState('');

  // Camera & capture state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeInputRef = useRef<HTMLInputElement | null>(null);
  const detectorRef = useRef<AutoCaptureDetector>(new AutoCaptureDetector());
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'blocked'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [imageCaptureError, setImageCaptureError] = useState<string | null>(null);
  const [videoDevices, setVideoDevices] = useState<VideoInputDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const selectedDeviceIdRef = useRef<string | null>(null);
  selectedDeviceIdRef.current = selectedDeviceId;
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<{min: number; max: number} | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [focusIndicator, setFocusIndicator] = useState<FocusIndicator | null>(null);
  const hasImageCaptureApi =
    typeof window !== 'undefined' &&
    typeof (window as unknown as {ImageCapture?: unknown}).ImageCapture === 'function';
  const isMobileWithoutImageCapture =
    typeof navigator !== 'undefined' &&
    !hasImageCaptureApi &&
    (/iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  const [captureMode, setCaptureMode] = useState<'native' | 'manual' | 'auto'>(() =>
    isMobileWithoutImageCapture ? 'native' : 'manual',
  );
  const [twoSided, setTwoSided] = useState<boolean>(() =>
    readStoredBool(TWO_SIDED_STORAGE_KEY, false),
  );
  const [side, setSide] = useState<CaptureSide>('front');
  const [pendingFront, setPendingFront] = useState<PendingFrontCapture | null>(null);
  const pendingFrontRef = useRef<PendingFrontCapture | null>(null);
  pendingFrontRef.current = pendingFront;
  const sideRef = useRef<CaptureSide>('front');
  sideRef.current = side;

  // Settings & Feedback toggles
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    readStoredBool(SOUND_STORAGE_KEY, true),
  );
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() =>
    readStoredBool(HAPTICS_STORAGE_KEY, true),
  );
  const [qualityGateEnabled, setQualityGateEnabled] = useState<boolean>(() =>
    readStoredBool(QUALITY_GATE_STORAGE_KEY, true),
  );
  const [showCaptureDebug, setShowCaptureDebug] = useState<boolean>(() =>
    readStoredBool(DEBUG_INFO_STORAGE_KEY, false),
  );
  const [lastCaptureDebug, setLastCaptureDebug] = useState<CaptureDebugInfo | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [lastScannedExpanded, setLastScannedExpanded] = useState(false);
  const [updatingLastItem, setUpdatingLastItem] = useState(false);

  const [paused, setPaused] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);

  // Quality gate review (non-blocking inline warning with Retake vs Use Anyway)
  const [qualityReview, setQualityReview] = useState<PendingQualityReview | null>(null);

  const [autoState, setAutoState] = useState<AutoCaptureState>('waiting_for_card');
  const [stabilityProgress, setStabilityProgress] = useState(0);
  const [qualityHint, setQualityHint] = useState<AutoCaptureQualityHint>('ok');
  const [captureFlash, setCaptureFlash] = useState(false);

  // Keep screen awake while scanning session is active
  useWakeLock(Boolean(session && !paused && !sessionEnded));

  const handleRecognitionFailure = useCallback(() => {
    triggerFailureFeedback({hapticsEnabled, soundEnabled});
  }, [hapticsEnabled, soundEnabled]);

  const {
    jobs,
    isOnline,
    enqueueCapture,
    retryJob,
    updateJobLocally,
    removeJobLocally,
  } = useMobileCaptureQueue({
    session,
    onRecognitionFailure: handleRecognitionFailure,
  });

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

  const startCamera = useCallback(
    async (explicitDeviceId?: string | null) => {
      if (!session || sessionEnded) return;
      stopCameraTracks();
      setCameraState('starting');
      setCameraError(null);
      setImageCaptureError(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraState('blocked');
        setCameraError(
          typeof window !== 'undefined' && !window.isSecureContext
            ? 'Live viewfinder requires HTTPS. Use "Native Camera" below or open the HTTPS pairing link.'
            : 'Camera API is unavailable in this browser.',
        );
        return;
      }

      const targetDeviceId =
        explicitDeviceId !== undefined ? explicitDeviceId : selectedDeviceIdRef.current;

      try {
        const videoConstraints: MediaTrackConstraints = targetDeviceId
          ? {
              deviceId: {exact: targetDeviceId},
              width: {ideal: 1920},
              height: {ideal: 1080},
            }
          : {
              facingMode: {ideal: 'environment'},
              width: {ideal: 1920},
              height: {ideal: 1080},
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: videoConstraints,
        });
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        if (track) {
          const settings = track.getSettings?.();
          if (settings?.deviceId) {
            setActiveDeviceId(settings.deviceId);
          }

          const caps = track.getCapabilities?.() as
            | (MediaTrackCapabilities & {
                torch?: boolean;
                focusMode?: string[];
                exposureMode?: string[];
                whiteBalanceMode?: string[];
                zoom?: {min?: number; max?: number; step?: number};
              })
            | undefined;
          setTorchSupported(Boolean(caps?.torch));
          if (
            caps?.zoom &&
            typeof caps.zoom.min === 'number' &&
            typeof caps.zoom.max === 'number' &&
            caps.zoom.max > caps.zoom.min
          ) {
            setZoomRange({min: caps.zoom.min, max: caps.zoom.max});
            setZoomLevel(Math.max(caps.zoom.min, Math.min(caps.zoom.max, 1)));
          } else {
            setZoomRange(null);
            setZoomLevel(1);
          }
          const advancedConstraints: Record<string, unknown> = {};
          if (caps?.focusMode?.includes('continuous')) {
            advancedConstraints.focusMode = 'continuous';
          }
          if (caps?.exposureMode?.includes('continuous')) {
            advancedConstraints.exposureMode = 'continuous';
          }
          if (caps?.whiteBalanceMode?.includes('continuous')) {
            advancedConstraints.whiteBalanceMode = 'continuous';
          }
          if (Object.keys(advancedConstraints).length > 0 && track.applyConstraints) {
            await track
              .applyConstraints({advanced: [advancedConstraints as MediaTrackConstraintSet]})
              .catch(() => {});
          }
        }

        if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
          try {
            const allDevices = await navigator.mediaDevices.enumerateDevices();
            const sorted = sortRearVideoDevices(allDevices);
            setVideoDevices(sorted);
          } catch {
            // Ignore enumerateDevices failure on restricted environments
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
          `Could not open live camera (${err instanceof Error ? err.message : 'permission denied'}). Tap "Native Camera" below.`,
        );
      }
    },
    [session, sessionEnded, stopCameraTracks],
  );

  useEffect(() => {
    if (!session || sessionEnded || captureMode === 'native') {
      stopCameraTracks();
      return;
    }
    void startCamera();

    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        detectorRef.current.pause();
        stopCameraTracks();
      } else if (document.visibilityState === 'visible') {
        if (!pausedRef.current) detectorRef.current.resume();
        void startCamera();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      detectorRef.current.reset();
      stopCameraTracks();
    };
  }, [session, sessionEnded, captureMode, startCamera, stopCameraTracks]);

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
      writeStoredBool(TWO_SIDED_STORAGE_KEY, next);
      if (!next) {
        clearPendingFront();
      }
      return next;
    });
  }, [clearPendingFront]);

  const handleSkipBack = useCallback(() => {
    const front = pendingFrontRef.current;
    if (!front) return;
    enqueueCapture({
      blob: front.blob,
      mimeType: front.mimeType,
      bottomStripBlob: front.bottomStripBlob,
      bottomStripMimeType: front.bottomStripMimeType,
      previewUrl: front.previewUrl,
      width: front.width,
      height: front.height,
      byteLength: front.byteLength,
    });
    clearPendingFront();
  }, [clearPendingFront, enqueueCapture]);

  const handleTapToFocus = useCallback(
    async (e: MouseEvent<HTMLDivElement>) => {
      if (cameraState !== 'active' || paused) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const normX = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
      const normY = Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / rect.height));
      const key = Date.now();
      setFocusIndicator({xPct: normX * 100, yPct: normY * 100, key});
      window.setTimeout(() => {
        setFocusIndicator((curr) => (curr?.key === key ? null : curr));
      }, 750);

      const track = streamRef.current?.getVideoTracks()[0];
      if (!track?.applyConstraints) return;
      const caps = track.getCapabilities?.() as
        | (MediaTrackCapabilities & {focusMode?: string[]})
        | undefined;
      const advanced: Record<string, unknown>[] = [{pointsOfInterest: [{x: normX, y: normY}]}];
      if (caps?.focusMode?.includes('single-shot')) {
        advanced[0].focusMode = 'single-shot';
      } else if (caps?.focusMode?.includes('continuous')) {
        advanced[0].focusMode = 'continuous';
      }
      await track
        .applyConstraints({advanced: advanced as MediaTrackConstraintSet[]})
        .catch(() => {});
    },
    [cameraState, paused],
  );

  // Capture frame -> optional ImageCapture still -> quality gate -> non-blocking IndexedDB queue
  const captureFrameInternal = useCallback(
    async (bypassQualityGate: boolean, preferImageCapture = false) => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || video.videoHeight === 0 || paused || sessionEnded) {
        return;
      }

      // Give the camera a brief focus-settle moment on manual shots when ImageCapture is used
      let decodedStill: {
        source: CanvasImageSource;
        width: number;
        height: number;
        close: () => void;
      } | null = null;
      let captureSource: CaptureDebugInfo['source'] = 'Video Frame';
      let captureMethod: CaptureDebugInfo['method'] = 'video';

      if (preferImageCapture) {
        setImageCaptureError(null);
        const track = streamRef.current?.getVideoTracks()[0];
        const ImageCaptureCtor = (
          window as unknown as {ImageCapture?: new (t: MediaStreamTrack) => ImageCaptureLike}
        ).ImageCapture;
        const caps = track?.getCapabilities?.() as
          | (MediaTrackCapabilities & {focusMode?: string[]})
          | undefined;
        if (track && caps?.focusMode && track.applyConstraints) {
          const targetFocus = caps.focusMode.includes('single-shot')
            ? 'single-shot'
            : caps.focusMode.includes('continuous')
              ? 'continuous'
              : null;
          if (targetFocus) {
            await track
              .applyConstraints({advanced: [{focusMode: targetFocus} as MediaTrackConstraintSet]})
              .catch(() => {});
            await new Promise((r) => window.setTimeout(r, 140));
          }
        }
        if (track && ImageCaptureCtor) {
          try {
            const ic = new ImageCaptureCtor(track);
            let photoSettings: PhotoSettingsLike | undefined;
            if (typeof ic.getPhotoCapabilities === 'function') {
              try {
                const photoCaps = await ic.getPhotoCapabilities();
                const nextSettings: PhotoSettingsLike = {};
                if (
                  typeof photoCaps?.imageWidth?.max === 'number' &&
                  Number.isFinite(photoCaps.imageWidth.max) &&
                  photoCaps.imageWidth.max > 0
                ) {
                  nextSettings.imageWidth = photoCaps.imageWidth.max;
                }
                if (
                  typeof photoCaps?.imageHeight?.max === 'number' &&
                  Number.isFinite(photoCaps.imageHeight.max) &&
                  photoCaps.imageHeight.max > 0
                ) {
                  nextSettings.imageHeight = photoCaps.imageHeight.max;
                }
                if (Object.keys(nextSettings).length > 0) {
                  photoSettings = nextSettings;
                }
              } catch {
                // Proceed with default takePhoto() if getPhotoCapabilities() is unsupported
              }
            }
            const photoBlob = photoSettings
              ? await ic.takePhoto(photoSettings)
              : await ic.takePhoto();
            decodedStill = await decodeBlobToImageSource(photoBlob);
            captureSource = 'ImageCapture';
            captureMethod = 'takePhoto';
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error('[DeckLedger:ImageCapture] takePhoto() failed:', err);
            setImageCaptureError(`takePhoto() failed: ${msg}`);
            return;
          } finally {
            if (caps?.focusMode?.includes('continuous') && track.applyConstraints) {
              await track
                .applyConstraints({
                  advanced: [{focusMode: 'continuous'} as MediaTrackConstraintSet],
                })
                .catch(() => {});
            }
          }
        }
      }

      setCaptureFlash(true);
      window.setTimeout(() => setCaptureFlash(false), 180);
      triggerCaptureFeedback({hapticsEnabled, soundEnabled});

      const srcW = decodedStill ? decodedStill.width : video.videoWidth;
      const srcH = decodedStill ? decodedStill.height : video.videoHeight;
      const drawSource: CanvasImageSource = decodedStill ? decodedStill.source : video;

      const cropRect = computeReticleSourceRect({
        videoWidth: srcW,
        videoHeight: srcH,
        containerWidth: video.clientWidth || srcW,
        containerHeight: video.clientHeight || srcH,
      });
      const target = computeTargetDimensions(cropRect.sw, cropRect.sh, PAIR_CAMERA_MAX_EDGE);

      const canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        decodedStill?.close();
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        drawSource,
        cropRect.sx,
        cropRect.sy,
        cropRect.sw,
        cropRect.sh,
        0,
        0,
        target.width,
        target.height,
      );

      const qualityReport = evaluateCanvasFrameQuality(canvas);
      const shouldBlockOnQuality = qualityGateEnabled && !bypassQualityGate && !qualityReport.ok;

      const activeSide = twoSided ? sideRef.current : 'front';

      // Top title bar ROI crop (card name, mana/HP, stage) for crisp small-text OCR
      let titleBarCanvas: HTMLCanvasElement | null = null;
      let titleBarCtx: CanvasRenderingContext2D | null = null;
      if (!(twoSided && activeSide === 'back')) {
        const titleRect = computeTopTitleBarSourceRect(cropRect);
        const titleTarget = computeTargetDimensions(
          titleRect.sw,
          titleRect.sh,
          PAIR_CAMERA_MAX_EDGE,
        );
        titleBarCanvas = document.createElement('canvas');
        titleBarCanvas.width = titleTarget.width;
        titleBarCanvas.height = titleTarget.height;
        titleBarCtx = titleBarCanvas.getContext('2d', {willReadFrequently: true});
        if (titleBarCtx) {
          titleBarCtx.imageSmoothingEnabled = true;
          titleBarCtx.imageSmoothingQuality = 'high';
          titleBarCtx.drawImage(
            drawSource,
            titleRect.sx,
            titleRect.sy,
            titleRect.sw,
            titleRect.sh,
            0,
            0,
            titleTarget.width,
            titleTarget.height,
          );
          preprocessCodeStripCanvas(titleBarCanvas, {enhanceCodeStrip});
        }
      }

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
          preprocessCodeStripCanvas(stripCanvas, {enhanceCodeStrip});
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
            drawSource,
            stripRect.sx,
            stripRect.sy,
            stripRect.sw,
            stripRect.sh,
            0,
            0,
            stripTarget.width,
            stripTarget.height,
          );
          preprocessCodeStripCanvas(stripCanvas, {enhanceCodeStrip});
        }
      }

      decodedStill?.close();

      let blob = await canvasToBlobAsync(canvas, 'image/webp', PAIR_CAMERA_QUALITY);
      let mimeType: 'image/webp' | 'image/jpeg' = 'image/webp';
      if (!blob) {
        blob = await canvasToBlobAsync(canvas, 'image/jpeg', PAIR_CAMERA_QUALITY);
        mimeType = 'image/jpeg';
      }
      if (!blob) return;

      const previewUrl = URL.createObjectURL(blob);
      const activeTrack = streamRef.current?.getVideoTracks()[0];
      const trackSettings = activeTrack?.getSettings?.() as
        | (MediaTrackSettings & {focusMode?: string})
        | undefined;
      const debugInfo: CaptureDebugInfo = {
        method: captureMethod,
        width: target.width,
        height: target.height,
        preCropWidth: srcW,
        preCropHeight: srcH,
        cropWidth: cropRect.sw,
        cropHeight: cropRect.sh,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        clientWidth: video.clientWidth,
        clientHeight: video.clientHeight,
        trackWidth: trackSettings?.width,
        trackHeight: trackSettings?.height,
        focusMode: trackSettings?.focusMode,
        cameraLabel: activeTrack?.label || undefined,
        mimeType,
        quality: PAIR_CAMERA_QUALITY,
        sizeKb: Math.round((blob.size / 1024) * 10) / 10,
        source: captureSource,
        laplacianVariance: Math.round(qualityReport.laplacianVariance),
      };
      setLastCaptureDebug(debugInfo);
      console.info('[DeckLedger:MobileCapture]', debugInfo);

      let titleBarBlob: Blob | undefined;
      let titleBarMimeType: 'image/webp' | 'image/jpeg' | undefined;
      if (titleBarCanvas && titleBarCtx) {
        let tb = await canvasToBlobAsync(titleBarCanvas, 'image/webp', CODE_STRIP_WEBP_QUALITY);
        titleBarMimeType = 'image/webp';
        if (!tb) {
          tb = await canvasToBlobAsync(titleBarCanvas, 'image/jpeg', 0.91);
          titleBarMimeType = 'image/jpeg';
        }
        if (tb) {
          titleBarBlob = tb;
        }
      }

      let stripBlob: Blob | undefined;
      let stripMimeType: 'image/webp' | 'image/jpeg' | undefined;
      if (stripCanvas && stripCtx) {
        let sb = await canvasToBlobAsync(stripCanvas, 'image/webp', CODE_STRIP_WEBP_QUALITY);
        stripMimeType = 'image/webp';
        if (!sb) {
          sb = await canvasToBlobAsync(stripCanvas, 'image/jpeg', 0.91);
          stripMimeType = 'image/jpeg';
        }
        if (sb) {
          stripBlob = sb;
        }
      }

      if (twoSided && activeSide === 'front') {
        const objectUrl = previewUrl;
        if (pendingFrontRef.current?.objectUrl && pendingFrontRef.current.objectUrl !== objectUrl) {
          try {
            URL.revokeObjectURL(pendingFrontRef.current.objectUrl);
          } catch {
            // Ignore
          }
        }
        const pending: PendingFrontCapture = {
          blob,
          objectUrl,
          mimeType,
          bottomStripBlob: stripBlob,
          bottomStripMimeType: stripMimeType,
          previewUrl,
          width: target.width,
          height: target.height,
          byteLength: blob.size,
        };
        pendingFrontRef.current = pending;
        setPendingFront(pending);
        sideRef.current = 'back';
        setSide('back');
        return;
      }

      let enqueueInput: EnqueueCaptureInput;
      if (twoSided && activeSide === 'back' && pendingFrontRef.current) {
        const front = pendingFrontRef.current;
        enqueueInput = {
          blob: front.blob,
          mimeType: front.mimeType,
          bottomStripBlob: front.bottomStripBlob,
          bottomStripMimeType: front.bottomStripMimeType,
          backBlob: blob,
          backMimeType: mimeType,
          backRoiStripBlob: stripBlob,
          backRoiStripMimeType: stripMimeType,
          previewUrl: front.previewUrl,
          width: front.width,
          height: front.height,
          byteLength: front.byteLength + blob.size,
        };
        clearPendingFront();
      } else {
        enqueueInput = {
          blob,
          mimeType,
          titleBarBlob,
          titleBarMimeType,
          bottomStripBlob: stripBlob,
          bottomStripMimeType: stripMimeType,
          previewUrl,
          width: target.width,
          height: target.height,
          byteLength: blob.size,
        };
      }

      if (shouldBlockOnQuality) {
        setQualityReview({report: qualityReport, input: enqueueInput});
        return;
      }

      setQualityReview(null);
      enqueueCapture(enqueueInput);
    },
    [
      paused,
      sessionEnded,
      hapticsEnabled,
      soundEnabled,
      qualityGateEnabled,
      twoSided,
      enhanceCodeStrip,
      clearPendingFront,
      enqueueCapture,
    ],
  );

  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const sessionEndedRef = useRef(sessionEnded);
  sessionEndedRef.current = sessionEnded;
  const qualityGateEnabledRef = useRef(qualityGateEnabled);
  qualityGateEnabledRef.current = qualityGateEnabled;
  const captureFrameRef = useRef(captureFrameInternal);
  captureFrameRef.current = captureFrameInternal;

  // Continuous Auto-Capture loop using refs so state transitions never read stale closures
  useEffect(() => {
    if (captureMode !== 'auto' || cameraState !== 'active') return;
    if (!sampleCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = SAMPLE_WIDTH;
      c.height = SAMPLE_HEIGHT;
      sampleCanvasRef.current = c;
    }

    const id = window.setInterval(() => {
      if (pausedRef.current || sessionEndedRef.current) return;
      const video = videoRef.current;
      const canvas = sampleCanvasRef.current;
      if (!video || !canvas || video.videoWidth === 0 || video.videoHeight === 0) return;
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) return;

      // Sample strictly inside the 2.5:3.5 card guide region (skipping desk clutter)
      const cropRect = computeReticleSourceRect({
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        containerWidth: video.clientWidth || video.videoWidth,
        containerHeight: video.clientHeight || video.videoHeight,
      });
      ctx.drawImage(
        video,
        cropRect.sx,
        cropRect.sy,
        cropRect.sw,
        cropRect.sh,
        0,
        0,
        SAMPLE_WIDTH,
        SAMPLE_HEIGHT,
      );
      const imgData = ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      const gray = rgbaToGrayscale(imgData.data, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      const qualityCheck = qualityGateEnabledRef.current
        ? analyzeFrameQualityData(imgData.data, SAMPLE_WIDTH, SAMPLE_HEIGHT)
        : null;
      const nowMs = Date.now();
      const stepRes = detectorRef.current.step({
        gray,
        width: SAMPLE_WIDTH,
        height: SAMPLE_HEIGHT,
        nowMs,
        qualityOverride: qualityCheck
          ? {
              blurOk: qualityCheck.issue !== 'blurry',
              glareOk: qualityCheck.issue !== 'glare',
            }
          : undefined,
      });
      setAutoState(stepRes.state);
      setStabilityProgress(stepRes.stabilityProgress);
      setQualityHint(stepRes.qualityHint);

      if (stepRes.shouldCapture) {
        detectorRef.current.markCaptured(nowMs, gray);
        setAutoState('waiting_for_swap');
        setStabilityProgress(0);
        void captureFrameRef.current(true, false);
      }
    }, SAMPLE_INTERVAL_MS);

    return () => window.clearInterval(id);
  }, [captureMode, cameraState]);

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

          const qualityReport = qualityGateEnabled ? evaluateCanvasFrameQuality(canvas) : null;
          const blob =
            (await canvasToBlobAsync(canvas, 'image/webp', PAIR_CAMERA_QUALITY)) ??
            (await canvasToBlobAsync(canvas, 'image/jpeg', PAIR_CAMERA_QUALITY));
          if (!blob) return;
          const previewUrl = URL.createObjectURL(blob);
          const mimeType: 'image/webp' | 'image/jpeg' = blob.type.includes('jpeg')
            ? 'image/jpeg'
            : 'image/webp';

          // Generate top title bar & bottom code strip ROI crops for crisp OCR on native stills
          const fullRect = {sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight};
          const titleRect = computeTopTitleBarSourceRect(fullRect);
          const titleTarget = computeTargetDimensions(
            titleRect.sw,
            titleRect.sh,
            PAIR_CAMERA_MAX_EDGE,
          );
          const titleCanvas = document.createElement('canvas');
          titleCanvas.width = titleTarget.width;
          titleCanvas.height = titleTarget.height;
          const titleCtx = titleCanvas.getContext('2d', {willReadFrequently: true});
          let titleBarBlob: Blob | undefined;
          let titleBarMimeType: 'image/webp' | 'image/jpeg' | undefined;
          if (titleCtx) {
            titleCtx.imageSmoothingEnabled = true;
            titleCtx.imageSmoothingQuality = 'high';
            titleCtx.drawImage(
              img,
              titleRect.sx,
              titleRect.sy,
              titleRect.sw,
              titleRect.sh,
              0,
              0,
              titleTarget.width,
              titleTarget.height,
            );
            preprocessCodeStripCanvas(titleCanvas, {enhanceCodeStrip});
            const tb =
              (await canvasToBlobAsync(titleCanvas, 'image/webp', CODE_STRIP_WEBP_QUALITY)) ??
              (await canvasToBlobAsync(titleCanvas, 'image/jpeg', 0.91));
            if (tb) {
              titleBarBlob = tb;
              titleBarMimeType = tb.type.includes('jpeg') ? 'image/jpeg' : 'image/webp';
            }
          }

          const stripRect = computeBottom20StripSourceRect(fullRect);
          const stripTarget = computeTargetDimensions(
            stripRect.sw,
            stripRect.sh,
            PAIR_CAMERA_MAX_EDGE,
          );
          const stripCanvas = document.createElement('canvas');
          stripCanvas.width = stripTarget.width;
          stripCanvas.height = stripTarget.height;
          const stripCtx = stripCanvas.getContext('2d', {willReadFrequently: true});
          let bottomStripBlob: Blob | undefined;
          let bottomStripMimeType: 'image/webp' | 'image/jpeg' | undefined;
          if (stripCtx) {
            stripCtx.imageSmoothingEnabled = true;
            stripCtx.imageSmoothingQuality = 'high';
            stripCtx.drawImage(
              img,
              stripRect.sx,
              stripRect.sy,
              stripRect.sw,
              stripRect.sh,
              0,
              0,
              stripTarget.width,
              stripTarget.height,
            );
            preprocessCodeStripCanvas(stripCanvas, {enhanceCodeStrip});
            const sb =
              (await canvasToBlobAsync(stripCanvas, 'image/webp', CODE_STRIP_WEBP_QUALITY)) ??
              (await canvasToBlobAsync(stripCanvas, 'image/jpeg', 0.91));
            if (sb) {
              bottomStripBlob = sb;
              bottomStripMimeType = sb.type.includes('jpeg') ? 'image/jpeg' : 'image/webp';
            }
          }

          setLastCaptureDebug({
            method: 'file',
            width: target.width,
            height: target.height,
            preCropWidth: img.naturalWidth,
            preCropHeight: img.naturalHeight,
            cropWidth: img.naturalWidth,
            cropHeight: img.naturalHeight,
            videoWidth: 0,
            videoHeight: 0,
            clientWidth: 0,
            clientHeight: 0,
            cameraLabel: file.name || 'Native Camera',
            mimeType,
            quality: PAIR_CAMERA_QUALITY,
            sizeKb: Math.round((blob.size / 1024) * 10) / 10,
            source: 'Native Photo',
            laplacianVariance: qualityReport ? Math.round(qualityReport.laplacianVariance) : 0,
          });

          const input: EnqueueCaptureInput = {
            blob,
            mimeType,
            titleBarBlob,
            titleBarMimeType,
            bottomStripBlob,
            bottomStripMimeType,
            previewUrl,
            width: target.width,
            height: target.height,
            byteLength: blob.size,
          };

          if (qualityReport && !qualityReport.ok) {
            setQualityReview({report: qualityReport, input});
            return;
          }
          enqueueCapture(input);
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

  const handleUpdateLastItem = async (
    job: PairUploadJob,
    updates: {condition?: string; status?: 'manual_review' | 'confirmed'},
  ) => {
    if (!session || !job.scanItemId) return;
    setUpdatingLastItem(true);
    try {
      const resp = await fetch('/api/scans/item', {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          pairingToken: session.pairing_token,
          itemId: job.scanItemId,
          ...updates,
        }),
      });
      if (resp.ok) {
        updateJobLocally(job.id, {
          ...(updates.condition ? {condition: updates.condition} : {}),
          ...(updates.status ? {itemStatus: updates.status} : {}),
        });
      }
    } finally {
      setUpdatingLastItem(false);
    }
  };

  const handleRemoveLastItem = async (job: PairUploadJob) => {
    if (!session || !job.scanItemId) {
      removeJobLocally(job.id);
      return;
    }
    setUpdatingLastItem(true);
    try {
      const resp = await fetch('/api/scans/item', {
        method: 'DELETE',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          pairingToken: session.pairing_token,
          itemId: job.scanItemId,
        }),
      });
      if (resp.ok) {
        removeJobLocally(job.id);
        setLastScannedExpanded(false);
      }
    } finally {
      setUpdatingLastItem(false);
    }
  };

  // Session counters
  const {scannedCount, pendingCount, needsReviewCount, retryingCount, lastScannedJob} =
    useMemo(() => {
      let scanned = 0;
      let pending = 0;
      let needsReview = 0;
      let retrying = 0;
      let latestDone: PairUploadJob | null = null;
      for (const j of jobs) {
        if (j.status === 'done') {
          scanned += 1;
          if (!latestDone) latestDone = j;
          if (j.itemStatus === 'manual_review') needsReview += 1;
        } else if (j.status === 'queued' || j.status === 'processing') {
          pending += 1;
          if (j.retrying) retrying += 1;
        } else if (j.status === 'failed') {
          needsReview += 1;
        }
      }
      return {
        scannedCount: scanned,
        pendingCount: pending,
        needsReviewCount: needsReview,
        retryingCount: retrying,
        lastScannedJob: latestDone,
      };
    }, [jobs]);

  // 1. Unpaired / Ended screen
  if (!session || sessionEnded) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-center">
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

  // Guide bracket color & status pill
  let bracketColor = 'border-emerald-400';
  let frameText = 'Align card inside brackets';
  if (captureFlash) {
    bracketColor = 'border-emerald-300';
    frameText = twoSided && side === 'back' ? 'Front captured — flip for back' : 'Captured!';
  } else if (paused) {
    bracketColor = 'border-slate-400';
    frameText = 'Session Paused';
  } else if (captureMode === 'auto') {
    if (autoState === 'waiting_for_swap') {
      bracketColor = 'border-slate-300';
      frameText = twoSided && side === 'back' ? 'Step 2/2: Flip for Back' : 'Swap card to continue';
    } else if (autoState === 'stabilizing') {
      bracketColor = qualityHint === 'ok' ? 'border-amber-400' : 'border-red-400';
      frameText =
        qualityHint === 'too_much_glare'
          ? 'Glare detected — tilt slightly'
          : qualityHint === 'too_blurry'
            ? 'Hold steady — blurry'
            : 'Hold steady…';
    }
  } else if (twoSided && side === 'back') {
    frameText = 'Step 2/2: Flip for Back';
  }

  return (
    <div className="h-[100dvh] w-full max-w-xl mx-auto flex flex-col bg-slate-50 overflow-hidden select-none">
      {/* Compact Light-Mode Top Bar */}
      <header className="shrink-0 bg-white border-b border-slate-200 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 space-y-1.5 z-20">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-emerald-700 leading-tight">
              DeckLedger Mobile
            </div>
            <div
              data-testid="session-counter"
              className="mt-0.5 text-[11px] font-semibold tabular-nums text-slate-700 truncate"
            >
              Scanned {scannedCount} · Pending {pendingCount} · Needs Review {needsReviewCount}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleTogglePause()}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 active:bg-slate-100"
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
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 active:bg-slate-100"
            >
              <X className="h-3.5 w-3.5" />
              <span>End</span>
            </button>
          </div>
        </div>

        {twoSided && side === 'back' && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5">
            <div className="flex items-center gap-2 min-w-0">
              {pendingFront && (
                <img
                  src={pendingFront.objectUrl}
                  alt="Pending front capture"
                  className="h-9 w-7 rounded border border-emerald-300 object-cover bg-white shrink-0"
                />
              )}
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white truncate">
                Step 2/2: Flip for Back
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleSkipBack}
                className="min-h-[44px] rounded-xl border border-emerald-200 bg-white px-2.5 text-xs font-semibold text-emerald-800"
              >
                Skip Back
              </button>
              <button
                type="button"
                aria-label="Discard front capture"
                onClick={clearPendingFront}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Edge-to-Edge Live Viewfinder or Native Camera Mode */}
      <main className="relative flex-1 min-h-0 bg-slate-950 overflow-hidden">
        {captureMode === 'native' ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-4 bg-slate-50 text-slate-900">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
              <Camera className="h-7 w-7" />
            </div>
            <div className="space-y-1 max-w-xs">
              <h2 className="text-sm font-bold text-slate-900">
                Native Camera Mode {!hasImageCaptureApi ? '(Recommended)' : ''}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Uses your phone&apos;s built-in camera app for full-sensor autofocus and razor-sharp set codes &amp; collector numbers.
              </p>
            </div>
            <button
              type="button"
              disabled={paused}
              onClick={() => nativeInputRef.current?.click()}
              className="min-h-[52px] inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 text-sm font-bold text-white shadow-sm active:bg-emerald-700 disabled:opacity-50"
            >
              <Camera className="h-5 w-5" />
              <span>Take Native Photo</span>
            </button>
          </div>
        ) : cameraState !== 'blocked' ? (
          <div
            className="relative h-full w-full flex items-center justify-center overflow-hidden"
            onClick={(e) => void handleTapToFocus(e)}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="h-full w-full object-cover"
            />

            {/* Tap-to-focus ring */}
            {focusIndicator && (
              <div
                key={focusIndicator.key}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 h-14 w-14 rounded-full border-2 border-amber-300 shadow-[0_0_0_2px_rgba(15,23,42,0.45)] motion-safe:animate-ping"
                style={{left: `${focusIndicator.xPct}%`, top: `${focusIndicator.yPct}%`}}
              />
            )}

            {/* 2.5:3.5 Corner-Bracket Card Guide Overlay */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-7 pb-20 pt-8">
              <div
                className={`aspect-[5/7] h-full max-h-[82%] max-w-[84%] relative rounded-2xl shadow-[0_0_0_9999px_rgba(15,23,42,0.36)] ${
                  captureFlash ? 'bg-emerald-400/15' : ''
                }`}
              >
                {/* 4 Corner Brackets */}
                <span
                  className={`absolute top-0 left-0 h-7 w-7 border-t-[3px] border-l-[3px] rounded-tl-xl ${bracketColor}`}
                />
                <span
                  className={`absolute top-0 right-0 h-7 w-7 border-t-[3px] border-r-[3px] rounded-tr-xl ${bracketColor}`}
                />
                <span
                  className={`absolute bottom-0 left-0 h-7 w-7 border-b-[3px] border-l-[3px] rounded-bl-xl ${bracketColor}`}
                />
                <span
                  className={`absolute bottom-0 right-0 h-7 w-7 border-b-[3px] border-r-[3px] rounded-br-xl ${bracketColor}`}
                />

                <span className="absolute -top-7 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/85 px-3 py-0.5 text-[11px] font-semibold text-white whitespace-nowrap">
                  {frameText}
                </span>

                {captureMode === 'auto' &&
                  autoState === 'stabilizing' &&
                  !paused &&
                  !captureFlash && (
                    <div className="absolute bottom-3 left-3 right-3 h-1.5 rounded-full bg-slate-900/60 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400 transition-all duration-150"
                        style={{width: `${Math.round(stabilityProgress * 100)}%`}}
                      />
                    </div>
                  )}
              </div>
            </div>

            {/* Top-Right Viewfinder Controls: Lens Switcher, Zoom Presets, Torch & Restart */}
            <div
              className="absolute top-3 right-3 flex flex-wrap items-center justify-end gap-1.5 z-10 max-w-[65%]"
              onClick={(e) => e.stopPropagation()}
            >
              {videoDevices.length > 1 && (
                <div
                  className="inline-flex items-center rounded-full border border-white/30 bg-slate-900/65 p-0.5 backdrop-blur-sm"
                  role="group"
                  aria-label="Camera lens switcher"
                >
                  {videoDevices.slice(0, 4).map((dev, idx) => {
                    const isActive = (selectedDeviceId ?? activeDeviceId) === dev.deviceId;
                    return (
                      <button
                        key={dev.deviceId}
                        type="button"
                        title={dev.label}
                        aria-label={dev.label}
                        aria-pressed={isActive}
                        onClick={() => {
                          setSelectedDeviceId(dev.deviceId);
                          void startCamera(dev.deviceId);
                        }}
                        className={`min-h-[34px] rounded-full px-2 text-[10px] font-bold whitespace-nowrap ${
                          isActive ? 'bg-emerald-500 text-white' : 'text-white/85'
                        }`}
                      >
                        Cam {idx + 1}
                      </button>
                    );
                  })}
                </div>
              )}
              {zoomRange && (
                <div className="inline-flex items-center rounded-full border border-white/30 bg-slate-900/65 p-0.5 backdrop-blur-sm">
                  {[1, 1.5, 2]
                    .filter((z) => z >= zoomRange.min && z <= zoomRange.max)
                    .map((z) => (
                      <button
                        key={z}
                        type="button"
                        onClick={async () => {
                          const track = streamRef.current?.getVideoTracks()[0];
                          if (!track?.applyConstraints) return;
                          await track
                            .applyConstraints({advanced: [{zoom: z} as MediaTrackConstraintSet]})
                            .catch(() => {});
                          setZoomLevel(z);
                        }}
                        className={`min-h-[36px] min-w-[36px] rounded-full px-2 text-[11px] font-bold ${
                          Math.abs(zoomLevel - z) < 0.1
                            ? 'bg-emerald-500 text-white'
                            : 'text-white/85'
                        }`}
                      >
                        {z}x
                      </button>
                    ))}
                </div>
              )}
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
                  aria-pressed={torchOn}
                  className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border backdrop-blur-sm ${
                    torchOn
                      ? 'border-amber-300 bg-amber-500 text-white'
                      : 'border-white/30 bg-slate-900/65 text-white'
                  }`}
                >
                  <Flashlight className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void startCamera()}
                aria-label="Restart camera"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/30 bg-slate-900/65 text-white backdrop-blur-sm"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Toggle camera debug info"
                aria-pressed={showCaptureDebug}
                onClick={() => {
                  const next = !showCaptureDebug;
                  setShowCaptureDebug(next);
                  writeStoredBool(DEBUG_INFO_STORAGE_KEY, next);
                }}
                className={`inline-flex min-h-[44px] items-center justify-center rounded-full border px-2.5 text-[10px] font-bold backdrop-blur-sm ${
                  showCaptureDebug
                    ? 'border-emerald-400 bg-emerald-600/90 text-white'
                    : 'border-white/30 bg-slate-900/65 text-white/85'
                }`}
              >
                Debug
              </button>
            </div>
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-3 bg-slate-900 text-white">
            <AlertTriangle className="h-8 w-8 text-amber-300" />
            <p className="text-xs text-slate-200 max-w-xs">{cameraError}</p>
          </div>
        )}

        {/* Top-Left Live Continuous Scan & Queue Status Chips */}
        <div className="absolute top-3 left-3 z-10 flex flex-col items-start gap-1.5">
          {captureMode === 'auto' && (
            <div
              data-testid="continuous-status-chip"
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold backdrop-blur-sm ${
                paused
                  ? 'border-slate-300/40 bg-slate-900/80 text-slate-200'
                  : autoState === 'waiting_for_swap'
                    ? 'border-emerald-300/50 bg-emerald-950/80 text-emerald-200'
                    : 'border-white/25 bg-slate-900/80 text-white'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  paused
                    ? 'bg-amber-400'
                    : autoState === 'waiting_for_swap'
                      ? 'bg-emerald-400'
                      : 'bg-emerald-400 motion-safe:animate-pulse'
                }`}
              />
              <span>
                {paused
                  ? 'Paused'
                  : autoState === 'waiting_for_swap'
                    ? 'Captured — hold next card'
                    : qualityHint === 'too_blurry' || qualityHint === 'too_much_glare'
                      ? 'Hold steady / tilt slightly'
                      : 'Scanning · Waiting for next card'}
              </span>
              {(pendingCount > 0 || scannedCount > 0) && (
                <span className="text-white/75 tabular-nums">
                  · {pendingCount} uploading / {scannedCount} saved
                </span>
              )}
            </div>
          )}

          {(pendingCount > 0 || !isOnline) && captureMode !== 'auto' && (
            <button
              type="button"
              onClick={() => setQueueOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-white/25 bg-slate-900/80 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-sm"
            >
              {!isOnline ? (
                <>
                  <WifiOff className="h-3.5 w-3.5 text-amber-300" />
                  <span>Offline · {pendingCount} queued</span>
                </>
              ) : (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" />
                  <span>
                    {pendingCount} queued{retryingCount > 0 ? ' · retrying…' : ' · uploading…'}
                  </span>
                </>
              )}
            </button>
          )}

          {lastCaptureDebug && (
            <div
              data-testid="capture-debug-pill"
              className="pointer-events-none max-w-[calc(100vw-2rem)] truncate rounded-full border border-white/20 bg-slate-900/85 px-2.5 py-1 text-[10px] font-medium tabular-nums text-white backdrop-blur-sm"
            >
              method: {lastCaptureDebug.method} · {lastCaptureDebug.width}x{lastCaptureDebug.height} · {lastCaptureDebug.sizeKb} KB · {lastCaptureDebug.cameraLabel || 'default'}
            </div>
          )}

          {imageCaptureError && (
            <div
              role="alert"
              data-testid="image-capture-error-banner"
              className="flex items-center gap-2 max-w-[calc(100vw-2rem)] rounded-xl border border-red-300/60 bg-red-950/90 px-3 py-1.5 text-[11px] font-medium text-red-100 backdrop-blur-sm"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-300" />
              <span className="truncate">{imageCaptureError}</span>
              <button
                type="button"
                aria-label="Dismiss capture error"
                onClick={() => setImageCaptureError(null)}
                className="ml-auto shrink-0 rounded p-0.5 text-red-200 hover:bg-red-900/60"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {/* Pre-Upload Quality Gate Inline Warning */}
        {qualityReview && (
          <div
            role="alert"
            className="absolute bottom-20 left-3 right-3 z-20 rounded-2xl border border-amber-300 bg-white/95 p-3 shadow-lg backdrop-blur-sm space-y-2.5"
          >
            <div className="flex items-start gap-2.5">
              <img
                src={qualityReview.input.previewUrl}
                alt="Captured frame preview"
                className="h-12 w-9 rounded-lg border border-slate-200 object-cover shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>{qualityReview.report.message}</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {qualityReview.report.hardReject
                    ? 'Hold your phone steady and fill the card brackets before retaking.'
                    : 'Retake for cleaner recognition, or upload this shot anyway.'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setQualityReview(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 active:bg-slate-100"
              >
                Retake
              </button>
              {!qualityReview.report.hardReject && (
                <button
                  type="button"
                  onClick={() => {
                    const toSend = qualityReview.input;
                    setQualityReview(null);
                    enqueueCapture(toSend);
                  }}
                  className="flex-1 min-h-[44px] rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white active:bg-emerald-700"
                >
                  Use Anyway
                </button>
              )}
            </div>
          </div>
        )}

        {/* Temporary Pipeline Debug Overlay */}
        {showCaptureDebug && lastCaptureDebug && !lastScannedExpanded && (
          <div className="absolute bottom-20 left-3 right-3 z-10 rounded-xl bg-slate-900/85 border border-white/20 px-3 py-1.5 text-[10px] leading-relaxed font-medium tabular-nums text-white backdrop-blur-sm">
            <div>
              Track: {lastCaptureDebug.trackWidth ?? '?'}×{lastCaptureDebug.trackHeight ?? '?'} ·
              focus={lastCaptureDebug.focusMode ?? 'n/a'} ·{' '}
              {lastCaptureDebug.cameraLabel || lastCaptureDebug.source}
            </div>
            <div>
              Video: {lastCaptureDebug.videoWidth}×{lastCaptureDebug.videoHeight} (view{' '}
              {lastCaptureDebug.clientWidth}×{lastCaptureDebug.clientHeight}) · PreCrop:{' '}
              {lastCaptureDebug.preCropWidth}×{lastCaptureDebug.preCropHeight} → Out:{' '}
              {lastCaptureDebug.width}×{lastCaptureDebug.height}
            </div>
            <div>
              Blob: {lastCaptureDebug.sizeKb} KB ({lastCaptureDebug.mimeType} @{' '}
              {lastCaptureDebug.quality}) · Sharpness: {lastCaptureDebug.laplacianVariance}
              {lastScannedJob?.geminiImageMeta?.crops?.length
                ? ` · Gemini: ${lastScannedJob.geminiImageMeta.crops
                    .map((c) => `${c.region}=${Math.round(c.byteLength / 1024)}KB`)
                    .join(', ')}`
                : ''}
            </div>
          </div>
        )}

        {/* Compact "Last Scanned" Strip at Bottom of Viewfinder */}
        {lastScannedJob && !qualityReview && (
          <div className="absolute bottom-2.5 left-3 right-3 z-10">
            <div className="rounded-2xl border border-slate-200/90 bg-white/95 shadow-lg backdrop-blur-sm overflow-hidden">
              <button
                type="button"
                onClick={() => setLastScannedExpanded((v) => !v)}
                className="w-full min-h-[48px] px-3 py-2 flex items-center gap-2.5 text-left"
              >
                <img
                  src={lastScannedJob.previewUrl}
                  alt={lastScannedJob.title || 'Last scanned card'}
                  className="h-10 w-7 rounded border border-slate-200 object-cover shrink-0 bg-slate-100"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {lastScannedJob.title || 'Recognized Card'}
                    </span>
                    {lastScannedJob.assignedBinName && (
                      <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        {lastScannedJob.assignedBinName}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate tabular-nums">
                    {[
                      lastScannedJob.setName,
                      lastScannedJob.cardNumber ? `#${lastScannedJob.cardNumber}` : null,
                      lastScannedJob.condition,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-xs font-bold text-emerald-700 tabular-nums">
                    {formatPrice(lastScannedJob.marketPrice)}
                  </div>
                  <div className="text-[10px] text-slate-400 flex items-center justify-end gap-0.5">
                    {lastScannedExpanded ? (
                      <>
                        <span>Less</span>
                        <ChevronDown className="h-3 w-3" />
                      </>
                    ) : (
                      <>
                        <span>Edit</span>
                        <ChevronUp className="h-3 w-3" />
                      </>
                    )}
                  </div>
                </div>
              </button>

              {lastScannedExpanded && (
                <div className="border-t border-slate-100 px-3 py-2.5 bg-slate-50/90 space-y-2">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-600">Condition</span>
                    <div className="flex items-center gap-1">
                      {CONDITIONS.map((cond) => (
                        <button
                          key={cond}
                          type="button"
                          disabled={updatingLastItem}
                          onClick={() =>
                            void handleUpdateLastItem(lastScannedJob, {condition: cond})
                          }
                          className={`min-h-[36px] min-w-[36px] rounded-lg px-2 text-[11px] font-bold border ${
                            lastScannedJob.condition === cond
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {cond}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={updatingLastItem}
                      onClick={() =>
                        void handleUpdateLastItem(lastScannedJob, {status: 'manual_review'})
                      }
                      className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-800"
                    >
                      <Flag className="h-3.5 w-3.5" />
                      <span>
                        {lastScannedJob.itemStatus === 'manual_review'
                          ? 'Flagged for Review'
                          : 'Flag Review'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={updatingLastItem}
                      onClick={() => void handleRemoveLastItem(lastScannedJob)}
                      className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Thumb-Reachable Light-Mode Bottom Capture Dock */}
      <footer className="shrink-0 bg-white border-t border-slate-200 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2 z-20">
        {/* Mode + Quick Toggles Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => {
                setCaptureMode('native');
                detectorRef.current.reset();
              }}
              className={`min-h-[38px] rounded-full px-2.5 text-xs font-semibold transition-colors ${
                captureMode === 'native'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Native
            </button>
            <button
              type="button"
              onClick={() => {
                setCaptureMode('manual');
                detectorRef.current.reset();
              }}
              className={`min-h-[38px] rounded-full px-2.5 text-xs font-semibold transition-colors ${
                captureMode === 'manual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Live
            </button>
            <button
              type="button"
              onClick={() => {
                setCaptureMode('auto');
                detectorRef.current.reset();
              }}
              className={`min-h-[38px] rounded-full px-2.5 text-xs font-semibold transition-colors ${
                captureMode === 'auto'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Auto
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-pressed={twoSided}
              onClick={handleToggleTwoSided}
              className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${
                twoSided
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              2-Sided
            </button>

            <button
              type="button"
              onClick={() => setQueueOpen(true)}
              aria-label="Open upload queue"
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700"
            >
              <Layers className="h-4 w-4 text-slate-600" />
              <span className="tabular-nums">{jobs.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Scan settings"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Primary Capture Button Row */}
        <div className="flex items-center gap-2">
          <input
            ref={nativeInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleNativeCameraChange}
            className="hidden"
          />
          {captureMode !== 'native' && cameraState === 'active' && (
            <button
              type="button"
              disabled={paused}
              onClick={() => void captureFrameInternal(false, captureMode === 'manual')}
              className="flex-1 min-h-[50px] inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 text-sm font-bold text-white shadow-sm active:bg-emerald-700 disabled:opacity-50"
            >
              <Camera className="h-5 w-5" />
              <span>
                {twoSided && side === 'back'
                  ? 'Capture Back'
                  : captureMode === 'auto'
                    ? 'Snap Now'
                    : 'Capture Card'}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={paused}
            onClick={() => nativeInputRef.current?.click()}
            aria-label="Native Camera"
            className={`min-h-[50px] inline-flex items-center justify-center gap-2 rounded-2xl px-3.5 text-xs font-semibold disabled:opacity-50 ${
              captureMode === 'native' || cameraState === 'blocked'
                ? 'w-full bg-emerald-600 text-white text-sm font-bold'
                : 'border border-emerald-600 bg-emerald-50 text-emerald-800 active:bg-emerald-100'
            }`}
          >
            <Upload className="h-4 w-4" />
            <span>Native Camera</span>
          </button>
        </div>
      </footer>

      {/* Mobile Scan Settings Sheet */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end justify-center"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Mobile Scan Settings</h2>
              <button
                type="button"
                aria-label="Close settings"
                onClick={() => setSettingsOpen(false)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-y divide-slate-100">
              <label className="py-3 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Pre-Upload Blur &amp; Glare Check
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Warn on extreme blur, glare hotspots, or dark frames before uploading
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={qualityGateEnabled}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setQualityGateEnabled(next);
                    writeStoredBool(QUALITY_GATE_STORAGE_KEY, next);
                  }}
                  className="h-5 w-5 accent-emerald-600"
                />
              </label>

              <label className="py-3 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-slate-900">Haptic Pulse</div>
                  <div className="text-[11px] text-slate-500">
                    Vibrate on capture and recognition failure (Android / supported devices)
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={hapticsEnabled}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setHapticsEnabled(next);
                    writeStoredBool(HAPTICS_STORAGE_KEY, next);
                  }}
                  className="h-5 w-5 accent-emerald-600"
                />
              </label>

              <label className="py-3 flex items-center justify-between gap-3 cursor-pointer">
                <div className="flex items-center gap-2">
                  {soundEnabled ? (
                    <Volume2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <VolumeX className="h-4 w-4 text-slate-400" />
                  )}
                  <div>
                    <div className="text-xs font-semibold text-slate-900">Audio Chime</div>
                    <div className="text-[11px] text-slate-500">
                      Subtle chime on capture and recognition alert
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={soundEnabled}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setSoundEnabled(next);
                    writeStoredBool(SOUND_STORAGE_KEY, next);
                  }}
                  className="h-5 w-5 accent-emerald-600"
                />
              </label>

              <label className="py-3 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Show Capture Debug Info
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Display captured resolution, byte size, source, and sharpness score
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={showCaptureDebug}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setShowCaptureDebug(next);
                    writeStoredBool(DEBUG_INFO_STORAGE_KEY, next);
                  }}
                  className="h-5 w-5 accent-emerald-600"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Upload Queue Drawer */}
      {queueOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end justify-center"
          onClick={() => setQueueOpen(false)}
        >
          <div
            className="w-full max-w-xl max-h-[75dvh] flex flex-col rounded-t-3xl bg-white pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Upload Queue ({jobs.length})
                </h2>
                <p className="text-[11px] text-slate-500">
                  Pending items persist offline and auto-sync when connected.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close queue"
                onClick={() => setQueueOpen(false)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-2 divide-y divide-slate-100">
              {jobs.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Captured cards appear here and sync live to your desktop table.
                </p>
              ) : (
                jobs.map((job) => (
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
                        {job.status === 'failed'
                          ? job.error
                          : job.retrying
                            ? 'Retrying automatically…'
                            : job.subtitle || 'Syncing to desktop'}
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
                        onClick={() => retryJob(job.id)}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 text-[11px] font-semibold text-red-700"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Retry</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>{job.retrying ? 'Retrying' : job.status === 'queued' ? 'Queued' : 'Processing'}</span>
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
