// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {
  getDemoTimeSlotStates,
  getInitialDemoDateAndTime,
} from '@/src/components/landing/BookDemoSection';
import {LandingPage} from '@/src/components/landing/LandingPage';
import {PAID_SUBSCRIPTION_PLANS} from '@/src/lib/billing/plans';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

describe('LandingPage', () => {
  it('renders outcome hero, 8 marketplaces, 16+ games, interactive showcase, ROI calculator, comparison table, pricing, and FAQ', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onGetStarted = vi.fn();

    act(() => {
      root.render(
        <LandingPage
          runtimeMode="supabase"
          onSignIn={vi.fn()}
          onGetStarted={onGetStarted}
        />,
      );
    });

    const text = container.textContent ?? '';
    expect(text).toContain('Scan, Price, and List Singles Across Every Channel');
    expect(text).toContain('Without Spreadsheets.');
    expect(text).toContain('Built for TCG & Sports Card Sellers · 16+ Games Supported');

    for (const mp of [
      'Shopify',
      'eBay',
      'TCGplayer',
      'Cardmarket',
      'Mana Pool',
      'Square',
      'Wix',
      'WooCommerce',
    ]) {
      expect(text).toContain(mp);
    }

    for (const game of [
      'Magic: The Gathering',
      'Pokémon',
      'Yu-Gi-Oh!',
      'Disney Lorcana',
      'One Piece',
      'Star Wars: Unlimited',
      'Flesh and Blood',
      'Digimon',
      'Sports Cards',
    ]) {
      expect(text).toContain(game);
    }

    // Interactive 4-Tab Playground
    const playgroundTablist = container.querySelector(
      '[role="tablist"][aria-label="Interactive DeckLedger workflow playground"]',
    );
    expect(playgroundTablist).not.toBeNull();
    const playgroundTabs = Array.from(playgroundTablist!.querySelectorAll('[role="tab"]'));
    expect(playgroundTabs).toHaveLength(4);
    act(() => {
      (playgroundTabs[1] as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('Floor Guardrail Protection');
    act(() => {
      (playgroundTabs[3] as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('Optimize Pick Path');

    // Interactive Product Showcase tabs
    const showcaseTablist = container.querySelector('[aria-label="Workspace feature showcase"]');
    const showcaseTabs = Array.from(showcaseTablist?.querySelectorAll('[role="tab"]') ?? []);
    expect(showcaseTabs).toHaveLength(4);
    act(() => {
      (showcaseTabs[2] as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('Aging Markdowns & Market-Shift Rules With Safety Locks');

    // Click-to-zoom lightbox opens and closes on Escape
    const zoomBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.getAttribute('aria-label')?.startsWith('Zoom '),
    );
    expect(zoomBtn).toBeDefined();
    act(() => {
      zoomBtn!.click();
    });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    // Comparison table
    expect(container.textContent).toContain('What Sets DeckLedger Apart');
    expect(container.textContent).toContain('Single-Channel Tools');

    // Pricing plans + Annual toggle
    for (const plan of PAID_SUBSCRIPTION_PLANS) {
      expect(text).toContain(plan.name);
      expect(text).toContain(`$${plan.monthlyPriceUsd}`);
    }
    const annualBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Annual'),
    );
    expect(annualBtn).toBeDefined();
    act(() => {
      annualBtn!.click();
    });
    expect(container.textContent).toContain('$39');

    // FAQ accordion aria-expanded toggle
    const faqButtons = Array.from(container.querySelectorAll('button[aria-expanded]')).filter(
      (b) => b.textContent?.includes('Can automated repricing ever accidentally tank'),
    );
    expect(faqButtons.length).toBe(1);
    expect(faqButtons[0].getAttribute('aria-expanded')).toBe('false');
    act(() => {
      (faqButtons[0] as HTMLButtonElement).click();
    });
    expect(faqButtons[0].getAttribute('aria-expanded')).toBe('true');

    // Book a Demo section: calendar, time selection, name & email
    expect(container.textContent).toContain('Book a Demo');
    const calendarGrid = container.querySelector('[role="grid"][aria-label="Demo date calendar"]');
    expect(calendarGrid).not.toBeNull();
    const enabledDayBtns = Array.from(calendarGrid!.querySelectorAll('button:not([disabled])'));
    expect(enabledDayBtns.length).toBeGreaterThan(0);
    act(() => {
      (enabledDayBtns[enabledDayBtns.length - 1] as HTMLButtonElement).click();
    });

    const timeBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '2:30 PM',
    );
    expect(timeBtn).toBeDefined();
    act(() => {
      timeBtn!.click();
    });
    expect(timeBtn!.getAttribute('aria-pressed')).toBe('true');

    const nameInput = container.querySelector('#demo-name') as HTMLInputElement;
    const emailInput = container.querySelector('#demo-email') as HTMLInputElement;
    expect(nameInput).not.toBeNull();
    expect(emailInput).not.toBeNull();

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, value);
      el.dispatchEvent(new Event('input', {bubbles: true}));
    };

    act(() => {
      setNativeValue(nameInput, 'Alex Rivera');
      setNativeValue(emailInput, 'alex@cardshop.com');
    });

    const submitBtn = Array.from(container.querySelectorAll('button[type="submit"]')).find((b) =>
      b.textContent?.includes('Confirm Demo Booking'),
    ) as HTMLButtonElement | undefined;
    expect(submitBtn).toBeDefined();
    act(() => {
      submitBtn!.click();
    });
    expect(container.textContent).toContain('Demo Request Confirmed');
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).toContain('2:30 PM');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('BookDemoSection disables past time slots with 60-min buffer on today, keeps future dates enabled, and auto-advances when today has no open slots', () => {
    // 1) Mid-day Wednesday at 10:15 AM -> cutoff is 11:15 AM
    const midDay = new Date(2026, 11, 30, 10, 15, 0, 0); // Wed Dec 30, 2026
    const todaySlots = getDemoTimeSlotStates(midDay, midDay);
    const bySlot = new Map(todaySlots.map((s) => [s.slot, s.disabled]));
    expect(bySlot.get('9:00 AM')).toBe(true);
    expect(bySlot.get('11:00 AM')).toBe(true); // within 60-min buffer (<= 11:15 AM)
    expect(bySlot.get('11:30 AM')).toBe(false);
    expect(bySlot.get('4:30 PM')).toBe(false);

    const initialMidDay = getInitialDemoDateAndTime(midDay);
    expect(initialMidDay.date.getDate()).toBe(30);
    expect(initialMidDay.time).toBe('11:30 AM');

    // 2) Future weekday keeps all slots enabled
    const tomorrow = new Date(2026, 11, 31, 0, 0, 0, 0);
    const tomorrowSlots = getDemoTimeSlotStates(tomorrow, midDay);
    expect(tomorrowSlots.every((s) => !s.disabled)).toBe(true);

    // 3) Late afternoon (4:00 PM -> cutoff 5:00 PM, no slots left today) auto-advances to next weekday
    const lateDay = new Date(2026, 11, 30, 16, 0, 0, 0);
    const lateSlots = getDemoTimeSlotStates(lateDay, lateDay);
    expect(lateSlots.every((s) => s.disabled)).toBe(true);

    const initialLate = getInitialDemoDateAndTime(lateDay);
    expect(initialLate.date.getDate()).toBe(31);
    expect(initialLate.time).toBe('9:00 AM');
  });
});
