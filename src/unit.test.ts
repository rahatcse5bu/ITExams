import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { duration } from './duration.js';
import { parseQuestions, SAMPLE } from './mcqjson.js';
import { mergePdf } from './merge.js';
import { checkFile } from './pdf.js';
import { rank } from './ranking.js';
import { PAGE, typeset } from './typeset.js';

const jpeg = Buffer.from('ffd8ffc0001108000a000a03011100021100031100ffd9', 'hex');
async function pdf(pages: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return Buffer.from(await doc.save());
}

test('merges PDFs and photos, including a photo inside a larger shared buffer', async () => {
  const shared = Buffer.concat([Buffer.alloc(100), jpeg]).subarray(100);
  const merged = await mergePdf([{ kind: 'pdf', bytes: await pdf(2) }, { kind: 'jpg', bytes: shared }]);
  assert.equal((await PDFDocument.load(merged)).getPageCount(), 3);
});

test('checks uploads by content', async () => {
  await checkFile('pdf', await pdf(1));
  await checkFile('docx', Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('word/document.xml')]));
  await checkFile('doc', Buffer.from('d0cf11e0a1b11ae1', 'hex'));
  await assert.rejects(checkFile('pdf', jpeg), /does not match/);
  await assert.rejects(checkFile('docx', Buffer.from('504b0304', 'hex')), /does not match/);
  await assert.rejects(checkFile('pdf', Buffer.from('%PDF-1.7 broken')), /could not be read/);
});

test('ranks by average, shares ties, leaves unmarked scripts unplaced', () => {
  const rows = rank([
    { name: 'D', marks: [] }, { name: 'C', marks: [5] }, { name: 'B', marks: [7, 8] }, { name: 'A', marks: [7.5] }, { name: 'E', marks: [0] },
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.average, r.position]), [['A', 7.5, 1], ['B', 7.5, 1], ['C', 5, 3], ['E', 0, 4], ['D', null, null]]);
});

test('duration shows the two largest units', () => {
  const s = 1000, min = 60 * s, h = 60 * min;
  assert.deepEqual([-5, 45 * s, 100 * min, 24 * h + 5 * min, 38 * h, 3 * h].map(duration), ['0 sec', '45 sec', '1 h 40 min', '1 d', '1 d 14 h', '3 h']);
});

test('typeset wraps, indents, numbers lists and starts new pages', () => {
  const measure = (run: { text: string }) => run.text.length * 20;
  const lines = (text: string, type: 'p' | 'ol' = 'p') => typeset([{ type, runs: [{ text }] }], measure)[0];
  const right = PAGE.width - PAGE.margin;
  const long = lines('word '.repeat(40).trim());
  assert.equal(new Set(long.map((p) => p.y)).size, 3);
  assert.ok(long.every((p) => p.text === ' ' || p.x + p.width <= right));
  assert.equal(lines('if (x)\n  y();').find((p) => p.text === 'y();')!.x, PAGE.margin + 40);
  assert.ok(lines('x'.repeat(200)).every((p) => p.x + p.width <= right));
  // Half a bold word does not separate from its other half.
  const split = typeset([{ type: 'p', runs: [{ text: 'a'.repeat(68) + ' bo', b: true }, { text: 'ld' }] }], measure)[0];
  assert.equal(split.at(-1)!.y, split.at(-2)!.y);
  const list = typeset(['a', 'b'].map((text) => ({ type: 'ol' as const, runs: [{ text }] })), measure)[0];
  assert.deepEqual(list.map((p) => p.text), ['1.', 'a', '2.', 'b']);
  const pages = typeset(Array.from({ length: 60 }, () => ({ type: 'p' as const, runs: [{ text: 'x' }] })), measure);
  assert.equal(pages.flat().length, 60);
  assert.ok(pages.length > 1 && pages.flat().every((p) => p.y <= PAGE.height - PAGE.margin));
});

test('pasted MCQ questions: the sample works and each mistake is named', () => {
  const sample = parseQuestions(SAMPLE);
  assert.deepEqual([sample.errors, sample.questions.map((q) => q.correct)], [[], [2, 1]]);
  assert.equal(parseQuestions('```json\n' + SAMPLE + '\n```').questions.length, 2);
  const good = { question: 'ক?', options: [1, 2, 3, 4], answer: 'd' };
  assert.deepEqual(parseQuestions(JSON.stringify([good])).questions, [{ text: 'ক?', options: ['1', '2', '3', '4'], correct: 3 }]);
  const bad = [{ ...good, question: ' ' }, { ...good, options: ['a', 'b'] }, { ...good, options: ['a', 'a', 'b', 'c'] }, { ...good, answer: '' }, { ...good, answer: 'AB' }, { ...good, answer: 'E' }, null];
  const { questions, errors } = parseQuestions(JSON.stringify([good, ...bad]));
  assert.equal(questions.length, 1);
  assert.deepEqual(errors.map((e) => e.slice(0, 10)), bad.map((_, i) => `Question ${i + 2}`));
  for (const text of ['[', '{}', '[]', 'null']) assert.equal(parseQuestions(text).errors.length, 1);
});
