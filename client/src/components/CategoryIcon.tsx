import type { CSSProperties, ReactNode } from 'react';

type Tile = { colors: [surface: string, fill: string, accent: string]; artwork: ReactNode };

const tiles = {
  restaurant: {
    colors: ['#f8ead8', '#efab65', '#f8d185'],
    artwork: <>
      <path fill="var(--icon-fill)" d="M7 29h34l-3 5H10l-3-5Z" />
      <path fill="var(--icon-accent)" d="M11 29a13 13 0 0 1 26 0H11Z" />
      <circle cx="24" cy="15" r="2.3" fill="#fff9ec" />
      <path d="M16 26a8 8 0 0 1 4-5m13 17h-8m-5 0h-5" />
    </>,
  },
  grocery: {
    colors: ['#e4f1e7', '#83bea6', '#f4c46d'],
    artwork: <>
      <path fill="var(--icon-accent)" d="M15 23c-5-4-3-12 2-14 4 1 7 6 5 12m3 0c-1-5 3-9 7-9 5 3 5 8 2 12" />
      <path d="M23 16c-1-3 0-6 4-7m7 5 3-2" />
      <path fill="var(--icon-fill)" d="M7 22h34l-4 14H11L7 22Z" />
      <path fill="#f4faf2" d="M8 22h32v4H8z" />
      <path d="M17 29v4m7-4v4m7-4v4" />
    </>,
  },
  medical: {
    colors: ['#e5eef9', '#91b8da', '#f2a19d'],
    artwork: <>
      <path fill="var(--icon-fill)" d="M9 17h30a2 2 0 0 1 2 2v15a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3V19a2 2 0 0 1 2-2Z" />
      <path d="M18 17v-3a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3M7 23h10m14 0h10" />
      <path fill="var(--icon-accent)" d="M22 22h4v4h4v4h-4v4h-4v-4h-4v-4h4z" />
    </>,
  },
  legal: {
    colors: ['#eee9f5', '#ac9bcf', '#f0cc7a'],
    artwork: <>
      <path d="M24 11v26M10 17l14-3 14 3M13 18l-5 11h10l-5-11Zm22 0-5 11h10l-5-11Z" />
      <circle cx="24" cy="11" r="2.25" fill="var(--icon-fill)" />
      <path fill="var(--icon-accent)" d="M7 28h12a6 6 0 0 1-12 0Zm22 0h12a6 6 0 0 1-12 0Z" />
      <path fill="var(--icon-fill)" d="M18 36h12l3 4H15l3-4Z" />
    </>,
  },
  'real-estate': {
    colors: ['#f7e7e4', '#f3b1a4', '#c77769'],
    artwork: <>
      <path fill="var(--icon-fill)" d="M12 23h24v14H12z" />
      <path fill="var(--icon-accent)" d="M8 23 24 10l16 13-3 3-13-11-13 11-3-3Z" />
      <path fill="#fff5e8" d="M22 27h6v10h-6zm-7 0h4v5h-4z" />
      <path d="M8 37h32m-9-22v-4h5v8" />
    </>,
  },
  automotive: {
    colors: ['#e2eef3', '#86b8ca', '#efc678'],
    artwork: <>
      <path fill="var(--icon-accent)" d="M9 30h6v7H9zm24 0h6v7h-6z" />
      <path fill="var(--icon-fill)" d="m9 24 4-10h22l4 10 2 3v6H7v-6l2-3Z" />
      <path fill="#f7fbf5" d="m15 17-2 7h22l-2-7H15Z" />
      <path d="M12 28h4m16 0h4m-16 2h8" />
    </>,
  },
  beauty: {
    colors: ['#f6e7ef', '#dfa4c2', '#edc56e'],
    artwork: <>
      <path fill="var(--icon-fill)" d="M11 22h12v15H11zm2-5h8v5h-8z" />
      <path fill="var(--icon-accent)" d="M15 17v-6l4-2v8h-4Z" />
      <path fill="var(--icon-fill)" d="M27 33h13v4H27zm3-8h7v8h-7z" />
      <path fill="var(--icon-accent)" d="M34 10c0 4 2 6 6 6-4 0-6 2-6 6 0-4-2-6-6-6 4 0 6-2 6-6Z" />
      <path d="M8 37h34m-28-9h6" />
    </>,
  },
  financial: {
    colors: ['#f2eedb', '#d9bb72', '#90be9b'],
    artwork: <>
      <path fill="var(--icon-accent)" d="M10 30h15v6H10z" />
      <path fill="var(--icon-accent)" d="M8 24h15v6H8z" />
      <circle cx="30" cy="22" r="11" fill="var(--icon-fill)" />
      <circle cx="30" cy="22" r="7.5" strokeDasharray="1 2.6" />
      <path fill="#fff7db" d="m30 17 4 5-4 5-4-5 4-5Z" />
      <path d="M12 27h7m-5 6h6m-12 4h30" />
    </>,
  },
  education: {
    colors: ['#e7edf8', '#96aee2', '#ebc680'],
    artwork: <>
      <path fill="var(--icon-fill)" d="M8 15c7-2 13-1 16 3 4-4 10-5 16-3v19c-7-2-12-1-16 2-4-3-9-4-16-2V15Z" />
      <path fill="#f8fcff" d="M11 13c6-1 10 1 13 5 3-4 7-6 13-5v18c-6-1-10 0-13 4-3-4-7-5-13-4V13Z" />
      <path fill="var(--icon-accent)" d="M29 14l4-1v11l-2-2-2 2V14Z" />
      <path d="M24 18v16m-9-13 5 2m-5 2 5 2" />
    </>,
  },
  services: {
    colors: ['#ddf0ec', '#7ebcac', '#f0c97c'],
    artwork: <>
      <path fill="var(--icon-fill)" d="M9 20h30v16H9z" />
      <path fill="#f5fcf8" d="M8 20h32v8H8z" />
      <path d="M19 20v-3a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v3M12 36h24" />
      <path fill="var(--icon-accent)" d="M20 25h8v6h-8z" />
      <path d="M10 12h6m-3-3v6m20-4 3-3" />
    </>,
  },
  directory: {
    colors: ['#e3efed', '#84bcb0', '#ecc570'],
    artwork: <>
      <path fill="var(--icon-fill)" d="M9 18h13v19H9zm13-7h17v26H22z" />
      <path fill="var(--icon-accent)" d="M27 15h7v5h-7zm0 9h7v5h-7zm-14-1h4v5h-4z" />
      <path d="M7 37h34m-11 0v-5" />
    </>,
  },
} satisfies Record<string, Tile>;

export default function CategoryIcon({ slug, size = 'tile' }: { slug: string; size?: 'chip' | 'tile' | 'cover' }) {
  const tile = Object.prototype.hasOwnProperty.call(tiles, slug) ? tiles[slug as keyof typeof tiles] : tiles.directory;
  const [surface, fill, accent] = tile.colors;

  return (
    <span aria-hidden="true" className={`category-icon category-icon--${size}`} style={{ '--icon-surface': surface, '--icon-fill': fill, '--icon-accent': accent } as CSSProperties}>
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth={size === 'chip' ? 2.25 : 1.85} strokeLinecap="round" strokeLinejoin="round" focusable="false">
        {tile.artwork}
      </svg>
    </span>
  );
}
