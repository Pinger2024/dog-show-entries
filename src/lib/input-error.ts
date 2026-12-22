/**
 * What to tell a person when something they sent is missing or not right. ONE
 * owner, called where every server answer is worded (server/trpc/init.ts).
 *
 * Checks with words of our own ("Please choose the venue") are shown as written.
 * The checking library's own ("Invalid input: expected string, received
 * undefined") mean nothing to a secretary, so those name the answer instead.
 */
export interface InputIssue {
  message: string;
  path: readonly PropertyKey[];
}

const LIBRARY_WORDS = /^(Invalid|Too small|Too big|Unrecognized)\b/;

/** ['classes', 0, 'firstEntryFee'] → "first entry fee" */
function answerName(path: readonly PropertyKey[]): string {
  const key = path.filter((p) => typeof p === 'string').at(-1) ?? '';
  return String(key).replace(/Ids?$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^ids?$/, '');
}

const once = (words: string[]) => [...new Set(words.filter(Boolean))];

export function plainInputError(issues: readonly InputIssue[]): string {
  const ours = once(issues.filter((i) => !LIBRARY_WORDS.test(i.message)).map((i) => i.message.trim().replace(/\.$/, '')));
  if (ours.length) return `${ours.join('. ')}.`;
  const names = once(issues.map((i) => answerName(i.path)));
  if (names.length) return `Please check: ${names.join(', ')}.`;
  return 'Something on this page is missing or not filled in correctly. Please check it and try again.';
}
