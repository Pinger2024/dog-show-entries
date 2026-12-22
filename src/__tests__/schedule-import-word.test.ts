/**
 * A club's own schedule is often a Word file with its classes typed in a table.
 * Plain text extraction puts every cell on its own line ("1", then "Puppy"),
 * which loses which number goes with which class. These are real .docx files.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { scheduleLines } from '@/server/services/schedule-text';
import { readSchedule } from '@/lib/schedule-import/read-schedule';
import { buildJudgeBreedAndClassification } from '@/lib/judge-breed-classification';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const table = (rows: string[][]) =>
  `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;

async function docx(body: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

const BREEDS = [
  { id: 'b', name: 'Beagle', groupName: 'Hound' },
  { id: 'w', name: 'Whippet', groupName: 'Hound' },
];
const FRONT = p('Held under Royal Kennel Club Limited Rules and Regulations. '.repeat(5));
const found = async (body: string) =>
  readSchedule(await scheduleLines(await docx(FRONT + p('HOUND GROUP') + body), 'docx'), BREEDS)
    .blocks.map((b) => [b.kind, b.classes.length]);

describe('a Word schedule', () => {
  it('reads classes typed in a table, one to a row', async () => {
    expect(await found(
      p('BEAGLE') + table([['1', 'Puppy Dog or Bitch'], ['2', 'Open Dog or Bitch']]) +
      p('WHIPPET') + table([['3', 'Puppy Dog or Bitch'], ['4', 'Limit Dog or Bitch'], ['5', 'Open Dog or Bitch']]),
    )).toEqual([['breed', 2], ['breed', 3]]);
  });

  it('reads one big table with the breeds as rows, and a judge with an "&amp;"', async () => {
    expect(await found(table([
      ['BEAGLE', 'Mr A Smith &amp; Co'], ['1', 'Puppy Dog or Bitch'], ['2', 'Open Dog or Bitch'],
      ['WHIPPET', 'Mrs B Jones'], ['3', 'Open Dog or Bitch'],
    ]))).toEqual([['breed', 2], ['breed', 1]]);
  });

  it('keeps the sex when it has a column of its own', async () => {
    const lines = await scheduleLines(await docx(FRONT + p('HOUND GROUP') + p('BEAGLE') + table([['1', 'Puppy', 'Dogs'], ['2', 'Puppy', 'Bitches'], ['3', 'Open', 'Mixed']])), 'docx');
    expect(readSchedule(lines, BREEDS).blocks[0]!.classes.map((c) => [c.name, c.sex])).toEqual([['Puppy', 'dog'], ['Puppy', 'bitch'], ['Open', null]]);
  });

  it('reads classes typed as plain lines', async () => {
    expect(await found(['BEAGLE', '1 Puppy Dog or Bitch', '2 Open Dog or Bitch'].map(p).join(''))).toEqual([['breed', 2]]);
  });
});

it("a group class's judge is told which group, and never Junior Handling", () => {
  const line = buildJudgeBreedAndClassification(
    [{ breed: null, sex: null, kind: 'class', showClass: { classGroup: 'Hound', classDefinition: { name: 'AV Open' } } }],
    ['Beagle', 'Whippet'],
  ).classificationLine;
  expect(line).toBe('AV Open (Hound Group)');
});
