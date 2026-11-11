import { describe, it, expect } from 'vitest';
import {
  prospectClubTypeEnum, prospectEntrySystemEnum, prospectContactChannelEnum,
  prospectContactDirectionEnum, prospectContactOutcomeEnum,
} from '@/server/db/schema';
import {
  PROSPECT_CLUB_TYPES, PROSPECT_ENTRY_SYSTEMS, PROSPECT_CLUB_TYPE_LABELS, PROSPECT_ENTRY_SYSTEM_LABELS,
  PROSPECT_SHOW_TYPES, PROSPECT_SHOW_TYPE_LABELS, isoDateSchema, normaliseKnownShows, webAddressSchema,
} from '@/lib/prospect-options';
import { PROSPECT_CHANNEL_LABELS, PROSPECT_DIRECTION_LABELS, PROSPECT_OUTCOME_LABELS } from '@/lib/prospect-stage';

describe('prospect options mirror the database enums', () => {
  it('club type, entry system', () => {
    expect([...PROSPECT_CLUB_TYPES]).toEqual([...prospectClubTypeEnum.enumValues]);
    expect([...PROSPECT_ENTRY_SYSTEMS]).toEqual([...prospectEntrySystemEnum.enumValues]);
    expect(Object.keys(PROSPECT_CLUB_TYPE_LABELS)).toEqual([...PROSPECT_CLUB_TYPES]);
    expect(Object.keys(PROSPECT_ENTRY_SYSTEM_LABELS)).toEqual([...PROSPECT_ENTRY_SYSTEMS]);
    expect(Object.keys(PROSPECT_SHOW_TYPE_LABELS)).toEqual([...PROSPECT_SHOW_TYPES]);
  });
  it('channel, direction, outcome labels', () => {
    expect(Object.keys(PROSPECT_CHANNEL_LABELS)).toEqual([...prospectContactChannelEnum.enumValues]);
    expect(Object.keys(PROSPECT_DIRECTION_LABELS)).toEqual([...prospectContactDirectionEnum.enumValues]);
    expect(Object.keys(PROSPECT_OUTCOME_LABELS)).toEqual([...prospectContactOutcomeEnum.enumValues]);
  });
  it('dates and web addresses', () => {
    expect(isoDateSchema.safeParse('2027-02-29').success).toBe(false);
    expect(isoDateSchema.safeParse('2028-02-29').success).toBe(true);
    expect(webAddressSchema.parse('club.org.uk')).toBe('https://club.org.uk/');
    expect(webAddressSchema.parse('  ')).toBeNull();
    expect(webAddressSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(normaliseKnownShows([{ date: '2027-01-02', type: 'open', note: null }, { date: '2027-01-01', type: 'open', note: null }]).map((s) => s.date)).toEqual(['2027-01-01', '2027-01-02']);
  });
});
