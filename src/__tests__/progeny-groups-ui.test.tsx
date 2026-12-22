import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProgenyConsentCheckbox } from '@/components/progeny-groups/progeny-consent-checkbox';
import {
  ProgenyGroupBlock,
  type ProgenyReportGroup,
} from '@/app/(secretary)/secretary/shows/[id]/_components/progeny-groups-report';

/**
 * The Progeny Group screens, rendered (Mandy, 16 Dec 2026): the exhibitor's
 * tickbox wording, and a group on the secretary's card - offspring with
 * numbers and ticked / not ticked, the count of mothers, the owner to contact
 * or "contact the owner yourself", and the right button.
 */
const noop = () => {};
const html = (el: React.ReactElement) =>
  renderToStaticMarkup(el).replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');

const kid = (n: number, consented = true) => ({
  entryId: `e${n}`, dogId: `d${n}`, catalogueNumber: String(10 + n), registeredName: `Kid ${n}`,
  consented, ownerName: `Owner ${n}`, otherParentName: 'Ada',
});
const group = (over: Partial<ProgenyReportGroup> = {}): ProgenyReportGroup => ({
  key: 'sire:reg:AT1', role: 'sire', parentName: 'Arko vom Haus', parentRegistrationNumber: 'AT1',
  status: 'ready', confirmedIds: [], offspring: [kid(1), kid(2), kid(3), kid(4), kid(5), kid(6, false)],
  consentedCount: 5, totalCount: 6, consentedOtherParents: 3, totalOtherParents: 3,
  rule: { offspring: 5, otherParents: 3 }, parentEntered: null, ...over,
});

describe('Progeny Group screens', () => {
  it('the tickbox says what Mandy agreed, unticked unless ticked', () => {
    const out = html(<ProgenyConsentCheckbox id="p" checked={false} onChange={noop} />);
    expect(out).toContain("If my dog's sire or dam has a Progeny Group at this show, I'm happy for my dog to be in it.");
    expect(out).not.toMatch(/checked=""/);
    expect(html(<ProgenyConsentCheckbox id="p" checked onChange={noop} />)).toMatch(/checked=""/);
  });

  it('has a clear heading over the tickbox when someone enters a dog (Mandy, 22 Dec 2026)', () => {
    const out = html(<ProgenyConsentCheckbox id="p" checked={false} onChange={noop} />);
    expect(out).toContain('Progeny Group eligibility');
    expect(out.indexOf('Progeny Group eligibility')).toBeLessThan(out.indexOf('type="checkbox"'));
    // The secretary's list has one short line per dog, which names it already.
    expect(html(<ProgenyConsentCheckbox id="p" checked={false} onChange={noop} showTitle={false} />)).not.toContain('eligibility');
  });

  it('a ready group: offspring with numbers, ticked and not ticked, the mothers, "contact the owner yourself", Confirm', () => {
    const out = html(<ProgenyGroupBlock group={group()} onConfirm={noop} onRemove={noop} onConsent={noop} busy={false} />);
    expect(out).toContain('Arko vom Haus');
    expect(out).toContain('Sire group');
    expect(out).toMatch(/11<\/span>.*Kid 1/);
    expect(out).toContain('Ticked');
    expect(out).toContain('Not ticked');
    expect(out).toMatch(/from <span[^>]*>3<\/span> different mothers/);
    expect(out).toContain("The sire isn't entered — contact the owner yourself.");
    expect(out).toContain('Confirm group');
    expect(out).not.toContain('Remove group');
    // Ticked for the owner right here (Mandy, 22 Dec 2026), only beside a dog that isn't ticked.
    expect(out.match(/Owner said yes<\/button>/g)).toHaveLength(1);
    expect(out.indexOf('Kid 6')).toBeLessThan(out.indexOf('Owner said yes</button>'));
    expect(out.match(/>Undo<\/button>/g)).toHaveLength(5);
    expect(out).not.toContain('Entries page');
  });

  it('a dam group counts fathers and, when the dam is entered, shows her owner with an email link', () => {
    const out = html(
      <ProgenyGroupBlock
        group={group({
          role: 'dam', parentName: 'Zara', consentedOtherParents: 2, rule: { offspring: 5, otherParents: 2 },
          parentEntered: { entryId: 'z', registeredName: 'Zara', catalogueNumber: '7', ownerName: 'Zoe Owner', ownerEmail: 'zoe@test.local' },
        })}
        onConfirm={noop} onRemove={noop} onConsent={noop} busy={false}
      />,
    );
    expect(out).toContain('Dam group');
    expect(out).toContain('different fathers');
    expect(out).toContain('The dam is entered (no. 7). Owner: <span class="font-medium">Zoe Owner</span>');
    expect(out).toMatch(/href="mailto:zoe@test.local\?subject=/);
  });

  it('a potential group has no Confirm button; a confirmed one has Remove and, when it has fallen short, says so', () => {
    expect(html(<ProgenyGroupBlock group={group({ status: 'potential' })} onConfirm={noop} onRemove={noop} onConsent={noop} busy={false} />)).not.toContain(
      'Confirm group',
    );
    const short = html(
      <ProgenyGroupBlock group={group({ status: 'potential', confirmedIds: ['g1'], consentedCount: 4 })} onConfirm={noop} onRemove={noop} onConsent={noop} busy={false} />,
    );
    expect(short).toContain('Remove group');
    expect(short).not.toContain('Confirm group');
    expect(short).toContain('It still prints, with the 4 that do.');
  });
});
