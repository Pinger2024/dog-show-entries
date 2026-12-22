import { describe, it, expect } from 'vitest';
import { clubAddress, replyToClub, replyToPerson, REPLY_TO_REMI } from '../email-reply-to';
import { FEEDBACK_REPLY_TO } from '../email-addresses';

const show = (secretaryEmail: string | null, contactEmail: string | null = null) => ({
  secretaryEmail,
  organisation: { contactEmail },
});

describe('who a reply goes to', () => {
  it("the show's secretary first, with a copy to Remi", () => {
    expect(replyToClub(show('sec@club.example', 'club@club.example'))).toEqual(['sec@club.example', FEEDBACK_REPLY_TO]);
  });

  it("no secretary on the show: the club's contact address", () => {
    expect(replyToClub(show(null, 'club@club.example'))).toEqual(['club@club.example', FEEDBACK_REPLY_TO]);
    expect(replyToClub(show('  ', 'club@club.example'))).toEqual(['club@club.example', FEEDBACK_REPLY_TO]);
  });

  it('no club address at all: Remi alone', () => {
    expect(replyToClub(show(null))).toEqual(REPLY_TO_REMI);
    expect(replyToClub({ secretaryEmail: null, organisation: null })).toEqual(REPLY_TO_REMI);
  });

  it('a mistyped address is passed over, never sent: the provider would refuse the whole email', () => {
    for (const bad of ['sec@club', 'sec club.example', 'a@club.example, b@club.example', 'Jo <jo@club.example>']) {
      expect(clubAddress(show(bad, 'club@club.example')), bad).toBe('club@club.example');
      expect(replyToPerson(bad), bad).toEqual(REPLY_TO_REMI);
    }
    expect(clubAddress(show(' sec@club.example '))).toBe('sec@club.example');
  });

  it("never names Remi's own inbox twice", () => {
    expect(replyToPerson(FEEDBACK_REPLY_TO.toUpperCase())).toEqual(REPLY_TO_REMI);
  });
});
