import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { duration } from './duration.js';
import { mergePdf } from './merge.js';
import { checkFile } from './pdf.js';
import { rank } from './ranking.js';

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
