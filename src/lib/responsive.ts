import type {NavViewId} from '@/src/types/domain';

export const TABLET_SIDEBAR_STORAGE_KEY = 'deckledger.tabletSidebarExpanded';

export interface MobileBottomTab {
  id: 'home' | 'scan' | 'inventory' | 'orders' | 'more';
  label: string;
  viewId?: NavViewId;
}

export const MOBILE_BOTTOM_TABS: MobileBottomTab[] = [
  {id: 'home', label: 'Dashboard', viewId: 'dashboard'},
  {id: 'scan', label: 'Scanning', viewId: 'scanning'},
  {id: 'inventory', label: 'Inventory', viewId: 'inventory'},
  {id: 'orders', label: 'Orders', viewId: 'orders'},
  {id: 'more', label: 'More'},
];

/**
 * Parses `/mobile-scan/:sessionId` or `?mobile-scan=<sessionId>` from a location pathname/search pair.
 * Returns null if the URL is not targeting the mobile phone scanner companion screen.
 */
export function parseMobileScanSessionId(pathname: string, search = ''): string | null {
  const pathMatch = pathname.match(/^\/mobile-scan\/([^/?#]+)/i);
  if (pathMatch?.[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim() || null;
    } catch {
      return pathMatch[1].trim() || null;
    }
  }
  if (search) {
    try {
      const params = new URLSearchParams(search);
      const q = params.get('mobile-scan') ?? params.get('scanSession');
      if (q && q.trim()) {
        return q.trim();
      }
    } catch {
      // Ignore malformed query string
    }
  }
  return null;
}

/**
 * Clamps integer quantities for touch steppers (`-` / `+`) with a safe floor (default 1).
 */
export function clampTouchQuantity(current: number, delta: number, min = 1, max = 9999): number {
  const safeCurrent = Number.isFinite(current) ? Math.trunc(current) : min;
  const next = safeCurrent + delta;
  return Math.max(min, Math.min(max, next));
}

/**
 * Steps a decimal currency price safely to two decimal places, never dropping below `min`.
 */
export function stepTouchPrice(current: number, delta: number, min = 0): number {
  const safeCurrent = Number.isFinite(current) ? current : 0;
  const next = Math.round((safeCurrent + delta) * 100) / 100;
  return Math.max(min, next);
}

/**
 * Reads the persisted tablet icon-rail expansion preference (`false` = slim 64px rail by default).
 */
export function readTabletSidebarExpanded(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(TABLET_SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeTabletSidebarExpanded(expanded: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(TABLET_SIDEBAR_STORAGE_KEY, expanded ? 'true' : 'false');
  } catch {
    // Ignore restricted storage errors
  }
}
