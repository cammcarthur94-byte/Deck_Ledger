import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {Modal} from '@/src/components/ui/Modal';

function mount(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  document.body.style.overflow = '';
});

describe('Modal shell accessibility and stacking', () => {
  it('closes only the topmost modal on Escape', () => {
    const onCloseBottom = vi.fn();
    const onCloseTop = vi.fn();
    const bottom = mount(
      <Modal onClose={onCloseBottom} title="Bottom modal">
        Bottom
      </Modal>,
    );
    const top = mount(
      <Modal onClose={onCloseTop} title="Top modal">
        Top
      </Modal>,
    );

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    });

    expect(onCloseTop).toHaveBeenCalledTimes(1);
    expect(onCloseBottom).not.toHaveBeenCalled();

    top.unmount();
    bottom.unmount();
  });

  it('locks body scroll while any modal is open and restores it after the last closes', () => {
    document.body.style.overflow = 'auto';
    const first = mount(
      <Modal onClose={() => {}} title="First">
        First
      </Modal>,
    );
    expect(document.body.style.overflow).toBe('hidden');

    const second = mount(
      <Modal onClose={() => {}} title="Second">
        Second
      </Modal>,
    );
    expect(document.body.style.overflow).toBe('hidden');

    second.unmount();
    expect(document.body.style.overflow).toBe('hidden');

    first.unmount();
    expect(document.body.style.overflow).toBe('auto');
  });

  it('restores focus to the previously focused trigger on close', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Open modal';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const modal = mount(
      <Modal onClose={() => {}} title="Focus test">
        <button type="button">Inside action</button>
      </Modal>,
    );

    modal.unmount();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps the footer safe-area padding class', () => {
    const modal = mount(
      <Modal
        onClose={() => {}}
        title="Footer test"
        footer={<button type="button">Save</button>}
      >
        Body
      </Modal>,
    );

    const footer = document.querySelector('[data-modal-footer="true"]');
    expect(footer).toBeTruthy();
    expect(footer?.className).toContain('pb-[max(1rem,env(safe-area-inset-bottom))]');
    modal.unmount();
  });
});
