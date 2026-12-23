/**
 * The text of an uploaded schedule, as lines in reading order — PDF or Word.
 * Pure JS (unpdf), so it runs the same on Render as on a laptop.
 *
 * A PDF has no lines, only pieces of text at positions. Pieces on one baseline
 * make a line; a wide gap inside it is kept as a TAB, which is how the reader
 * tells "BREED <tab> Judge Name" apart. A page printed in two columns (MBJ,
 * Turriff 2026) is read down the left column and then down the right.
 */
import mammoth from 'mammoth';
import { extractTextItems, getDocumentProxy } from 'unpdf';

interface Piece {
  text: string;
  x: number;
  y: number;
  right: number;
  size: number;
}

/** A schedule of every class at a four-day show is under 60 pages. */
const MAX_PAGES = 150;

/** A class row opening a column: "51.  Whippet". */
const COLUMN_ROW_RE = /^\d{1,4}\.\s/;

function toLines(pieces: Piece[]): string[] {
  const sorted = [...pieces].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Piece[][] = [];
  for (const piece of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0]!.y - piece.y) <= Math.max(2, piece.size * 0.3)) row.push(piece);
    else rows.push([piece]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let line = '';
    let right: number | null = null;
    for (const piece of row) {
      if (right != null) {
        const gap = piece.x - right;
        if (gap > piece.size * 1.2) line += '\t';
        else if (gap > piece.size * 0.15 && !line.endsWith(' ') && !piece.text.startsWith(' ')) line += ' ';
      }
      line += piece.text;
      right = piece.right;
    }
    return line.replace(/[  ]+/g, ' ').replace(/ ?\t[ \t]*/g, '\t').trim();
  }).filter(Boolean);
}

/**
 * Where a two-column page divides, or null. A page is in two columns when many
 * numbered rows START at one x on the right-hand half as well as on the left,
 * and the right-hand numbers do not simply follow the left-hand ones across
 * the row (that is one wide table: Newport's "70. Junior   72. Open").
 */
function columnSplit(pieces: Piece[], width: number): number | null {
  const starts = pieces.filter((p) => COLUMN_ROW_RE.test(`${p.text.trim()} `));
  const right = starts.filter((p) => p.x > width * 0.42 && p.x < width * 0.7);
  const left = starts.filter((p) => p.x < width * 0.25);
  if (right.length < 8 || left.length < 8) return null;
  let far = 0;
  let near = 0;
  for (const r of right) {
    const mate = left.find((l) => Math.abs(l.y - r.y) <= 3);
    if (!mate) continue;
    if (Math.abs(parseInt(r.text, 10) - parseInt(mate.text, 10)) > 12) far++;
    else near++;
  }
  if (far <= near) return null;
  return Math.min(...right.map((p) => p.x)) - 4;
}

async function pdfLines(buffer: Buffer): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  if (pdf.numPages > MAX_PAGES) throw new ScheduleTextError('too_long');
  const { items } = await extractTextItems(pdf);
  const lines: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const page = await pdf.getPage(i + 1);
    const width = page.getViewport({ scale: 1 }).width;
    const pieces: Piece[] = items[i]!
      .filter((it) => it.str.trim())
      .map((it) => ({ text: it.str, x: it.x, y: it.y, right: it.x + it.width, size: it.fontSize || it.height || 10 }));
    const split = columnSplit(pieces, width);
    if (split == null) lines.push(...toLines(pieces));
    else {
      lines.push(...toLines(pieces.filter((p) => p.x < split)));
      lines.push(...toLines(pieces.filter((p) => p.x >= split)));
    }
  }
  return lines;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

/** A cell holding only which sex a class is for, as the reader knows it. */
const SEX_CELLS: Record<string, string> = {
  dog: 'Dog', dogs: 'Dog', d: 'Dog',
  bitch: 'Bitch', bitches: 'Bitch', b: 'Bitch',
  'dog or bitch': 'Dog or Bitch', 'dogs or bitches': 'Dog or Bitch', 'd/b': 'Dog or Bitch', 'd or b': 'Dog or Bitch', mixed: 'Dog or Bitch',
};

/**
 * A Word file's lines. Classes are often typed in a table ("1 | Puppy"), and
 * plain text extraction puts every cell on a line of its own, so a table row is
 * made one line here: a space after a class number and before a Dog / Bitch
 * cell (a class must never lose its sex), else a TAB between cells.
 */
async function wordLines(buffer: Buffer): Promise<string[]> {
  const { value } = await mammoth.convertToHtml({ buffer }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) });
  return value
    .replace(/<tr>([\s\S]*?)<\/tr>/g, (_, row: string) => {
      const cells = row
        .split(/<\/t[dh]>/)
        .map((cell) => cell.replace(/<\/p>|<br \/>/g, ' ').replace(/<[^>]+>/g, '').trim())
        .filter(Boolean)
        .map((cell) => SEX_CELLS[cell.toLowerCase()] ?? cell);
      const line = cells.reduce((text, cell) => {
        const joined = /(^|\t)\d{1,4}\.?$/.test(text) || Object.values(SEX_CELLS).includes(cell);
        return text ? `${text}${joined ? ' ' : '\t'}${cell}` : cell;
      }, '');
      return `${line}\n`;
    })
    .replace(/<\/(p|h[1-6]|li)>|<br \/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e]!)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

export type ScheduleTextProblem = 'unreadable' | 'no_text' | 'too_long';

export class ScheduleTextError extends Error {
  constructor(readonly problem: ScheduleTextProblem) {
    super(problem);
  }
}

export async function scheduleLines(buffer: Buffer, kind: 'pdf' | 'docx'): Promise<string[]> {
  let lines: string[];
  try {
    lines =
      kind === 'pdf'
        ? await pdfLines(buffer)
        : await wordLines(buffer);
  } catch (err) {
    if (err instanceof ScheduleTextError) throw err;
    throw new ScheduleTextError('unreadable');
  }
  // A scanned schedule is pictures of pages: it opens, but holds no words.
  if (lines.join('').length < 200) throw new ScheduleTextError('no_text');
  return lines;
}
