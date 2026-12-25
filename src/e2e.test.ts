import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getPayloadFromClientToken } from '@vercel/blob/client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { PDFDocument } from 'pdf-lib';

let mongo: MongoMemoryServer;
let app: NestExpressApplication;
let base: string;
const blobs = new Map<string, Buffer>(); // stands in for Vercel Blob

before(async () => {
  mongo = await MongoMemoryServer.create();
  Object.assign(process.env, { MONGODB_URI: mongo.getUri('itexams-test'), JWT_SECRET: 'test', ADMIN_LOGIN: 'Boss', ADMIN_PASSWORD: 'boss-password', BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_store_secret', CRON_SECRET: 'cron-secret' });
  const { AppModule, configure } = await import('./app.module.js');
  app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] });
  configure(app);
  const { Storage } = await import('./storage.js');
  Object.assign(app.get(Storage), {
    read: async (path: string) => blobs.get(path)!,
    remove: async (paths: string[]) => { paths.forEach((p) => blobs.delete(p)); },
  });
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api`;
});
after(async () => { await app?.close(); await mongo?.stop(); });

async function login(login: string, password: string) {
  const res = await fetch(`${base}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, password }) });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const bytes = Buffer.from(await r.arrayBuffer());
    const json = r.headers.get('content-type')?.includes('json') ? JSON.parse(bytes.toString()) : undefined;
    return { status: r.status, bytes, json };
  };
}
type Client = Awaited<ReturnType<typeof login>>;
/** Does what the browser does: asks to upload, stores the file, then submits it. Returns the first failing status. */
async function sendFile(user: Client, exam: string, kind: 'question' | 'answer', pages: number, content?: Buffer) {
  const start = await user('POST', `/exams/${exam}/uploads`, { kind, type: 'pdf' });
  if (start.status !== 201) return start.status;
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  blobs.set(start.json.pathname, content ?? Buffer.from(await doc.save()));
  return (await user('POST', `/exams/${exam}/${kind}`, { pathname: start.json.pathname })).status;
}
const MIN = 60_000;
/** Dates placed so that `now` falls in the wanted phase. */
function dates(phase: 'questions' | 'exam' | 'marking' | 'results') {
  const start = Date.now() - { questions: 0, exam: 2, marking: 3, results: 4 }[phase] * 10 * MIN + 5 * MIN;
  const at = (n: number) => new Date(start + n * 10 * MIN).toISOString();
  return { questionDeadline: at(0), startsAt: at(1), answerDeadline: at(2), markingDeadline: at(3) };
}

