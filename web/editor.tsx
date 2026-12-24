import { type ClipboardEvent, useEffect, useRef, useState } from 'react';
import type { Block } from '../src/typeset';
import { read, toHtml } from './richtext';

const tools = [
  ['bold', 'Bold', <b>B</b>], ['italic', 'Italic', <i>I</i>], ['underline', 'Underline', <u>U</u>],
  ['formatBlock', 'Heading', 'Heading'], ['insertUnorderedList', 'Bullet list', '• List'], ['insertOrderedList', 'Numbered list', '1. List'],
] as const;

// shortcut: execCommand is deprecated, though every browser supports it; move to an editor library if one drops it.
const run = (command: string, value?: string) => document.execCommand(command, false, value);
const active = (command: string) => (command === 'formatBlock' ? document.queryCommandValue(command) === 'h3' : document.queryCommandState(command));

export function RichText({ label, initial, onChange }: { label: string; initial: Block[]; onChange: (blocks: Block[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<string[]>([]);
  useEffect(() => {
    run('defaultParagraphSeparator', 'p');
    box.current!.innerHTML = initial.length ? toHtml(initial) : '<p><br></p>';
    box.current!.focus();
    const update = () => { if (box.current?.contains(getSelection()?.anchorNode ?? null)) setOn(tools.map(([c]) => c).filter(active)); };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);
  function use(command: string) {
    box.current!.focus();
    run(command, command === 'formatBlock' ? (active(command) ? 'p' : 'h3') : undefined);
    setOn(tools.map(([c]) => c).filter(active));
  }
  function paste(e: ClipboardEvent) {
    const html = e.clipboardData.getData('text/html');
    e.preventDefault();
    if (html) run('insertHTML', toHtml(read(new DOMParser().parseFromString(html, 'text/html').body, false)));
    else run('insertText', e.clipboardData.getData('text/plain'));
  }
  return (
    <div className="rich">
      <div className="rich-tools" role="group" aria-label="Formatting">
        {tools.map(([command, name, face]) => (
          <button key={command} type="button" aria-label={name} title={name} aria-pressed={on.includes(command)} onMouseDown={(e) => e.preventDefault()} onClick={() => use(command)}>{face}</button>
        ))}
      </div>
      <div ref={box} className="rich-text" contentEditable role="textbox" aria-multiline="true" aria-label={label}
        onInput={() => onChange(read(box.current!, true))} onPaste={paste} onDrop={(e) => e.preventDefault()} />
    </div>
  );
}
