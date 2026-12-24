import { type FormEvent, useRef, useState } from 'react';
import { api, useAction, useLoad, useUnsaved } from './api';

interface Draft { key: number; text: string; options: string[]; correct: number | null }
let nextKey = 0;
const blank = (): Draft => ({ key: nextKey++, text: '', options: ['', '', '', ''], correct: null });

export function McqEditor({ examId, onSaved }: { examId: string; onSaved: () => Promise<unknown> }) {
  const { data, error } = useLoad<Omit<Draft, 'key'>[]>(`/exams/${examId}/my-mcq`);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="loading">Loading…</p>;
  return <EditorForm examId={examId} saved={data} onSaved={onSaved} />;
}

function EditorForm({ examId, saved, onSaved }: { examId: string; saved: Omit<Draft, 'key'>[]; onSaved: () => Promise<unknown> }) {
  const [questions, setQuestions] = useState<Draft[]>(() => (saved.length ? saved.map((q) => ({ ...q, key: nextKey++ })) : [blank()]));
  const [dirty, setDirty] = useState(false);
  const [added, setAdded] = useState<number>();
  useUnsaved(dirty);
  const { busy, message, run } = useAction();
  function edit(next: Draft[]) { setQuestions(next); setDirty(true); }
  const change = (key: number, part: Partial<Draft>) => edit(questions.map((q) => (q.key === key ? { ...q, ...part } : q)));
  function add() {
    const question = blank();
    setAdded(question.key);
    edit([...questions, question]);
  }
  function save(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api('PUT', `/exams/${examId}/my-mcq`, { questions });
      setDirty(false);
      await onSaved();
    }, 'Questions saved. You can change them until the deadline.');
  }
  return (
    <section>
      <h2>Your questions</h2>
      <p>Write each question with four options and select the correct one. Everyone's questions are merged into one exam, and your own are left out of your paper.</p>
      <form onSubmit={save}>
        <ol className="questions">
          {questions.map((q, i) => (
            <li key={q.key}>
              <fieldset disabled={busy}>
                <legend>Question {i + 1}</legend>
                <textarea autoFocus={q.key === added} aria-label={`Question ${i + 1}`} rows={2} required maxLength={2000} value={q.text} onChange={(e) => change(q.key, { text: e.target.value })} />
                {q.options.map((option, j) => (
                  <div className="option-edit" key={j}>
                    <input type="radio" name={`correct-${q.key}`} required checked={q.correct === j} onChange={() => change(q.key, { correct: j })} aria-label={`Option ${'ABCD'[j]} is correct`} />
                    <input aria-label={`Option ${'ABCD'[j]}`} placeholder={`Option ${'ABCD'[j]}`} required maxLength={300} value={option} onChange={(e) => change(q.key, { options: q.options.map((o, k) => (k === j ? e.target.value : o)) })} />
                  </div>
                ))}
                {questions.length > 1 && <button type="button" onClick={() => edit(questions.filter((x) => x !== q))}>Remove question {i + 1}</button>}
              </fieldset>
            </li>
          ))}
        </ol>
        <div className="actions">
          <button type="button" disabled={busy || questions.length >= 100} onClick={add}>Add a question</button>
          <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save my questions'}</button>
        </div>
        {message && !(message.ok && dirty) && <p role="status" className={message.ok ? 'ok' : 'error'}>{message.text}</p>}
        {dirty && !busy && <p className="hint">You have changes that are not saved.</p>}
      </form>
    </section>
  );
}

interface Question { id: string; text: string; options: string[]; choice: number | null; correct?: number }

export function McqPaper({ examId, open, left, admin }: { examId: string; open: boolean; left?: string; admin?: boolean }) {
  const { data, error } = useLoad<Question[]>(`/exams/${examId}/mcq`);
  const [answered, setAnswered] = useState<Record<string, true>>({});
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="loading">Loading…</p>;
  const count = data.filter((q) => q.choice !== null || answered[q.id]).length;
  return (
    <section>
      {!admin && <h2>{open ? 'Questions' : 'Correct answers'}</h2>}
      {data.length === 0 && <p>There are no questions from other people in this exam.</p>}
      {open && data.length > 0 && <p>Each answer is saved when you choose it, and you can change it until the deadline. Questions you wrote are left out.</p>}
      <ol className="questions">
        {data.map((q, i) => <QuestionItem key={q.id} examId={examId} q={q} n={i + 1} open={open} admin={admin} onAnswered={() => setAnswered((a) => ({ ...a, [q.id]: true }))} />)}
      </ol>
      {open && data.length > 0 && <p className="progress"><span role="status">{count} of {data.length} answered</span><span>{left} left</span></p>}
    </section>
  );
}

function QuestionItem({ examId, q, n, open, admin, onAnswered }: { examId: string; q: Question; n: number; open: boolean; admin?: boolean; onAnswered: () => void }) {
  const [choice, setChoice] = useState(q.choice);
  const [error, setError] = useState('');
  const saved = useRef(q.choice);
  const queue = useRef(Promise.resolve());
  const latest = useRef(0);
  function choose(next: number) {
    setChoice(next);
    const turn = ++latest.current;
    // One at a time, so quick changes reach the server in the order they were made.
    queue.current = queue.current.then(async () => {
      try {
        await api('PUT', `/exams/${examId}/mcq/${q.id}`, { choice: next });
        saved.current = next;
        setError('');
        onAnswered();
      } catch (e) {
        if (turn === latest.current) setChoice(saved.current);
        setError(`This answer was not saved. ${(e as Error).message}`);
      }
    });
  }
  return (
    <li>
      <fieldset>
        <legend className="question-text">{n}. {q.text}</legend>
        {q.options.map((option, j) => (
          <label className={`choice${!open && q.correct === j ? ' correct' : ''}`} key={j}>
            <input type="radio" name={q.id} checked={choice === j} disabled={!open} onChange={() => choose(j)} />
            <span>{'ABCD'[j]}. {option}{!open && q.correct === j && ' (correct)'}{!open && !admin && choice === j && q.correct !== j && <b className="red"> (your answer)</b>}</span>
          </label>
        ))}
        {!open && !admin && choice === null && <p className="hint">You did not answer this question.</p>}
        {error && <p role="alert" className="error">{error}</p>}
      </fieldset>
    </li>
  );
}
