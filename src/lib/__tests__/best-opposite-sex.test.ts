import { describe, it, expect } from 'vitest';
import {
  awardNameToType,
  awardFilter,
  awardHolderScope,
  bestAwardSection,
  resolveTopAwards,
  buildPlacementIndex,
  eligibleCandidates,
  placeNewAward,
  placeFollowingAwards,
  inAwardGroup,
  type IndexClass,
  type TopAward,
} from '@/lib/top-awards';
import { bestAwardsPickerOptions, OPTIONAL_AWARDS } from '@/lib/best-awards';
import { achievementLabels, type AchievementType } from '@/lib/placements';
import { AWARD_ORDER, splitAwardsSummary } from '@/components/catalogue/catalogue-marked';

// Mandy, 2 Dec 2026: other breed clubs "do give best opposite sex, they do
// best dog best bitch as well so let's have it on as an option". Before this,
// a club that typed "Best Opposite Sex" got it printed in the catalogue, but
// resolveTopAwards dropped it, so it could never be recorded, published or
// shown on a dog's page. And it is awarded AFTER Best in Show, so it sits
// directly after Best in Show / Reserve Best in Show (or Best of Breed).

const award = (type: AchievementType, name: string = type): TopAward => ({
  name,
  type,
  filter: awardFilter(type),
});
const dog = (dogId: string, sex: 'dog' | 'bitch' | null) => ({ dogId, sex, dogName: dogId });
const cls = (className: string, placings: Array<[string, number | null]>): IndexClass => ({
  key: className,
  className,
  results: placings.map(([dogId, placement]) => ({ dogId, placement })),
});

describe('Best Opposite Sex — a recordable award', () => {
  it('resolves the name clubs write, and its short forms, to one award type', () => {
    expect(awardNameToType('Best Opposite Sex')).toBe('best_opposite_sex');
    expect(awardNameToType('  best opposite sex ')).toBe('best_opposite_sex');
    expect(awardNameToType('BOS')).toBe('best_opposite_sex');
    expect(awardNameToType('Best Opposite Sex in Show')).toBe('best_opposite_sex');
    expect(awardNameToType('Best Opposite-Sex')).toBe('best_opposite_sex');
  });

  it("is kept by resolveTopAwards, in the show's own order, not dropped", () => {
    const resolved = resolveTopAwards('open', ['Best in Show', 'Best Opposite Sex', 'Best Dog', 'Best Bitch']);
    expect(resolved.map((a) => a.type)).toEqual(['best_in_show', 'best_opposite_sex', 'best_dog', 'best_bitch']);
    expect(resolved[1]!.name).toBe('Best Opposite Sex');
  });

  it('is not tied to one sex, so it prints on the back page of the judges book', () => {
    expect(awardFilter('best_opposite_sex').sex).toBeNull();
    expect(bestAwardSection('Best Opposite Sex')).toBe('overall');
  });

  it('has one holder per breed (one for the whole show on a single-breed show)', () => {
    expect(awardHolderScope('best_opposite_sex', 'single_breed')).toBe('show');
    expect(awardHolderScope('best_opposite_sex', 'general')).toBe('breed');
  });

  it('is offered on the "Also available" tick-list for RKC shows, never on a regional', () => {
    for (const showType of ['championship', 'premier_open', 'open', 'limited', 'primary', 'companion']) {
      const { usual, more } = bestAwardsPickerOptions(showType, null, 'German Shepherd Dog');
      expect(more).toContain('Best Opposite Sex');
      expect(usual).not.toContain('Best Opposite Sex');
    }
    const regional = bestAwardsPickerOptions('championship', 'wusv', 'German Shepherd Dog');
    expect([...regional.usual, ...regional.more]).not.toContain('Best Opposite Sex');
  });

  it('sits directly after the top award on the tick-list', () => {
    const i = OPTIONAL_AWARDS.indexOf('Best Opposite Sex');
    expect(i).toBeGreaterThan(0);
    expect(OPTIONAL_AWARDS[i - 1]).toBe('Best of Breed');
  });
});

