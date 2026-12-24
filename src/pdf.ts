import { BadRequestException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import type { FileType } from './db.js';
import { mergePdf } from './merge.js';

/** Rejects a file whose content does not match its type, or that would later break the merged question paper. */
export async function checkFile(type: FileType, buffer: Buffer) {
  const starts = (hex: string) => buffer.subarray(0, hex.length / 2).toString('hex') === hex;
  const matches =
    type === 'pdf' ? starts('25504446')
    : type === 'doc' ? starts('d0cf11e0a1b11ae1')
    : starts('504b0304') && buffer.includes('word/document.xml');
  if (!matches) throw new BadRequestException('The content of this file does not match its type.');
  if (type !== 'pdf') return;
  try {
    const merged = await mergePdf([{ kind: 'pdf', bytes: buffer }]);
    if (!(await PDFDocument.load(merged)).getPageCount()) throw new Error('no pages');
  } catch {
    throw new BadRequestException('This PDF could not be read. It may be damaged or password-protected.');
  }
}
