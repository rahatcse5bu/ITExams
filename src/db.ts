import { BadRequestException, Injectable, NotFoundException, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { MongoClient, ObjectId } from 'mongodb';
import { hashPassword } from './password.js';

export type Role = 'admin' | 'user';
export interface User { _id: ObjectId; name: string; login: string; passwordHash: string; role: Role }
export type ExamType = 'written' | 'mcq';
export interface Exam {
  _id: ObjectId; type: ExamType; title: string; details: string; totalMarks: number;
  questionDeadline: Date; startsAt: Date; answerDeadline: Date; markingDeadline: Date;
  /** MCQ only: the share of one question's marks that a wrong answer loses. Missing on older exams, which lose nothing. */
  negativeMarks?: number;
  /** MCQ only: each user gets the questions in their own order. */
  shuffle?: boolean;
  /** Path of the PDF that goes with the details. */
  instructions?: string | null;
}
export interface Upload { _id: ObjectId; examId: ObjectId; userId: ObjectId; /** Null once the file has been deleted. */ file: string | null; type: FileType; submittedAt: Date }
export interface PendingUpload { _id: string; /** Missing for instructions, which are uploaded before their exam exists. */ examId?: ObjectId; userId: ObjectId; kind: 'question' | 'answer' | 'instructions'; type: FileType; createdAt: Date }
export interface LoginAttempts { _id: string; count: number; expiresAt: Date }
export interface Mark { _id: ObjectId; answerId: ObjectId; markerId: ObjectId; mark: number }
export interface McqQuestion { id: string; text: string; options: string[]; correct: number }
export interface McqSet { _id: ObjectId; examId: ObjectId; userId: ObjectId; questions: McqQuestion[]; submittedAt: Date }
export interface McqAnswer { _id: ObjectId; examId: ObjectId; userId: ObjectId; choices: Record<string, number>; submittedAt: Date; /** Set by the submit button. Answers count without it. */ submitted?: boolean }
export interface Counter { _id: string; value: number }
export type FileType = 'pdf' | 'doc' | 'docx';

/** Files of exams whose marking ended before this moment are deleted. */
export const filesExpireBefore = () => new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

export function toId(id: string) {
  if (!/^[0-9a-f]{24}$/i.test(id)) throw new NotFoundException('Not found.');
  return new ObjectId(id);
}

@Injectable()
export class Db implements OnModuleInit, OnApplicationShutdown {
  // Fails within 8 seconds, because Vercel stops a slow start before the default 30 and then logs nothing.
  private client = new MongoClient(required('MONGODB_URI'), { maxPoolSize: 10, serverSelectionTimeoutMS: 8000 });
  // Uses the database named in the connection string, or "itexams" when it names none.
  private db = this.client.db(this.client.options.dbName === 'test' ? 'itexams' : undefined);
  users = this.db.collection<User>('users');
  exams = this.db.collection<Exam>('exams');
  questions = this.db.collection<Upload>('questions');
  answers = this.db.collection<Upload>('answers');
  marks = this.db.collection<Mark>('marks');
  mcqSets = this.db.collection<McqSet>('mcqSets');
  mcqAnswers = this.db.collection<McqAnswer>('mcqAnswers');
  pendingUploads = this.db.collection<PendingUpload>('pendingUploads');
  loginAttempts = this.db.collection<LoginAttempts>('loginAttempts');
  counters = this.db.collection<Counter>('counters');

  async onModuleInit() {
    await Promise.all([
      this.users.createIndex({ login: 1 }, { unique: true }),
      this.questions.createIndex({ examId: 1, userId: 1 }, { unique: true }),
      this.answers.createIndex({ examId: 1, userId: 1 }, { unique: true }),
      this.mcqSets.createIndex({ examId: 1, userId: 1 }, { unique: true }),
      this.mcqAnswers.createIndex({ examId: 1, userId: 1 }, { unique: true }),
      this.loginAttempts.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.marks.createIndex({ answerId: 1, markerId: 1 }, { unique: true }),
    ]);
    if (await this.users.findOne({ role: 'admin' })) return;
    const password = required('ADMIN_PASSWORD');
    if (password.length < 8) throw new Error('ADMIN_PASSWORD must have at least 8 characters.');
    await this.users.insertOne({
      _id: new ObjectId(), name: 'Admin', login: required('ADMIN_LOGIN').trim().toLowerCase(),
      passwordHash: await hashPassword(password), role: 'admin',
    });
  }

  onApplicationShutdown() { return this.client.close(); }

  async exam(id: string, type?: ExamType): Promise<Exam> {
    const exam = await this.exams.findOne({ _id: toId(id) });
    if (!exam) throw new NotFoundException('Exam not found.');
    if (type && exam.type !== type) throw new BadRequestException(`This is not ${type === 'mcq' ? 'an MCQ' : 'a written'} exam.`);
    return exam;
  }

  /** "IT Exam-0001", "IT Exam-0002" and so on, counted separately for each type. The database counts, so two exams of a type never share a number. */
  async nextExamTitle(type: ExamType) {
    // Written exams keep the id from when both types shared one counter.
    const counter = await this.counters.findOneAndUpdate({ _id: type === 'mcq' ? 'mcq' : 'exam' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' });
    return `IT Exam-${String(counter!.value).padStart(4, '0')}`;
  }

  async names() {
    return new Map((await this.users.find().toArray()).map((u) => [String(u._id), u.name]));
  }
}

export function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Set it in .env (see .env.example).`);
  return value;
}
