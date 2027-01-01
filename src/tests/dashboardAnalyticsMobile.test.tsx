import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';

const dashboardSource = readFileSync(
  resolve(process.cwd(), 'src/components/views/DashboardView.tsx'),
  'utf8',
);
const analyticsSource = readFileSync(
  resolve(process.cwd(), 'src/components/views/AnalyticsView.tsx'),
  'utf8',
);

describe('Dashboard and Analytics mobile layout contracts', () => {
  it('uses a 3-column KPI grid at xl and 6 columns only at 2xl', () => {
    expect(analyticsSource).toContain('xl:grid-cols-3 2xl:grid-cols-6');
  });

  it('renders compact Dashboard mobile recent-inventory rows and keyboard-accessible desktop rows', () => {
    expect(dashboardSource).toContain('divide-y divide-slate-200 md:hidden');
    expect(dashboardSource).toContain('role="link"');
    expect(dashboardSource).toContain("if (e.key === 'Enter' || e.key === ' ')");
    expect(dashboardSource).toContain('hidden overflow-x-auto md:block');
  });

  it('renders mobile Analytics timeframe chips and responsive mobile rows for raw tables', () => {
    expect(analyticsSource).toContain('Analytics timeframe mobile');
    expect(analyticsSource).toContain('snap-x snap-mandatory sm:hidden');
    expect(analyticsSource).toContain('renderMobileRow');
    expect(analyticsSource).toContain('sticky left-0');
    expect(analyticsSource).toContain('totalPages > 1');
  });
});
