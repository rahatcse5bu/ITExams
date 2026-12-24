import type { ReactNode } from 'react';

/** The coloured band at the top of every page. */
export function Head({ title, back, note, children }: { title: string; back?: boolean; note?: string; children?: ReactNode }) {
  return (
    <div className="head">
      <div>
        {back && <a className="back" href="#/">All exams</a>}
        <h1>{title}</h1>
        {note && <p>{note}</p>}
      </div>
      {children}
    </div>
  );
}
