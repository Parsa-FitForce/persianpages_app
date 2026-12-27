const ICONS = {
  grid: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
  search: 'M20 20l-4.5-4.5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  pin: 'M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Zm-4 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  arrow: 'M20 12H4m7-7-7 7 7 7',
  phone: 'M6 4H3c0 10 8 17 18 17v-4l-5-2-2 2a16 16 0 0 1-7-7l2-2-2-4H6Z',
  web: 'M13 4h7v7m0-7-9 9m7 0v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2c2.5 2.7 4 6.3 4 10s-1.5 7.3-4 10c-2.5-2.7-4-6.3-4-10S9.5 4.7 12 2Z',
  check: 'm4.5 12 5 5 10-10',
  close: 'm6 6 12 12M6 18 18 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
  compass: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9 9l7-2-2 7-7 2 2-7Z',
  empty: 'M15 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-1.5 3.5 5 5M18 4v6m-3-3h6',
};

export default function DirectoryIcon({ name, className = 'h-5 w-5' }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg className={className} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}
