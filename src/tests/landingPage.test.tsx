// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {LandingPage} from '@/src/components/landing/LandingPage';
import {PAID_SUBSCRIPTION_PLANS} from '@/src/lib/billing/plans';

describe('LandingPage', () => {
  it('renders all core conversion sections, 14 TCGs, paid-only tiers, and interactive controls', () => {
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
    expect(text).toContain('Scan, price, and list your card inventory in seconds.');
    expect(text).toContain('14 TCGs Supported · 358,000+ Live Catalog Prices');

    for (const game of [
      'Magic: The Gathering',
      'Pokémon',
      'Pokémon Japan',
      'Yu-Gi-Oh!',
      'One Piece',
      'Disney Lorcana',
      'Flesh and Blood',
      'Digimon',
      'Star Wars: Unlimited',
      'Dragon Ball Super',
      'Union Arena',
      'Gundam',
      'Riftbound',
      'Naruto',
    ]) {
      expect(text).toContain(game);
    }

    for (const plan of PAID_SUBSCRIPTION_PLANS) {
      expect(text).toContain(plan.name);
      expect(text).toContain(`$${plan.monthlyPriceUsd}`);
    }
    expect(text).not.toContain('Free Forever');
    expect(text).toContain('Coming Soon');

    // Toggle Annual billing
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
      (b) => b.textContent?.includes('How often are card prices updated?'),
    );
    expect(faqButtons.length).toBe(1);
    expect(faqButtons[0].getAttribute('aria-expanded')).toBe('false');
    act(() => {
      (faqButtons[0] as HTMLButtonElement).click();
    });
    expect(faqButtons[0].getAttribute('aria-expanded')).toBe('true');

    // Demo modal opens and closes on Escape
    const demoBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Watch 60s Demo'),
    );
    act(() => {
      demoBtn!.click();
    });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
