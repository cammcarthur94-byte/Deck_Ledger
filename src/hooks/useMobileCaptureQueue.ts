import {useCallback, useEffect, useRef, useState} from 'react';
import type {MobilePairingSessionRecord} from '@/src/lib/scanning/pairing';
import {
  computeRetryDelayMs,
  deletePendingUpload,
  listPendingUploads,
  putPendingUpload,
  type PersistedUploadJob,
} from '@/src/lib/scanning/mobileUploadQueueDb';

const MAX_UPLOAD_CONCURRENCY = 2;

export interface PairUploadJob {
  id: string;
  idempotencyKey: string;
  blob?: Blob;
  base64Data?: string;
  mimeType: 'image/webp' | 'image/jpeg';
  titleBarBlob?: Blob;
  titleBarBase64?: string;
  titleBarMimeType?: 'image/webp' | 'image/jpeg';
  bottomStripBlob?: Blob;
  bottomStripBase64?: string;
  bottomStripMimeType?: 'image/webp' | 'image/jpeg';
  backBlob?: Blob;
  backBase64Data?: string;
  backMimeType?: 'image/webp' | 'image/jpeg';
  backRoiStripBlob?: Blob;
  backRoiStripBase64?: string;
  backRoiStripMimeType?: 'image/webp' | 'image/jpeg';
  previewUrl: string;
  width: number;
  height: number;
  byteLength: number;
  status: 'queued' | 'processing' | 'done' | 'failed';
  retrying?: boolean;
  retryCount?: number;
  nextRetryAt?: number;
  scanItemId?: string;
  title?: string;
  setName?: string;
  cardNumber?: string;
  subtitle?: string;
  marketPrice?: number | null;
  condition?: string;
  itemStatus?: string;
  assignedBinName?: string | null;
  geminiImageMeta?: {
    crops: Array<{region: string; mimeType: string; byteLength: number}>;
  };
  error?: string;
}

export interface EnqueueCaptureInput {
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  titleBarBlob?: Blob;
  titleBarMimeType?: 'image/webp' | 'image/jpeg';
  bottomStripBlob?: Blob;
  bottomStripMimeType?: 'image/webp' | 'image/jpeg';
  backBlob?: Blob;
  backMimeType?: 'image/webp' | 'image/jpeg';
  backRoiStripBlob?: Blob;
  backRoiStripMimeType?: 'image/webp' | 'image/jpeg';
  previewUrl: string;
  width: number;
  height: number;
  byteLength: number;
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

function isTransientUploadError(status: number | null, err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (status === 429 || (status !== null && status >= 500)) return true;
  if (err instanceof TypeError) return true; // fetch network failure
  return false;
}

export function useMobileCaptureQueue(params: {
  session: MobilePairingSessionRecord | null;
  onRecognitionFailure?: () => void;
}) {
  const {session, onRecognitionFailure} = params;
  const [jobs, setJobs] = useState<PairUploadJob[]>([]);
  const jobsRef = useRef<PairUploadJob[]>([]);
  jobsRef.current = jobs;
  const activeWorkersRef = useRef(0);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const retryTimerRef = useRef<number | null>(null);
  const onFailureRef = useRef(onRecognitionFailure);
  onFailureRef.current = onRecognitionFailure;

  const uploadSingleJob = useCallback(
    async (job: PairUploadJob): Promise<void> => {
      if (!session) return;

      const base64Data =
        job.base64Data ?? (job.blob ? await blobToBase64(job.blob) : '');
      if (!base64Data) {
        throw new Error('Missing image data for upload');
      }
      const titleBarBase64 =
        job.titleBarBase64 ??
        (job.titleBarBlob ? await blobToBase64(job.titleBarBlob) : undefined);
      const bottomStripBase64 =
        job.bottomStripBase64 ??
        (job.bottomStripBlob ? await blobToBase64(job.bottomStripBlob) : undefined);
      const backBase64Data =
        job.backBase64Data ??
        (job.backBlob ? await blobToBase64(job.backBlob) : undefined);
      const backRoiStripBase64 =
        job.backRoiStripBase64 ??
        (job.backRoiStripBlob ? await blobToBase64(job.backRoiStripBlob) : undefined);

      let resp: Response;
      try {
        resp = await fetch('/api/scans/upload', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': job.idempotencyKey,
          },
          body: JSON.stringify({
            pairingToken: session.pairing_token,
            idempotencyKey: job.idempotencyKey,
            clientItemId: job.id,
            clientScanId: job.id,
            ...(job.previewUrl.startsWith('data:') ? {previewDataUrl: job.previewUrl} : {}),
            mode: bottomStripBase64 ? 'full_corners' : 'full_only',
            crops: [
              {
                region: 'full',
                mimeType: job.mimeType,
                base64Data,
              },
              ...(titleBarBase64
                ? [
                    {
                      region: 'titleBar',
                      mimeType: job.titleBarMimeType ?? job.mimeType,
                      base64Data: titleBarBase64,
                    },
                  ]
                : []),
              ...(bottomStripBase64
                ? [
                    {
                      region: 'bottomStrip',
                      mimeType: job.bottomStripMimeType ?? job.mimeType,
                      base64Data: bottomStripBase64,
                    },
                  ]
                : []),
            ],
            ...(backBase64Data
              ? {
                  backImage: {
                    mimeType: job.backMimeType ?? job.mimeType,
                    base64Data: backBase64Data,
                  },
                }
              : {}),
            ...(backRoiStripBase64
              ? {
                  backRoiStrip: {
                    mimeType: job.backRoiStripMimeType ?? job.mimeType,
                    base64Data: backRoiStripBase64,
                  },
                }
              : {}),
          }),
        });
      } catch (networkErr) {
        const err = Object.assign(
          networkErr instanceof Error ? networkErr : new Error('Network error'),
          {httpStatus: null as number | null},
        );
        throw err;
      }

      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        assignedBin?: {id: string; name: string} | null;
        geminiImageMeta?: {
          crops: Array<{region: string; mimeType: string; byteLength: number}>;
        };
        item?: {
          id?: string;
          title?: string;
          category?: string;
          set_name?: string;
          card_number?: string;
          estimated_price?: number;
          condition?: string;
          status?: string;
        };
      };

