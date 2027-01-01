import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';

const scanWorkspaceSource = readFileSync(
  resolve(process.cwd(), 'src/components/views/ScanAndWorkspaceViews.tsx'),
  'utf8',
);
const scanningSource = readFileSync(
  resolve(process.cwd(), 'src/components/views/ScanningView.tsx'),
  'utf8',
);

describe('Phase 3 remaining mobile row contracts', () => {
  it('renders stacked mobile FX rows and keeps the desktop table at md+', () => {
    expect(scanWorkspaceSource).toContain('className="space-y-2 md:hidden"');
    expect(scanWorkspaceSource).toContain('USD → CAD');
    expect(scanWorkspaceSource).toContain('USD → EUR');
    expect(scanWorkspaceSource).toContain('hidden md:block rounded-lg border border-slate-200 overflow-hidden');
    expect(scanWorkspaceSource).toContain('inputMode="decimal"');
  });

  it('renders a custom compact mobile queue row for Scanning', () => {
    expect(scanningSource).toContain('renderMobileCard={(row) => renderMobileQueueCard(row)}');
    expect(scanningSource).toContain('renderMobileQueueCard');
  });
});
