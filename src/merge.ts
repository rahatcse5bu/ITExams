// Shared with the browser (web/uploader.tsx), so keep it free of server imports.
import { PDFDocument } from 'pdf-lib';

export interface Part { kind: 'pdf' | 'jpg'; bytes: Uint8Array }
const A4 = { width: 595.28, height: 841.89 };

/** Joins PDFs and photos, in order, into one PDF. */
export async function mergePdf(parts: Part[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const { kind, bytes } of parts) {
    if (kind === 'pdf') {
      const source = await PDFDocument.load(bytes);
      for (const page of await out.copyPages(source, source.getPageIndices())) out.addPage(page);
    } else {
      // Copied because pdf-lib ignores an array's offset into shared memory and would misread the JPEG.
      const image = await out.embedJpg(new Uint8Array(bytes));
      const page = out.addPage([A4.width, A4.height]);
      const size = image.scaleToFit(A4.width - 40, A4.height - 40);
      page.drawImage(image, { ...size, x: (A4.width - size.width) / 2, y: (A4.height - size.height) / 2 });
    }
  }
  return out.save();
}
