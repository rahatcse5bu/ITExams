import { put } from '@vercel/blob/client';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import type { Part } from '../src/merge';
import type { Block } from '../src/typeset';
import { api, useAction, useUnsaved } from './api';
import { RichText } from './editor';
import { preparePhoto } from './photo';
import { isEmpty, toPages } from './richtext';

const MAX_MB = 50;

interface Page { id: number; file: File; url?: string; typed?: boolean }
let nextId = 0;

const isWord = (file: File) => /\.docx?$/i.test(file.name);

/** One file is sent as it is. Several, or any photo, become one PDF here, so each submission is a single upload. */
async function combine(files: File[]): Promise<{ type: string; body: Blob }> {
  const [first] = files;
  if (files.length === 1 && first.type !== 'image/jpeg') return { type: first.name.split('.').pop()!.toLowerCase(), body: first };
  if (files.some(isWord)) throw new Error('Send a Word file on its own, without other files.');
  const { mergePdf } = await import('../src/merge');
  const parts = await Promise.all(files.map(async (f): Promise<Part> => ({
    kind: f.type === 'image/jpeg' ? 'jpg' : 'pdf', bytes: new Uint8Array(await f.arrayBuffer()),
  })));
  const pdf = await mergePdf(parts).catch(() => { throw new Error('A PDF could not be read. It may be damaged or password-protected.'); });
  return { type: 'pdf', body: new Blob([pdf as BlobPart], { type: 'application/pdf' }) };
}

/** Makes one file of these and uploads it. Returns its path, which the server then checks and files. */
export async function upload(files: File[], startPath: string, details: object, onPercent: (percent?: number) => void) {
  const { type, body } = await combine(files);
  if (body.size > MAX_MB * 1024 * 1024) throw new Error(`This is larger than ${MAX_MB} MB. Remove some pages or use smaller files.`);
  const { pathname, token } = await api<{ pathname: string; token: string }>('POST', startPath, { ...details, type });
  onPercent(0);
  await put(pathname, body, { access: 'private', token, onUploadProgress: (p) => onPercent(Math.round(p.percentage)) })
    .catch(() => { throw new Error('The upload did not finish. Check your connection and try again.'); })
    .finally(() => onPercent(undefined));
  return pathname;
}

/** Typed text stays on this device, so it can be changed and sent again until the deadline. */
function loadDraft(key?: string): Block[] {
  try { return JSON.parse(localStorage.getItem(key ?? '') ?? '[]'); } catch { return []; }
}
function saveDraft(key: string, blocks: Block[]) {
  try { localStorage.setItem(key, JSON.stringify(blocks)); } catch { /* Storage is full or blocked: the text still works until the page closes. */ }
}

