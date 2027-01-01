// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, describe, expect, it} from 'vitest';
import {CardThumbnail} from '@/src/components/ui/CardThumbnail';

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

describe('CardThumbnail', () => {
  it('renders the catalog image first when prefer="catalog" and sets referrerPolicy="no-referrer"', () => {
    const {container, unmount} = mount(
      <CardThumbnail
        catalogImageUrl="https://cdn.example.com/catalog.webp"
        listingImageUrl="https://cdn.example.com/listing.webp"
        watermarkedImageUrl="https://cdn.example.com/watermarked.webp"
        scanImageUrl="https://cdn.example.com/scan.webp"
        prefer="catalog"
        alt="Pikachu ex"
      />,
    );
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://cdn.example.com/catalog.webp');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img?.getAttribute('loading')).toBe('lazy');
    unmount();
  });

  it('falls back to the next valid URL when the first URL errors', async () => {
    const {container, unmount} = mount(
      <CardThumbnail
        catalogImageUrl="https://expired.example.com/expired-signed.jpg"
        listingImageUrl="https://cdn.example.com/listing.webp"
        scanImageUrl="https://cdn.example.com/scan.webp"
        prefer="catalog"
        alt="Charizard ex"
      />,
    );
    const firstImg = container.querySelector('img');
    expect(firstImg?.getAttribute('src')).toBe(
      'https://expired.example.com/expired-signed.jpg',
    );

    await act(async () => {
      firstImg?.dispatchEvent(new Event('error', {bubbles: true}));
    });

    const secondImg = container.querySelector('img');
    expect(secondImg).not.toBeNull();
    expect(secondImg?.getAttribute('src')).toBe('https://cdn.example.com/listing.webp');
    expect(container.querySelector('[data-testid="card-thumbnail-placeholder"]')).toBeNull();
    unmount();
  });

  it('shows the placeholder only when all candidates are missing or fail', async () => {
    const missing = mount(
      <CardThumbnail catalogImageUrl={null} scanImageUrl="http://insecure.example.com/a.jpg" alt="No image" />,
    );
    expect(missing.container.querySelector('img')).toBeNull();
    expect(
      missing.container.querySelector('[data-testid="card-thumbnail-placeholder"]'),
    ).not.toBeNull();
    missing.unmount();

    const failing = mount(
      <CardThumbnail
        catalogImageUrl="https://broken.example.com/a.jpg"
        scanImageUrl="https://broken.example.com/b.jpg"
        alt="All broken"
      />,
    );
    await act(async () => {
      failing.container
        .querySelector('img')
        ?.dispatchEvent(new Event('error', {bubbles: true}));
    });
    const second = failing.container.querySelector('img');
    expect(second?.getAttribute('src')).toBe('https://broken.example.com/b.jpg');
    await act(async () => {
      second?.dispatchEvent(new Event('error', {bubbles: true}));
    });
    expect(failing.container.querySelector('img')).toBeNull();
    expect(
      failing.container.querySelector('[data-testid="card-thumbnail-placeholder"]'),
    ).not.toBeNull();
    failing.unmount();
  });
});
