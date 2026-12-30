import type {MarketplacePlatform} from '@/src/types/domain';

interface MarketplaceLogoProps {
  platform: MarketplacePlatform | string;
  size?: 'md' | 'sm' | 'xs';
  className?: string;
}

const MONOGRAM_LABELS: Record<string, string> = {
  ebay: 'eB',
  shopify: 'S',
  square: 'SQ',
  wix: 'W',
  mana_pool: 'MP',
  woocommerce: 'WOO',
  tcgplayer: 'TCG',
  cardmarket: 'CM',
};

export function MarketplaceLogo({
  platform,
  size = 'md',
  className = '',
}: MarketplaceLogoProps) {
  const key = platform.toLowerCase();
  const containerClass =
    size === 'xs'
      ? 'h-4 w-4 rounded p-0'
      : size === 'sm'
        ? 'h-8 w-8 rounded-lg p-1.5'
        : 'h-11 w-11 rounded-xl p-2.5';

  let svg: React.ReactNode = null;

  if (key === 'ebay') {
    svg = (
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <path
          fill="#E53238"
          d="M3.16 10.6c-1.85 0-3.16 1.15-3.16 2.9 0 1.81 1.24 2.93 3.24 2.93 1.44 0 2.5-.62 2.92-1.64H4.53c-.28.4-.72.62-1.32.62-.9 0-1.5-.47-1.61-1.32h4.76v-.47c0-1.92-1.18-3.02-3.2-3.02zm-1.55 2.4c.14-.76.72-1.26 1.54-1.26.86 0 1.41.5 1.52 1.26H1.61z"
        />
        <path
          fill="#0064D2"
          d="M9.67 10.6c-.83 0-1.46.3-1.84.82V7.65H6.22v8.62h1.55v-.67c.39.53 1.03.83 1.88.83 1.59 0 2.68-1.18 2.68-2.92 0-1.74-1.08-2.91-2.66-2.91zm-.37 4.68c-.89 0-1.5-.69-1.5-1.76 0-1.08.61-1.77 1.5-1.77.88 0 1.47.69 1.47 1.77 0 1.07-.59 1.76-1.47 1.76z"
        />
        <path
          fill="#F5AF02"
          d="M15.46 10.6c-1.65 0-2.75.73-2.9 1.85h1.58c.1-.45.55-.76 1.27-.76.78 0 1.22.34 1.22.94v.25l-1.68.12c-1.62.12-2.55.76-2.55 1.81 0 .98.81 1.62 2.02 1.62.95 0 1.66-.35 2.08-.95v.79h1.55v-3.57c0-1.36-.97-2.1-2.59-2.1zm1.17 3.4c0 .8-.63 1.37-1.56 1.37-.58 0-.98-.26-.98-.69 0-.46.38-.73 1.13-.79l1.41-.11v.22z"
        />
        <path
          fill="#86B817"
          d="M22.35 10.76l-1.58 3.92-1.57-3.92h-1.7l2.44 5.56-.97 2.13h1.63L24 10.76h-1.65z"
        />
      </svg>
    );
  } else if (key === 'shopify') {
    svg = (
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <path
          fill="#95BF47"
          d="M20.38 6.13a.44.44 0 0 0-.4-.37l-1.82-.13s-1.2-1.17-1.33-1.3a.44.44 0 0 0-.35-.13l-.78 19.6 5.95-1.45L20.38 6.13z"
        />
        <path
          fill="#5E8E3E"
          d="M16.48 4.2l-.76 19.6-11.4-2.46L6.06 5.76a.46.46 0 0 1 .41-.39l1.9-.14c.12-.45.49-1.45 1.15-2.06a2.34 2.34 0 0 1 1.63-.64c.23 0 .45.05.65.13.46-.45 1.07-.66 1.63-.66 1.24 0 2.09.96 2.34 2.24l.71-.04z"
        />
        <path
          fill="#FFFFFF"
          d="M13.06 10.42l-.55 1.66s-.6-.32-1.33-.32c-1.08 0-1.13.68-1.13.85 0 .93 2.43 1.29 2.43 3.47 0 1.72-1.09 2.82-2.56 2.82-1.76 0-2.66-1.1-2.66-1.1l.47-1.56s.93.79 1.71.79c.51 0 .72-.4.72-.7 0-1.21-1.99-1.27-1.99-3.26 0-1.68 1.2-3.31 3.63-3.31.94 0 1.26.26 1.26.26z"
        />
      </svg>
    );
  } else if (key === 'square') {
    svg = (
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <path
          fill="#0F172A"
          d="M4.5 2A2.5 2.5 0 0 0 2 4.5v15A2.5 2.5 0 0 0 4.5 22h15a2.5 2.5 0 0 0 2.5-2.5v-15A2.5 2.5 0 0 0 19.5 2h-15zm1.75 4h11.5c.41 0 .75.34.75.75v10.5c0 .41-.34.75-.75.75H6.25a.75.75 0 0 1-.75-.75V6.75c0-.41.34-.75.75-.75zm3.5 3.5a.5.5 0 0 0-.5.5v4a.5.5 0 0 0 .5.5h4.5a.5.5 0 0 0 .5-.5v-4a.5.5 0 0 0-.5-.5h-4.5z"
        />
      </svg>
    );
  } else if (key === 'wix') {
    svg = (
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <path
          fill="#0C6EFC"
          d="M1.2 7.5h2.2l1.6 6.2 1.7-5.8c.2-.6.6-.9 1.2-.9s1 .3 1.2.9l1.7 5.8 1.6-6.2h2.2L12.1 16c-.2.6-.7 1-1.3 1s-1.1-.4-1.3-1L8 10.7 6.5 16c-.2.6-.7 1-1.3 1s-1.1-.4-1.3-1L1.2 7.5zm14.5 0h2.1v9h-2.1v-9zm3.2 0h2.4l1.4 2.5L24 7.5h2.3l-2.4 4.3L26.5 16.5h-2.4l-1.5-2.7-1.5 2.7h-2.3l2.6-4.7L18.9 7.5z"
          transform="scale(0.88) translate(0.8, 1.4)"
        />
      </svg>
    );
  } else if (key === 'mana_pool') {
    svg = (
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <path
          fill="#0D9488"
          d="M12 2.2c-.35 0-.68.18-.88.47C8.4 6.62 5 10.62 5 14.5 5 18.64 8.13 21.8 12 21.8s7-3.16 7-7.3c0-3.88-3.4-7.88-6.12-11.83-.2-.29-.53-.47-.88-.47z"
        />
        <path
          fill="#99F6E4"
          d="M9.6 14.6c0 1.65 1.12 3 2.5 3 .42 0 .75.34.75.75s-.33.75-.75.75c-2.21 0-4-2.02-4-4.5 0-1.08.42-2.23 1.05-3.25.22-.35.68-.46 1.03-.24.35.22.46.68.24 1.03-.52.84-.82 1.71-.82 2.46z"
        />
      </svg>
    );
  } else if (key === 'woocommerce') {
    svg = (
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <path
          fill="#7F54B3"
          d="M3.2 4.5h17.6A2.2 2.2 0 0 1 23 6.7v9.1a2.2 2.2 0 0 1-2.2 2.2h-5.6l-3.2 3.2-1.4-3.2H3.2A2.2 2.2 0 0 1 1 15.8V6.7a2.2 2.2 0 0 1 2.2-2.2z"
        />
        <path
          fill="#FFFFFF"
          d="M5.1 8.4h1.5l.8 4.4 1.2-3.4h1.3l1.2 3.4.8-4.4h1.5l-1.4 6.5h-1.4l-1.3-3.6-1.3 3.6H6.5L5.1 8.4zm10.4 1.3a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8zm0 1.4a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm4.1-1.4a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8zm0 1.4a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"
        />
      </svg>
    );
  } else if (key === 'tcgplayer') {
    svg = (
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <rect x="2.5" y="3.5" width="13.5" height="17" rx="2.2" fill="#0052CC" />
        <rect x="8" y="3.5" width="13.5" height="17" rx="2.2" fill="#0EA5E9" opacity="0.92" />
        <path
          fill="#FFFFFF"
          d="M11.6 8.2h6.3v1.8h-2.2v5.8h-1.9V10h-2.2V8.2z"
        />
      </svg>
    );
  } else if (key === 'cardmarket') {
    svg = (
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <path
          fill="#1D4ED8"
          d="M12 2.2L4.2 5.4v6.1c0 5.1 3.3 9.7 7.8 11.1 4.5-1.4 7.8-6 7.8-11.1V5.4L12 2.2z"
        />
        <rect x="8.3" y="7.2" width="7.4" height="9.6" rx="1.2" fill="#FFFFFF" />
        <path fill="#F59E0B" d="M12 9.2l2.2 2.8-2.2 2.8-2.2-2.8L12 9.2z" />
      </svg>
    );
  } else {
    const monogram =
      MONOGRAM_LABELS[key] ??
      (platform.slice(0, 2).toUpperCase() || 'MP');
    svg = (
      <span className="flex h-full w-full items-center justify-center rounded-lg bg-slate-200/80 text-xs font-bold tracking-tight text-slate-700">
        {monogram}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center border border-slate-200 bg-slate-50/90 ${containerClass} ${className}`}
    >
      {svg}
    </span>
  );
}
