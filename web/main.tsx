import { type FormEvent, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ExamForm, People } from './admin';
import { api, ApiError, type Exam, type Me, phaseOf, useAction, useLoad, when } from './api';
import { ExamPage } from './exam';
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
  if (me === undefined) return <main><p>Loading…</p></main>;
  if (!me) return <Login onLogin={setMe} />;

  const examId = /^#\/exam\/(\w+)$/.exec(hash)?.[1];
  const admin = me.role === 'admin';
  return (
    <>
      <header>
        <a className="brand" href="#/">ITExams</a>
        <nav>
          <a href="#/">Exams</a>
          {admin && <a href="#/people">People</a>}
          <span className="hint">{me.name}</span>
          <button onClick={() => void api('POST', '/logout').then(() => { location.hash = ''; setMe(null); }, (e: Error) => setError(e.message))}>Log out</button>
        </nav>
      </header>
      {examId ? <ExamPage key={examId} id={examId} me={me} />
        : admin && hash === '#/people' ? <People />
        : admin && hash === '#/new' ? <main><h1>New exam</h1><ExamForm onSaved={(id) => { location.hash = `#/exam/${id}`; }} /></main>
        : <ExamList admin={admin} />}
    </>
  );
}

function Login({ onLogin }: { onLogin: (me: Me) => void }) {
  const { busy, message, run } = useAction();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    void run(async () => onLogin(await api<Me>('POST', '/login', body)));
  }
  return (
    <main className="login">
      <h1>ITExams</h1>
      <p>Set the questions, sit the exam, mark each other.</p>
      <form onSubmit={submit} className="stack">
        <label>Login<input name="login" required autoComplete="username" autoCapitalize="none" /></label>
        <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
        <button className="primary" disabled={busy}>Log in</button>
        {message && <p role="alert" className="error">{message.text}</p>}
      </form>
      <p className="hint">Need an account or a new password? Ask your admin.</p>
    </main>
  );
}

function status(exam: Exam, now: number) {
  switch (phaseOf(exam, now)) {
    case 'questions': return `Send questions by ${when(exam.questionDeadline)}`;
    case 'waiting': return `Starts ${when(exam.startsAt)}`;
    case 'exam': return `Exam running, answers due ${when(exam.answerDeadline)}`;
    case 'marking': return `Mark scripts by ${when(exam.markingDeadline)}`;
    case 'results': return 'Results are out';
  }
}

function ExamList({ admin }: { admin: boolean }) {
  const { data, error } = useLoad<{ now: string; exams: Exam[] }>('/exams');
  if (error) return <main><p className="error">{error}</p></main>;
  if (!data) return <main><p>Loading…</p></main>;
  const now = Date.parse(data.now);
  const finished = (e: Exam) => phaseOf(e, now) === 'results';
  const list = (exams: Exam[]) => (
    <ul className="rows">
      {exams.map((e) => <li key={e.id}><a className="exam-link" href={`#/exam/${e.id}`}>{e.title}</a><span>{status(e, now)}</span></li>)}
    </ul>
  );
  const open = data.exams.filter((e) => !finished(e)).reverse();
  const past = data.exams.filter(finished);
  return (
    <main>
      <h1>Exams</h1>
      {admin && <a className="button primary" href="#/new">New exam</a>}
      {open.length ? list(open) : <p>{admin ? 'No upcoming exams. Create one to get started.' : 'No upcoming exams. They appear here when your admin adds one.'}</p>}
      {past.length > 0 && <><h2>Finished</h2>{list(past)}</>}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
