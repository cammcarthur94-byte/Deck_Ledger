import {
  Camera,
  ChevronDown,
  Sliders,
  Sparkles,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {
  stopMediaStreamTracks,
  useCameraLifecycleCleanup,
} from '@/src/lib/scanning/cameraLifecycle';
import {
  DESKTOP_SAMPLE_HEIGHT,
  DESKTOP_SAMPLE_INTERVAL_MS,
  DESKTOP_SAMPLE_WIDTH,
  DesktopMotionSettleMachine,
  readStoredAutoCaptureEnabled,
  readStoredCameraDeviceId,
  sampleCanvasGrayscale,
  shouldIgnoreSpacebarCapture,
  writeStoredAutoCaptureEnabled,
  writeStoredCameraDeviceId,
  type AutoCaptureSensitivity,
  type DesktopAutoCaptureState,
  type SettleDurationMs,
} from '@/src/lib/scanning/desktopAutoCapture';

interface DesktopUsbCameraPanelProps {
  open: boolean;
  isPaused: boolean;
  isEndingSession: boolean;
  busy?: boolean;
  onCaptureFile: (file: File) => Promise<void> | void;
  onClose: () => void;
}

interface VideoDeviceOption {
  deviceId: string;
  label: string;
}

interface TrackCameraCapabilities {
  hasFocusMode: boolean;
  focusModes: string[];
  hasFocusDistance: boolean;
  focusDistanceMin: number;
  focusDistanceMax: number;
  focusDistanceStep: number;
  hasExposureMode: boolean;
  exposureModes: string[];
}

const EMPTY_CAPABILITIES: TrackCameraCapabilities = {
  hasFocusMode: false,
  focusModes: [],
  hasFocusDistance: false,
  focusDistanceMin: 0,
  focusDistanceMax: 1,
  focusDistanceStep: 0.05,
  hasExposureMode: false,
  exposureModes: [],
};

export function DesktopUsbCameraPanel({
  open,
  isPaused,
  isEndingSession,
  busy = false,
  onCaptureFile,
  onClose,
}: DesktopUsbCameraPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const machineRef = useRef<DesktopMotionSettleMachine>(new DesktopMotionSettleMachine());

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<VideoDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(() =>
    readStoredCameraDeviceId(),
  );
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [resolution, setResolution] = useState<{width: number; height: number}>({
    width: 0,
    height: 0,
  });
  const [activeTrackLabel, setActiveTrackLabel] = useState<string>('');
  const [isCapturing, setIsCapturing] = useState(false);
  const [qualityWarning, setQualityWarning] = useState<string | null>(null);

  // Collapsible Camera Controls & UVC Capabilities
  const [controlsOpen, setControlsOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<TrackCameraCapabilities>(EMPTY_CAPABILITIES);
  const [focusMode, setFocusMode] = useState<string>('continuous');
  const [focusDistance, setFocusDistance] = useState<number>(0.5);
  const [exposureMode, setExposureMode] = useState<string>('continuous');

  // Auto-Capture State
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState<boolean>(() =>
    readStoredAutoCaptureEnabled(),
  );
  const [sensitivity, setSensitivity] = useState<AutoCaptureSensitivity>('medium');
  const [settleMs, setSettleMs] = useState<SettleDurationMs>(500);
  const [autoState, setAutoState] = useState<DesktopAutoCaptureState>('waiting_for_motion');
  const [settleProgress, setSettleProgress] = useState(0);
  const [autoStatusLabel, setAutoStatusLabel] = useState('Place card');

  useCameraLifecycleCleanup(stream, open && !isPaused && !isEndingSession);

  const refreshDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = all
      .filter((d) => d.kind === 'videoinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label?.trim() || `Camera ${idx + 1}`,
      }));
    setDevices(videoInputs);
    return videoInputs;
  }, []);

  const readTrackCapabilities = useCallback((mediaStream: MediaStream) => {
    const track = mediaStream.getVideoTracks()[0];
    if (!track) {
      setCapabilities(EMPTY_CAPABILITIES);
      setActiveTrackLabel('');
      return;
    }
    setActiveTrackLabel(track.label?.trim() || 'USB Camera');
    if (typeof track.getCapabilities !== 'function') {
      setCapabilities(EMPTY_CAPABILITIES);
      return;
    }
    try {
      const caps = track.getCapabilities() as MediaTrackCapabilities & {
        focusMode?: string[];
        focusDistance?: {min?: number; max?: number; step?: number};
        exposureMode?: string[];
      };
      const settings =
        typeof track.getSettings === 'function'
          ? (track.getSettings() as MediaTrackSettings & {
              focusMode?: string;
              focusDistance?: number;
              exposureMode?: string;
            })
          : {};

      const focusModes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
      const exposureModes = Array.isArray(caps.exposureMode) ? caps.exposureMode : [];
      const hasFocusDistance = Boolean(
        caps.focusDistance &&
          typeof caps.focusDistance.min === 'number' &&
          typeof caps.focusDistance.max === 'number',
      );
      setCapabilities({
        hasFocusMode: focusModes.length > 0,
        focusModes,
        hasFocusDistance,
        focusDistanceMin: caps.focusDistance?.min ?? 0,
        focusDistanceMax: caps.focusDistance?.max ?? 1,
        focusDistanceStep: caps.focusDistance?.step ?? 0.05,
        hasExposureMode: exposureModes.length > 0,
        exposureModes,
      });
      if (settings.focusMode) setFocusMode(settings.focusMode);
      if (typeof settings.focusDistance === 'number') setFocusDistance(settings.focusDistance);
      if (settings.exposureMode) setExposureMode(settings.exposureMode);
    } catch {
      setCapabilities(EMPTY_CAPABILITIES);
    }
  }, []);

  const startCameraStream = useCallback(
    async (requestedDeviceId: string) => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not supported in this browser.');
        return;
      }

      setSwitchingCamera(true);
      setCameraError(null);
      machineRef.current.reset();
      setAutoState('waiting_for_motion');
      setSettleProgress(0);

      // Stop all active tracks on the previous stream before opening the new stream
      stopMediaStreamTracks(streamRef.current);
      streamRef.current = null;
      setStream(null);

      const tryConstraints = async (constraints: MediaStreamConstraints) =>
        navigator.mediaDevices.getUserMedia(constraints);

      let nextStream: MediaStream | null = null;
      try {
        if (requestedDeviceId) {
          try {
            nextStream = await tryConstraints({
              audio: false,
              video: {
                deviceId: {exact: requestedDeviceId},
                width: {ideal: 3840},
                height: {ideal: 2160},
              },
            });
          } catch {
            // Fall back to default max resolution on exact device, then generic camera if unplugged
            try {
              nextStream = await tryConstraints({
                audio: false,
                video: {deviceId: {exact: requestedDeviceId}},
              });
            } catch {
              writeStoredCameraDeviceId('');
              setSelectedDeviceId('');
              nextStream = await tryConstraints({
                audio: false,
                video: {width: {ideal: 3840}, height: {ideal: 2160}},
              });
            }
          }
        } else {
          try {
            nextStream = await tryConstraints({
              audio: false,
              video: {width: {ideal: 3840}, height: {ideal: 2160}},
            });
          } catch {
            nextStream = await tryConstraints({audio: false, video: true});
          }
        }

        streamRef.current = nextStream;
        setStream(nextStream);
        readTrackCapabilities(nextStream);

        const activeTrack = nextStream.getVideoTracks()[0];
        const activeId = activeTrack?.getSettings?.().deviceId;
        const enumerated = await refreshDevices();
        if (activeId && enumerated.some((d) => d.deviceId === activeId)) {
          setSelectedDeviceId(activeId);
          writeStoredCameraDeviceId(activeId);
        } else if (!requestedDeviceId && enumerated[0]) {
          setSelectedDeviceId(enumerated[0].deviceId);
        }
      } catch (err) {
        setCameraError(
          err instanceof Error
            ? err.message
            : 'Could not access USB camera. Check browser permissions.',
        );
      } finally {
        setSwitchingCamera(false);
      }
    },
    [readTrackCapabilities, refreshDevices],
  );

  // Open camera when panel mounts/opens; tear down on close
  useEffect(() => {
    if (!open || isPaused || isEndingSession) {
      stopMediaStreamTracks(streamRef.current);
      streamRef.current = null;
      setStream(null);
      return;
    }
    void startCameraStream(selectedDeviceId);
    return () => {
      stopMediaStreamTracks(streamRef.current);
      streamRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isPaused, isEndingSession]);

  // Attach MediaStream to <video> element and update resolution on loadedmetadata
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    if (!stream) {
      setResolution({width: 0, height: 0});
      return;
    }
    const handleMeta = () => {
      setResolution({
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
      });
    };
    video.addEventListener('loadedmetadata', handleMeta);
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      handleMeta();
    }
    return () => {
      video.removeEventListener('loadedmetadata', handleMeta);
    };
  }, [stream]);

  // Hot-plug USB camera detection via devicechange
  useEffect(() => {
    if (!open || typeof navigator === 'undefined' || !navigator.mediaDevices) {
      return;
    }
    const handleDeviceChange = () => {
      void refreshDevices().then((list) => {
        if (selectedDeviceId && !list.some((d) => d.deviceId === selectedDeviceId)) {
          const fallbackId = list[0]?.deviceId ?? '';
          setSelectedDeviceId(fallbackId);
          writeStoredCameraDeviceId(fallbackId);
          if (fallbackId) {
            void startCameraStream(fallbackId);
          }
        }
      });
    };
    navigator.mediaDevices.addEventListener?.('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener?.('devicechange', handleDeviceChange);
    };
  }, [open, refreshDevices, selectedDeviceId, startCameraStream]);

  const applyTrackConstraint = async (constraint: Record<string, unknown>) => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    try {
      await track.applyConstraints({advanced: [constraint as MediaTrackConstraintSet]});
    } catch {
      // Ignore unsupported UVC constraint on specific hardware
    }
  };

  const captureCurrentFrame = useCallback(
    async (source: 'manual' | 'auto') => {
      const video = videoRef.current;
      if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return;
      if (isCapturing || switchingCamera || isPaused || isEndingSession) return;

      setIsCapturing(true);
      setQualityWarning(null);
      try {
        const w = video.videoWidth;
        const h = video.videoHeight;
        let canvas = captureCanvasRef.current;
        if (!canvas) {
          canvas = document.createElement('canvas');
          captureCanvasRef.current = canvas;
        }
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, w, h);

        const blob = await new Promise<Blob | null>((resolve) =>
          canvas!.toBlob(resolve, 'image/webp', 0.92),
        );
        if (!blob) return;

        const file = new File([blob], `usb-scan-${Date.now()}.webp`, {
          type: 'image/webp',
        });
        await onCaptureFile(file);
        if (source === 'auto') {
          machineRef.current.completeCapture(Date.now());
          setAutoState('cooldown_wait_swap');
          setAutoStatusLabel('Captured — swap card');
          setSettleProgress(0);
        }
      } finally {
        setIsCapturing(false);
      }
    },
    [isCapturing, switchingCamera, isPaused, isEndingSession, onCaptureFile],
  );

  // Spacebar capture (foot-pedal friendly)
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (shouldIgnoreSpacebarCapture(e.target)) return;
      e.preventDefault();
      if (e.repeat || isPaused || isEndingSession || isCapturing || switchingCamera || busy) {
        return;
      }
      void captureCurrentFrame('manual');
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    open,
    isPaused,
    isEndingSession,
    isCapturing,
    switchingCamera,
    busy,
    captureCurrentFrame,
  ]);

  // Hands-free Auto-Capture sampling loop (64x48 grayscale every 150ms)
  useEffect(() => {
    if (!open || !autoCaptureEnabled || !stream) {
      machineRef.current.reset();
      setAutoState('waiting_for_motion');
      setSettleProgress(0);
      setAutoStatusLabel('Place card');
      return;
    }

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const suspended =
        isPaused ||
        isEndingSession ||
        isCapturing ||
        switchingCamera ||
        busy ||
        !video ||
        video.videoWidth <= 0;

      if (suspended || !video) {
        return;
      }

      let sampleCanvas = sampleCanvasRef.current;
      if (!sampleCanvas) {
        sampleCanvas = document.createElement('canvas');
        sampleCanvas.width = DESKTOP_SAMPLE_WIDTH;
        sampleCanvas.height = DESKTOP_SAMPLE_HEIGHT;
        sampleCanvasRef.current = sampleCanvas;
      }
      const ctx = sampleCanvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, DESKTOP_SAMPLE_WIDTH, DESKTOP_SAMPLE_HEIGHT);
      const gray = sampleCanvasGrayscale(ctx, DESKTOP_SAMPLE_WIDTH, DESKTOP_SAMPLE_HEIGHT);
      const stepRes = machineRef.current.step({
        gray,
        width: DESKTOP_SAMPLE_WIDTH,
        height: DESKTOP_SAMPLE_HEIGHT,
        nowMs: Date.now(),
        sensitivity,
        settleMs,
        suspended: false,
      });

      setAutoState(stepRes.state);
      setSettleProgress(stepRes.settleProgress);
      setAutoStatusLabel(stepRes.statusLabel);

      if (stepRes.shouldCapture) {
        if (!stepRes.metrics.blurOk) {
          setQualityWarning('Image looks blurry — hold card steady or adjust focus.');
          machineRef.current.reset();
          setAutoState('waiting_for_motion');
          setAutoStatusLabel('Place card');
          return;
        }
        if (!stepRes.metrics.glareOk) {
          setQualityWarning('High glare detected — tilt card slightly.');
          machineRef.current.reset();
          setAutoState('waiting_for_motion');
          setAutoStatusLabel('Place card');
          return;
        }
        void captureCurrentFrame('auto');
      }
    }, DESKTOP_SAMPLE_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [
    open,
    autoCaptureEnabled,
    stream,
    isPaused,
    isEndingSession,
    isCapturing,
    switchingCamera,
    busy,
    sensitivity,
    settleMs,
    captureCurrentFrame,
  ]);

  if (!open) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
      {/* Desktop Scanner Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <Video className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">USB Camera Scanner</h3>
            <p className="text-[11px] text-slate-500">
              Plug-in webcam or document camera · Press Spacebar or foot pedal to capture
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Camera Source Picker */}
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <span className="hidden sm:inline text-slate-500">Camera Source</span>
            <select
              aria-label="Camera Source"
              value={selectedDeviceId}
              disabled={switchingCamera}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedDeviceId(nextId);
                writeStoredCameraDeviceId(nextId);
                void startCameraStream(nextId);
              }}
              className="min-h-[36px] max-w-[220px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none"
            >
              {devices.length === 0 ? (
                <option value="">Default Camera</option>
              ) : (
                devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))
              )}
            </select>
          </label>

          {/* Auto-Capture Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={autoCaptureEnabled}
            onClick={() => {
              const next = !autoCaptureEnabled;
              setAutoCaptureEnabled(next);
              writeStoredAutoCaptureEnabled(next);
              machineRef.current.reset();
            }}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold motion-safe:transition-colors ${
              autoCaptureEnabled
                ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
            <span>Auto-Capture: {autoCaptureEnabled ? 'ON' : 'OFF'}</span>
          </button>

          {/* Collapsible Camera Controls */}
          <button
            type="button"
            aria-expanded={controlsOpen}
            onClick={() => setControlsOpen((v) => !v)}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              controlsOpen
                ? 'border-emerald-300 bg-emerald-50/70 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            <span>Camera Controls</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${controlsOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {/* Capture Button + Spacebar Hint */}
          <button
            type="button"
            disabled={!stream || isCapturing || switchingCamera || isPaused || busy}
            onClick={() => void captureCurrentFrame('manual')}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>{isCapturing ? 'Capturing…' : 'Capture (Space)'}</span>
          </button>

          <button
            type="button"
            aria-label="Close USB camera"
            onClick={onClose}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Collapsible Camera Controls Drawer */}
      {controlsOpen && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {capabilities.hasFocusMode && (
            <div className="space-y-1">
              <div className="font-semibold text-slate-700">Focus Mode</div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                {(['continuous', 'manual'] as const).map((mode) => {
                  if (!capabilities.focusModes.includes(mode)) return null;
                  const active = focusMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setFocusMode(mode);
                        void applyTrackConstraint({focusMode: mode});
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold capitalize ${
                        active ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {mode === 'continuous' ? 'Auto' : 'Manual'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {capabilities.hasFocusDistance && focusMode === 'manual' && (
            <div className="space-y-1">
              <div className="flex items-center justify-between font-semibold text-slate-700 tabular-nums">
                <span>Focus Distance</span>
                <span>{focusDistance.toFixed(2)}</span>
              </div>
              <input
                type="range"
                aria-label="Focus Distance"
                min={capabilities.focusDistanceMin}
                max={capabilities.focusDistanceMax}
                step={capabilities.focusDistanceStep}
                value={focusDistance}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setFocusDistance(val);
                  void applyTrackConstraint({focusMode: 'manual', focusDistance: val});
                }}
                className="w-full accent-emerald-600"
              />
            </div>
          )}

          {capabilities.hasExposureMode && (
            <div className="space-y-1">
              <div className="font-semibold text-slate-700">Exposure</div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                {(['continuous', 'manual'] as const).map((mode) => {
                  if (!capabilities.exposureModes.includes(mode)) return null;
                  const active = exposureMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setExposureMode(mode);
                        void applyTrackConstraint({exposureMode: mode});
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold capitalize ${
                        active ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {mode === 'continuous' ? 'Auto' : 'Manual'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <div className="font-semibold text-slate-700">Auto-Capture Settle</div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 tabular-nums">
              {([350, 500, 800] as const).map((ms) => (
                <button
                  key={ms}
                  type="button"
                  onClick={() => setSettleMs(ms)}
                  className={`rounded-md px-2 py-1 text-xs font-semibold ${
                    settleMs === ms
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ms} ms
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="font-semibold text-slate-700">Motion Sensitivity</div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
              {(['low', 'medium', 'high'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setSensitivity(preset)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold capitalize ${
                    sensitivity === preset
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {cameraError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-center justify-between gap-2">
          <span>{cameraError}</span>
          <button
            type="button"
            onClick={() => void startCameraStream(selectedDeviceId)}
            className="rounded-lg border border-red-200 bg-white px-2.5 py-1 font-semibold text-red-700 hover:bg-red-50"
          >
            Retry
          </button>
        </div>
      )}

      {qualityWarning && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
          {qualityWarning}
        </div>
      )}

      {/* Compact Status Strip Above Video Preview (Unobstructed Card View) */}
      {(resolution.width > 0 || (autoCaptureEnabled && stream)) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold tabular-nums">
          <span className="text-slate-700">
            {resolution.width > 0 && resolution.height > 0 ? (
              <>
                {resolution.width} × {resolution.height}
                {activeTrackLabel ? ` · ${activeTrackLabel}` : ''}
              </>
            ) : (
              'Connecting camera…'
            )}
          </span>
          {autoCaptureEnabled && stream && (
            <div className="inline-flex items-center gap-2 text-slate-800">
              <span
                className={`h-2 w-2 rounded-full ${
                  autoState === 'settling'
                    ? 'bg-emerald-500 motion-safe:animate-pulse'
                    : autoState === 'cooldown_wait_swap'
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
                }`}
              />
              <span>{autoStatusLabel}</span>
              {autoState === 'settling' && (
                <span className="w-14 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                  <span
                    className="block h-full bg-emerald-600 transition-all duration-100"
                    style={{width: `${Math.round(settleProgress * 100)}%`}}
                  />
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Live Video Preview */}
      <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-950 aspect-video max-h-[380px] flex items-center justify-center">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="h-full w-full object-contain"
        />

        {!stream && !cameraError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
            <VideoOff className="h-6 w-6" />
            <span>{switchingCamera ? 'Connecting camera…' : 'Camera paused'}</span>
          </div>
        )}
      </div>
    </div>
  );
}
