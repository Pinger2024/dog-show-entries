import { describe, it, expect } from 'vitest';
import {
  exhibitorProgenyConsentBlock,
  findProgenyGroupCandidates,
  normaliseRegistrationNumber,
  progenyGroupConsentAsked,
  progenyGroupConsentToStore,
  progenyGroupsForCatalogue,
  PROGENY_CONSENT_LABEL,
  type ProgenyEntryInput,
} from '@/lib/progeny-groups';
import { nameMatchKey, namesMatch } from '@/lib/critique-match';

/**
 * Progeny Groups (British Sieger; Shirley and Mandy, 16 Dec 2026): found by
 * the organisers from the entries. A sire group needs 5 ticked offspring
 * from 3 different dams; a dam group 5 ticked offspring from 2 different
 * sires. Unticked offspring make a group "potential", never "ready".
 */
let n = 0;
function dog(p: Partial<ProgenyEntryInput> & { sire?: string | null; dam?: string | null; sireReg?: string | null; damReg?: string | null }): ProgenyEntryInput {
  n += 1;
  return {
    entryId: p.entryId ?? `e${n}`,
    dogId: p.dogId ?? `d${n}`,
    registeredName: p.registeredName ?? `Pup ${n}`,
    registrationNumber: p.registrationNumber ?? null,
    sex: p.sex ?? 'dog',
    catalogueNumber: p.catalogueNumber === undefined ? String(n) : p.catalogueNumber,
    sireName: p.sire === undefined ? null : p.sire,
    sireRegistrationNumber: p.sireReg ?? null,
    damName: p.dam === undefined ? null : p.dam,
    damRegistrationNumber: p.damReg ?? null,
    consent: p.consent ?? true,
    ownerName: p.ownerName ?? `Owner ${n}`,
    ownerEmail: p.ownerEmail ?? `owner${n}@test.local`,
  };
}

/** `count` offspring of `sire`, spread over the given dams in turn. */
function litter(sire: string, dams: string[], count: number, extra: Partial<Parameters<typeof dog>[0]> = {}) {
  return Array.from({ length: count }, (_, i) => dog({ sire, dam: dams[i % dams.length]!, ...extra }));
}

const sireGroups = (list: ReturnType<typeof findProgenyGroupCandidates>) => list.filter((c) => c.role === 'sire');
const damGroups = (list: ReturnType<typeof findProgenyGroupCandidates>) => list.filter((c) => c.role === 'dam');

describe('the rule: sire 5 from 3 dams, dam 5 from 2 sires', () => {
  it('a sire with exactly 5 ticked offspring from exactly 3 dams is ready', () => {
    const [arko] = sireGroups(findProgenyGroupCandidates(litter('Arko vom Haus', ['Ada', 'Bea', 'Cia'], 5)));
    expect(arko).toMatchObject({
      role: 'sire', parentName: 'Arko vom Haus', status: 'ready',
      consentedCount: 5, totalCount: 5, consentedOtherParents: 3, totalOtherParents: 3,
      rule: { offspring: 5, otherParents: 3 }, confirmedIds: [],
    });
  });

  it('4 offspring from 3 dams, or 5 from only 2 dams, is not listed for a sire', () => {
    expect(sireGroups(findProgenyGroupCandidates(litter('Arko', ['Ada', 'Bea', 'Cia'], 4)))).toEqual([]);
    expect(sireGroups(findProgenyGroupCandidates(litter('Arko', ['Ada', 'Bea'], 5)))).toEqual([]);
  });

  it('a dam with exactly 5 ticked offspring from exactly 2 sires is ready; from 1 sire, or 4 offspring, is not listed', () => {
    const two = [
      ...Array.from({ length: 3 }, () => dog({ sire: 'Xan', dam: 'Zara vom Haus' })),
      ...Array.from({ length: 2 }, () => dog({ sire: 'Yul', dam: 'Zara vom Haus' })),
    ];
    const [zara] = damGroups(findProgenyGroupCandidates(two));
    expect(zara).toMatchObject({ role: 'dam', parentName: 'Zara vom Haus', status: 'ready', consentedCount: 5, consentedOtherParents: 2, rule: { offspring: 5, otherParents: 2 } });

    const oneSire = Array.from({ length: 5 }, () => dog({ sire: 'Xan', dam: 'Zara' }));
    expect(damGroups(findProgenyGroupCandidates(oneSire))).toEqual([]);
    expect(damGroups(findProgenyGroupCandidates(two.slice(0, 4)))).toEqual([]);
  });
});

