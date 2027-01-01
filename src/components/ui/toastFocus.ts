export const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function getFocusableElements(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true',
  );
}

export function getToastFocusableElements(): HTMLElement[] {
  if (typeof document === 'undefined') return [];
  return Array.from(document.querySelectorAll<HTMLElement>('[data-toast-root="true"]')).flatMap(
    (root) => getFocusableElements(root),
  );
}

export function isInsideToast(node: EventTarget | null): boolean {
  return node instanceof Element && Boolean(node.closest('[data-toast-root="true"]'));
}

export function handleToastAwareTab(
  event: KeyboardEvent,
  dialog: HTMLElement | null,
  getDialogFocusables?: () => HTMLElement[],
): void {
  if (event.key !== 'Tab' || !dialog || typeof document === 'undefined') return;
  const dialogFocusables = getDialogFocusables
    ? getDialogFocusables()
    : getFocusableElements(dialog);
  const focusables = [...dialogFocusables, ...getToastFocusableElements()];
  if (focusables.length === 0) {
    event.preventDefault();
    dialog.focus({preventScroll: true});
    return;
  }

  const active = document.activeElement;
  const activeInDialog = active instanceof Node && dialog.contains(active);
  const activeInToast = isInsideToast(active);
  const index = active instanceof HTMLElement ? focusables.indexOf(active) : -1;

  if (index === -1) {
    if (!activeInDialog && !activeInToast) {
      event.preventDefault();
      (event.shiftKey ? focusables[focusables.length - 1] : focusables[0]).focus({
        preventScroll: true,
      });
    }
    return;
  }

  const nextIndex = event.shiftKey
    ? (index - 1 + focusables.length) % focusables.length
    : (index + 1) % focusables.length;
  event.preventDefault();
  focusables[nextIndex].focus({preventScroll: true});
}
