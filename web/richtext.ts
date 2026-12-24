import { type Block, PAGE, type Run, typeset } from '../src/typeset';

const BLOCKS = /^(P|DIV|LI|UL|OL|H[1-6]|PRE|BLOCKQUOTE|TABLE|TR|TD|TH|SECTION|ARTICLE)$/;
interface Style extends Omit<Run, 'text'> { type: Block['type']; keepSpaces: boolean }

/** Reads only text, bold, italic, underline, headings and lists. Everything else, such as pasted scripts, colours and pictures, is dropped. */
export function read(root: Node, keepSpaces: boolean): Block[] {
  const blocks: Block[] = [];
  let current: Block | undefined;
  const add = (text: string, { type, b, i, u }: Style) => {
    if (!current) blocks.push(current = { type, runs: [] });
    current.runs.push({ text, b, i, u });
  };
  const walk = (node: Node, style: Style) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent!.replaceAll('\u00a0', ' ').replaceAll('\r', '');
      if (style.keepSpaces) { if (text) add(text, style); }
      else if (current || text.trim()) add(text.replace(/\s+/g, ' '), style);
      return;
    }
    if (!(node instanceof HTMLElement) && node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement, tag = el.tagName;
    if (/^(STYLE|SCRIPT|TITLE|META|HEAD)$/.test(tag)) return;
    if (tag === 'BR') return add('\n', style);
    const css = el.style, weight = css?.fontWeight;
    const next: Style = {
      b: weight ? weight === 'bold' || Number(weight) >= 600 : style.b || /^(B|STRONG|TH)$/.test(tag),
      i: css?.fontStyle ? css.fontStyle === 'italic' : style.i || /^(I|EM)$/.test(tag),
      u: style.u || tag === 'U' || !!css?.textDecoration.includes('underline'),
      type: tag === 'LI' ? (el.parentElement?.tagName === 'OL' ? 'ol' : 'ul') : /^H[1-6]$/.test(tag) ? 'h' : style.type,
      keepSpaces: style.keepSpaces || tag === 'PRE' || !!css?.whiteSpace.startsWith('pre'),
    };
    const block = BLOCKS.test(tag);
    if (block) current = undefined;
    el.childNodes.forEach((child) => walk(child, next));
    if (block) current = undefined;
  };
  root.childNodes.forEach((child) => walk(child, { type: 'p', keepSpaces }));
  // Browsers end a line with an extra break that is not shown.
  for (const { runs } of blocks) {
    const last = runs.at(-1)!;
    if (last.text.endsWith('\n')) last.text = last.text.slice(0, -1);
  }
  return blocks;
}

export const isEmpty = (blocks: Block[]) => !blocks.some((b) => b.runs.some((r) => r.text.trim()));

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');

export function toHtml(blocks: Block[]) {
  return blocks.map(({ type, runs }, i) => {
    const inner = runs.map(({ text, b, i, u }) => {
      let html = escape(text);
      if (b) html = `<b>${html}</b>`;
      if (i) html = `<i>${html}</i>`;
      if (u) html = `<u>${html}</u>`;
      return html;
    }).join('') || '<br>';
    if (type === 'p') return `<p>${inner}</p>`;
    if (type === 'h') return `<h3>${inner}</h3>`;
    return `${blocks[i - 1]?.type === type ? '' : `<${type}>`}<li>${inner}</li>${blocks[i + 1]?.type === type ? '' : `</${type}>`}`;
  }).join('');
}

/** Draws the text as A4 pages. Pictures, because the PDF library cannot shape Bangla and other scripts, and the browser can. */
export async function toPages(blocks: Block[]): Promise<File[]> {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE.width;
  canvas.height = PAGE.height;
  const ctx = canvas.getContext('2d')!;
  const family = getComputedStyle(document.documentElement).fontFamily;
  const font = (run: Run, size: number) => { ctx.font = `${run.i ? 'italic ' : ''}${run.b ? '700 ' : ''}${size}px ${family}`; };
  const pages = typeset(blocks, (run, size) => { font(run, size); return ctx.measureText(run.text).width; });
  const files: File[] = [];
  for (const pieces of pages) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAGE.width, PAGE.height);
    ctx.fillStyle = '#000';
    for (const p of pieces) {
      font(p, p.size);
      ctx.fillText(p.text, p.x, p.y);
      if (p.u) ctx.fillRect(p.x, p.y + p.size * 0.12, p.width, 3);
    }
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
    if (!blob) throw new Error('Could not turn your text into pages. Try again.');
    files.push(new File([blob], 'typed.jpg', { type: 'image/jpeg' }));
  }
  return files;
}