describe('unticked offspring', () => {
  it('make a group potential, never ready - on the count of offspring', () => {
    const pups = litter('Arko', ['Ada', 'Bea', 'Cia'], 5);
    pups[4] = { ...pups[4]!, consent: false };
    const [arko] = sireGroups(findProgenyGroupCandidates(pups));
    expect(arko).toMatchObject({ status: 'potential', consentedCount: 4, totalCount: 5 });
    // Ticked first, then by catalogue number; the unticked one is shown and flagged.
    expect(arko!.offspring.map((o) => o.consented)).toEqual([true, true, true, true, false]);
    expect(arko!.offspring.at(-1)).toMatchObject({ registeredName: pups[4]!.registeredName, ownerName: pups[4]!.ownerName });
  });

  it('and on the count of different dams', () => {
    const pups = [...litter('Arko', ['Ada', 'Bea'], 5), dog({ sire: 'Arko', dam: 'Cia', consent: false })];
    const [arko] = sireGroups(findProgenyGroupCandidates(pups));
    expect(arko).toMatchObject({ status: 'potential', consentedCount: 5, consentedOtherParents: 2, totalOtherParents: 3 });
  });

  it('a parent with nowhere near enough, even counting unticked, is not listed', () => {
    expect(findProgenyGroupCandidates(litter('Arko', ['Ada'], 2, { consent: false }))).toEqual([]);
  });
});

describe('who a parent is', () => {
  it('one sire typed several ways is one sire: name variants (case, "v."/"von"/"vom", import tag, title)', () => {
    const pups = [
      dog({ sire: 'Arko vom Haus (IMP DEU)', dam: 'Ada' }),
      dog({ sire: 'ARKO V HAUS', dam: 'Bea' }),
      dog({ sire: 'Ch Arko von Haus', dam: 'Cia' }),
      dog({ sire: 'arko vom haus', dam: 'Ada' }),
      dog({ sire: 'Arko  vom  Haus', dam: 'Bea' }),
    ];
    const sires = sireGroups(findProgenyGroupCandidates(pups));
    expect(sires).toHaveLength(1);
    expect(sires[0]).toMatchObject({ status: 'ready', totalCount: 5, totalOtherParents: 3 });
  });

  it('a shared registration number (case, spaces, punctuation ignored) joins different spellings - transitively', () => {
    const pups = [
      dog({ sire: 'Arko vom Haus', sireReg: 'AT 00843504', dam: 'Ada' }),
      dog({ sire: 'Arco v.d. Hauser', sireReg: 'at-00843504', dam: 'Bea' }),
      // Joined to the second only by name, so to the first through it.
      dog({ sire: 'ARCO V.D. HAUSER', dam: 'Cia' }),
      dog({ sire: 'Arko vom Haus', dam: 'Ada' }),
      dog({ sire: 'Something Else Entirely', sireReg: 'AT00843504', dam: 'Bea' }),
    ];
    const sires = sireGroups(findProgenyGroupCandidates(pups));
    expect(sires).toHaveLength(1);
    expect(sires[0]).toMatchObject({ totalCount: 5, status: 'ready', parentRegistrationNumber: expect.stringMatching(/00843504/) });
    expect(sires[0]!.key).toBe('sire:reg:AT00843504');
    // The spelling most entries use.
    expect(sires[0]!.parentName).toBe('Arko vom Haus');
  });

  it('dams are counted by the same rule: one dam typed two ways is ONE dam', () => {
    const pups = [
      dog({ sire: 'Arko', dam: 'Ada vom Haus' }),
      dog({ sire: 'Arko', dam: 'ADA V HAUS' }),
      dog({ sire: 'Arko', dam: 'Bea', damReg: 'AV1' }),
      dog({ sire: 'Arko', dam: 'Bee', damReg: 'av 1' }),
      dog({ sire: 'Arko', dam: 'Cia' }),
    ];
    // Ada = ADA V HAUS, Bea = Bee (number): only 3 dams... exactly 3 - ready.
    expect(sireGroups(findProgenyGroupCandidates(pups))[0]).toMatchObject({ totalOtherParents: 3, status: 'ready' });
    // Make Cia another spelling of Ada: now 2 dams - not listed.
    pups[4] = { ...pups[4]!, damName: 'Ada v. Haus' };
    expect(sireGroups(findProgenyGroupCandidates(pups))).toEqual([]);
  });

  it('a blank name or number matches nothing: blank dams are not "different dams", blank sires are not one sire', () => {
    const noDams = [...litter('Arko', ['Ada', 'Bea'], 3), dog({ sire: 'Arko', dam: null }), dog({ sire: 'Arko', dam: '  ' })];
    expect(sireGroups(findProgenyGroupCandidates(noDams))).toEqual([]);
    const noSires = Array.from({ length: 6 }, (_, i) => dog({ sire: i % 2 ? '' : null, dam: ['Ada', 'Bea', 'Cia'][i % 3]! }));
    expect(sireGroups(findProgenyGroupCandidates(noSires))).toEqual([]);
  });

  it('a name used as a sire and as a dam is two different parents', () => {
    const pups = [
      ...litter('Kim vom Haus', ['Ada', 'Bea'], 3),
      dog({ sire: 'Xan', dam: 'Kim vom Haus' }),
      dog({ sire: 'Yul', dam: 'Kim vom Haus' }),
    ];
    expect(findProgenyGroupCandidates(pups)).toEqual([]);
  });

  it('one dog with two entries is one offspring (ticked if either entry is)', () => {
    const pups = litter('Arko', ['Ada', 'Bea', 'Cia'], 4);
    const twice = dog({ sire: 'Arko', dam: 'Ada', consent: false });
    const again = { ...twice, entryId: 'e-second', consent: true, catalogueNumber: null };
    expect(sireGroups(findProgenyGroupCandidates([...pups, twice, again]))[0]).toMatchObject({
      totalCount: 5, consentedCount: 5, status: 'ready',
    });
    expect(sireGroups(findProgenyGroupCandidates([...pups.slice(0, 3), twice, again]))).toEqual([]);
  });
});