export function Uploader({ examId, kind, word, draftKey, sendLabel, onSent }: { examId: string; kind: 'question' | 'answer'; word?: boolean; /** Allows typing, and names where the text is kept. */ draftKey?: string; sendLabel: string; onSent: () => Promise<unknown> }) {
  const [pages, setPages] = useState<Page[]>([]);
  const { busy, message, run } = useAction();
  const [sent, setSent] = useState<number>();
  const [draft, setDraft] = useState(() => loadDraft(draftKey));
  const [typing, setTyping] = useState(false);
  useUnsaved(pages.length > 0 || typing);
  const latest = useRef(pages);
  latest.current = pages;
  useEffect(() => () => latest.current.forEach((p) => p.url && URL.revokeObjectURL(p.url)), []);

  function add(e: ChangeEvent<HTMLInputElement>, replaceId?: number) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    void run(async () => {
      const added: Page[] = [];
      for (const original of files) {
        const isImage = original.type.startsWith('image/');
        const file = isImage ? await preparePhoto(original) : original;
        added.push({ id: nextId++, file, url: isImage ? URL.createObjectURL(file) : undefined });
      }
      setPages((now) => (replaceId === undefined ? [...now, ...added] : now.flatMap((p) => (p.id === replaceId && added.length ? added : [p]))));
    });
  }
  /** Turns the text into pages, in place of the pages made from it before. */
  const finishTyping = () => run(async () => {
    const files = isEmpty(draft) ? [] : await toPages(draft);
    const made = files.map((file): Page => ({ id: nextId++, file, url: URL.createObjectURL(file), typed: true }));
    pages.forEach((p) => p.typed && URL.revokeObjectURL(p.url!));
    const at = pages.findIndex((p) => p.typed);
    const others = pages.filter((p) => !p.typed);
    setPages(at < 0 ? [...others, ...made] : others.toSpliced(at, 0, ...made));
    setTyping(false);
  });
  function move(index: number, by: number) {
    const next = [...pages];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setPages(next);
  }
  const send = () => run(async () => {
    const pathname = await upload(pages.map((p) => p.file), `/exams/${examId}/uploads`, { kind }, setSent);
    await api('POST', `/exams/${examId}/${kind}`, { pathname });
    setPages([]);
    await onSent();
  }, 'Sent. You can replace it until the deadline.');

  if (typing) {
    return (
      <div className="uploader zone">
        <RichText label="Your questions" initial={draft} onChange={(blocks) => { setDraft(blocks); saveDraft(draftKey!, blocks); }} />
        <p className="hint">Your text is kept on this device as you type. Next, you see it as pages and send them.</p>
        <button type="button" className="primary" onClick={finishTyping} disabled={busy}>{busy ? 'Working…' : 'Done typing'}</button>
        {message && <p role="status" className="error">{message.text}</p>}
      </div>
    );
  }
  return (
    <div className="uploader zone">
      <div className="actions">
        {draftKey && <button type="button" onClick={() => setTyping(true)} disabled={busy}>{isEmpty(draft) ? 'Type questions' : 'Edit typed questions'}</button>}
        <label className="button">
          Take a photo
          <input type="file" accept="image/*" capture="environment" onChange={add} disabled={busy} />
        </label>
        <label className="button">
          Choose files
          <input type="file" multiple accept={`image/jpeg,image/png,.pdf${word ? ',.doc,.docx' : ''}`} onChange={add} disabled={busy} />
        </label>
      </div>
      <p className="hint">{word ? 'PDF, Word or photos. Photos become one PDF, in the order below.' : 'Type, or add a PDF or images. Everything becomes one PDF, in the order below.'} Up to {MAX_MB} MB in total.</p>
      {pages.length > 0 && (
        <>
          <ol className="pages">
            {pages.map((p, i) => (
              <li key={p.id}>
                {p.url ? <img src={p.url} alt={`Page ${i + 1}`} /> : <span className="file">{p.file.name}</span>}
                <div className="page-tools">
                  <button type="button" onClick={() => move(i, -1)} disabled={busy || i === 0} aria-label={`Move page ${i + 1} earlier`}>←</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={busy || i === pages.length - 1} aria-label={`Move page ${i + 1} later`}>→</button>
                  {p.url && !p.typed && (
                    <label className="button">
                      Retake
                      <input type="file" accept="image/*" capture="environment" onChange={(e) => add(e, p.id)} disabled={busy} />
                    </label>
                  )}
                  <button type="button" disabled={busy} aria-label={`Remove page ${i + 1}`} onClick={() => {
                    if (p.url) URL.revokeObjectURL(p.url);
                    setPages(pages.filter((x) => x !== p));
                  }}>Remove</button>
                </div>
              </li>
            ))}
          </ol>
          <button className="primary" onClick={send} disabled={busy}>{busy ? 'Working…' : sendLabel}</button>
          {sent !== undefined && <label className="sending">Sending {sent}%. Keep this page open.<progress max={100} value={sent} /></label>}
        </>
      )}
      {message && <p role="status" className={message.ok ? 'ok' : 'error'}>{message.text}</p>}
    </div>
  );
}
