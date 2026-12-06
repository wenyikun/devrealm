const paths = {
  back: 'm15 6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  check: 'm5 12 4 4L19 6',
  close: 'm6 6 12 12M18 6 6 18',
  send: 'm12 4 7 7M12 4l-7 7m7-7v16',
  archive: 'M5 9v11h14V9M3 4h18v5H3zM10 13h4',
  settings: 'M5 4v16m7-16v16m7-16v16M2 9h6m1 6h6m1-7h6',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5',
  refresh: 'M20 4v5h-5M4 20v-5h5M5 9a7.5 7.5 0 0 1 12.5-3L20 9M4 15l2.5 3A7.5 7.5 0 0 0 19 15',
  dice: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3ZM8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01',
} as const;

export function Icon({name, className}: {name: keyof typeof paths; className?: string}) {
  return <svg className={className ? `icon ${className}` : 'icon'} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false">
    <path d={paths[name]} />
  </svg>;
}
