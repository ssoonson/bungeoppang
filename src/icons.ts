// 직접 그린 아이콘 한 벌(24칸, 굵은 매직 선, 둥근 끝).
const P: Record<string, string> = {
  tv: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M8 2.5 12 6l4-3.5M8 21h8"/>',
  tablet:
    '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M7.5 12c1.6-2 4.4-2.4 6.5-.6l2-1.6v4.4l-2-1.6c-2.1 1.8-4.9 1.4-6.5-.6Z"/>',
  pencil: '<path d="m4 20 1.2-4.6L15.6 5a2 2 0 0 1 2.8 0l.6.6a2 2 0 0 1 0 2.8L8.6 18.8 4 20Z"/><path d="m13.5 7 3.5 3.5"/>',
  play: '<path d="M7 4.5v15l12.5-7.5L7 4.5Z"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5V4a1.5 1.5 0 0 1 3 0v7m0-5.5a1.5 1.5 0 0 1 3 0V12m0-3a1.5 1.5 0 0 1 3 0v5.5c0 4-3 6.5-6.5 6.5-2.6 0-4.2-1.2-5.6-3.3L4.6 14.5a1.6 1.6 0 0 1 2.6-1.8L8 14"/>',
  book: '<path d="M12 6.5C10 5 7 4.5 3.5 5v13.5C7 18 10 18.5 12 20c2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5Z"/><path d="M12 6.5V20"/>',
  home: '<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5.5h4V20"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  sound: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  again: '<path d="M4.5 12a7.5 7.5 0 0 1 13-5.1L20 9.5"/><path d="M20 4.5v5h-5"/><path d="M19.5 12a7.5 7.5 0 0 1-13 5.1L4 14.5"/><path d="M4 19.5v-5h5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3 5.5 5.5"/>',
  camera: '<path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.5L9 4.5h6L16.5 7H19a1.5 1.5 0 0 1 1.5 1.5V18a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18Z"/><circle cx="12" cy="13" r="3.5"/>',
  touch: '<path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V12l3.6.8a2 2 0 0 1 1.5 2.3l-.8 4.4H9.6L6 15a1.6 1.6 0 0 1 2.4-2.1L9 13.5"/><path d="M6 6.5a4.5 4.5 0 0 1 9 0"/>',
  bag: '<path d="M5 8h14l-1.2 12H6.2Z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  check: '<path d="m4.5 12.5 5 5L19.5 7"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  sheet: '<path d="M6 3.5h8.5L19 8v12.5H6Z"/><path d="M14 3.5V8h5M9 12.5h6M9 16h6"/>',
  file: '<path d="M6 3.5h8.5L19 8v12.5H6Z"/><path d="M14 3.5V8h5M12 11v6m-2.5-2.5L12 17l2.5-2.5"/>',
  box: '<path d="M3.5 8 12 4l8.5 4v8.5L12 20.5 3.5 16.5Z"/><path d="m3.5 8 8.5 4 8.5-4M12 12v8.5"/>',
  skip: '<path d="M5 5.5 13 12l-8 6.5Z"/><path d="M14 5.5 22 12l-8 6.5"/>',
};

export function icon(name: keyof typeof P | string, size = 28, extra = ''): string {
  return `<svg class="ic ${extra}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] ?? ''}</svg>`;
}
