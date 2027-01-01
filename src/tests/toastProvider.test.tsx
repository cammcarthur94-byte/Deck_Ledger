// @vitest-environment jsdom
import {act} from 'react';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {TopBar} from '@/src/components/TopBar';
import {Modal} from '@/src/components/ui/Modal';
import {ToastProvider, useToast} from '@/src/components/ui/ToastProvider';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function setViewport(isDesktop: boolean) {
  Object.defineProperty(window, 'innerWidth', {configurable: true, value: isDesktop ? 1280 : 375});
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('768px') ? isDesktop : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
}

function mount(ui: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(ui);
  });
}

function unmount() {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
}

function setupToastHarness(extra?: React.ReactNode) {
  let api: ReturnType<typeof useToast> | null = null;
  function Harness() {
    api = useToast();
    return <div data-testid="toast-harness" />;
  }
  mount(
    <ToastProvider>
      <Harness />
      {extra}
    </ToastProvider>,
  );
  return {
    get api() {
      if (!api) throw new Error('Toast API not mounted');
      return api;
    },
  };
}

function getToasts(tone?: string): HTMLElement[] {
  const selector = tone
    ? `[data-toast-tone="${tone}"]`
    : '[data-toast-tone]';
  return Array.from(document.querySelectorAll<HTMLElement>(selector));
}

describe('ToastProvider unified notifications', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setViewport(true);
  });

  afterEach(() => {
    unmount();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    try {
      window.localStorage.clear();
    } catch {
      // Ignore storage errors.
    }
  });

  it('caps the desktop stack at 3, shows +N more, and keeps unresolved errors visible', () => {
    const harness = setupToastHarness();
    act(() => {
      harness.api.pushToast({tone: 'error', title: 'Sync failed'});
      for (let i = 1; i <= 5; i += 1) {
        harness.api.pushToast({tone: 'success', title: `Saved item ${i}`});
      }
    });
    expect(getToasts()).toHaveLength(3);
    expect(getToasts('error').some((el) => el.textContent?.includes('Sync failed'))).toBe(true);
    expect(document.body.textContent).toContain('+3 more');
    expect(document.body.textContent).toContain('Dismiss all');
  });

  it('caps the mobile stack at 2 and expands queued toasts from +N more', () => {
    setViewport(false);
    const harness = setupToastHarness();
    act(() => {
      for (let i = 1; i <= 4; i += 1) {
        harness.api.pushToast({tone: 'info', title: `Queued notice ${i}`});
      }
    });
    expect(getToasts()).toHaveLength(2);
    expect(document.body.textContent).toContain('+2 more');
    const moreButton = Array.from(document.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('+2 more'),
    );
    expect(moreButton).toBeTruthy();
    act(() => {
      moreButton?.click();
    });
    expect(getToasts()).toHaveLength(4);
    expect(document.body.textContent).toContain('Show fewer');
  });

  it('deduplicates identical toasts within 5 seconds with a count badge and resets the timer', () => {
    const harness = setupToastHarness();
    act(() => {
      harness.api.pushToast({tone: 'success', title: 'Saved listing'});
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => {
      harness.api.pushToast({tone: 'success', title: 'Saved listing'});
    });
    expect(getToasts()).toHaveLength(1);
    expect(getToasts()[0].textContent).toContain('×2');
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(getToasts()).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(getToasts()).toHaveLength(0);
  });

  it('pauses on hover and resumes remaining time', () => {
    const harness = setupToastHarness();
    act(() => {
      harness.api.pushToast({tone: 'success', title: 'Hover paused toast'});
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const toast = getToasts()[0];
    act(() => {
      toast.dispatchEvent(new MouseEvent('mouseover', {bubbles: true}));
      vi.advanceTimersByTime(5000);
    });
    expect(getToasts()).toHaveLength(1);
    act(() => {
      toast.dispatchEvent(new MouseEvent('mouseout', {bubbles: true, relatedTarget: document.body}));
      vi.advanceTimersByTime(1900);
    });
    expect(getToasts()).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(getToasts()).toHaveLength(0);
  });

  it('pauses on keyboard focus and resumes remaining time', () => {
    const harness = setupToastHarness();
    act(() => {
      harness.api.pushToast({tone: 'success', title: 'Focus paused toast'});
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const toast = getToasts()[0];
    const focusable = toast.querySelector('button') as HTMLButtonElement;
    act(() => {
      focusable.focus();
      vi.advanceTimersByTime(5000);
    });
    expect(getToasts()).toHaveLength(1);
    act(() => {
      focusable.blur();
      vi.advanceTimersByTime(1900);
    });
    expect(getToasts()).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(getToasts()).toHaveLength(0);
  });

  it('pauses while the document is hidden and resumes remaining time', () => {
    const harness = setupToastHarness();
    act(() => {
      harness.api.pushToast({tone: 'success', title: 'Hidden paused toast'});
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => {
      Object.defineProperty(document, 'hidden', {configurable: true, value: true});
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(5000);
    });
    expect(getToasts()).toHaveLength(1);
    act(() => {
      Object.defineProperty(document, 'hidden', {configurable: true, value: false});
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(1900);
    });
    expect(getToasts()).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(getToasts()).toHaveLength(0);
  });

  it('clears active timers on provider unmount', () => {
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    const harness = setupToastHarness();
    act(() => {
      harness.api.pushToast({tone: 'success', title: 'Timer cleanup'});
    });
    expect(clearSpy.mock.calls.length).toBeGreaterThanOrEqual(0);
    act(() => {
      root?.unmount();
    });
    expect(clearSpy).toHaveBeenCalled();
    root = null;
    container?.remove();
    container = null;
  });

  it('separates polite and assertive ARIA live regions', () => {
    const harness = setupToastHarness();
    act(() => {
      harness.api.pushToast({tone: 'success', title: 'Saved'});
      harness.api.pushToast({tone: 'error', title: 'Failed', description: 'Try again.'});
    });
    const polite = document.querySelector('[data-toast-root="true"][aria-live="polite"]');
    const assertive = document.querySelector('[data-toast-root="true"][aria-live="assertive"]');
    expect(polite).toBeTruthy();
    expect(assertive).toBeTruthy();
    expect(polite?.querySelector('[role="alert"]')).toBeNull();
    expect(polite?.querySelector('[role="status"]')?.textContent).toContain('Saved');
    expect(assertive?.querySelector('[role="alert"]')?.textContent).toContain('Failed');
  });

  it('dismisses a focused toast with Escape without closing an open Modal', () => {
    const onClose = vi.fn();
    const harness = setupToastHarness(
      <Modal onClose={onClose} title="Open modal">
        <button type="button">Inside</button>
      </Modal>,
    );
    act(() => {
      vi.advanceTimersByTime(10);
      harness.api.pushToast({tone: 'error', title: 'Toast error'});
    });
    const dismissButton = getToasts()[0].querySelector(
      'button[aria-label="Dismiss notification"]',
    ) as HTMLButtonElement;
    act(() => {
      dismissButton.focus();
      dismissButton.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}),
      );
    });
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(getToasts()).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows merchant-safe error details behind a Details toggle and pauses while open', () => {
    const harness = setupToastHarness();
    act(() => {
      harness.api.pushToast({
        tone: 'error',
        title: 'Save failed',
        description: 'Could not reach the server. Please try again.',
        details: 'HTTP 500: Unexpected token < in JSON',
      });
    });
    const detailsButton = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Details',
    );
    expect(detailsButton).toBeTruthy();
    act(() => {
      detailsButton?.click();
      vi.advanceTimersByTime(15000);
    });
    expect(getToasts()).toHaveLength(1);
    expect(document.body.textContent).toContain('HTTP 500');
  });
});

