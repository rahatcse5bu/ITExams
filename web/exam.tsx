import { type FormEvent, useEffect, useState } from 'react';
import { ExamForm } from './admin';
import { duration } from '../src/duration';
import { api, type Exam, type Me, type Phase, phaseEnd, phaseOf, useAction, useLoad, when } from './api';
import { Head } from './head';
import { McqEditor, McqPaper } from './mcq';
import { Uploader } from './uploader';

interface Detail extends Exam {
  now: string; questionCount: number; filesDeleted: boolean;
  myQuestion: { submittedAt: string } | null;
  myAnswer: { id: string; submittedAt: string; submitted: boolean } | null;
}

export function ExamPage({ id, me }: { id: string; me: Me }) {
  const { data: exam, error, reload } = useLoad<Detail>(`/exams/${id}`);
  const [now, setNow] = useState<number>();
  useEffect(() => {
    if (!exam) return;
    // Count from the server's clock, so a wrong device clock does not show the wrong step.
    const skew = Date.parse(exam.now) - Date.now();
    const tick = () => setNow(Date.now() + skew);
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [exam]);

  if (error) return <main><p className="error">{error}</p></main>;
  if (!exam || !now) return <main><p className="loading">Loading…</p></main>;
  const phase = phaseOf(exam, now);
  const left = phase === 'results' ? '' : duration(Date.parse(exam[phaseEnd[phase]]) - now);
  return (
    <main>
      <Head title={exam.title} back note={`${exam.type === 'mcq' ? 'MCQ' : 'Written'} exam, ${exam.totalMarks} marks${exam.negativeMarks ? `, ${exam.negativeMarks} negative` : ''}`}>
        {phase !== 'results' && <p className="countdown"><strong>{left}</strong> {countdown[phase]}</p>}
      </Head>
      <Timeline exam={exam} phase={phase} />
      {exam.details && <p className="details">{exam.details}</p>}
      {exam.hasInstructions && <a className="button" href={`/api/exams/${exam.id}/instructions`} target="_blank" rel="noreferrer">Open instructions</a>}
      {phase === 'results' && <Results exam={exam} />}
      {me.role === 'admin' ? <AdminView key={phase} exam={exam} reload={reload} /> : exam.type === 'mcq' ? <McqUserView key={phase} exam={exam} phase={phase} left={left} reload={reload} /> : <UserView key={phase} exam={exam} phase={phase} me={me} reload={reload} />}
    </main>
  );
}

const countdown = { questions: 'left to send questions', waiting: 'until the exam starts', exam: 'left to send answers', marking: 'left to mark scripts' };

function Timeline({ exam, phase }: { exam: Exam; phase: Phase }) {
  const steps: { phase: Phase[]; name: string; time: string }[] = [
    { phase: ['questions'], name: 'Send questions', time: `until ${when(exam.questionDeadline)}` },
    { phase: ['waiting', 'exam'], name: 'Sit the exam', time: `${when(exam.startsAt)} to ${when(exam.answerDeadline)}` },
    ...(exam.type === 'written' ? [{ phase: ['marking' as const], name: 'Mark scripts', time: `until ${when(exam.markingDeadline)}` }] : []),
    { phase: ['results'], name: 'Results', time: `from ${when(exam.markingDeadline)}` },
  ];
  const current = steps.findIndex((s) => s.phase.includes(phase));
  return (
    <ol className="timeline">
      {steps.map((s, i) => (
        <li key={s.name} className={i < current ? 'done' : ''} aria-current={i === current ? 'step' : undefined}>
          <strong>{s.name}</strong><span>{s.time}</span>
        </li>
      ))}
    </ol>
  );
}

const Paper = ({ exam }: { exam: Detail }) =>
  exam.filesDeleted ? <p>The question paper and answer scripts were deleted 30 days after the exam ended. Marks are kept.</p>
    : exam.questionCount
    ? <a className="button" href={`/api/exams/${exam.id}/questions.pdf`} target="_blank" rel="noreferrer">Open question paper</a>
    : <p>Nobody has sent questions for this exam.</p>;

function UserView({ exam, phase, me, reload }: { exam: Detail; phase: Phase; me: Me; reload: () => Promise<unknown> }) {
  const { myQuestion, myAnswer } = exam;
  const myScript = myAnswer && <p>You sent your answers on {when(myAnswer.submittedAt)}. {!exam.filesDeleted && <a href={`/api/answers/${myAnswer.id}/file`} target="_blank" rel="noreferrer">Open my script</a>}</p>;
  if (phase === 'questions' || phase === 'waiting') {
    return (
      <section>
        <h2>Your questions</h2>
        {myQuestion
          ? <p>You sent questions on {when(myQuestion.submittedAt)}. <a href={`/api/exams/${exam.id}/question`} target="_blank" rel="noreferrer">Open my questions</a></p>
          : phase === 'waiting' && <p>You did not send questions for this exam.</p>}
        {phase === 'questions'
          ? <Uploader examId={exam.id} kind="question" draftKey={`questions-${exam.id}-${me.id}`} sendLabel={myQuestion ? 'Replace my questions' : 'Send my questions'} onSent={reload} />
          : <p>The question paper opens here at {when(exam.startsAt)}.</p>}
      </section>
    );
  }
  if (phase === 'exam') {
    return (
      <>
        <section><h2>Question paper</h2><Paper exam={exam} /></section>
        <section>
          <h2>Your answers</h2>
          <p>Write on paper, then send your script before {when(exam.answerDeadline)}.</p>
          {myScript}
          <Uploader examId={exam.id} kind="answer" word sendLabel={myAnswer ? 'Replace my answers' : 'Send my answers'} onSent={reload} />
        </section>
      </>
    );
  }
  return (
    <>
      <section><h2>Question paper</h2><Paper exam={exam} />{myScript ?? <p>You did not send answers for this exam.</p>}</section>
      <Marking exam={exam} open={phase === 'marking'} />
    </>
  );
}

function McqUserView({ exam, phase, left, reload }: { exam: Detail; phase: Phase; left: string; reload: () => Promise<unknown> }) {
  if (phase === 'questions') return <McqEditor examId={exam.id} onSaved={reload} />;
  if (phase === 'waiting') {
    return <section><h2>Your questions</h2><p>{exam.myQuestion ? 'Your questions are in.' : 'You did not send questions for this exam.'} Everyone's questions open here at {when(exam.startsAt)}.</p></section>;
  }
  return <McqPaper examId={exam.id} negative={exam.negativeMarks} open={phase === 'exam'} left={left} submitted={exam.myAnswer?.submitted} onSubmitted={reload} />;
}

interface Script { id: string; name: string; type: string; myMark: number | null }

function Marking({ exam, open }: { exam: Detail; open: boolean }) {
  const { data, error } = useLoad<Script[]>(`/exams/${exam.id}/to-mark`);
  const [marked, setMarked] = useState<Record<string, true>>({});
  const count = data?.filter((s) => s.myMark !== null || marked[s.id]).length;
  return (
    <section>
      <h2>{open ? 'Mark these scripts' : 'Marks you gave'}</h2>
      {open && <p>Give each script a mark out of {exam.totalMarks}. Other users cannot see who gave which mark.</p>}
      {error && <p className="error">{error}</p>}
      {data?.length === 0 && <p>Nobody else sent answers.</p>}
      {open && !!data?.length && <p role="status" className={count === data.length ? 'ok' : ''}><strong>{count} of {data.length} marked</strong></p>}
      <ul className="rows">{data?.map((s) => <MarkRow key={s.id} script={s} total={exam.totalMarks} open={open} hasFile={!exam.filesDeleted} onMarked={() => setMarked((m) => ({ ...m, [s.id]: true }))} />)}</ul>
    </section>
  );
}

function MarkRow({ script, total, open, hasFile, onMarked }: { script: Script; total: number; open: boolean; hasFile: boolean; onMarked: () => void }) {
  const [saved, setSaved] = useState(script.myMark);
  const { busy, message, run } = useAction();
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const mark = Number(new FormData(e.currentTarget).get('mark'));
    void run(async () => { await api('PUT', `/answers/${script.id}/mark`, { mark }); setSaved(mark); onMarked(); }, 'Mark saved.');
  }
  return (
    <li>
      <div><strong>{script.name}</strong> {hasFile && <a href={`/api/answers/${script.id}/file`} target="_blank" rel="noreferrer">{script.type === 'pdf' ? 'Open script' : 'Download Word file'}</a>}</div>
      {open ? (
        <form onSubmit={save} className="inline">
          <input className="mark-input" name="mark" type="number" required min="0" max={total} step="any" inputMode="decimal" defaultValue={script.myMark ?? ''} aria-label={`Mark for ${script.name}, out of ${total}`} />
          <span>/ {total}</span>
          <button disabled={busy}>{saved === null ? 'Save mark' : 'Change mark'}</button>
        </form>
      ) : <span>{saved === null ? 'You gave no mark' : <><b className="red">{saved}</b> / {total}</>}</span>}
      {message && <p role="status" className={message.ok ? 'ok' : 'error'}>{message.text}</p>}
    </li>
  );
}

