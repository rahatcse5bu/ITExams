import { Injectable, NotFoundException } from '@nestjs/common';
import { del, get } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import { required } from './db.js';

export const MAX_BYTES = 50 * 1024 * 1024;

/** Files live in a private Vercel Blob store. Browsers upload to it directly, because Vercel limits requests to 4.5 MB. */
@Injectable()
export class Storage {
  private token = required('BLOB_READ_WRITE_TOKEN');

  /** Lets a browser upload one file to exactly this path, once. */
  uploadToken(pathname: string) {
    return generateClientTokenFromReadWriteToken({
      token: this.token, pathname, maximumSizeInBytes: MAX_BYTES, addRandomSuffix: false, allowOverwrite: false,
      validUntil: Date.now() + 60 * 60 * 1000,
    });
  }

  async read(pathname: string): Promise<Buffer> {
    const result = await get(pathname, { access: 'private', token: this.token });
    if (result?.statusCode !== 200) throw new NotFoundException('File not found.');
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }

  async remove(pathnames: string[]) {
    if (pathnames.length) await del(pathnames, { token: this.token });
  }
}