test('a whole exam, with every phase enforced', async () => {
  assert.equal((await fetch(`${base}/exams`)).status, 401);
  const admin = await login('boss', 'boss-password');
  for (const n of ['ana', 'bo', 'cy']) assert.equal((await admin('POST', '/users', { name: n, login: n, password: 'password-1' })).status, 201);
  assert.equal((await admin('POST', '/users', { name: 'x', login: 'ANA', password: 'password-1' })).status, 409);
  const [ana, bo, cy] = await Promise.all(['ana', 'bo', 'cy'].map((n) => login(n, 'password-1')));

  const info = { type: 'written', details: 'Ch 1', totalMarks: 50 };
  assert.equal((await ana('POST', '/exams', { ...info, ...dates('questions') })).status, 403);
  assert.equal((await admin('POST', '/exams', { ...info, ...dates('questions'), startsAt: new Date(0).toISOString() })).status, 400);
  const { id } = (await admin('POST', '/exams', { ...info, ...dates('questions') })).json;
  const phase = async (p: Parameters<typeof dates>[0]) => assert.equal((await admin('PUT', `/exams/${id}`, { ...info, ...dates(p) })).status, 204);

  // Titles are numbered: refused exams use no number, edits keep the title, and simultaneous exams never share one.
  const title = async (examId: string) => (await admin('GET', `/exams/${examId}`)).json.title;
  await phase('questions');
  assert.equal(await title(id), 'IT Exam-0001');
  const more = await Promise.all([1, 2, 3].map(() => admin('POST', '/exams', { ...info, ...dates('questions') })));
  assert.deepEqual((await Promise.all(more.map((r) => title(r.json.id)))).sort(), ['IT Exam-0002', 'IT Exam-0003', 'IT Exam-0004']);
  // MCQ exams have their own numbers.
  const mcq = await admin('POST', '/exams', { ...info, type: 'mcq', negativeMarks: 0, ...dates('questions') });
  assert.equal(await title(mcq.json.id), 'IT Exam-0001');

  // Questions: replaceable, hidden until the start.
  assert.equal(await sendFile(ana, id, 'question', 5), 204);
  assert.equal(await sendFile(ana, id, 'question', 1), 204);
  assert.equal(await sendFile(bo, id, 'question', 2), 204);
  assert.equal((await ana('GET', `/exams/${id}/questions.pdf`)).status, 403);
  assert.equal(await sendFile(ana, id, 'answer', 1), 403);
  assert.equal(await sendFile(admin, id, 'question', 1), 403);

  // The exam list shows who has sent questions, then who has sent answers.
  const sent = async (u: typeof ana) => (await u('GET', '/exams')).json.exams.find((e: { id: string }) => e.id === id).sent;
  assert.deepEqual(await sent(ana), { mine: true, people: 3, others: ['bo'] });
  assert.deepEqual(await sent(cy), { mine: false, people: 3, others: ['ana', 'bo'] });

  // A bad file, and someone else's upload, are both refused.
  assert.equal(await sendFile(cy, id, 'question', 1, Buffer.from('%PDF-1.7 broken')), 400);
  const stolen = (await cy('POST', `/exams/${id}/uploads`, { kind: 'question', type: 'pdf' })).json;
  assert.deepEqual([getPayloadFromClientToken(stolen.token).pathname, getPayloadFromClientToken(stolen.token).maximumSizeInBytes], [stolen.pathname, 50 * 1024 * 1024]);
  assert.equal((await bo('POST', `/exams/${id}/question`, { pathname: stolen.pathname })).status, 400);
  assert.equal((await cy('POST', `/exams/${id}/uploads`, { kind: 'question', type: 'docx' })).status, 400);

  await phase('exam');
  assert.equal(await sendFile(ana, id, 'question', 1), 403);
  assert.deepEqual(await sent(ana), { mine: false, people: 3, others: [] });
  const paper = await cy('GET', `/exams/${id}/questions.pdf`);
  assert.equal((await PDFDocument.load(paper.bytes)).getPageCount(), 3);
  for (const u of [ana, bo]) assert.equal(await sendFile(u, id, 'answer', 1), 204);
  assert.deepEqual(await sent(cy), { mine: false, people: 3, others: ['ana', 'bo'] });
  const anaScript = (await ana('GET', `/exams/${id}`)).json.myAnswer.id;
  assert.equal((await ana('GET', `/answers/${anaScript}/file`)).status, 200);
  assert.equal((await bo('GET', `/answers/${anaScript}/file`)).status, 403);
  assert.equal((await bo('PUT', `/answers/${anaScript}/mark`, { mark: 1 })).status, 403);
  assert.deepEqual((await bo('GET', `/exams/${id}/to-mark`)).json, []);

  await phase('marking');
  assert.equal(await sendFile(ana, id, 'answer', 1), 403);
  assert.deepEqual((await ana('GET', `/exams/${id}/to-mark`)).json.map((s: { name: string }) => s.name), ['bo']);
  assert.equal((await bo('GET', `/answers/${anaScript}/file`)).status, 200);
  assert.equal((await ana('PUT', `/answers/${anaScript}/mark`, { mark: 50 })).status, 403);
  for (const mark of [51, -1, '5', null]) assert.equal((await bo('PUT', `/answers/${anaScript}/mark`, { mark })).status, 400);
  await bo('PUT', `/answers/${anaScript}/mark`, { mark: 10 });
  assert.equal((await bo('PUT', `/answers/${anaScript}/mark`, { mark: 40 })).status, 204);
  assert.equal((await cy('PUT', `/answers/${anaScript}/mark`, { mark: 45 })).status, 204);
  assert.equal((await ana('GET', `/exams/${id}/results`)).status, 403);
  assert.equal((await ana('GET', `/exams/${id}/submissions`)).status, 403);
  assert.equal((await admin('PUT', `/exams/${id}`, { ...info, totalMarks: 20, ...dates('marking') })).status, 400);

  await phase('results');
  assert.equal(await sent(ana), undefined);
  assert.equal((await bo('PUT', `/answers/${anaScript}/mark`, { mark: 0 })).status, 403);
  assert.deepEqual((await ana('GET', `/exams/${id}/results`)).json, [
    { name: 'ana', average: 42.5, position: 1, markCount: 2, isMe: true },
    { name: 'bo', average: null, position: null, markCount: 0, isMe: false },
  ]);
  const seen = (await admin('GET', `/exams/${id}/submissions`)).json;
  assert.deepEqual(seen.questionsFrom, ['ana', 'bo']);
  assert.deepEqual(seen.answers[0].marks, [{ name: 'bo', mark: 40 }, { name: 'cy', mark: 45 }]);

  // A password reset ends old sessions.
  const { id: cyId } = (await admin('GET', '/users')).json.find((u: { login: string }) => u.login === 'cy');
  assert.equal((await admin('POST', `/users/${cyId}/password`, { password: 'password-2' })).status, 204);
  assert.equal((await cy('GET', '/me')).status, 401);
  await login('cy', 'password-2');
});