describe('the parent itself entered at the show', () => {
  it('found by registration number (or name), with its owner, for the secretary to contact', () => {
    const arko = dog({ registeredName: 'Arko vom Haus', registrationNumber: 'AT00843504', sex: 'dog', ownerName: 'Sam Sireowner', ownerEmail: 'sam@test.local', catalogueNumber: '7' });
    const pups = litter('Arko v. Haus', ['Ada', 'Bea', 'Cia'], 5, { sireReg: 'AT 00843504' });
    const [group] = sireGroups(findProgenyGroupCandidates([arko, ...pups]));
    expect(group!.parentEntered).toEqual({
      entryId: arko.entryId, registeredName: 'Arko vom Haus', catalogueNumber: '7', ownerName: 'Sam Sireowner', ownerEmail: 'sam@test.local',
    });
    // By name alone.
    const named = dog({ registeredName: 'ARKO V HAUS', sex: 'dog', ownerEmail: 'named@test.local' });
    const [byName] = sireGroups(findProgenyGroupCandidates([named, ...litter('Arko vom Haus', ['Ada', 'Bea', 'Cia'], 5)]));
    expect(byName!.parentEntered?.ownerEmail).toBe('named@test.local');
  });

  it('not when the parent is not entered, nor a dog of the wrong sex, nor two dogs it could be', () => {
    const pups = litter('Arko vom Haus', ['Ada', 'Bea', 'Cia'], 5);
    expect(sireGroups(findProgenyGroupCandidates(pups))[0]!.parentEntered).toBeNull();
    const bitch = dog({ registeredName: 'Arko vom Haus', sex: 'bitch' });
    expect(sireGroups(findProgenyGroupCandidates([bitch, ...pups]))[0]!.parentEntered).toBeNull();
    const a = dog({ registeredName: 'Arko vom Haus', sex: 'dog' });
    const b = dog({ registeredName: 'ARKO V HAUS', sex: 'dog' });
    expect(sireGroups(findProgenyGroupCandidates([a, b, ...pups]))[0]!.parentEntered).toBeNull();
  });
});

