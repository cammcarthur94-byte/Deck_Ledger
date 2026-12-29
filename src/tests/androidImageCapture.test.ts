import {createElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {MobilePairPage} from '@/src/components/scanning/MobilePairPage';

function renderMobilePairPage(token = 'tok_android_test') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  root.render(createElement(MobilePairPage, {initialToken: token}));
  return {
    container,
    unmount: () => {
      root.unmount();
      container.remove();
    },
  };
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 2500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

function findButton(container: HTMLElement, pattern: RegExp): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    pattern.test(b.textContent ?? ''),
  );
}

describe('Android Chrome ImageCapture & Multi-Lens Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function setupMocks(options?: {
    takePhotoError?: Error;
    devices?: Array<{deviceId: string; kind: MediaDeviceKind; label: string}>;
  }) {
    const uploads: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('/api/scans/pair')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              session: {
                pairing_token: 'tok_android_test',
                short_code: '123456',
                org_id: 'org-1',
                batch_id: 'batch-1',
                status: 'active',
              },
            }),
          } as unknown as Response;
        }
        if (url === '/api/scans/upload') {
          uploads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              item: {id: 'item-1', title: 'Pikachu', status: 'matched'},
            }),
          } as unknown as Response;
        }
        return {ok: true, status: 200, json: async () => ({})} as unknown as Response;
      }),
    );

    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:mock-preview'),
      revokeObjectURL: vi.fn(),
    });

    const applyConstraints = vi.fn(async () => undefined);
    const mockTrack = {
      label: 'camera2 0, facing back',
      stop: vi.fn(),
      getCapabilities: () => ({focusMode: ['continuous', 'single-shot']}),
      getSettings: () => ({deviceId: 'rear-main', width: 1920, height: 1080, focusMode: 'continuous'}),
      applyConstraints,
    };
    const mockStream = {
      getTracks: () => [mockTrack],
      getVideoTracks: () => [mockTrack],
    };
    const getUserMedia = vi.fn(async (_constraints?: MediaStreamConstraints) => mockStream);
    const enumerateDevices = vi.fn(
      async () =>
        options?.devices ?? [
          {deviceId: 'front-1', kind: 'videoinput', label: 'camera2 1, facing front'},
          {deviceId: 'rear-main', kind: 'videoinput', label: 'camera2 0, facing back'},
          {deviceId: 'rear-wide', kind: 'videoinput', label: 'camera2 2, facing back ultra-wide'},
        ],
    );

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {getUserMedia, enumerateDevices},
    });

    const getPhotoCapabilities = vi.fn(async () => ({
      imageWidth: {min: 640, max: 4000, step: 1},
      imageHeight: {min: 480, max: 3000, step: 1},
    }));
    const takePhoto = vi.fn(async () => {
      if (options?.takePhotoError) {
        throw options.takePhotoError;
      }
      return new Blob(['full-res-photo'], {type: 'image/jpeg'});
    });

    class MockImageCapture {
      getPhotoCapabilities = getPhotoCapabilities;
      takePhoto = takePhoto;
    }
    vi.stubGlobal('ImageCapture', MockImageCapture);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({width: 3000, height: 4000, close: vi.fn()})),
    );

    const drawImage = vi.fn();
    const mockCtx = {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      drawImage,
      getImageData: vi.fn(() => ({
        data: new Uint8ClampedArray(16 * 16 * 4).fill(120),
        width: 16,
        height: 16,
      })),
      putImageData: vi.fn(),
    };
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'canvas') {
        Object.defineProperty(el, 'getContext', {value: () => mockCtx});
        Object.defineProperty(el, 'toBlob', {
          value: (cb: (b: Blob | null) => void, mime = 'image/webp') => {
            cb(new Blob(['encoded-bytes'], {type: mime}));
          },
        });
      }
      if (tagName.toLowerCase() === 'video') {
        Object.defineProperty(el, 'videoWidth', {value: 1080, configurable: true});
        Object.defineProperty(el, 'videoHeight', {value: 1920, configurable: true});
        Object.defineProperty(el, 'clientWidth', {value: 360, configurable: true});
        Object.defineProperty(el, 'clientHeight', {value: 640, configurable: true});
        Object.defineProperty(el, 'play', {value: async () => undefined, configurable: true});
      }
      return el;
    });

    return {uploads, getUserMedia, getPhotoCapabilities, takePhoto, applyConstraints, drawImage};
  }

  it('calls getPhotoCapabilities + takePhoto at max photo resolution and renders 1-line debug pill', async () => {
    const {uploads, getPhotoCapabilities, takePhoto, applyConstraints} = setupMocks();
    const {container, unmount} = renderMobilePairPage();
    try {
      await waitForCondition(() => Boolean(findButton(container, /Capture Card/i)));
      findButton(container, /Capture Card/i)!.click();

      await waitForCondition(() => uploads.length === 1);
      expect(getPhotoCapabilities).toHaveBeenCalledTimes(1);
      expect(takePhoto).toHaveBeenCalledWith({imageWidth: 4000, imageHeight: 3000});
      expect(applyConstraints).toHaveBeenCalled();

      const pill = container.querySelector('[data-testid="capture-debug-pill"]');
      expect(pill?.textContent).toContain('method: takePhoto');
      expect(pill?.textContent).toContain('camera2 0, facing back');
    } finally {
      unmount();
    }
  });

  it('surfaces takePhoto() error in debug banner without falling back to video drawImage', async () => {
    const {uploads, drawImage} = setupMocks({
      takePhotoError: new Error('OperationError: takePhoto failed on device'),
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const {container, unmount} = renderMobilePairPage();
    try {
      await waitForCondition(() => Boolean(findButton(container, /Capture Card/i)));
      findButton(container, /Capture Card/i)!.click();

      await waitForCondition(() =>
        Boolean(container.querySelector('[data-testid="image-capture-error-banner"]')),
      );
      const banner = container.querySelector('[data-testid="image-capture-error-banner"]');
      expect(banner?.textContent).toContain('OperationError: takePhoto failed on device');
      expect(drawImage).not.toHaveBeenCalled();
      expect(uploads).toHaveLength(0);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('enumerates videoinput devices prioritizing rear cameras and switches lens on click', async () => {
    const {getUserMedia} = setupMocks();
    const {container, unmount} = renderMobilePairPage();
    try {
      await waitForCondition(() => Boolean(findButton(container, /^Cam 2$/)));
      const cam1 = findButton(container, /^Cam 1$/)!;
      const cam2 = findButton(container, /^Cam 2$/)!;
      const cam3 = findButton(container, /^Cam 3$/)!;

      expect(cam1.title).toContain('facing back');
      expect(cam2.title).toContain('ultra-wide');
      expect(cam3.title).toContain('facing front');

      cam2.click();
      await waitForCondition(() => getUserMedia.mock.calls.length >= 2);
      const lastCall = getUserMedia.mock.calls[getUserMedia.mock.calls.length - 1][0] as {
        video: MediaTrackConstraints;
      };
      expect(lastCall.video.deviceId).toEqual({exact: 'rear-wide'});
    } finally {
      unmount();
    }
  });
});