test('an MCQ exam: merged questions, hidden answers, automatic marks', async () => {
  const admin = await login('boss', 'boss-password');
  for (const n of ['dee', 'eli', 'fay']) await admin('POST', '/users', { name: n, login: n, password: 'password-1' });
  const [dee, eli, fay] = await Promise.all(['dee', 'eli', 'fay'].map((n) => login(n, 'password-1')));
  const mcqDates = (p: Parameters<typeof dates>[0]) => ({ ...dates(p), markingDeadline: undefined });
  const info = { type: 'mcq', details: '', totalMarks: 30, negativeMarks: 0.25 };
  assert.equal((await admin('POST', '/exams', { ...info, type: 'x', ...mcqDates('questions') })).status, 400);
  for (const negativeMarks of [undefined, -1, 1.5, '0.25']) assert.equal((await admin('POST', '/exams', { ...info, negativeMarks, ...mcqDates('questions') })).status, 400);
  const { id } = (await admin('POST', '/exams', { ...info, ...mcqDates('questions') })).json;
  const phase = async (p: Parameters<typeof dates>[0]) => assert.equal((await admin('PUT', `/exams/${id}`, { ...info, ...mcqDates(p) })).status, 204);
  const q = (text: string, correct: unknown, options = ['a', 'b', 'c', 'd']) => ({ text, options, correct });

  for (const bad of [[], [q('x', 4)], [q('', 1)], [q('x', 1, ['a', 'a', 'b', 'c'])], [q('x', 1, ['a', 'b'])], [null]]) {
    assert.equal((await dee('PUT', `/exams/${id}/my-mcq`, { questions: bad })).status, 400);
  }
  assert.equal((await dee('PUT', `/exams/${id}/my-mcq`, { questions: Array.from({ length: 100 }, () => q('ক'.repeat(2000), 0)) })).status, 204);
  assert.equal((await dee('PUT', `/exams/${id}/my-mcq`, { questions: [q('d1', 0), q('d2', 1)] })).status, 204);
  assert.equal((await eli('PUT', `/exams/${id}/my-mcq`, { questions: [q('e1', 2)] })).status, 204);
  assert.equal(await sendFile(dee, id, 'question', 1), 400);
  assert.equal((await fay('GET', `/exams/${id}/mcq`)).status, 403);

  await phase('exam');
  assert.equal((await dee('PUT', `/exams/${id}/my-mcq`, { questions: [q('late', 0)] })).status, 403);
  const paper = (await fay('GET', `/exams/${id}/mcq`)).json;
  assert.deepEqual(paper.map((x: { text: string }) => x.text), ['d1', 'd2', 'e1']);
  assert.ok(paper.every((x: object) => !('correct' in x)));
  // Writers get their own questions too, so everyone answers the same paper.
  assert.deepEqual((await dee('GET', `/exams/${id}/mcq`)).json, paper);
  const [d1, d2, e1] = paper.map((x: { id: string }) => x.id);
  const choose = async (u: typeof dee, question: string, choice: unknown) => (await u('PUT', `/exams/${id}/mcq/${question}`, { choice })).status;
  assert.equal(await choose(fay, d1, 7), 400);
  assert.equal(await choose(fay, 'x.y', 1), 404);
  assert.deepEqual(await Promise.all([choose(fay, d1, 0), choose(fay, d2, 1)]), [204, 204]);
  await choose(fay, e1, 2);
  assert.equal(await choose(fay, e1, 3), 204);
  const submit = async (u: typeof dee) => (await u('PUT', `/exams/${id}/mcq-submission`)).status;
  assert.deepEqual([await submit(fay), await submit(dee)], [204, 204]);
  assert.equal(await choose(dee, d1, 0), 204);
  assert.equal(await choose(dee, e1, 2), 204);
  // Clearing works before anything is answered, and a cleared answer is not a wrong one.
  assert.equal(await choose(eli, d2, null), 204);
  assert.equal(await choose(eli, d2, 3), 204);
  assert.equal(await choose(eli, d2, null), 204);
  assert.equal((await eli('GET', `/exams/${id}/mcq`)).json[1].choice, null);
  assert.equal(await choose(eli, d1, 0), 204);
  assert.deepEqual((await dee('GET', '/exams')).json.exams.find((e: { id: string }) => e.id === id).sent, { mine: true, people: 6, others: ['fay'] });
  assert.equal((await eli('GET', `/exams/${id}`)).json.myAnswer.submitted, false);
  assert.equal((await fay('GET', `/exams/${id}/results`)).status, 403);

  await phase('results');
  assert.equal(await choose(fay, e1, 2), 403);
  assert.equal(await submit(eli), 403);
  assert.equal((await fay('GET', `/exams/${id}/mcq`)).json[2].correct, 2);
  assert.deepEqual((await fay('GET', `/exams/${id}/results`)).json, [
    { name: 'dee', average: 20, position: 1, correct: 2, wrong: 0, total: 3, isMe: false },
    { name: 'fay', average: 17.5, position: 2, correct: 2, wrong: 1, total: 3, isMe: true },
    { name: 'eli', average: 10, position: 3, correct: 1, wrong: 0, total: 3, isMe: false },
  ]);
});

