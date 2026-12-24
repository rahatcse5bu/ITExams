/** The two largest units of a length of time, such as "1 h 40 min". */
export function duration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const units = [[Math.floor(s / 86400), 'd'], [Math.floor(s / 3600) % 24, 'h'], [Math.floor(s / 60) % 60, 'min'], [s % 60, 'sec']] as const;
  const first = units.findIndex(([n]) => n > 0);
  if (first < 0) return '0 sec';
  return units.slice(first, first + 2).filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}`).join(' ');
}