describe('Best Opposite Sex — who can win it', () => {
  // A small single-breed show: two dog classes, two bitch classes, and a
  // mixed Veteran class where a dog beat a bitch.
  const index = buildPlacementIndex([
    cls('Open Dog', [['d1', 1], ['d2', 2]]),
    cls('Limit Dog', [['d3', 1]]),
    cls('Open Bitch', [['b1', 1], ['b2', 2]]),
    cls('Limit Bitch', [['b3', 1]]),
    cls('Veteran', [['d4', 1], ['b4', 2]]),
  ]);
  const dogs = [
    dog('d1', 'dog'), dog('d2', 'dog'), dog('d3', 'dog'), dog('d4', 'dog'),
    dog('b1', 'bitch'), dog('b2', 'bitch'), dog('b3', 'bitch'), dog('b4', 'bitch'),
  ];
  const bos = award('best_opposite_sex', 'Best Opposite Sex');
  const ids = (list: { dogId: string }[]) => list.map((d) => d.dogId).sort();

  it('once Best in Show goes to a dog, only bitches are offered — the same bitches as Best Bitch', () => {
    const recorded = [{ type: 'best_in_show', dogId: 'd1' }];
    const out = eligibleCandidates(bos, dogs, index, recorded);
    expect(ids(out)).toEqual(['b1', 'b3', 'b4']);
    expect(ids(out)).toEqual(ids(eligibleCandidates(award('best_bitch'), dogs, index)));
  });

  it('once Best in Show goes to a bitch, only dogs are offered — the same dogs as Best Dog', () => {
    const recorded = [{ type: 'best_in_show', dogId: 'b1' }];
    const out = eligibleCandidates(bos, dogs, index, recorded);
    expect(ids(out)).toEqual(['d1', 'd3', 'd4']);
    expect(ids(out)).toEqual(ids(eligibleCandidates(award('best_dog'), dogs, index)));
  });

  it('on a show whose top award is Best of Breed, it is opposite to the Best of Breed winner', () => {
    const recorded = [{ type: 'best_of_breed', dogId: 'b3' }];
    expect(ids(eligibleCandidates(bos, dogs, index, recorded))).toEqual(['d1', 'd3', 'd4']);
  });

  it('before the top award is recorded, the unbeaten dogs AND bitches are both offered', () => {
    // b4 was beaten only by a DOG in the mixed Veteran class — it is still the
    // best of its own sex, so it stays in (beaten is judged within each sex).
    expect(ids(eligibleCandidates(bos, dogs, index))).toEqual(['b1', 'b3', 'b4', 'd1', 'd3', 'd4']);
    expect(ids(eligibleCandidates(bos, dogs, index, []))).toEqual(['b1', 'b3', 'b4', 'd1', 'd3', 'd4']);
  });

  it('other awards are unaffected by what has been recorded', () => {
    const recorded = [{ type: 'best_in_show', dogId: 'd1' }];
    expect(ids(eligibleCandidates(award('best_in_show'), dogs, index, recorded)))
      .toEqual(ids(eligibleCandidates(award('best_in_show'), dogs, index)));
  });
});

describe('Best Opposite Sex — how it reads where results are shown', () => {
  it('is labelled "Best Opposite Sex" on public results, emails and the approval page', () => {
    expect(achievementLabels.best_opposite_sex).toBe('Best Opposite Sex');
  });

  it('comes straight after Best in Show / Reserve Best in Show in the marked catalogue summary', () => {
    const scrambled = ['best_puppy_in_show', 'best_opposite_sex', 'best_dog', 'reserve_best_in_show', 'best_in_show'];
    const sorted = [...scrambled].sort((a, b) => (AWARD_ORDER[a] ?? 999) - (AWARD_ORDER[b] ?? 999));
    expect(sorted).toEqual(['best_in_show', 'reserve_best_in_show', 'best_opposite_sex', 'best_puppy_in_show', 'best_dog']);
  });
});

