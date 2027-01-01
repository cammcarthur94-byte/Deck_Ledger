import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, describe, expect, it} from 'vitest';
import {Input} from '@/src/components/ui/FormControls';

function mount(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('FormControls numeric input', () => {
  it('sets inputMode decimal and mobile-safe sizing for numeric inputs', () => {
    const {container, unmount} = mount(<Input numeric aria-label="Price" />);
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('inputmode')).toBe('decimal');
    expect(input.className).toContain('tabular-nums');
    expect(input.className).toContain('text-base');
    expect(input.className).toContain('sm:text-sm');
    expect(input.className).toContain('min-h-[44px]');
    expect(input.className).toContain('sm:min-h-[36px]');
    unmount();
  });

  it('allows a numeric keyboard override for whole-number quantities', () => {
    const {container, unmount} = mount(
      <Input numeric inputMode="numeric" aria-label="Quantity" />,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('inputmode')).toBe('numeric');
    unmount();
  });

  it('does not add a numeric inputMode to regular text inputs', () => {
    const {container, unmount} = mount(<Input aria-label="Title" />);
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('inputmode')).toBeNull();
    expect(input.className).not.toContain('tabular-nums');
    unmount();
  });
});