describe('confirmed groups', () => {
  it('a confirmed group finds its parent by the same rule (another spelling, or the number) and lists first', () => {
    const pups = [...litter('Arko vom Haus', ['Ada', 'Bea', 'Cia'], 5), ...litter('Bodo', ['Ada', 'Bea', 'Cia'], 5)];
    const list = findProgenyGroupCandidates(pups, [{ id: 'g1', parentRole: 'sire', parentName: 'ARKO V. HAUS', parentRegistrationNumber: null }]);
    expect(list.map((c) => [c.parentName, c.confirmedIds])).toEqual([
      ['Arko vom Haus', ['g1']],
      ['Bodo', []],
    ]);
  });

  it('stays listed (status short) when its ticked offspring fall below the rule, or there are none left at all', () => {
    const pups = litter('Arko', ['Ada', 'Bea', 'Cia'], 3);
    const [g] = findProgenyGroupCandidates(pups, [{ id: 'g1', parentRole: 'sire', parentName: 'Arko', parentRegistrationNumber: null }]);
    expect(g).toMatchObject({ status: 'short', confirmedIds: ['g1'], totalCount: 3 });
    const [empty] = findProgenyGroupCandidates([], [{ id: 'g2', parentRole: 'dam', parentName: 'Zara', parentRegistrationNumber: 'AV 9' }]);
    expect(empty).toMatchObject({ status: 'short', parentName: 'Zara', parentRegistrationNumber: 'AV 9', totalCount: 0, key: 'dam:reg:AV9' });
  });

  it('the catalogue prints confirmed groups only, with their ticked offspring by catalogue number; an empty one prints nothing', () => {
    const pups = litter('Arko', ['Ada', 'Bea', 'Cia'], 6).map((p, i) => ({ ...p, catalogueNumber: String(60 - i), consent: i !== 2 }));
    const zara = [...Array.from({ length: 3 }, () => dog({ sire: 'Xan', dam: 'Zara' })), ...Array.from({ length: 2 }, () => dog({ sire: 'Yul', dam: 'Zara' }))];
    const list = findProgenyGroupCandidates([...pups, ...zara], [
      { id: 'g-dam', parentRole: 'dam', parentName: 'Zara', parentRegistrationNumber: null },
      { id: 'g-sire', parentRole: 'sire', parentName: 'Arko', parentRegistrationNumber: null },
      { id: 'g-none', parentRole: 'sire', parentName: 'Nobody Entered', parentRegistrationNumber: null },
    ]);
    const printed = progenyGroupsForCatalogue(list);
    expect(printed.map((g) => [g.role, g.parentName, g.offspring.length])).toEqual([
      ['sire', 'Arko', 5],
      ['dam', 'Zara', 5],
    ]);
    expect(printed[0]!.offspring.map((o) => o.catalogueNumber)).toEqual(['55', '56', '57', '59', '60']);
  });
});

describe('the tickbox owner', () => {
  it('asks only for a dog at a regional show', () => {
    expect(progenyGroupConsentAsked({ showRuleset: 'wusv', entryType: 'standard', hasDog: true })).toBe(true);
    expect(progenyGroupConsentAsked({ showRuleset: 'rkc', entryType: 'standard', hasDog: true })).toBe(false);
    expect(progenyGroupConsentAsked({ showRuleset: 'wusv', entryType: 'junior_handler', hasDog: false })).toBe(false);
  });

  it('stores what was ticked where it is asked, and false everywhere else', () => {
    expect(progenyGroupConsentToStore({ showRuleset: 'wusv', entryType: 'standard', hasDog: true }, true)).toBe(true);
    expect(progenyGroupConsentToStore({ showRuleset: 'wusv', entryType: 'standard', hasDog: true }, undefined)).toBe(false);
    expect(progenyGroupConsentToStore({ showRuleset: 'rkc', entryType: 'standard', hasDog: true }, true)).toBe(false);
    expect(progenyGroupConsentToStore({ showRuleset: 'wusv', entryType: 'junior_handler', hasDog: false }, true)).toBe(false);
  });

  it('the exhibitor may change it until entries close; not on a withdrawn entry or an RKC show', () => {
    const open = { showRuleset: 'wusv', status: 'entries_open', entryCloseDate: null };
    const live = { status: 'confirmed', entryType: 'standard', dogId: 'd' };
    expect(exhibitorProgenyConsentBlock(live, open)).toBeNull();
    expect(exhibitorProgenyConsentBlock(live, { ...open, entryCloseDate: new Date(Date.now() - 1000) })).toBe('entries_closed');
    expect(exhibitorProgenyConsentBlock(live, { ...open, status: 'entries_closed' })).toBe('entries_closed');
    expect(exhibitorProgenyConsentBlock({ ...live, status: 'withdrawn' }, open)).toBe('not_live');
    expect(exhibitorProgenyConsentBlock(live, { ...open, showRuleset: 'rkc' })).toBe('not_asked');
  });

  it('plain words', () => {
    expect(PROGENY_CONSENT_LABEL).toBe("If my dog's sire or dam has a Progeny Group at this show, I'm happy for my dog to be in it.");
  });
});

describe('helpers', () => {
  it('registration numbers ignore case, spaces and punctuation', () => {
    expect(normaliseRegistrationNumber(' at 008/43-504 ')).toBe('AT00843504');
    expect(normaliseRegistrationNumber(null)).toBe('');
  });

  it("the name key is the name matcher's own rule", () => {
    for (const [a, b] of [
      ['Arko vom Haus (IMP DEU)', 'ARKO V HAUS'],
      ["Wakematt's Luco", 'WAKEMATTS LUCO'],
      ['Arko vom Haus', 'Bodo vom Haus'],
      ['', ''],
    ] as const) {
      expect(nameMatchKey(a) !== '' && nameMatchKey(a) === nameMatchKey(b)).toBe(namesMatch(a, b));
    }
  });
});