describe('placeNewAward — ticking Best Opposite Sex puts it after the top award', () => {
  it('goes directly after Best in Show / Reserve Best in Show', () => {
    expect(placeNewAward(['Best in Show', 'Reserve Best in Show', 'Best Dog', 'Best Bitch'], 'Best Opposite Sex'))
      .toEqual(['Best in Show', 'Reserve Best in Show', 'Best Opposite Sex', 'Best Dog', 'Best Bitch']);
  });

  it('goes directly after Best of Breed when that is the top award', () => {
    expect(placeNewAward(['Best of Breed', 'Best Dog', 'Best Bitch'], 'Best Opposite Sex'))
      .toEqual(['Best of Breed', 'Best Opposite Sex', 'Best Dog', 'Best Bitch']);
  });

  it('goes at the end when the list has no top award yet', () => {
    expect(placeNewAward(['Best Dog'], 'Best Opposite Sex')).toEqual(['Best Dog', 'Best Opposite Sex']);
  });

  it('every other award still goes at the end, as before', () => {
    expect(placeNewAward(['Best in Show', 'Best Dog'], 'Best Bitch')).toEqual(['Best in Show', 'Best Dog', 'Best Bitch']);
  });
});

describe('Best Opposite Sex — on a show whose top award is Best of Breed', () => {
  const t = (...types: string[]) => types.map((type) => ({ type }));
  const types = (rows: { type: string }[]) => rows.map((r) => r.type);

  it('placeFollowingAwards puts it straight after Best of Breed, everything else in place', () => {
    const rows = t('best_dog', 'best_bitch', 'best_of_breed', 'best_opposite_sex', 'best_puppy_in_breed');
    expect(types(placeFollowingAwards(t('best_dog', 'best_opposite_sex', 'best_bitch', 'best_of_breed', 'best_puppy_in_breed'), (r) => r.type)))
      .toEqual(types(rows));
    // No top award present: left where it is.
    expect(types(placeFollowingAwards(t('best_opposite_sex', 'best_dog'), (r) => r.type))).toEqual(['best_opposite_sex', 'best_dog']);
  });

  it('joins the group its top award is in', () => {
    const showLevel = new Set(['best_in_show', 'reserve_best_in_show', 'best_puppy_in_show']);
    expect(inAwardGroup('best_opposite_sex', showLevel, new Set(['best_in_show', 'best_opposite_sex']))).toBe(true);
    expect(inAwardGroup('best_opposite_sex', showLevel, new Set(['best_of_breed', 'best_opposite_sex']))).toBe(false);
    expect(inAwardGroup('best_in_show', showLevel, new Set())).toBe(true);
    expect(inAwardGroup('best_dog', showLevel, new Set(['best_in_show']))).toBe(false);
  });

  it('marked catalogue: printed directly after Best of Breed under Breed Awards', () => {
    const { showAwards, breedAwards } = splitAwardsSummary(
      t('best_puppy_in_show', 'best_dog', 'best_opposite_sex', 'best_bitch', 'best_of_breed'),
    );
    expect(types(showAwards)).toEqual(['best_puppy_in_show']);
    expect(types(breedAwards)).toEqual(['best_dog', 'best_bitch', 'best_of_breed', 'best_opposite_sex']);
  });

  it('marked catalogue: printed directly after Reserve Best in Show under Show Awards when Best in Show is the top award', () => {
    const { showAwards, breedAwards } = splitAwardsSummary(
      t('best_puppy_in_show', 'best_dog', 'best_opposite_sex', 'reserve_best_in_show', 'best_in_show'),
    );
    expect(types(showAwards)).toEqual(['best_in_show', 'reserve_best_in_show', 'best_opposite_sex', 'best_puppy_in_show']);
    expect(types(breedAwards)).toEqual(['best_dog']);
  });
});
