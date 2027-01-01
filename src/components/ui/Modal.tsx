import {useEffect, useId, useRef} from 'react';
import type {ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';

export interface ModalProps {
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  headerContent?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
  maxWidth?: string;
  bodyClassName?: string;
  headerClassName?: string;
  footerClassName?: string;
  className?: string;
  showCloseButton?: boolean;
  closeButtonLabel?: string;
  closeOnBackdrop?: boolean;
  mobileSheet?: boolean;
  footerAlign?: 'right' | 'between' | 'start';
}

const modalStack: string[] = [];
let originalBodyOverflow: string | null = null;

function focusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
}

export function Modal({
  onClose,
  title,
  subtitle,
  headerContent,
  footer,
  children,
  ariaLabel,
  maxWidth = 'max-w-4xl',
  bodyClassName,
  headerClassName,
  footerClassName,
  className,
  showCloseButton = true,
  closeButtonLabel = 'Close modal',
  closeOnBackdrop = true,
  mobileSheet = false,
  footerAlign = 'right',
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const instanceId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (typeof document !== 'undefined') {
      if (modalStack.length === 0) {
        originalBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
      modalStack.push(instanceId);
    }

    const focusFirst = () => {
      if (!dialog) return;
      const focusables = focusableElements(dialog);
      const target = focusables[0] ?? dialog;
      target.focus({preventScroll: true});
    };
    const focusTimer = window.setTimeout(focusFirst, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== instanceId) return;

      if (event.key === 'Escape') {
        const target = event.target;
        const active = document.activeElement;
        const insideToast = (node: EventTarget | null) =>
          node instanceof Element && Boolean(node.closest('[data-toast-root="true"]'));
        if (insideToast(target) || insideToast(active)) {
          return;
        }
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !dialog) return;

      const focusables = focusableElements(dialog);
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus({preventScroll: true});
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus({preventScroll: true});
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus({preventScroll: true});
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);

      const index = modalStack.lastIndexOf(instanceId);
      if (index >= 0) {
        modalStack.splice(index, 1);
      }

      if (modalStack.length === 0 && typeof document !== 'undefined') {
        document.body.style.overflow = originalBodyOverflow ?? '';
        originalBodyOverflow = null;
      }

      if (trigger && trigger.isConnected) {
        trigger.focus({preventScroll: true});
      }
    };
  }, [instanceId]);

  const footerAlignClass =
    footerAlign === 'between'
      ? 'justify-between'
      : footerAlign === 'start'
        ? 'justify-start'
        : 'justify-end';

  const content = (
    <div
      className={`fixed inset-0 z-50 flex justify-center bg-slate-900/45 backdrop-blur-[1px] overscroll-contain-strict ${
        mobileSheet ? 'items-end sm:items-center sm:p-4' : 'items-center p-4'
      }`}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
        tabIndex={-1}
        className={`flex max-h-[100dvh] w-full flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl outline-none animate-modal-in sm:max-h-[calc(100dvh-2rem)] ${maxWidth} ${
          mobileSheet ? 'rounded-t-2xl sm:rounded-2xl' : 'rounded-2xl'
        }${className ? ` ${className}` : ''}`}
      >
        <div
          className={`shrink-0 border-b border-slate-200 bg-white px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4 sm:px-6${
            headerClassName ? ` ${headerClassName}` : ''
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              {headerContent ?? (
                <>
                  <h2 className="text-base font-semibold text-slate-900">{title}</h2>
                  {subtitle && (
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                      {subtitle}
                    </p>
                  )}
                </>
              )}
            </div>
            {showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label={closeButtonLabel}
                className="-mr-2 -mt-1 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px] sm:min-w-[36px]"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>

        <div
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain-strict ${
            bodyClassName ?? 'p-4 sm:p-6'
          }`}
        >
          {children}
        </div>

        {footer && (
          <div
            data-modal-footer="true"
            className={`shrink-0 border-t border-slate-200 bg-white px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6${
              footerClassName ? ` ${footerClassName}` : ''
            }`}
          >
            <div className={`flex flex-wrap items-center gap-2 ${footerAlignClass}`}>
              {footer}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