test('shuffled MCQ questions: a steady order of their own for each user', async () => {
  const admin = await login('boss', 'boss-password');
  const [dee, eli] = await Promise.all(['dee', 'eli'].map((n) => login(n, 'password-1')));
  const info = { type: 'mcq', details: '', totalMarks: 10, negativeMarks: 0, shuffle: true };
  const { id } = (await admin('POST', '/exams', { ...info, ...dates('questions') })).json;
  const written = Array.from({ length: 20 }, (_, i) => `q${i}`);
  await dee('PUT', `/exams/${id}/my-mcq`, { questions: written.map((text) => ({ text, options: ['a', 'b', 'c', 'd'], correct: 0 })) });
  await admin('PUT', `/exams/${id}`, { ...info, ...dates('exam') });
  const order = async (u: typeof dee) => (await u('GET', `/exams/${id}/mcq`)).json.map((x: { text: string }) => x.text);
  const [first, other] = [await order(dee), await order(eli)];
  assert.notDeepEqual(first, written);
  assert.notDeepEqual(first, other);
  assert.deepEqual([...first].sort(), [...written].sort());
  assert.deepEqual(await order(dee), first);
  assert.deepEqual(await order(admin), written);
  await admin('PUT', `/exams/${id}`, { ...info, shuffle: false, ...dates('exam') });
  assert.deepEqual(await order(dee), written);
});

