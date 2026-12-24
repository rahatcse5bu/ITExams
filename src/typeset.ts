// Shared with the browser (web/richtext.ts), so keep it free of server imports.
export interface Run { text: string; b?: boolean; i?: boolean; u?: boolean }
export interface Block { type: 'p' | 'h' | 'ul' | 'ol'; runs: Run[] }
export interface Piece extends Run { size: number; x: number; y: number; width: number }
type Measure = (run: Run, size: number) => number;

/** An A4 page at 200 dots per inch. */
export const PAGE = { width: 1654, height: 2339, margin: 110 };
const TEXT = 38, HEADING = 52, INDENT = 80;

/** Places rich text on pages: wraps lines, numbers lists and keeps the spaces that indent code. y is the text's baseline. */
export function typeset(blocks: Block[], measure: Measure): Piece[][] {
  const right = PAGE.width - PAGE.margin, bottom = PAGE.height - PAGE.margin;
  const pages: Piece[][] = [[]];
  let y = PAGE.margin, number = 0;
  for (const { type, runs } of blocks) {
    const list = type === 'ul' || type === 'ol';
    const size = type === 'h' ? HEADING : TEXT;
    const left = PAGE.margin + (list ? INDENT : 0);
    let x = left;
    const line = () => {
      y += size * 1.5;
      if (y > bottom) { pages.push([]); y = PAGE.margin + size * 1.5; }
      x = left;
    };
    const place = (run: Run, width: number) => { pages.at(-1)!.push({ ...run, size, x, y, width }); x += width; };
    line();
    number = type === 'ol' ? number + 1 : 0;
    if (list) {
      const marker = { text: type === 'ol' ? `${number}.` : '•' };
      const width = measure(marker, size);
      x = left - 18 - width;
      place(marker, width);
      x = left;
    }
    const parts = runs.flatMap((run) => run.text.replaceAll('\t', '    ').split(/(\n| +)/).filter(Boolean)
      .map((text) => ({ ...run, text, b: run.b || type === 'h' })));
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].text === '\n') { line(); continue; }
      if (parts[i].text[0] === ' ') { place(parts[i], measure(parts[i], size)); continue; }
      // A word can change style in the middle, and still must not be split between lines.
      const word = [parts[i]];
      while (i + 1 < parts.length && !/^[\n ]/.test(parts[i + 1].text)) word.push(parts[++i]);
      const widths = word.map((run) => measure(run, size));
      const total = widths.reduce((a, b) => a + b, 0);
      if (x > left && x + total > right) line();
      if (x + total <= right) { word.forEach((run, k) => place(run, widths[k])); continue; }
      // Longer than a whole line, such as a web address: split between letters.
      for (const run of word) {
        for (const { segment } of new Intl.Segmenter().segment(run.text)) {
          const width = measure({ ...run, text: segment }, size);
          if (x + width > right) line();
          place({ ...run, text: segment }, width);
        }
      }
    }
    y += size * 0.35;
  }
  return pages;
}
