export interface Row { name: string; marks: number[] }

/** Average of the marks received; equal averages share a position (1, 1, 3). Unmarked scripts go last, unplaced. */
export function rank<T extends Row>(rows: T[]) {
  const scored = rows.map((row) => ({
    ...row,
    average: row.marks.length ? Math.round((row.marks.reduce((a, b) => a + b, 0) / row.marks.length) * 100) / 100 : null,
  }));
  scored.sort((a, b) => (b.average ?? -1) - (a.average ?? -1) || a.name.localeCompare(b.name));
  return scored.map((row) => ({
    ...row,
    position: row.average === null ? null : scored.findIndex((other) => other.average === row.average) + 1,
  }));
}