test('cleanup deletes files 30 days after marking ends, and keeps marks', async () => {
  const admin = await login('boss', 'boss-password');
  const [ana, bo] = await Promise.all(['ana', 'bo'].map((n) => login(n, 'password-1')));
  const cleanup = (secret: string) => fetch(`${base}/cron/cleanup`, { headers: { authorization: `Bearer ${secret}` } });
  const run = async () => { const res = await cleanup('cron-secret'); assert.equal(res.status, 200); return res.json(); };
  const make = async () => {
    const info = { type: 'written', details: '', totalMarks: 10 };
    const { id } = (await admin('POST', '/exams', { ...info, ...dates('questions') })).json;
    await sendFile(ana, id, 'question', 1);
    await admin('PUT', `/exams/${id}`, { ...info, ...dates('exam') });
    await sendFile(ana, id, 'answer', 1);
    await admin('PUT', `/exams/${id}`, { ...info, ...dates('marking') });
    const script = (await ana('GET', `/exams/${id}`)).json.myAnswer.id;
    await bo('PUT', `/answers/${script}/mark`, { mark: 7 });
    const endedDaysAgo = (days: number) => {
      const at = (h: number) => new Date(Date.now() - days * 86_400_000 - h * 3_600_000).toISOString();
      return admin('PUT', `/exams/${id}`, { ...info, questionDeadline: at(4), startsAt: at(3), answerDeadline: at(2), markingDeadline: at(1) });
    };
    return { id, script, endedDaysAgo };
  };
  const old = await make();
  const recent = await make();
  await old.endedDaysAgo(30);
  await recent.endedDaysAgo(29);

  assert.equal((await cleanup('wrong')).status, 401);
  assert.equal((await fetch(`${base}/cron/cleanup`)).status, 401);
  const before = blobs.size;
  assert.deepEqual(await run(), { deleted: 2, abandoned: 0 });
  assert.equal(blobs.size, before - 2);
  assert.deepEqual(await run(), { deleted: 0, abandoned: 0 });

  assert.equal((await ana('GET', `/answers/${old.script}/file`)).status, 404);
  assert.equal((await ana('GET', `/exams/${old.id}/questions.pdf`)).status, 404);
  assert.equal((await ana('GET', `/exams/${old.id}`)).json.filesDeleted, true);
  assert.equal((await ana('GET', `/exams/${old.id}/results`)).json[0].average, 7);
  assert.equal((await ana('GET', `/answers/${recent.script}/file`)).status, 200);
  assert.equal((await ana('GET', `/exams/${recent.id}`)).json.filesDeleted, false);
});

test('instructions: added, replaced, removed and cleaned up', async () => {
  const admin = await login('boss', 'boss-password');
  const ana = await login('ana', 'password-1');
  const start = async (content?: string) => {
    const { pathname } = (await admin('POST', '/instructions/uploads', { type: 'pdf' })).json;
    const doc = await PDFDocument.create();
    doc.addPage();
    blobs.set(pathname, content ? Buffer.from(content) : Buffer.from(await doc.save()));
    return pathname as string;
  };
  const info = { type: 'mcq', details: '', totalMarks: 10, negativeMarks: 0, ...dates('questions') };
  assert.equal((await ana('POST', '/instructions/uploads', { type: 'pdf' })).status, 403);
  assert.equal((await admin('POST', '/instructions/uploads', { type: 'docx' })).status, 400);
  assert.equal((await admin('POST', '/exams', { ...info, instructions: await start('not a pdf') })).status, 400);
  assert.equal((await admin('POST', '/exams', { ...info, instructions: 'instructions/made-up.pdf' })).status, 400);

  const first = await start();
  const { id } = (await admin('POST', '/exams', { ...info, instructions: first })).json;
  const seen = (await ana('GET', `/exams/${id}`)).json;
  assert.deepEqual([seen.hasInstructions, 'instructions' in seen], [true, false]);
  assert.equal((await ana('GET', `/exams/${id}/instructions`)).status, 200);
  await admin('PUT', `/exams/${id}`, info);
  assert.equal((await ana('GET', `/exams/${id}/instructions`)).status, 200);

  const second = await start();
  assert.equal((await admin('PUT', `/exams/${id}`, { ...info, instructions: second })).status, 204);
  assert.deepEqual([blobs.has(first), blobs.has(second)], [false, true]);
  assert.equal((await admin('PUT', `/exams/${id}`, { ...info, instructions: null })).status, 204);
  assert.equal(blobs.has(second), false);
  assert.equal((await ana('GET', `/exams/${id}/instructions`)).status, 404);

  const third = await start();
  const at = (h: number) => new Date(Date.now() - 31 * 86_400_000 + h * 3_600_000).toISOString();
  await admin('PUT', `/exams/${id}`, { ...info, instructions: third, questionDeadline: at(0), startsAt: at(1), answerDeadline: at(2) });
  await fetch(`${base}/cron/cleanup`, { headers: { authorization: 'Bearer cron-secret' } });
  assert.equal(blobs.has(third), false);
  assert.equal((await ana('GET', `/exams/${id}`)).json.hasInstructions, false);
});

test('blocks password guessing without locking out other logins', async () => {
  const attempt = async (login: string, password: string) =>
    (await fetch(`${base}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, password }) })).status;
  for (let i = 0; i < 10; i++) assert.equal(await attempt('bo', 'wrong'), 401);
  assert.equal(await attempt('bo', 'password-1'), 429);
  assert.equal(await attempt('ana', 'password-1'), 200);
});
