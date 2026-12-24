import { type FormEvent, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ExamForm, People } from './admin';
import { duration } from '../src/duration';
import { api, ApiError, type Exam, type Me, phaseEnd, phaseOf, useAction, useLoad, when } from './api';
import { ExamPage } from './exam';
import { Head } from './head';
import './style.css';

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => { setHash(location.hash); scrollTo(0, 0); };
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  return hash;
}

function App() {
  const [me, setMe] = useState<Me | null>();
  const [error, setError] = useState('');
  const hash = useHash();
  useEffect(() => {
    api<Me>('GET', '/me').then(setMe, (e: ApiError) => (e.status === 401 ? setMe(null) : setError(e.message)));
  }, []);

  if (error) return <main><p className="error">{error}</p></main>;
  if (me === undefined) return <main><p className="loading">Loading…</p></main>;
  if (!me) return <Login onLogin={setMe} />;

  const examId = /^#\/exam\/(\w+)$/.exec(hash)?.[1];
  const admin = me.role === 'admin';
  return (
    <>
      <header>
        <a className="brand" href="#/">ITExams</a>
        {admin && <nav>
          <a href="#/" aria-current={hash === '#/people' ? undefined : 'page'}>Exams</a>
          <a href="#/people" aria-current={hash === '#/people' ? 'page' : undefined}>People</a>
        </nav>}
        <div className="account">
          <span>{me.name}</span>
          <button onClick={() => void api('POST', '/logout').then(() => { location.hash = ''; setMe(null); }, (e: Error) => setError(e.message))}>Log out</button>
        </div>
      </header>
      {examId ? <ExamPage key={examId} id={examId} me={me} />
        : admin && hash === '#/people' ? <People />
        : admin && hash === '#/new' ? <main><Head title="New exam" back /><ExamForm onSaved={(id) => { location.hash = `#/exam/${id}`; }} /></main>
        : <ExamList admin={admin} />}
    </>
  );
}

function Login({ onLogin }: { onLogin: (me: Me) => void }) {
  const { busy, message, run } = useAction();
  const [visible, setVisible] = useState(false);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    void run(async () => onLogin(await api<Me>('POST', '/login', body)));
  }
  return (
    <main className="login">
      <div className="welcome">
        <h1>ITExams</h1>
        <p>Set the questions, sit the exam, mark each other.</p>
      </div>
      <div className="enter">
      <form onSubmit={submit} className="stack">
        <label>Login<input name="login" required autoComplete="username" autoCapitalize="none" /></label>
        <label>Password<input name="password" type={visible ? 'text' : 'password'} required autoComplete="current-password" autoCapitalize="none" /></label>
        <label className="choice"><input type="checkbox" checked={visible} onChange={() => setVisible(!visible)} />Show password</label>
        <button className="primary" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        {message && <p role="alert" className="error">{message.text}</p>}
      </form>
      <p className="hint">Need an account or a new password? Ask your admin.</p>
      </div>
    </main>
  );
}

const steps = {
  questions: ['Send questions', 'by'], waiting: ['Starts soon', 'on'], exam: ['Exam running', 'until'], marking: ['Mark scripts', 'by'],
} as const;

/** How far the exam has come, one bar for each step. The status beside it says the same in words. */
function Track({ exam, now }: { exam: Exam; now: number }) {
  const names = exam.type === 'mcq' ? ['questions', 'exam', 'results'] : ['questions', 'exam', 'marking', 'results'];
  const phase = phaseOf(exam, now);
  const current = names.indexOf(phase === 'waiting' ? 'exam' : phase);
  return <div className="track" aria-hidden="true">{names.map((n, i) => <i key={n} className={i <= current ? 'on' : ''} />)}</div>;
}

function Status({ exam, now }: { exam: Exam; now: number }) {
  const phase = phaseOf(exam, now);
  if (phase === 'results') return <div className="status"><strong>Results are out</strong></div>;
  const [name, word] = steps[phase];
  const end = exam[phaseEnd[phase]];
  // The list does not tick, so it shows whole minutes.
  const left = duration(Math.max(60_000, Math.floor((Date.parse(end) - now) / 60_000) * 60_000));
  return (
    <div className={phase === 'exam' ? 'status running' : 'status'}>
      <strong>{name}</strong>
      <p className="hint">{word} {when(end)} ({phase === 'waiting' ? `in ${left}` : `${left} left`})</p>
    </div>
  );
}

interface Listed extends Exam { sent?: { mine: boolean; others: string[]; people: number } }

/** Who has sent their questions or answers so far. */
function Sent({ exam, now, admin }: { exam: Listed; now: number; admin: boolean }) {
  if (!exam.sent) return null;
  const { mine, others, people } = exam.sent;
  const phase = phaseOf(exam, now);
  const what = phase === 'questions' || phase === 'waiting' ? 'questions' : 'answers';
  const names = mine ? ['You', ...others] : others;
  // An MCQ answer is saved as it is chosen, so nobody "sends" the whole paper.
  const verb = what === 'answers' && exam.type === 'mcq' ? 'answered' : `sent ${what}`;
  return (
    <div className="sent">
      <p><strong>{names.length} of {people} {verb}</strong>{names.length > 0 && `: ${names.join(', ')}`}</p>
      {!admin && !mine && <p className="todo">{phase === 'questions' || phase === 'exam' ? `You have not ${verb} yet.` : `You did not ${verb.replace('sent', 'send').replace('answered', 'answer')}.`}</p>}
    </div>
  );
}

function ExamList({ admin }: { admin: boolean }) {
  const { data, error, reload } = useLoad<{ now: string; exams: Listed[] }>('/exams');
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void reload(); };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [reload]);
  if (error && !data) return <main><p className="error">{error}</p></main>;
  if (!data) return <main><p className="loading">Loading…</p></main>;
  const now = Date.parse(data.now);
  const finished = (e: Exam) => phaseOf(e, now) === 'results';
  const list = (exams: Listed[]) => (
    <ul className="rows exams">
      {exams.map((e) => (
        <li key={e.id}>
          <div><a className="exam-link" href={`#/exam/${e.id}`}>{e.title}</a><p className="hint">{e.type === 'mcq' ? 'MCQ' : 'Written'}, {e.totalMarks} marks</p></div>
          <Track exam={e} now={now} />
          <Status exam={e} now={now} />
          <Sent exam={e} now={now} admin={admin} />
        </li>
      ))}
    </ul>
  );
  const open = data.exams.filter((e) => !finished(e)).reverse();
  const past = data.exams.filter(finished);
  return (
    <main>
      <Head title="Exams">{admin && <a className="button" href="#/new">New exam</a>}</Head>
      {open.length ? list(open) : <p>{admin ? 'No upcoming exams. Create one to get started.' : 'No upcoming exams. They appear here when your admin adds one.'}</p>}
      {past.length > 0 && <><h2>Finished</h2>{list(past)}</>}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