interface Result { name: string; average: number | null; position: number | null; markCount?: number; correct?: number; wrong?: number; total?: number; isMe: boolean }

function Results({ exam }: { exam: Exam }) {
  const { data, error } = useLoad<Result[]>(`/exams/${exam.id}/results`);
  const mine = data?.find((r) => r.isMe);
  return (
    <section>
      <h2>Leaderboard</h2>
      {error && <p className="error">{error}</p>}
      {data?.length === 0 && <p>Nobody sent answers, so there are no results.</p>}
      {mine && (
        <div className="final">
          <span className="circled">{mine.average ?? '?'}</span>
          <p>{mine.average === null
            ? exam.type === 'mcq' ? 'This exam had no questions, so you have no position.' : 'Nobody marked your script, so it has no position.'
            : `Your final mark out of ${exam.totalMarks}. ${exam.type === 'mcq' ? `You got ${mine.correct} of ${mine.total} right and ${mine.wrong} wrong.${exam.negativeMarks ? ` Each wrong answer took away ${exam.negativeMarks} of a right answer.` : ''}` : `It is the average of ${mine.markCount} ${mine.markCount === 1 ? 'mark' : 'marks'}.`}`}</p>
        </div>
      )}
      {!!data?.length && (
        <table>
          <thead><tr><th scope="col">Position</th><th scope="col">Name</th><th scope="col">Final mark</th></tr></thead>
          <tbody>
            {data.map((r, i) => (
              <tr key={i} className={r.isMe ? 'me' : ''}>
                <td>{r.position ?? '–'}</td><td>{r.name}{r.isMe && ' (you)'}</td>
                <td>{r.average === null ? 'Not marked' : <b className="red">{r.average}</b>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

interface Submissions { questionsFrom: string[]; answeredBy?: string[]; answers: { id: string; name: string; marks: { name: string; mark: number }[] }[] }

function AdminView({ exam, reload }: { exam: Detail; reload: () => Promise<unknown> }) {
  const { data, error } = useLoad<Submissions>(`/exams/${exam.id}/submissions`);
  const [version, setVersion] = useState(0);
  return (
    <>
      <section>
        <h2>Submissions</h2>
        {error && <p className="error">{error}</p>}
        <p>{data?.questionsFrom.length ? `Questions from: ${data.questionsFrom.join(', ')}` : 'No questions sent yet.'}</p>
        {exam.type === 'written' && !!exam.questionCount && <Paper exam={exam} />}
        {data?.answeredBy && <p>{data.answeredBy.length ? `Answered by: ${data.answeredBy.join(', ')}` : 'Nobody has answered yet.'}</p>}
        {exam.type === 'written' && data?.answers.length === 0 && <p>No answers sent yet.</p>}
        <ul className="rows">
          {data?.answers.map((a) => (
            <li key={a.id}>
              <div><strong>{a.name}</strong> {!exam.filesDeleted && <a href={`/api/answers/${a.id}/file`} target="_blank" rel="noreferrer">Open script</a>}</div>
              <span>{a.marks.length ? a.marks.map((m) => `${m.name}: ${m.mark}`).join(', ') : 'No marks yet'}</span>
            </li>
          ))}
        </ul>
      </section>
      {exam.type === 'mcq' && !!exam.questionCount && <details><summary>All questions and correct answers</summary><McqPaper examId={exam.id} open={false} admin /></details>}
      <details key={version}>
        <summary>Edit exam</summary>
        <p className="hint">Moving a deadline later reopens that step. {exam.type === 'mcq' ? 'If someone then changes their questions, answers already given to those questions no longer count.' : 'If someone then replaces their answers, marks on the old script are deleted.'}</p>
        <ExamForm exam={exam} onSaved={() => { void reload().then(() => setVersion((v) => v + 1)); }} />
      </details>
    </>
  );
}
