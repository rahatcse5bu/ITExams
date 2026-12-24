// Shared with the browser (web/mcq.tsx), so keep it free of server imports.
export interface PastedQuestion { text: string; options: string[]; correct: number }

export const SAMPLE = `[
  {
    "question": "Which port does HTTPS use?",
    "options": ["21", "80", "443", "8080"],
    "answer": "C"
  },
  {
    "question": "What does DNS do?",
    "options": [
      "Encrypts files",
      "Turns names into IP addresses",
      "Sends email",
      "Blocks viruses"
    ],
    "answer": "B"
  }
]`;

/** Reads pasted questions, and says what is wrong with each one that cannot be used. The server checks them again when they are saved. */
export function parseQuestions(json: string): { questions: PastedQuestion[]; errors: string[] } {
  let data: unknown;
  try {
    // AI tools often wrap JSON in a Markdown code block.
    data = JSON.parse(json.trim().replace(/^```\w*\s*|\s*```$/g, ''));
  } catch (e) {
    return { questions: [], errors: [`This is not valid JSON. Look for a missing comma, quote or bracket. (${(e as Error).message})`] };
  }
  if (!Array.isArray(data) || !data.length) return { questions: [], errors: ['Start with [ and end with ], with at least one question between them, as in the sample.'] };
  const questions: PastedQuestion[] = [], errors: string[] = [];
  const clean = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
  data.forEach((item: Record<string, unknown> | null, i) => {
    const text = clean(item?.question);
    const options = Array.isArray(item?.options) ? item.options.map(clean) : [];
    const answer = clean(item?.answer).toUpperCase();
    const correct = answer.length === 1 ? 'ABCD'.indexOf(answer) : -1;
    const problem = !text ? 'needs a "question".'
      : text.length > 2000 ? 'is longer than 2000 characters.'
      : options.length !== 4 || options.includes('') ? 'needs exactly four "options", and none can be empty.'
      : options.some((o) => o.length > 300) ? 'has an option longer than 300 characters.'
      : new Set(options).size !== 4 ? 'has two options that are the same.'
      : correct < 0 ? 'needs an "answer" of "A", "B", "C" or "D".' : '';
    if (problem) errors.push(`Question ${i + 1} ${problem}`);
    else questions.push({ text, options, correct });
  });
  return { questions, errors };
}