describe('TopBar notifications popover', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setViewport(true);
  });

  afterEach(() => {
    unmount();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('opens an accessible preview, shows up to 3 alerts, and closes with Escape', () => {
    const openActionCenter = vi.fn();
    const alertClick = vi.fn();
    mount(
      <TopBar
        activeView="dashboard"
        runtimeMode="demo"
        userEmail="demo@example.com"
        actionCount={4}
        urgentAlerts={[
          {id: '1', label: 'Shopify sync failed', detail: 'update_listing', onClick: alertClick},
          {id: '2', label: 'eBay needs reconnection', onClick: alertClick},
          {id: '3', label: '2 orders need shipping', onClick: alertClick},
          {id: '4', label: '5 price alerts', onClick: alertClick},
        ]}
        onOpenAddInventory={vi.fn()}
        onOpenActionCenter={openActionCenter}
        onOpenAccountModal={vi.fn()}
      />,
    );
    const bell = document.querySelector('button[aria-label^="Notifications"]') as HTMLButtonElement;
    expect(bell.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      bell.click();
      vi.advanceTimersByTime(10);
    });
    expect(bell.getAttribute('aria-expanded')).toBe('true');
    const dialog = document.querySelector('[role="dialog"][aria-label="Notifications and urgent alerts"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('Needs Attention');
    expect(dialog?.textContent).toContain('Shopify sync failed');
    expect(dialog?.textContent).toContain('2 orders need shipping');
    expect(dialog?.textContent).not.toContain('5 price alerts');

    const footerButton = Array.from(dialog?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('Open Action Center'),
    );
    expect(footerButton).toBeTruthy();
    act(() => {
      footerButton?.click();
    });
    expect(openActionCenter).toHaveBeenCalledTimes(1);

    act(() => {
      bell.click();
      vi.advanceTimersByTime(10);
    });
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}),
      );
      vi.advanceTimersByTime(10);
    });
    expect(document.querySelector('[role="dialog"][aria-label="Notifications and urgent alerts"]')).toBeNull();
    expect(document.activeElement).toBe(bell);
  });
});
