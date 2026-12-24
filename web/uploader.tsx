import { put } from '@vercel/blob/client';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { api, useAction, useUnsaved } from './api';
import type { Part } from '../src/merge';
import { preparePhoto } from './photo';

const MAX_MB = 50;

interface Page { id: number; file: File; url?: string }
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

export function Uploader({ examId, kind, word, sendLabel, onSent }: { examId: string; kind: 'question' | 'answer'; word?: boolean; sendLabel: string; onSent: () => Promise<unknown> }) {
  const [pages, setPages] = useState<Page[]>([]);
  const { busy, message, run } = useAction();
  const [sent, setSent] = useState<number>();
  useUnsaved(pages.length > 0);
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
  function move(index: number, by: number) {
    const next = [...pages];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setPages(next);
  }
  const send = () => run(async () => {
    const { type, body } = await combine(pages.map((p) => p.file));
    if (body.size > MAX_MB * 1024 * 1024) throw new Error(`This is larger than ${MAX_MB} MB. Remove some pages or use smaller files.`);
    const { pathname, token } = await api<{ pathname: string; token: string }>('POST', `/exams/${examId}/uploads`, { kind, type });
    setSent(0);
    await put(pathname, body, { access: 'private', token, onUploadProgress: (p) => setSent(Math.round(p.percentage)) })
      .catch(() => { throw new Error('The upload did not finish. Check your connection and try again.'); })
      .finally(() => setSent(undefined));
    await api('POST', `/exams/${examId}/${kind}`, { pathname });
    setPages([]);
    await onSent();
  }, 'Sent. You can replace it until the deadline.');

  return (
    <div className="uploader">
      <div className="actions">
        <label className="button">
          Take a photo
          <input type="file" accept="image/*" capture="environment" onChange={add} disabled={busy} />
        </label>
        <label className="button">
          Choose files
          <input type="file" multiple accept={`image/jpeg,image/png,.pdf${word ? ',.doc,.docx' : ''}`} onChange={add} disabled={busy} />
        </label>
      </div>
      <p className="hint">{word ? 'PDF, Word or photos.' : 'PDF or images.'} Photos become one PDF, in the order below. Up to {MAX_MB} MB in total.</p>
      {pages.length > 0 && (
        <>
          <ol className="pages">
            {pages.map((p, i) => (
              <li key={p.id}>
                {p.url ? <img src={p.url} alt={`Page ${i + 1}`} /> : <span className="file">{p.file.name}</span>}
                <div className="page-tools">
                  <button type="button" onClick={() => move(i, -1)} disabled={busy || i === 0} aria-label={`Move page ${i + 1} earlier`}>←</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={busy || i === pages.length - 1} aria-label={`Move page ${i + 1} later`}>→</button>
                  {p.url && (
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
