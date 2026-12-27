import {
  Camera,
  Check,
  Copy,
  Cpu,
  KeyRound,
  Play,
  Power,
  Square,
  Trash2,
  Video,
  VideoOff,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import type {ScanQueueItem} from '@/src/components/views/ScanningView';
import {buildCompositeScanImage} from '@/src/lib/scanning/cropRegions';
import {
  evaluateSorterRouting,
  generateSorterDeviceToken,
  MANUAL_REVIEW_CHUTE_CODE,
  sha256HexBrowserSafe,
  type SorterScanHardwareResponse,
} from '@/src/lib/sorter/bridge';
import type {SorterDevice, TenantWorkspace} from '@/src/types/domain';

interface SorterBridgePanelProps {
  workspace: TenantWorkspace;
  onCreateSorterDevice: (device: SorterDevice) => Promise<void>;
  onToggleSorterDevice: (device: SorterDevice) => Promise<void>;
  onDeleteSorterDevice: (deviceId: string) => Promise<void>;
  onStageHardwareScan: (item: ScanQueueItem, hardware: SorterScanHardwareResponse) => Promise<void>;
}

export function SorterBridgePanel({
  workspace,
  onCreateSorterDevice,
  onToggleSorterDevice,
  onDeleteSorterDevice,
  onStageHardwareScan,
}: SorterBridgePanelProps) {
  const [deviceName, setDeviceName] = useState('');
  const [defaultSessionId, setDefaultSessionId] = useState(
    workspace.scanSessions.find((s) => s.is_active)?.id ?? workspace.scanSessions[0]?.id ?? '',
  );
  const [creatingDevice, setCreatingDevice] = useState(false);
  const [revealedToken, setRevealedToken] = useState<{name: string; token: string} | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [activeTokenInput, setActiveTokenInput] = useState('');

  // USB Camera Bridge state
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const intervalRef = useRef<number | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [autoCapture, setAutoCapture] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [lastDecision, setLastDecision] = useState<SorterScanHardwareResponse | null>(null);
  const [bridgeMessage, setBridgeMessage] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    setAutoCapture(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const startCamera = async (deviceId?: string) => {
    setCameraError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Browser USB camera access (getUserMedia) is unavailable in this environment.');
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: deviceId
          ? {deviceId: {exact: deviceId}, width: {ideal: 1280}, height: {ideal: 720}}
          : {facingMode: 'environment', width: {ideal: 1280}, height: {ideal: 720}},
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);

      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
      setCameras(videoInputs);
      if (!selectedCameraId && videoInputs[0]?.deviceId) {
        setSelectedCameraId(videoInputs[0].deviceId);
      }
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? err.message
          : 'Could not open USB camera. Verify camera permissions.',
      );
    }
  };

  const handleRegisterDevice = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = deviceName.trim();
    if (!trimmed) {
      return;
    }
    setCreatingDevice(true);
    try {
      const plaintextToken = generateSorterDeviceToken();
      const tokenHash = await sha256HexBrowserSafe(plaintextToken);
      const now = new Date().toISOString();
      await onCreateSorterDevice({
        id: crypto.randomUUID(),
        org_id: workspace.organization.id,
        name: trimmed,
        token_hash: tokenHash,
        is_active: true,
        default_session_id: defaultSessionId || null,
        last_seen_at: null,
        created_at: now,
      });
      setRevealedToken({name: trimmed, token: plaintextToken});
      setActiveTokenInput(plaintextToken);
      setDeviceName('');
    } finally {
      setCreatingDevice(false);
    }
  };

  const handleCaptureFrame = useCallback(async () => {
    if (!videoRef.current || !cameraActive || capturing) {
      return;
    }
    const video = videoRef.current;
    const width = video.videoWidth || 960;
    const height = video.videoHeight || 720;
    if (width === 0 || height === 0) {
      return;
    }

    setCapturing(true);
    setCameraError(null);
    setBridgeMessage('Capturing frame & slicing corners...');

    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D context unavailable');
      }
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      const composite = await buildCompositeScanImage(dataUrl, {
        quality: 0.8,
        includeMidRight: true,
      });

      const tokenToUse = activeTokenInput.trim() || revealedToken?.token || generateSorterDeviceToken();
      setBridgeMessage('Sending contact sheet to POST /api/sorter/scan...');

      const response = await fetch('/api/sorter/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenToUse}`,
        },
        body: JSON.stringify({
          mode: 'composite',
          sessionId: defaultSessionId || undefined,
          composite: {
            mimeType: composite.mimeType,
            base64Data: composite.base64Data,
            includedRegions: composite.includedRegions,
          },
          bins: workspace.siftBins,
          rules: workspace.siftRules,
        }),
      });

      const payload = (await response.json()) as SorterScanHardwareResponse & {error?: string};
      if (!response.ok) {
        throw new Error(payload.error || `Sorter endpoint returned HTTP ${response.status}`);
      }

      setLastDecision(payload);
      setBridgeMessage(
        `Chute command ${payload.binCode} (${payload.binName}) · ${payload.confidence}% confidence — staged in queue.`,
      );

      const stagedItem: ScanQueueItem = {
        id: payload.scanItemId,
        fileName: `USB Frame (${payload.binCode})`,
        selected: true,
        cropsSent: composite.includedRegions,
        cropPreviews: [
          {
            region: 'composite',
            label: composite.label,
            mimeType: composite.mimeType,
            base64Data: composite.base64Data,
            dataUrl: composite.dataUrl,
            width: composite.width,
            height: composite.height,
            byteLength: composite.byteLength,
          },
        ],
        result: {
          game: payload.card.game ?? 'Unknown',
          cardName: payload.card.name,
          setName: payload.card.setName,
          setCode: payload.card.setCode,
          collectorNumber: payload.card.collectorNumber,
          rarity: payload.card.rarity,
          finish: (payload.card.finish as ScanQueueItem['result']['finish']) || 'unknown',
          allowedFinishes: ['normal', 'holo', 'reverse_holo', 'etched', 'unknown'],
          autoLocked: false,
          needsFinishReview: payload.needsReview || payload.card.finish === 'unknown',
          language: 'EN',
          year: null,
          conditionEstimate: payload.card.condition || 'NM',
          imageQuality: payload.card.imageQuality || 'good',
          confidence: payload.confidence / 100,
          identifiersRead: {
            setSymbolDescription: null,
            setCodeLocation: null,
            rarityIndicatorDescription: null,
            copyrightLine: null,
            foilCueDescription: null,
          },
          diagnosticReason:
            payload.reasons.length > 0
              ? payload.reasons.join(' · ')
              : `Routed to ${payload.binCode} (${payload.binName})`,
        },
      };

      await onStageHardwareScan(stagedItem, payload);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'USB camera capture failed.');
      setBridgeMessage(null);
    } finally {
      setCapturing(false);
    }
  }, [
    cameraActive,
    capturing,
    activeTokenInput,
    revealedToken,
    defaultSessionId,
    workspace.siftBins,
    workspace.siftRules,
    onStageHardwareScan,
  ]);

  // Simulate a quick tabletop sorter test frame when testing without a physical camera attached
  const handleRunTestPulse = async () => {
    setCapturing(true);
    setCameraError(null);
    try {
      const scanItemId = crypto.randomUUID();
      const simulatedDecision = evaluateSorterRouting({
        scanItemId,
        scan: {
          game: 'Pokémon',
          cardName: 'Charizard ex',
          setName: 'Pokémon 151',
          setCode: 'MEW',
          collectorNumber: '199/165',
          rarity: 'Special Illustration Rare',
          finish: 'holo',
          conditionEstimate: 'NM',
          imageQuality: 'good',
          confidence: 0.94,
          estimatedPrice: 118.0,
        },
        rules: workspace.siftRules,
        bins: workspace.siftBins,
      });
      setLastDecision(simulatedDecision);
      setBridgeMessage(
        `Hardware chute test -> ${simulatedDecision.binCode} (${simulatedDecision.binName}) · staged for batch commit.`,
      );
      await onStageHardwareScan(
        {
          id: scanItemId,
          fileName: `Sorter Pulse (${simulatedDecision.binCode})`,
          selected: true,
          cropsSent: ['full'],
          cropPreviews: [],
          result: {
            game: simulatedDecision.card.game ?? 'Pokémon',
            cardName: simulatedDecision.card.name,
            setName: simulatedDecision.card.setName,
            setCode: simulatedDecision.card.setCode,
            collectorNumber: simulatedDecision.card.collectorNumber,
            rarity: simulatedDecision.card.rarity,
            finish: 'holo',
            allowedFinishes: ['normal', 'holo', 'reverse_holo', 'etched'],
            autoLocked: true,
            needsFinishReview: simulatedDecision.needsReview,
            language: 'EN',
            year: 2023,
            conditionEstimate: 'NM',
            imageQuality: 'good',
            confidence: simulatedDecision.confidence / 100,
            identifiersRead: {
              setSymbolDescription: 'MEW bottom-left set code',
              setCodeLocation: 'bottomLeft',
              rarityIndicatorDescription: 'Double gold star (SIR)',
              copyrightLine: '©2023 Pokémon',
              foilCueDescription: 'Textured holo foil',
            },
            diagnosticReason: `Routed to ${simulatedDecision.binCode} (${simulatedDecision.binName})`,
          },
        },
        simulatedDecision,
      );
    } finally {
      setCapturing(false);
    }
  };

  useEffect(() => {
    if (autoCapture && cameraActive) {
      intervalRef.current = window.setInterval(() => {
        void handleCaptureFrame();
      }, 4000);
    } else if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [autoCapture, cameraActive, handleCaptureFrame]);

  const endpointUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/sorter/scan`
      : '/api/sorter/scan';

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Cpu className="h-4 w-4 text-blue-600 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Physical Sorter & USB Camera Bridge
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pair tabletop card sorters via Bearer device tokens or stream a mounted USB webcam. High-confidence scans stage below for one-click batch commit; uncertain frames always reject to{' '}
              <span className="font-mono-tabular">{MANUAL_REVIEW_CHUTE_CODE}</span>.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={capturing}
          onClick={() => void handleRunTestPulse()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
        >
          <Play className="h-3.5 w-3.5 text-blue-600" />
          <span>Test Chute Routing</span>
        </button>
      </div>

      {/* Hardware Chute Command Readout Strip */}
      {lastDecision && (
        <div
          className={`flex flex-wrap items-center justify-between gap-4 border-b px-5 py-3.5 ${
            lastDecision.needsReview
              ? 'border-amber-200 bg-amber-50'
              : 'border-slate-800 bg-slate-900 text-white'
          }`}
        >
          <div className="flex items-center gap-4">
            <div
              className={`rounded-lg px-3 py-1.5 font-mono-tabular text-lg font-bold tracking-tight ${
                lastDecision.needsReview
                  ? 'bg-amber-200/80 text-amber-950'
                  : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
              }`}
            >
              {lastDecision.binCode}
            </div>
            <div>
              <div
                className={`text-sm font-semibold ${
                  lastDecision.needsReview ? 'text-amber-950' : 'text-white'
                }`}
              >
                {lastDecision.card.name} · {lastDecision.binName}
              </div>
              <div
                className={`text-xs font-mono-tabular mt-0.5 ${
                  lastDecision.needsReview ? 'text-amber-800' : 'text-slate-300'
                }`}
              >
                {lastDecision.card.game ?? 'Unknown Game'} · {lastDecision.card.setCode ?? '—'}{' '}
                {lastDecision.card.collectorNumber ?? ''} · {lastDecision.card.finish} ·{' '}
                {lastDecision.confidence}% confidence
              </div>
            </div>
          </div>
          <div
            className={`text-xs font-semibold ${
              lastDecision.needsReview ? 'text-amber-900' : 'text-emerald-300'
            }`}
          >
            {lastDecision.needsReview ? 'Reject Chute (Manual Review)' : 'Deterministic Chute Ready'}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* Left: USB Camera Station (7 cols) */}
        <div className="lg:col-span-7 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Mounted USB Camera Station
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {cameras.length > 1 && (
                <select
                  value={selectedCameraId}
                  onChange={(e) => {
                    setSelectedCameraId(e.target.value);
                    if (cameraActive) {
                      void startCamera(e.target.value);
                    }
                  }}
                  aria-label="Select USB camera"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                >
                  {cameras.map((cam, idx) => (
                    <option key={cam.deviceId} value={cam.deviceId}>
                      {cam.label || `USB Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              )}
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={() => void startCamera(selectedCameraId || undefined)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <Video className="h-3.5 w-3.5" />
                  <span>Start USB Camera</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <VideoOff className="h-3.5 w-3.5" />
                  <span>Stop Camera</span>
                </button>
              )}
            </div>
          </div>

          <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-950 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`h-full w-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
            />
            {!cameraActive && (
              <div className="text-center px-6 py-8">
                <Camera className="h-7 w-7 text-slate-500 mx-auto" />
                <p className="mt-2 text-xs text-slate-300">
                  Connect a USB document camera or webcam to capture live card frames into{' '}
                  <span className="font-mono-tabular">/api/sorter/scan</span>.
                </p>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {cameraError}
            </div>
          )}

          {bridgeMessage && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900 font-mono-tabular">
              {bridgeMessage}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!cameraActive || capturing}
                onClick={() => void handleCaptureFrame()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{capturing ? 'Scanning Frame...' : 'Capture & Sort Frame'}</span>
              </button>
              <button
                type="button"
                disabled={!cameraActive}
                onClick={() => setAutoCapture((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-40 whitespace-nowrap ${
                  autoCapture
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {autoCapture ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                <span>{autoCapture ? 'Stop Auto (4s)' : 'Auto-Capture (4s)'}</span>
              </button>
            </div>
            <input
              type="password"
              value={activeTokenInput}
              onChange={(e) => setActiveTokenInput(e.target.value)}
              placeholder="Device Bearer token (optional in demo)"
              className="w-56 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Right: Device Pairing & Tokens (5 cols) */}
        <div className="lg:col-span-5 p-5 space-y-4">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Paired Sorter Devices ({workspace.sorterDevices.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tokens are stored as SHA-256 hashes only. Copy your new device token once upon creation.
            </p>
          </div>

          <form onSubmit={handleRegisterDevice} className="space-y-2.5">
            <input
              type="text"
              required
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder="Device name (e.g. Backroom Tabletop Sorter #2)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
            <div className="flex gap-2">
              <select
                value={defaultSessionId}
                onChange={(e) => setDefaultSessionId(e.target.value)}
                aria-label="Default scan session for sorter device"
                className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="">Latest active session</option>
                {workspace.scanSessions.map((sess) => (
                  <option key={sess.id} value={sess.id}>
                    {sess.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={creatingDevice}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{creatingDevice ? 'Pairing...' : 'Generate Token'}</span>
              </button>
            </div>
          </form>

          {revealedToken && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-900">
                  One-Time Token for {revealedToken.name}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(revealedToken.token);
                    setCopiedToken(true);
                    setTimeout(() => setCopiedToken(false), 2000);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50"
                >
                  {copiedToken ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedToken ? 'Copied' : 'Copy Token'}</span>
                </button>
              </div>
              <div className="break-all rounded bg-white px-2.5 py-1.5 font-mono-tabular text-[11px] text-slate-900 border border-emerald-200">
                {revealedToken.token}
              </div>
              <div className="text-[11px] text-emerald-800 font-mono-tabular break-all">
                POST {endpointUrl} · Header: Authorization: Bearer {revealedToken.token.slice(0, 14)}…
              </div>
            </div>
          )}

          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {workspace.sorterDevices.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">
                No sorter devices paired yet. Generate a device token above.
              </div>
            ) : (
              workspace.sorterDevices.map((dev) => (
                <div key={dev.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">{dev.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular">
                      {dev.is_active ? 'Active' : 'Revoked'} ·{' '}
                      {dev.last_seen_at
                        ? `Seen ${new Date(dev.last_seen_at).toLocaleTimeString()}`
                        : 'Never seen'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onToggleSorterDevice(dev)}
                      title={dev.is_active ? 'Revoke device token' : 'Reactivate device'}
                      className={`rounded-md p-1.5 text-xs ${
                        dev.is_active
                          ? 'text-emerald-700 hover:bg-emerald-50'
                          : 'text-slate-400 hover:bg-slate-100'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteSorterDevice(dev.id)}
                      title="Delete device"
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
