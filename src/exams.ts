import { randomUUID } from 'node:crypto';
import {
  BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Put,
  StreamableFile,
} from '@nestjs/common';
import { type Collection, ObjectId } from 'mongodb';
import { AdminOnly, Me, text, UserOnly } from './auth.js';
import { Db, type Exam, filesExpireBefore, type ExamType, type FileType, toId, type Upload, type User } from './db.js';
import { mcqScores } from './mcq.js';
import { mergePdf } from './merge.js';
import { checkFile } from './pdf.js';
import { rank } from './ranking.js';
import { Storage } from './storage.js';

const mime: Record<FileType, string> = {
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function send(buffer: Uint8Array, type: FileType, name: string) {
  return new StreamableFile(buffer, {
    type: mime[type],
    disposition: `${type === 'pdf' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(`${name}.${type}`).replace(/['()*]/g, escape)}`,
  });
}

function checkOpen(exam: Exam, kind: 'question' | 'answer') {
  const now = new Date();
  if (kind === 'question') {
    if (now >= exam.questionDeadline) throw new ForbiddenException('The question deadline has passed.');
  } else {
    if (now < exam.startsAt) throw new ForbiddenException('The exam has not started.');
    if (now >= exam.answerDeadline) throw new ForbiddenException('The answer deadline has passed.');
  }
}

function examInput(body: Record<string, unknown> = {}, type: ExamType) {
  const date = (key: string) => {
    const value = new Date(typeof body[key] === 'string' ? body[key] : NaN);
    if (isNaN(value.getTime())) throw new BadRequestException('Set every date.');
    return value;
  };
  const exam = {
    details: text(body.details ?? '', 'Details', 5000, 0), totalMarks: body.totalMarks as number,
    questionDeadline: date('questionDeadline'), startsAt: date('startsAt'),
    answerDeadline: date('answerDeadline'),
    // MCQ exams mark themselves, so their results open at the answer deadline.
    markingDeadline: date(type === 'mcq' ? 'answerDeadline' : 'markingDeadline'),
    ...(type === 'mcq' ? { negativeMarks: body.negativeMarks as number, shuffle: body.shuffle === true } : {}),
  };
  if (typeof exam.totalMarks !== 'number' || !(exam.totalMarks > 0 && exam.totalMarks <= 10000)) {
    throw new BadRequestException('Total marks must be between 1 and 10000.');
  }
  if (type === 'mcq' && (typeof exam.negativeMarks !== 'number' || !(exam.negativeMarks >= 0 && exam.negativeMarks <= 1))) {
    throw new BadRequestException('Negative marks must be between 0 and 1.');
  }
  if (!(exam.questionDeadline <= exam.startsAt && exam.startsAt < exam.answerDeadline && (type === 'mcq' || exam.answerDeadline < exam.markingDeadline))) {
    throw new BadRequestException('Dates must be in the order shown on the form.');
  }
  return exam;
}

@Controller('api')
export class ExamsController {
  private lastMerge?: { key: string; pdf: Promise<Uint8Array> };
  constructor(@Inject(Db) private db: Db, @Inject(Storage) private storage: Storage) {}

  @Get('exams')
  async list(@Me() me: User) {
    const now = new Date();
    const [exams, names, people] = await Promise.all([
      this.db.exams.find().sort({ startsAt: -1 }).toArray(), this.db.names(), this.db.users.countDocuments({ role: 'user' }),
    ]);
    // Who has sent questions, or answers once the exam has started. Finished exams have a leaderboard instead.
    const senders = async (exam: Exam) => {
      if (now >= exam.markingDeadline) return;
      const mcq = exam.type === 'mcq';
      const from: Collection<{ examId: ObjectId; userId: ObjectId }> = now < exam.startsAt
        ? (mcq ? this.db.mcqSets : this.db.questions) as never : (mcq ? this.db.mcqAnswers : this.db.answers) as never;
      const sent = await from.find({ examId: exam._id, ...(mcq && now >= exam.startsAt ? { submitted: true } : {}) }, { projection: { userId: 1 } }).sort({ _id: 1 }).toArray();
      return {
        mine: sent.some((s) => s.userId.equals(me._id)), people,
        others: sent.filter((s) => !s.userId.equals(me._id)).map((s) => names.get(String(s.userId)) ?? 'Unknown'),
      };
    };
    return { now, exams: await Promise.all(exams.map(async (exam) => {
      const { _id, instructions, ...rest } = exam;
      return { id: _id, ...rest, hasInstructions: !!instructions, sent: await senders(exam) };
    })) };
  }

  @AdminOnly() @Post('exams')
  async create(@Me() me: User, @Body() body: Record<string, unknown>) {
    const type = body?.type;
    if (type !== 'written' && type !== 'mcq') throw new BadRequestException('Choose written or MCQ.');
    const input = examInput(body, type);
    const instructions = await this.newInstructions(me, body.instructions) ?? null;
    const { insertedId } = await this.db.exams.insertOne({ _id: new ObjectId(), type, title: await this.db.nextExamTitle(type), ...input, instructions });
    if (instructions) await this.db.pendingUploads.deleteOne({ _id: instructions });
    return { id: insertedId };
  }

  @AdminOnly() @Put('exams/:id') @HttpCode(204)
  async update(@Param('id') id: string, @Me() me: User, @Body() body: Record<string, unknown>) {
    const exam = await this.db.exam(id);
    const next = examInput(body, exam.type);
    if (next.totalMarks !== exam.totalMarks) {
      const answers = await this.db.answers.find({ examId: exam._id }).toArray();
      if (await this.db.marks.findOne({ answerId: { $in: answers.map((a) => a._id) } })) {
        throw new BadRequestException('Total marks cannot change after marking has begun.');
      }
    }
    const instructions = await this.newInstructions(me, body.instructions);
    await this.db.exams.updateOne({ _id: exam._id }, { $set: instructions === undefined ? next : { ...next, instructions } });
    if (instructions) await this.db.pendingUploads.deleteOne({ _id: instructions });
    if (instructions !== undefined && exam.instructions) await this.storage.remove([exam.instructions]);
  }

  /** The file is uploaded first and named when the exam is saved, so a failed upload never leaves an exam without it. */
  @AdminOnly() @Post('instructions/uploads')
  async startInstructions(@Me() me: User, @Body() body: Record<string, unknown>) {
    if (body?.type !== 'pdf') throw new BadRequestException('Instructions must be a PDF or images.');
    const pathname = `instructions/${randomUUID()}.pdf`;
    await this.db.pendingUploads.insertOne({ _id: pathname, userId: me._id, kind: 'instructions', type: 'pdf', createdAt: new Date() });
    return { pathname, token: await this.storage.uploadToken(pathname) };
  }

  @Get('exams/:id/instructions')
  async instructions(@Param('id') id: string) {
    const exam = await this.db.exam(id);
    if (!exam.instructions) throw new NotFoundException('This exam has no instructions file.');
    return send(await this.read(exam.instructions), 'pdf', `${exam.title} instructions`);
  }

  @Get('exams/:id')
  async detail(@Param('id') id: string, @Me() me: User) {
    const { _id, instructions, ...exam } = await this.db.exam(id);
    const mine = { examId: _id, userId: me._id };
    const mcq = exam.type === 'mcq';
    const [question, answer, questionCount] = await Promise.all([
      (mcq ? this.db.mcqSets : this.db.questions).findOne(mine), (mcq ? this.db.mcqAnswers : this.db.answers).findOne(mine),
      (mcq ? this.db.mcqSets : this.db.questions).countDocuments({ examId: _id }),
    ]);
    return {
      now: new Date(), id: _id, ...exam, hasInstructions: !!instructions, questionCount, filesDeleted: !mcq && exam.markingDeadline < filesExpireBefore(),
      myQuestion: question && { submittedAt: question.submittedAt },
      myAnswer: answer && { id: answer._id, submittedAt: answer.submittedAt, submitted: 'submitted' in answer },
    };
  }

  // --- Questions ---

  /** Step 1 of sending a file: permission for the browser to upload it to storage. Step 2 is one of the two submit routes. */
  @UserOnly() @Post('exams/:id/uploads')
  async startUpload(@Param('id') id: string, @Me() me: User, @Body() body: Record<string, unknown> = {}) {
    const exam = await this.db.exam(id, 'written');
    const { kind, type } = body;
    if (kind !== 'question' && kind !== 'answer') throw new BadRequestException('Unknown kind of upload.');
    if (type !== 'pdf' && !(kind === 'answer' && (type === 'doc' || type === 'docx'))) throw new BadRequestException('This file type is not accepted.');
    checkOpen(exam, kind);
    const pathname = `exams/${exam._id}/${randomUUID()}.${type}`;
    await this.db.pendingUploads.insertOne({ _id: pathname, examId: exam._id, userId: me._id, kind, type, createdAt: new Date() });
    return { pathname, token: await this.storage.uploadToken(pathname) };
  }

  @UserOnly() @Post('exams/:id/question') @HttpCode(204)
  async submitQuestion(@Param('id') id: string, @Me() me: User, @Body() body: Record<string, unknown>) {
    await this.submit(await this.db.exam(id, 'written'), me, 'question', body?.pathname);
  }

  @UserOnly() @Get('exams/:id/question')
  async myQuestion(@Param('id') id: string, @Me() me: User) {
    const question = await this.db.questions.findOne({ examId: toId(id), userId: me._id });
    if (!question) throw new NotFoundException('You have not sent questions for this exam.');
    return send(await this.read(question.file), 'pdf', 'My questions');
  }

  @Get('exams/:id/questions.pdf')
  async questionPaper(@Param('id') id: string, @Me() me: User) {
    const exam = await this.db.exam(id);
    if (me.role !== 'admin' && new Date() < exam.startsAt) throw new ForbiddenException('The question paper opens when the exam starts.');
    const questions = await this.db.questions.find({ examId: exam._id }).sort({ _id: 1 }).toArray();
    if (!questions.length) throw new NotFoundException('Nobody sent questions for this exam.');
    // Everyone opens the paper at the same moment, so the latest merge is kept and shared.
    const key = questions.map((q) => q.file).join();
    if (this.lastMerge?.key !== key) {
      const pdf = Promise.all(questions.map(async (q) => ({ kind: 'pdf' as const, bytes: await this.read(q.file) }))).then(mergePdf);
      this.lastMerge = { key, pdf };
      pdf.catch(() => { this.lastMerge = undefined; });
    }
    return send(await this.lastMerge.pdf, 'pdf', `${exam.title} questions`);
  }

  // --- Answers and marking ---

  @UserOnly() @Post('exams/:id/answer') @HttpCode(204)
  async submitAnswer(@Param('id') id: string, @Me() me: User, @Body() body: Record<string, unknown>) {
    const answer = await this.submit(await this.db.exam(id, 'written'), me, 'answer', body?.pathname);
    // Only possible if the admin reopened answers: old marks were for a different script.
    await this.db.marks.deleteMany({ answerId: answer._id });
  }

  @Get('answers/:id/file')
  async answerFile(@Param('id') id: string, @Me() me: User) {
    const { answer, exam } = await this.answer(id);
    if (me.role !== 'admin' && !answer.userId.equals(me._id) && new Date() < exam.answerDeadline) {
      throw new ForbiddenException('Scripts open to markers after the answer deadline.');
    }
    const author = await this.db.users.findOne({ _id: answer.userId });
    return send(await this.read(answer.file), answer.type, `${author?.name} answers`);
  }

  @UserOnly() @Get('exams/:id/to-mark')
  async toMark(@Param('id') id: string, @Me() me: User) {
    const exam = await this.db.exam(id);
    if (new Date() < exam.answerDeadline) return [];
    const answers = await this.db.answers.find({ examId: exam._id, userId: { $ne: me._id } }).sort({ _id: 1 }).toArray();
    const [names, marks] = await Promise.all([
      this.db.names(), this.db.marks.find({ markerId: me._id, answerId: { $in: answers.map((a) => a._id) } }).toArray(),
    ]);
    return answers.map((a) => ({
      id: a._id, name: names.get(String(a.userId)), type: a.type, myMark: marks.find((m) => m.answerId.equals(a._id))?.mark ?? null,
    }));
  }

  @UserOnly() @Put('answers/:id/mark') @HttpCode(204)
  async mark(@Param('id') id: string, @Me() me: User, @Body() body: Record<string, unknown> = {}) {
    const { answer, exam } = await this.answer(id);
    if (answer.userId.equals(me._id)) throw new ForbiddenException('You cannot mark your own script.');
    const now = new Date();
    if (now < exam.answerDeadline) throw new ForbiddenException('Marking has not opened.');
    if (now >= exam.markingDeadline) throw new ForbiddenException('The marking deadline has passed.');
    const mark = body.mark;
    if (typeof mark !== 'number' || !(mark >= 0 && mark <= exam.totalMarks)) {
      throw new BadRequestException(`The mark must be from 0 to ${exam.totalMarks}.`);
    }
    await this.db.marks.updateOne({ answerId: answer._id, markerId: me._id }, { $set: { mark } }, { upsert: true });
  }

  // --- Results ---

  @Get('exams/:id/results')
  async results(@Param('id') id: string, @Me() me: User) {
    const exam = await this.db.exam(id);
    if (new Date() < exam.markingDeadline) throw new ForbiddenException('Results open after the marking deadline.');
    const isMe = (r: { userId: ObjectId }) => r.userId.equals(me._id);
    if (exam.type === 'mcq') {
      return rank(await mcqScores(this.db, exam)).map((r) => ({
        name: r.name, average: r.average, position: r.position, correct: r.correct, wrong: r.wrong, total: r.total, isMe: isMe(r),
      }));
    }
    return rank(await this.scripts(exam)).map((r) => ({
      name: r.name, average: r.average, position: r.position, markCount: r.marks.length, isMe: isMe(r),
    }));
  }

  @AdminOnly() @Get('exams/:id/submissions')
  async submissions(@Param('id') id: string) {
    const exam = await this.db.exam(id);
    if (exam.type === 'mcq') {
      const [names, sets, scores] = await Promise.all([
        this.db.names(), this.db.mcqSets.find({ examId: exam._id }).sort({ _id: 1 }).toArray(), mcqScores(this.db, exam),
      ]);
      return { questionsFrom: sets.map((s) => names.get(String(s.userId))), answeredBy: scores.map((s) => s.name), answers: [] };
    }
    const [names, questions, scripts] = await Promise.all([
      this.db.names(), this.db.questions.find({ examId: exam._id }).sort({ _id: 1 }).toArray(), this.scripts(exam),
    ]);
    return {
      questionsFrom: questions.map((q) => names.get(String(q.userId))),
      answers: scripts.map((s) => ({ id: s.id, name: s.name, marks: s.markedBy })),
    };
  }

  // --- Shared ---

  private async answer(id: string) {
    const answer = await this.db.answers.findOne({ _id: toId(id) });
    if (!answer) throw new NotFoundException('Script not found.');
    return { answer, exam: await this.db.exam(String(answer.examId)) };
  }

  private async scripts(exam: Exam) {
    const answers = await this.db.answers.find({ examId: exam._id }).sort({ _id: 1 }).toArray();
    const [names, marks] = await Promise.all([
      this.db.names(), this.db.marks.find({ answerId: { $in: answers.map((a) => a._id) } }).toArray(),
    ]);
    return answers.map((a) => {
      const received = marks.filter((m) => m.answerId.equals(a._id));
      return {
        id: a._id, userId: a.userId, name: names.get(String(a.userId)) ?? 'Unknown', marks: received.map((m) => m.mark),
        markedBy: received.map((m) => ({ name: names.get(String(m.markerId)), mark: m.mark })),
      };
    });
  }

  /** What to do with an exam's instructions: undefined keeps them, null removes them, and a path is a checked new file. */
  private async newInstructions(me: User, pathname: unknown) {
    if (pathname === undefined || pathname === null) return pathname;
    const upload = await this.db.pendingUploads.findOne({ _id: String(pathname), userId: me._id, kind: 'instructions' });
    if (!upload) throw new BadRequestException('Upload the instructions file first.');
    await checkFile('pdf', await this.storage.read(upload._id));
    return upload._id;
  }

  private read(file: string | null) {
    if (!file) throw new NotFoundException('This file was deleted 30 days after the exam ended.');
    return this.storage.read(file);
  }

  /** Checks an uploaded file and makes it the user's submission. The old file goes last, so a failure never loses a submission. */
  private async submit(exam: Exam, me: User, kind: 'question' | 'answer', pathname: unknown) {
    checkOpen(exam, kind);
    const upload = await this.db.pendingUploads.findOne({ _id: String(pathname), examId: exam._id, userId: me._id, kind });
    if (!upload) throw new BadRequestException('Upload the file first.');
    await checkFile(upload.type, await this.storage.read(upload._id));
    checkOpen(exam, kind);
    const into: Collection<Upload> = kind === 'question' ? this.db.questions : this.db.answers;
    const key = { examId: exam._id, userId: me._id };
    const old = await into.findOneAndUpdate(key, { $set: { file: upload._id, type: upload.type, submittedAt: new Date() } }, { upsert: true });
    await this.db.pendingUploads.deleteOne({ _id: upload._id });
    if (old?.file && old.file !== upload._id) await this.storage.remove([old.file]);
    return old ?? (await into.findOne(key))!;
  }
}
