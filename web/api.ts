import { useCallback, useEffect, useState } from 'react';

export interface Me { id: string; name: string; login: string; role: 'admin' | 'user' }
export interface Exam {
  id: string; type: 'written' | 'mcq'; title: string; details: string; totalMarks: number; negativeMarks?: number; shuffle?: boolean;
  questionDeadline: string; startsAt: string; answerDeadline: string; markingDeadline: string; hasInstructions: boolean;
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new ApiError('Could not reach the server. Check your connection and try again.', 0); });
  const data = await res.json().catch(() => undefined);
  if (res.status === 401 && path !== '/login' && path !== '/me') location.reload();
  if (!res.ok) throw new ApiError(data?.message ?? 'Something went wrong. Try again.', res.status);
  return data as T;
}

export function useLoad<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const reload = useCallback(
    () => api<T>('GET', path).then((d) => { setData(d); setError(''); }, (e: Error) => setError(e.message)),
    [path],
  );
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, reload };
}

/** Runs an action, tracking whether it is busy and what it reported. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  async function run(action: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setMessage(undefined);
    try {
      await action();
      if (done) setMessage({ ok: true, text: done });
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  }
  return { busy, message, run };
}

/** Asks before the user leaves a page with work that is not saved. The browser's back button is not covered. */
export function useUnsaved(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      if ((e.target as Element).closest('a[href^="#"]') && !confirm('Leave this page? Work you have not saved or sent will be lost.')) e.preventDefault();
    };
    addEventListener('beforeunload', unload);
    addEventListener('click', click, true);
    return () => { removeEventListener('beforeunload', unload); removeEventListener('click', click, true); };
  }, [unsaved]);
}

export function when(iso: string) {
  const date = new Date(iso);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return date.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year, hour: 'numeric', minute: '2-digit' });
}

export type Phase = 'questions' | 'waiting' | 'exam' | 'marking' | 'results';
/** The time that ends each step. */
export const phaseEnd = { questions: 'questionDeadline', waiting: 'startsAt', exam: 'answerDeadline', marking: 'markingDeadline' } as const;
export function phaseOf(exam: Exam, now: number): Phase {
  if (now < Date.parse(exam.questionDeadline)) return 'questions';
  if (now < Date.parse(exam.startsAt)) return 'waiting';
  if (now < Date.parse(exam.answerDeadline)) return 'exam';
  if (now < Date.parse(exam.markingDeadline)) return 'marking';
  return 'results';
}
