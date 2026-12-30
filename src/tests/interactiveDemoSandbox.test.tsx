// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi, afterEach} from 'vitest';
import {LandingPage} from '@/src/components/landing/LandingPage';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  isDemoPersistenceActive,
  loadTenantWorkspace,
  setDemoSandboxOverride,
} from '@/src/lib/workspaceDb';

describe('Interactive Demo Sandbox', () => {
  afterEach(() => {
    setDemoSandboxOverride(false);
    document.body.innerHTML = '';
  });

  it('calls onEnterDemo from LandingPage even when runtimeMode is supabase', async () => {
    const onEnterDemo = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <LandingPage
          runtimeMode="supabase"
          onGetStarted={vi.fn()}
          onSignIn={vi.fn()}
          onEnterDemo={onEnterDemo}
        />,
      );
    });

    const buttons = Array.from(container.querySelectorAll('button'));
    const demoBtn = buttons.find((b) => /explore interactive demo/i.test(b.textContent ?? ''));
    expect(demoBtn).toBeTruthy();

    await act(async () => {
      demoBtn!.click();
    });

    expect(onEnterDemo).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  it('seeds demo workspace with real card image URLs and sample repricing rules', () => {
    const demo = createDemoWorkspace();
    const withImages = demo.inventoryItems.filter((item) => Boolean(item.image_url));

    expect(demo.inventoryItems.length).toBeGreaterThanOrEqual(10);
    expect(withImages.length).toBeGreaterThanOrEqual(9);
    expect(demo.repricingRules.length).toBeGreaterThanOrEqual(4);
    expect(demo.orders.length).toBeGreaterThan(0);
    expect(demo.scanSessions.length).toBeGreaterThan(0);
  });

  it('activates local demo persistence when setDemoSandboxOverride(true) is set', async () => {
    setDemoSandboxOverride(true);
    expect(isDemoPersistenceActive()).toBe(true);

    const ws = await loadTenantWorkspace('11111111-1111-4111-8111-111111111111');
    expect(ws.organization.name).toBe('Cobalt Crown Cards');
    expect(ws.inventoryItems.some((item) => Boolean(item.image_url))).toBe(true);
  });
});
