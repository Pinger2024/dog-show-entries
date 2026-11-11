import { describe, it, expect } from 'vitest';
import {
  PROSPECT_STAGES,
  PROSPECT_STAGE_LABELS,
  PROSPECT_CHANNEL_LABELS,
  PROSPECT_DIRECTION_LABELS,
  prospectStage,
  isContacted,
  prospectClubKey,
  nextKnownShow,
  latestLogEntry,
} from '@/lib/prospect-stage';

type Log = Parameters<typeof prospectStage>[1][number];
const club = (o: Partial<{ doNotContact: boolean; organisationId: string | null }> = {}) => ({
  doNotContact: false,
  organisationId: null,
  ...o,
});
const entry = (o: Partial<Log> = {}): Log => ({
  happenedOn: '2026-11-01',
  createdAt: new Date('2026-11-01T10:00:00Z'),
  direction: 'out',
  outcome: null,
  ...o,
});

describe('prospectStage', () => {
  it('no log, no flags: not contacted', () => {
    expect(prospectStage(club(), [])).toBe('not_contacted');
  });
  it('only outgoing entries: contacted', () => {
    expect(prospectStage(club(), [entry()])).toBe('contacted');
  });
  it('an incoming entry: replied (beats contacted)', () => {
    expect(prospectStage(club(), [entry(), entry({ direction: 'in' })])).toBe('replied');
  });
  it('an outcome gives that stage, beating replied', () => {
    expect(
      prospectStage(club(), [entry({ direction: 'in' }), entry({ outcome: 'interested' })]),
    ).toBe('interested');
    expect(prospectStage(club(), [entry({ outcome: 'not_now' })])).toBe('not_now');
    expect(prospectStage(club(), [entry({ outcome: 'not_interested' })])).toBe('not_interested');
  });
  it('a later "not now" beats an earlier "interested"', () => {
    const log = [
      entry({ happenedOn: '2026-11-01', outcome: 'interested' }),
      entry({ happenedOn: '2026-11-05', outcome: 'not_now' }),
    ];
    expect(prospectStage(club(), log)).toBe('not_now');
    expect(prospectStage(club(), [...log].reverse())).toBe('not_now');
  });
  it('same day: the later-created entry wins', () => {
    const log = [
      entry({ outcome: 'not_now', createdAt: new Date('2026-11-01T15:00:00Z') }),
      entry({ outcome: 'interested', createdAt: new Date('2026-11-01T09:00:00Z') }),
    ];
    expect(prospectStage(club(), log)).toBe('not_now');
  });
  it('an entry with no outcome does not erase an earlier outcome', () => {
    const log = [
      entry({ happenedOn: '2026-11-01', outcome: 'interested' }),
      entry({ happenedOn: '2026-11-09', direction: 'in', outcome: null }),
    ];
    expect(prospectStage(club(), log)).toBe('interested');
  });
  it('linked to an organisation: on Remi, beating every outcome', () => {
    expect(
      prospectStage(club({ organisationId: 'org-1' }), [entry({ outcome: 'not_interested' })]),
    ).toBe('on_remi');
  });
  it('do not contact beats on Remi and everything else', () => {
    expect(
      prospectStage(club({ doNotContact: true, organisationId: 'org-1' }), [
        entry({ outcome: 'interested' }),
      ]),
    ).toBe('do_not_contact');
    expect(prospectStage(club({ doNotContact: true }), [])).toBe('do_not_contact');
  });
});

describe('labels and helpers', () => {
  it('every stage has a label, with the plain words', () => {
    expect(Object.keys(PROSPECT_STAGE_LABELS).sort()).toEqual([...PROSPECT_STAGES].sort());
    expect(PROSPECT_STAGE_LABELS.not_contacted).toBe('Not contacted');
    expect(PROSPECT_STAGE_LABELS.on_remi).toBe('On Remi');
    expect(PROSPECT_STAGE_LABELS.do_not_contact).toBe('Do not contact');
  });
  it('isContacted is false only for not_contacted', () => {
    for (const s of PROSPECT_STAGES) expect(isContacted(s)).toBe(s !== 'not_contacted');
  });
  it('channel and direction labels', () => {
    expect(PROSPECT_CHANNEL_LABELS.phone).toBe('Phone call');
    expect(PROSPECT_CHANNEL_LABELS.in_person).toBe('In person');
    expect(PROSPECT_DIRECTION_LABELS.out).toBe('We contacted them');
    expect(PROSPECT_DIRECTION_LABELS.in).toBe('They contacted us');
  });
  it('prospectClubKey lower-cases, strips punctuation, collapses whitespace', () => {
    expect(prospectClubKey("  The  Sheffield G.S.D. Club (Est. 1950)! ")).toBe(
      'sheffield gsd club est 1950',
    );
    expect(prospectClubKey('Retriever &  Spaniel-Club')).toBe(prospectClubKey('retriever spaniel club'));
  });
  it('prospectClubKey ignores a LEADING "The", and only that', () => {
    expect(prospectClubKey('The Newfoundland Club')).toBe(prospectClubKey('Newfoundland Club'));
    expect(prospectClubKey('The  Dobermann Club')).toBe('dobermann club');
    expect(prospectClubKey('THE Dobermann Club')).toBe('dobermann club');
    expect(prospectClubKey('Theydon Bois Club')).toBe('theydon bois club');
    expect(prospectClubKey('Club of the Year')).toBe('club of the year');
    expect(prospectClubKey('Thessaly The Club')).toBe('thessaly the club');
    expect(prospectClubKey('The')).toBe('the');
    expect(prospectClubKey('The The Club')).toBe('the club');
  });
  it('nextKnownShow: earliest date on or after today, ignoring past and blank', () => {
    const shows = [
      { date: '2026-10-01', type: 'open' as const },
      { date: '2027-04-11', type: 'championship' as const },
      { date: '2026-11-11', type: 'limited' as const },
    ];
    expect(nextKnownShow(shows, '2026-11-11')?.date).toBe('2026-11-11');
    expect(nextKnownShow(shows, '2026-11-12')?.date).toBe('2027-04-11');
    expect(nextKnownShow(shows, '2027-05-01')).toBeNull();
    expect(nextKnownShow([], '2026-11-11')).toBeNull();
  });
});

describe('latestLogEntry', () => {
  const a = entry({ happenedOn: '2026-11-01', createdAt: new Date('2026-11-01T09:00:00Z'), direction: 'out' });
  const b = entry({ happenedOn: '2026-11-05', createdAt: new Date('2026-11-05T09:00:00Z'), direction: 'in' });
  const c = entry({ happenedOn: '2026-11-05', createdAt: new Date('2026-11-05T12:00:00Z'), direction: 'out' });
  it('latest by date, then by when it was logged, whatever the order given', () => {
    expect(latestLogEntry([a, b, c])).toBe(c);
    expect(latestLogEntry([c, b, a])).toBe(c);
    expect(latestLogEntry([])).toBeNull();
  });
  it('takes an optional filter', () => {
    expect(latestLogEntry([a, b, c], (e) => e.direction === 'in')).toBe(b);
    expect(latestLogEntry([a], (e) => e.direction === 'in')).toBeNull();
  });
});
