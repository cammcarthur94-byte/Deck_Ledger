import {Boxes, Camera, LayoutDashboard, Menu, ShoppingCart} from 'lucide-react';
import type {ComponentType} from 'react';
import {MOBILE_BOTTOM_TABS, type MobileBottomTab} from '@/src/lib/responsive';
import type {NavViewId} from '@/src/types/domain';

interface MobileBottomNavProps {
  activeView: NavViewId;
  onSelectView: (view: NavViewId) => void;
  onOpenMore: () => void;
}

const TAB_ICONS: Record<MobileBottomTab['id'], ComponentType<{className?: string}>> = {
  home: LayoutDashboard,
  scan: Camera,
  inventory: Boxes,
  orders: ShoppingCart,
  more: Menu,
};

const DIRECT_TAB_VIEWS = new Set<NavViewId>(['dashboard', 'scanning', 'inventory', 'orders']);

export function MobileBottomNav({activeView, onSelectView, onOpenMore}: MobileBottomNavProps) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
    >
      <div className="grid grid-cols-5 items-stretch h-14">
        {MOBILE_BOTTOM_TABS.map((tab) => {
          const Icon = TAB_ICONS[tab.id];
          const isActive =
            tab.id === 'more'
              ? !DIRECT_TAB_VIEWS.has(activeView)
              : activeView === tab.viewId;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (tab.viewId) {
                  onSelectView(tab.viewId);
                } else {
                  onOpenMore();
                }
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 px-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 ${
                isActive ? 'text-emerald-600' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-emerald-600"
                />
              )}
              <Icon className="h-5 w-5 shrink-0" />
              <span className="text-[11px] font-semibold leading-none whitespace-nowrap">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