      if (!resp.ok || !json.ok) {
        const err = Object.assign(
          new Error(json.error || `Upload failed (${resp.status})`),
          {httpStatus: resp.status},
        );
        throw err;
      }

      await deletePendingUpload(job.id);

      const item = json.item;
      const isNeedsReview =
        item?.status === 'manual_review' || item?.status === 'failed';
      if (isNeedsReview) {
        onFailureRef.current?.();
      }

      setJobs((prev) =>
        prev.map((j) =>
          j.id === job.id
            ? {
                ...j,
                status: 'done',
                retrying: false,
                error: undefined,
                scanItemId: item?.id ?? j.id,
                title: item?.title || 'Card Scanned',
                setName: item?.set_name || undefined,
                cardNumber: item?.card_number || undefined,
                subtitle: [item?.category, item?.set_name].filter(Boolean).join(' · '),
                marketPrice:
                  typeof item?.estimated_price === 'number'
                    ? item.estimated_price
                    : null,
                condition: item?.condition || 'NM',
                itemStatus: item?.status || 'matched',
                assignedBinName: json.assignedBin?.name ?? null,
                geminiImageMeta: json.geminiImageMeta,
              }
            : j,
        ),
      );
    },
    [session],
  );

  const pumpQueue = useCallback(() => {
    if (!session) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const now = Date.now();
    let soonestRetryAt: number | null = null;

    while (activeWorkersRef.current < MAX_UPLOAD_CONCURRENCY) {
      const next = jobsRef.current.find((j) => {
        if (j.status !== 'queued') return false;
        if (j.nextRetryAt && j.nextRetryAt > now) {
          soonestRetryAt =
            soonestRetryAt === null
              ? j.nextRetryAt
              : Math.min(soonestRetryAt, j.nextRetryAt);
          return false;
        }
        return true;
      });
      if (!next) break;

      activeWorkersRef.current += 1;
      jobsRef.current = jobsRef.current.map((j) =>
        j.id === next.id ? {...j, status: 'processing', error: undefined} : j,
      );
      setJobs((prev) =>
        prev.map((j) =>
          j.id === next.id ? {...j, status: 'processing', error: undefined} : j,
        ),
      );

      void uploadSingleJob(next)
        .catch((err: unknown) => {
          const httpStatus =
            typeof (err as {httpStatus?: number | null})?.httpStatus === 'number'
              ? (err as {httpStatus: number}).httpStatus
              : null;
          const msg = err instanceof Error ? err.message : 'Upload failed';

          if (isTransientUploadError(httpStatus, err)) {
            const nextRetryCount = (next.retryCount ?? 0) + 1;
            const delayMs = computeRetryDelayMs(nextRetryCount);
            const nextRetryAt = Date.now() + delayMs;
            const updatedJob: PairUploadJob = {
              ...next,
              status: 'queued',
              retrying: true,
              retryCount: nextRetryCount,
              nextRetryAt,
              error: msg,
            };
            if (next.blob) {
              void putPendingUpload({
                id: next.id,
                idempotencyKey: next.idempotencyKey,
                sessionId: session.id,
                pairingToken: session.pairing_token,
                createdAt: Date.now(),
                retryCount: nextRetryCount,
                nextRetryAt,
                mimeType: next.mimeType,
                blob: next.blob,
                bottomStripBlob: next.bottomStripBlob,
                bottomStripMimeType: next.bottomStripMimeType,
                backBlob: next.backBlob,
                backMimeType: next.backMimeType,
                backRoiStripBlob: next.backRoiStripBlob,
                backRoiStripMimeType: next.backRoiStripMimeType,
                width: next.width,
                height: next.height,
                byteLength: next.byteLength,
                lastError: msg,
              });
            }
            setJobs((prev) => prev.map((j) => (j.id === next.id ? updatedJob : j)));
          } else {
            onFailureRef.current?.();
            setJobs((prev) =>
              prev.map((j) =>
                j.id === next.id
                  ? {...j, status: 'failed', retrying: false, error: msg}
                  : j,
              ),
            );
          }
        })
        .finally(() => {
          activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
          window.setTimeout(() => pumpQueue(), 0);
        });
    }

    if (soonestRetryAt !== null) {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      const waitMs = Math.max(250, soonestRetryAt - Date.now() + 50);
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        pumpQueue();
      }, waitMs);
    }
  }, [session, uploadSingleJob]);

  // Restore persisted pending uploads from IndexedDB on session mount
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    void listPendingUploads(session.id).then((rows: PersistedUploadJob[]) => {
      if (cancelled || rows.length === 0) return;
      setJobs((prev) => {
        const existingIds = new Set(prev.map((j) => j.id));
        const restored: PairUploadJob[] = rows
          .filter((r) => !existingIds.has(r.id))
          .map((r) => ({
            id: r.id,
            idempotencyKey: r.idempotencyKey,
            blob: r.blob,
            mimeType: r.mimeType,
            bottomStripBlob: r.bottomStripBlob,
            bottomStripMimeType: r.bottomStripMimeType,
            backBlob: r.backBlob,
            backMimeType: r.backMimeType,
            backRoiStripBlob: r.backRoiStripBlob,
            backRoiStripMimeType: r.backRoiStripMimeType,
            previewUrl: URL.createObjectURL(r.blob),
            width: r.width,
            height: r.height,
            byteLength: r.byteLength,
            status: 'queued',
            retrying: r.retryCount > 0,
            retryCount: r.retryCount,
            nextRetryAt: 0,
            error: r.lastError,
          }));
        return restored.length > 0 ? [...restored, ...prev] : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [session]);

  // Listen for browser online/offline events to auto-flush IndexedDB queue
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      setIsOnline(true);
      setJobs((prev) =>
        prev.map((j) =>
          j.status === 'queued' ? {...j, nextRetryAt: 0} : j,
        ),
      );
      window.setTimeout(() => pumpQueue(), 50);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, [pumpQueue]);

  useEffect(() => {
    if (jobs.some((j) => j.status === 'queued')) {
      pumpQueue();
    }
  }, [jobs, pumpQueue]);

  const enqueueCapture = useCallback(
    (input: EnqueueCaptureInput) => {
      const id = crypto.randomUUID();
      const idempotencyKey = crypto.randomUUID();
      const newJob: PairUploadJob = {
        id,
        idempotencyKey,
        blob: input.blob,
        mimeType: input.mimeType,
        titleBarBlob: input.titleBarBlob,
        titleBarMimeType: input.titleBarMimeType,
        bottomStripBlob: input.bottomStripBlob,
        bottomStripMimeType: input.bottomStripMimeType,
        backBlob: input.backBlob,
        backMimeType: input.backMimeType,
        backRoiStripBlob: input.backRoiStripBlob,
        backRoiStripMimeType: input.backRoiStripMimeType,
        previewUrl: input.previewUrl,
        width: input.width,
        height: input.height,
        byteLength: input.byteLength,
        status: 'queued',
        retryCount: 0,
      };
      if (session) {
        void putPendingUpload({
          id,
          idempotencyKey,
          sessionId: session.id,
          pairingToken: session.pairing_token,
          createdAt: Date.now(),
          retryCount: 0,
          nextRetryAt: 0,
          mimeType: input.mimeType,
          blob: input.blob,
          bottomStripBlob: input.bottomStripBlob,
          bottomStripMimeType: input.bottomStripMimeType,
          backBlob: input.backBlob,
          backMimeType: input.backMimeType,
          backRoiStripBlob: input.backRoiStripBlob,
          backRoiStripMimeType: input.backRoiStripMimeType,
          width: input.width,
          height: input.height,
          byteLength: input.byteLength,
        });
      }
      setJobs((prev) => [newJob, ...prev]);
    },
    [session],
  );

  const retryJob = useCallback((jobId: string) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId
          ? {...j, status: 'queued', retrying: false, nextRetryAt: 0, error: undefined}
          : j,
      ),
    );
  }, []);

  const updateJobLocally = useCallback(
    (jobId: string, patch: Partial<PairUploadJob>) => {
      setJobs((prev) =>
        prev.map((j) => (j.id === jobId ? {...j, ...patch} : j)),
      );
    },
    [],
  );

  const removeJobLocally = useCallback((jobId: string) => {
    void deletePendingUpload(jobId);
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
  }, []);

  return {
    jobs,
    isOnline,
    enqueueCapture,
    retryJob,
    updateJobLocally,
    removeJobLocally,
  };
}
