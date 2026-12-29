// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {LandingPage} from '@/src/components/landing/LandingPage';
import {Sidebar} from '@/src/components/Sidebar';
import {FEATURES} from '@/src/config/features';
import {computeTodayActionQueue} from '@/src/lib/dashboard/metrics';
import {createDemoWorkspace} from '@/src/lib/demoData';

describe('FEATURES.buylistEnabled gating', () => {
  it('defaults buylistEnabled to false when VITE_ENABLE_BUYLIST is unset', () => {
    expect(FEATURES.buylistEnabled).toBe(false);
  });

  it('hides Buylist & Trade-In from Sidebar navigation when disabled', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <Sidebar
          activeView="dashboard"
          onSelectView={vi.fn()}
          orgName="Test Shop"
          planTier="pro"
          actionCount={0}
          mobileOpen={false}
          onCloseMobile={vi.fn()}
        />,
      );
    });

    expect(container.textContent).not.toContain('Buylist & Trade-In');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('hides Buylist deep-dive and copy on LandingPage when disabled', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <LandingPage
          runtimeMode="supabase"
          onSignIn={vi.fn()}
          onGetStarted={vi.fn()}
        />,
      );
    });

    expect(container.textContent).not.toContain('Walk-In Buylist & Trade-In Desk');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('omits pending buylist quotes from Dashboard action queue when disabled', () => {
    const workspace = createDemoWorkspace();
    const queue = computeTodayActionQueue(workspace, (n) => `$${n.toFixed(2)}`);
    const buylistItems = queue.filter((item) => item.targetView === 'buylist');
    expect(buylistItems).toHaveLength(0);
  });
});
