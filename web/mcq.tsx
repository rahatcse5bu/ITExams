import { type FormEvent, useRef, useState } from 'react';
import { parseQuestions, type PastedQuestion, SAMPLE } from '../src/mcqjson';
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
  function paste(pasted: PastedQuestion[]) {
    const written = questions.filter((q) => q.text.trim() || q.options.some((o) => o.trim()));
    edit([...written, ...pasted.map((q) => ({ ...q, key: nextKey++ }))]);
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
      <p>Write each question with four options and select the correct one. Everyone's questions are merged into one exam, which everyone answers in full.</p>
      <PasteJson room={100 - questions.filter((q) => q.text.trim() || q.options.some((o) => o.trim())).length} disabled={busy} onAdd={paste} />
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

function PasteJson({ room, disabled, onAdd }: { room: number; disabled: boolean; onAdd: (questions: PastedQuestion[]) => void }) {
  const [json, setJson] = useState('');
  const [note, setNote] = useState('');
  const { questions, errors } = json.trim() ? parseQuestions(json) : { questions: [], errors: [] };
  if (questions.length > room) errors.push(`You can have 100 questions. There is room for ${room} more.`);
  return (
    <details className="zone paste">
      <summary>Paste questions as JSON</summary>
      <p>Copy this sample, change it, and paste it below. "answer" is the letter of the correct option: A is the first and D is the last.</p>
      <pre tabIndex={0} aria-label="Sample JSON">{SAMPLE}</pre>
      <button type="button" onClick={() => void navigator.clipboard.writeText(SAMPLE).then(() => setNote('Sample copied.'), () => setNote('Could not copy. Select the sample and copy it yourself.'))}>Copy sample</button>
      <label>Your JSON<textarea rows={8} spellCheck={false} autoCapitalize="off" value={json} onChange={(e) => { setJson(e.target.value); setNote(''); }} /></label>
      {errors.length > 0 && <ul className="error" role="alert">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      {questions.length > 0 && (
        <>
          <h3>Preview</h3>
          <ol className="questions">
            {questions.map((q, i) => (
              <li key={i}>
                <p className="question-text"><strong>{q.text}</strong></p>
                {q.options.map((o, j) => <div key={j} className={`choice${j === q.correct ? ' correct' : ''}`}><span>{'ABCD'[j]}. {o}{j === q.correct && ' (correct)'}</span></div>)}
              </li>
            ))}
          </ol>
          <button type="button" className="primary" disabled={disabled || errors.length > 0} onClick={() => {
            onAdd(questions);
            setJson('');
            setNote(`Added ${questions.length} ${questions.length === 1 ? 'question' : 'questions'} below.`);
          }}>Add {questions.length === 1 ? 'this question' : `these ${questions.length} questions`}</button>
          {errors.length > 0 && <p className="hint">Fix the problems above first.</p>}
        </>
      )}
      <p role="status" className="ok">{note}</p>
    </details>
  );
}

interface Question { id: string; text: string; options: string[]; choice: number | null; correct?: number }

export function McqPaper({ examId, negative, open, left, admin, submitted, onSubmitted }: { examId: string; negative?: number; open: boolean; left?: string; admin?: boolean; submitted?: boolean; onSubmitted?: () => Promise<unknown> }) {
  const { data, error } = useLoad<Question[]>(`/exams/${examId}/mcq`);
  const [answered, setAnswered] = useState<Record<string, boolean>>({});
  const { busy, message, run } = useAction();
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="loading">Loading…</p>;
  const count = data.filter((q) => answered[q.id] ?? q.choice !== null).length;
  function submit() {
    const missing = data!.length - count;
    if (missing && !confirm(`${missing} ${missing === 1 ? 'question has' : 'questions have'} no answer. Submit anyway?`)) return;
    void run(async () => { await api('PUT', `/exams/${examId}/mcq-submission`); await onSubmitted?.(); });
  }
  return (
    <section>
      {!admin && <h2>{open ? 'Questions' : 'Correct answers'}</h2>}
      {data.length === 0 && <p>Nobody sent questions for this exam.</p>}
      {open && data.length > 0 && <p>Each answer is saved when you choose it, and you can change it until the deadline. Press "Submit my answers" at the end when you finish.</p>}
      {open && !!negative && data.length > 0 && <p><strong>Each wrong answer takes away {negative} of a right answer.</strong> A question with no answer loses nothing.</p>}
      <ol className="questions">
        {data.map((q, i) => <QuestionItem key={q.id} examId={examId} q={q} n={i + 1} open={open} admin={admin} onAnswered={(yes) => setAnswered((a) => ({ ...a, [q.id]: yes }))} />)}
      </ol>
      {open && data.length > 0 && (
        <div className="submit">
          {!submitted && <button className="primary" disabled={busy} onClick={submit}>{busy ? 'Submitting…' : 'Submit my answers'}</button>}
          <p role="status" className={message ? 'error' : 'ok'}>{message?.text ?? (submitted && 'Answers submitted. You can still change them until the deadline, and changes are saved.')}</p>
        </div>
      )}
      {open && data.length > 0 && <p className="progress"><span role="status">{count} of {data.length} answered</span><span>{left} left</span></p>}
    </section>
  );
}

function QuestionItem({ examId, q, n, open, admin, onAnswered }: { examId: string; q: Question; n: number; open: boolean; admin?: boolean; onAnswered: (answered: boolean) => void }) {
  const [choice, setChoice] = useState(q.choice);
  const [error, setError] = useState('');
  const saved = useRef(q.choice);
  const queue = useRef(Promise.resolve());
  const latest = useRef(0);
  function choose(next: number | null) {
    setChoice(next);
    const turn = ++latest.current;
    // One at a time, so quick changes reach the server in the order they were made.
    queue.current = queue.current.then(async () => {
      try {
        await api('PUT', `/exams/${examId}/mcq/${q.id}`, { choice: next });
        saved.current = next;
        setError('');
        onAnswered(next !== null);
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
        {open && choice !== null && <button type="button" aria-label={`Clear answer to question ${n}`} onClick={() => choose(null)}>Clear answer</button>}
        {!open && !admin && choice === null && <p className="hint">You did not answer this question.</p>}
        {error && <p role="alert" className="error">{error}</p>}
      </fieldset>
    </li>
  );
}
