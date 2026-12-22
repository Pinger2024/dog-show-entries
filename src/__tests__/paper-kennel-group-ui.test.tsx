import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  PaperFormQuestions,
  paperFormProblem,
  type PaperFormValue,
} from '@/app/(secretary)/secretary/shows/[id]/_components/add-paper-kennel-group';
import { groupBookedByText } from '@/app/(secretary)/secretary/shows/[id]/_components/group-bookings-report';

/** The secretary's paper-form questions (Mandy, 22 Dec 2026): who, how they
 *  paid, and what is still missing, in plain words. */
const items = [{ id: 'k', name: 'Kennel Group', priceInPence: 1000 }];
const filled: PaperFormValue = { sundryItemId: 'k', breederName: 'Bea Breeder', breederEmail: '', paymentMethod: 'cash' };
const html = (v: PaperFormValue, list = items) =>
  renderToStaticMarkup(<PaperFormQuestions value={v} onChange={() => {}} items={list} />).replace(/&#x27;|&#39;/g, "'");

describe('adding a Kennel Group from a paper form', () => {
  it('asks who and how they paid, with nothing chosen for her, and never offers "online"', () => {
    const out = html({ ...filled, paymentMethod: null });
    expect(out).toContain("Breeder's name");
    expect(out).toContain('How did they pay the £10.00?');
    expect(out).toContain('Cash');
    expect(out).toContain('Postal (cheque)');
    expect(out).toContain('Bank Transfer');
    expect(out).not.toMatch(/online/i);
    expect(out).not.toContain('aria-checked="true"');
    expect(out).not.toContain('Which price?');
  });

  it('a free group has no payment question; two prices are asked about', () => {
    expect(html(filled, [{ ...items[0]!, priceInPence: 0 }])).not.toContain('How did they pay');
    expect(html({ ...filled, sundryItemId: null }, [...items, { id: 'm', name: 'Members Kennel Group', priceInPence: 800 }])).toContain('Which price?');
  });

  it('says what is missing one thing at a time, and an email is never needed', () => {
    expect(paperFormProblem(filled, items)).toBeNull();
    expect(paperFormProblem({ ...filled, breederName: ' ' }, items)).toMatch(/breeder's name/);
    expect(paperFormProblem({ ...filled, breederEmail: 'bea@' }, items)).toMatch(/leave it blank/);
    expect(paperFormProblem({ ...filled, paymentMethod: null }, items)).toMatch(/how they paid/);
    expect(paperFormProblem({ ...filled, paymentMethod: null }, [{ ...items[0]!, priceInPence: 0 }])).toBeNull();
    expect(paperFormProblem({ ...filled, sundryItemId: null }, items)).toMatch(/which price/);
  });

  it('the list says it came on a paper form and how it was paid', () => {
    const booker = { name: 'Bea Breeder', email: null, phone: null };
    expect(groupBookedByText({ booker, paper: { paymentMethod: 'postal' } })).toBe('Paper form from Bea Breeder. Paid by cheque');
    expect(groupBookedByText({ booker, paper: { paymentMethod: null } })).toBe('Paper form from Bea Breeder');
    expect(groupBookedByText({ booker, paper: null })).toBe('Booked by Bea Breeder');
  });
});
