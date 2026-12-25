import { type FormEvent, useState } from 'react';
import { duration } from '../src/duration';
import { api, type Exam, useAction, useLoad } from './api';
import { Head } from './head';
import { preparePhoto } from './photo';
import { upload } from './uploader';

const fields = (e: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;

const dates = [
  ['questionDeadline', 'Question deadline'], ['startsAt', 'Exam start'],
  ['answerDeadline', 'Answer deadline'], ['markingDeadline', 'Marking deadline'],
] as const;

/** ISO time to the local "YYYY-MM-DDTHH:mm" that a datetime-local input needs. */
function toInput(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function ExamForm({ exam, onSaved }: { exam?: Exam; onSaved: (id: string) => void }) {
  const { busy, message, run } = useAction();
  const [type, setType] = useState(exam?.type ?? 'written');
  const [files, setFiles] = useState<File[]>([]);
  const [remove, setRemove] = useState(false);
  const [percent, setPercent] = useState<number>();
  // MCQ exams mark themselves, so they have no marking deadline.
  const shown = dates.filter(([key]) => type === 'written' || key !== 'markingDeadline');
  const [times, setTimes] = useState<Record<string, string>>(() => Object.fromEntries(dates.map(([key]) => [key, toInput(exam?.[key])])));
  /** How far a time is after the one before it. Questions may close at the moment the exam starts; the others need a gap. */
  function check(i: number) {
    const [key] = shown[i];
    if (i === 0 || !times[key] || !times[shown[i - 1][0]]) return;
    const before = shown[i - 1][1].toLowerCase();
    const gap = Date.parse(times[key]) - Date.parse(times[shown[i - 1][0]]);
    if (gap < 0 || (gap === 0 && key !== 'startsAt')) return { ok: false, text: `This must be later than the ${before}. Check the date and AM/PM.` };
    return { ok: true, text: gap ? `${duration(gap)} after the ${before}` : `Same time as the ${before}` };
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const wrong = shown.find((_, i) => check(i)?.ok === false);
    if (wrong) return (e.currentTarget.elements.namedItem(wrong[0]) as HTMLInputElement).focus();
    const f = fields(e);
    const details = { ...f, totalMarks: Number(f.totalMarks), ...(type === 'mcq' ? { negativeMarks: Number(f.negativeMarks), shuffle: f.shuffle === 'on' } : {}), ...Object.fromEntries(shown.map(([key]) => [key, new Date(f[key]).toISOString()])) };
    void run(async () => {
      let instructions: string | null | undefined = remove ? null : undefined;
      if (files.length) {
        const ready: File[] = [];
        for (const file of files) ready.push(file.type.startsWith('image/') ? await preparePhoto(file) : file);
        instructions = await upload(ready, '/instructions/uploads', {}, setPercent);
      }
      const body = { ...details, instructions };
      if (exam) {
        await api('PUT', `/exams/${exam.id}`, body);
        onSaved(exam.id);
      } else onSaved((await api<{ id: string }>('POST', '/exams', body)).id);
    });
  }
  return (
    <form onSubmit={save} className="stack">
      {!exam && (
        <fieldset>
          <legend>Type</legend>
          <label className="choice"><input type="radio" name="type" value="written" checked={type === 'written'} onChange={() => setType('written')} /><span>Written: people upload questions and answer scripts, then mark each other</span></label>
          <label className="choice"><input type="radio" name="type" value="mcq" checked={type === 'mcq'} onChange={() => setType('mcq')} /><span>MCQ: people write questions here, answer on screen, and marks are automatic</span></label>
        </fieldset>
      )}
      <label>Details<textarea name="details" rows={4} maxLength={5000} defaultValue={exam?.details} placeholder="Syllabus, rules, anything people should know" /></label>
      <div>
        <label>Instructions file (optional)<input type="file" multiple accept="image/jpeg,image/png,.pdf" aria-describedby="instructions-note" onChange={(e) => setFiles([...(e.target.files ?? [])])} /></label>
        <p id="instructions-note" className="hint">A PDF or images, up to 50 MB. Several files become one PDF. Everyone can open it as soon as you save.{exam?.hasInstructions && ' A new file replaces the current one.'}</p>
        {exam?.hasInstructions && <>
          <a href={`/api/exams/${exam.id}/instructions`} target="_blank" rel="noreferrer">Open the current file</a>
          {!files.length && <label className="choice"><input type="checkbox" checked={remove} onChange={() => setRemove(!remove)} />Remove the current file</label>}
        </>}
      </div>
      <label>Total marks<input name="totalMarks" type="number" required min="1" max="10000" step="any" defaultValue={exam?.totalMarks} /></label>
      {type === 'mcq' && (
        <div>
          <label>Negative marks<input name="negativeMarks" type="number" required min="0" max="1" step="any" inputMode="decimal" aria-describedby="negative-note" defaultValue={exam ? exam.negativeMarks ?? 0 : 0.25} /></label>
          <p id="negative-note" className="hint">Taken off for each wrong answer, when a right answer is worth 1. Set 0 for no negative marks.</p>
          <label className="choice"><input name="shuffle" type="checkbox" defaultChecked={exam?.shuffle} /><span>Shuffle questions, so each person gets them in a different order</span></label>
        </div>
      )}
      <div className="two">
        {shown.map(([key, label], i) => {
          const note = check(i);
          return (
            <div key={key}>
              <label>{label}<input name={key} type="datetime-local" required value={times[key]} onChange={(e) => setTimes({ ...times, [key]: e.target.value })} aria-invalid={note?.ok === false} aria-describedby={`${key}-note`} /></label>
              <p id={`${key}-note`} aria-live="polite" className={note?.ok === false ? 'error' : 'hint'}>{note?.text}</p>
            </div>
          );
        })}
      </div>
      <p className="hint">Times are in your local time zone and must be in this order.</p>
      <button className="primary" disabled={busy}>{percent !== undefined ? `Sending file, ${percent}%` : busy ? 'Working…' : exam ? 'Save changes' : 'Create exam'}</button>
      {message && <p role="status" className="error">{message.text}</p>}
    </form>
  );
}

interface Person { id: string; name: string; login: string }

export function People() {
  const { data, error, reload } = useLoad<Person[]>('/users');
  const { busy, message, run } = useAction();
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = fields(e);
    void run(async () => { await api('POST', '/users', f); form.reset(); await reload(); }, `Account created for ${f.name}. Give them their login and password.`);
  }
  return (
    <main>
      <Head title="People" />
      <div className="split">
      <form onSubmit={add} className="stack zone">
        <h2>New account</h2>
        <label>Name<input name="name" required maxLength={80} autoComplete="off" /></label>
        <label>Login<input name="login" required maxLength={80} autoComplete="off" autoCapitalize="none" /></label>
        <label>Password<input name="password" required minLength={8} maxLength={200} autoComplete="off" /></label>
        <button className="primary" disabled={busy}>Create account</button>
        {message && <p role="status" className={message.ok ? 'ok' : 'error'}>{message.text}</p>}
      </form>
      <div>
      {error && <p className="error">{error}</p>}
      {data?.length === 0 && <p>No accounts yet. Create one above. To sit exams yourself, make a second account for yourself here.</p>}
      <ul className="rows">{data?.map((p) => <PersonRow key={p.id} person={p} />)}</ul>
      </div>
      </div>
    </main>
  );
}

function PersonRow({ person }: { person: Person }) {
  const { busy, message, run } = useAction();
  function reset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = fields(e);
    void run(async () => { await api('POST', `/users/${person.id}/password`, f); form.reset(); }, 'Password changed.');
  }
  return (
    <li>
      <div><strong>{person.name}</strong> <span className="hint">{person.login}</span></div>
      <details>
        <summary>Reset password</summary>
        <form onSubmit={reset} className="inline">
          <input name="password" aria-label={`New password for ${person.name}`} required minLength={8} maxLength={200} autoComplete="off" />
          <button disabled={busy}>Change password</button>
        </form>
        {message && <p role="status" className={message.ok ? 'ok' : 'error'}>{message.text}</p>}
      </details>
    </li>
  );
}
