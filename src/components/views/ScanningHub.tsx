import type {ReactNode} from 'react';

export type ScanningHubTab = 'queue' | 'sift' | 'history';

interface ScanningHubProps {
  activeTab: ScanningHubTab;
  onTabChange: (tab: ScanningHubTab) => void;
  siftItemCount: number;
  historyCount: number;
  queueContent: ReactNode;
  siftContent: ReactNode;
  historyContent: ReactNode;
}

export function ScanningHub({
  activeTab,
  onTabChange,
  siftItemCount,
  historyCount,
  queueContent,
  siftContent,
  historyContent,
}: ScanningHubProps) {
  const tabs: Array<{id: ScanningHubTab; label: string; count?: number}> = [
    {id: 'queue', label: 'Scan Queue'},
    {id: 'sift', label: 'Scan & Sift', count: siftItemCount},
    {id: 'history', label: 'Scan History', count: historyCount},
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Scanning Station</h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Scan incoming singles, route cards into automated sift bins, and review past scan batches.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Scanning sections"
          className="flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar rounded-full bg-slate-100 p-1 max-w-full"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 motion-safe:transition-all motion-safe:duration-200 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && tab.count > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                      active
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-200/70 text-slate-700'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div key={activeTab} className="animate-page-enter">
        {activeTab === 'queue' && queueContent}
        {activeTab === 'sift' && siftContent}
        {activeTab === 'history' && historyContent}
      </div>
    </div>
  );
}
