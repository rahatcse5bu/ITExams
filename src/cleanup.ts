import { timingSafeEqual } from 'node:crypto';
import { Controller, Get, Headers, Inject, UnauthorizedException } from '@nestjs/common';
import { Public } from './auth.js';
import { Db, filesExpireBefore } from './db.js';
import { Storage } from './storage.js';

const DAY = 24 * 60 * 60 * 1000;

@Controller('api/cron')
export class CleanupController {
  constructor(@Inject(Db) private db: Db, @Inject(Storage) private storage: Storage) {}

  /** Runs daily (see vercel.json). Deletes files only: marks, positions and MCQ exams stay. Safe to run twice. */
  @Public() @Get('cleanup')
  async cleanup(@Headers('authorization') header = '') {
    const expected = Buffer.from(`Bearer ${process.env.CRON_SECRET}`);
    const given = Buffer.from(header);
    if (!process.env.CRON_SECRET || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException();

    const exams = await this.db.exams.find({ markingDeadline: { $lt: filesExpireBefore() } }).toArray();
    let deleted = 0;
    for (const collection of [this.db.questions, this.db.answers]) {
      const old = await collection.find({ examId: { $in: exams.map((e) => e._id) }, file: { $ne: null } }).toArray();
      await this.storage.remove(old.map((u) => u.file!));
      await collection.updateMany({ _id: { $in: old.map((u) => u._id) } }, { $set: { file: null } });
      deleted += old.length;
    }
    const files = exams.flatMap((e) => e.instructions ?? []);
    await this.storage.remove(files);
    await this.db.exams.updateMany({ instructions: { $in: files } }, { $set: { instructions: null } });
    deleted += files.length;
    // Uploads that were started but never submitted.
    const abandoned = await this.db.pendingUploads.find({ createdAt: { $lt: new Date(Date.now() - DAY) } }).toArray();
    await this.storage.remove(abandoned.map((p) => p._id));
    await this.db.pendingUploads.deleteMany({ _id: { $in: abandoned.map((p) => p._id) } });
    return { deleted, abandoned: abandoned.length };
  }
}
