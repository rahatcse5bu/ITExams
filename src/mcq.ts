import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Put } from '@nestjs/common';
import { Me, text, UserOnly } from './auth.js';
import { Db, type Exam, type McqQuestion, type User } from './db.js';
import { ObjectId } from 'mongodb';

function questionsInput(value: unknown): McqQuestion[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new BadRequestException('Send 1 to 100 questions.');
  return value.map((q: Record<string, unknown> | null, i) => {
    const n = `Question ${i + 1}`;
    if (!Array.isArray(q?.options) || q.options.length !== 4) throw new BadRequestException(`${n} needs four options.`);
    const options = q.options.map((o, j) => text(o, `${n}, option ${'ABCD'[j]}`, 300));
    if (new Set(options).size !== 4) throw new BadRequestException(`${n} has two options that are the same.`);
    if (![0, 1, 2, 3].includes(q.correct as number)) throw new BadRequestException(`${n} needs a correct option.`);
    return { id: String(new ObjectId()), text: text(q.text, n, 2000), options, correct: q.correct as number };
  });
}

function checkRunning(exam: Exam) {
  const now = new Date();
  if (now < exam.startsAt) throw new ForbiddenException('The exam has not started.');
  if (now >= exam.answerDeadline) throw new ForbiddenException('The answer deadline has passed.');
  return now;
}

export async function mcqScores(db: Db, exam: Exam) {
  const [sets, answers, names] = await Promise.all([
    db.mcqSets.find({ examId: exam._id }).toArray(), db.mcqAnswers.find({ examId: exam._id }).toArray(), db.names(),
  ]);
  const questions = sets.flatMap((s) => s.questions);
  const total = questions.length;
  return answers.map((a) => {
    const answered = questions.filter((q) => a.choices[q.id] !== undefined);
    const correct = answered.filter((q) => a.choices[q.id] === q.correct).length;
    const wrong = answered.length - correct;
    const points = correct - wrong * (exam.negativeMarks ?? 0);
    return { userId: a.userId, name: names.get(String(a.userId)) ?? 'Unknown', marks: total ? [(points / total) * exam.totalMarks] : [], correct, wrong, total };
  });
}

@Controller('api/exams/:id')
export class McqController {
  constructor(@Inject(Db) private db: Db) {}

  @UserOnly() @Get('my-mcq')
  async mine(@Param('id') id: string, @Me() me: User) {
    const exam = await this.db.exam(id, 'mcq');
    return (await this.db.mcqSets.findOne({ examId: exam._id, userId: me._id }))?.questions ?? [];
  }

  @UserOnly() @Put('my-mcq') @HttpCode(204)
  async save(@Param('id') id: string, @Me() me: User, @Body() body: Record<string, unknown> = {}) {
    const exam = await this.db.exam(id, 'mcq');
    if (new Date() >= exam.questionDeadline) throw new ForbiddenException('The question deadline has passed.');
    const questions = questionsInput(body.questions);
    await this.db.mcqSets.updateOne({ examId: exam._id, userId: me._id }, { $set: { questions, submittedAt: new Date() } }, { upsert: true });
  }

  /** Everyone's questions as one paper. Correct options are included only for the admin, or once results are out. */
  @Get('mcq')
  async paper(@Param('id') id: string, @Me() me: User) {
    const exam = await this.db.exam(id, 'mcq');
    const now = new Date();
    const admin = me.role === 'admin';
    if (!admin && now < exam.startsAt) throw new ForbiddenException('The questions open when the exam starts.');
    const [sets, answer] = await Promise.all([
      this.db.mcqSets.find({ examId: exam._id }).sort({ _id: 1 }).toArray(),
      this.db.mcqAnswers.findOne({ examId: exam._id, userId: me._id }),
    ]);
    const showCorrect = admin || now >= exam.answerDeadline;
    const questions = sets.flatMap((s) => s.questions);
    if (exam.shuffle && !admin) {
      // Sorting by a hash gives each user their own order, and the same one on every visit.
      const order = new Map(questions.map((q) => [q.id, createHash('sha256').update(`${me._id}${q.id}`).digest('hex')]));
      questions.sort((a, b) => (order.get(a.id)! < order.get(b.id)! ? -1 : 1));
    }
    return questions.map(({ correct, ...q }) => ({
      ...q, choice: answer?.choices[q.id] ?? null, ...(showCorrect ? { correct } : {}),
    }));
  }

  /** Each choice is saved as it is made, so a deadline or a closed tab never loses the rest. */
  @UserOnly() @Put('mcq/:questionId') @HttpCode(204)
  async choose(@Param('id') id: string, @Param('questionId') questionId: string, @Me() me: User, @Body() body: Record<string, unknown> = {}) {
    const exam = await this.db.exam(id, 'mcq');
    const now = checkRunning(exam);
    if (![null, 0, 1, 2, 3].includes(body.choice as number | null)) throw new BadRequestException('Choose one of the four options.');
    // Matching a stored question also makes the id safe to use in the field path below.
    if (!await this.db.mcqSets.findOne({ examId: exam._id, 'questions.id': questionId })) throw new NotFoundException('Question not found.');
    const mine = { examId: exam._id, userId: me._id };
    const field = `choices.${questionId}`;
    // Null clears the answer, so a wrong tap need not lose marks.
    if (body.choice === null) await this.db.mcqAnswers.updateOne(mine, { $unset: { [field]: 1 }, $set: { submittedAt: now } });
    else await this.db.mcqAnswers.updateOne(mine, { $set: { [field]: body.choice as number, submittedAt: now } }, { upsert: true });
  }

  /** Tells everyone this user has finished. Choices are already saved, and can still change until the deadline. */
  @UserOnly() @Put('mcq-submission') @HttpCode(204)
  async submit(@Param('id') id: string, @Me() me: User) {
    const exam = await this.db.exam(id, 'mcq');
    const submittedAt = checkRunning(exam);
    await this.db.mcqAnswers.updateOne({ examId: exam._id, userId: me._id }, { $set: { submitted: true, submittedAt }, $setOnInsert: { choices: {} } }, { upsert: true });
  }
}
