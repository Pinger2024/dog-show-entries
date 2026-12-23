/**
 * The class list of a schedule with more than one breed: each breed once, as a
 * heading with its judge, and its classes underneath in two columns. It used to
 * be a table with the breed's name on every row, so a show of 144 classes ran
 * to nine pages and nothing said who judged which breed.
 */
import React from 'react';
import { Page, Text, View } from '@react-pdf/renderer';
import { catalogueBlocks, type BlockClass, type CatalogueBlock } from '@/components/catalogue/catalogue-blocks';
import type { ShowClassInfo } from '@/components/catalogue/catalogue-types';
import { breedsRunAtoZ } from '@/lib/class-order';
import { isVarietiesShow } from '@/lib/show-scope';
import { SectionBand, TwoColSectionHeader } from './elements';
import { C, s } from './styles';
import type { ScheduleClass, SchedulePanelJudge, ScheduleShowInfo } from './types';

const isSpecialAward = (c: ScheduleClass) => c.classType === 'special' && c.className.startsWith('Special Award Class');

/** A class whose place was not worked out for it goes by what it is. */
function blockOf(c: ScheduleClass): NonNullable<ShowClassInfo['block']> {
  if (c.block) return c.block;
  const none = { groupName: null, breedName: null };
  if (isSpecialAward(c)) return { key: 'special', kind: 'special', ...none };
  if (c.classType === 'junior_handler') return { key: 'jh', kind: 'jh', ...none };
  if (c.breedName) return { key: `breed:${c.breedName}`, kind: 'breed', groupName: c.breedGroupName ?? null, breedName: c.breedName };
  if (c.classGroup) return { key: `group:${c.classGroup}`, kind: 'group_variety', groupName: c.classGroup, breedName: null };
  return { key: 'variety', kind: 'variety', ...none };
}

export interface ScheduleBlock extends CatalogueBlock<never> {
  /** The RKC group the band stands for, if it is one. */
  groupName: string | null;
  special: boolean;
  ccOffered: boolean;
}

export function scheduleBlocks(classes: readonly ScheduleClass[], breedJudges: Record<string, string> = {}): ScheduleBlock[] {
  const first = new Map<string, ScheduleClass>();
  const allShowClasses = classes.map((c, i): ShowClassInfo => {
    const block = blockOf(c);
    if (!first.has(block.key)) first.set(block.key, c);
    return {
      className: isSpecialAward(c) ? c.className.replace(/^Special Award Class\s*-\s*/, 'Special Award ') : c.className,
      classNumber: c.classNumber,
      classLabel: c.classLabel,
      sortOrder: i,
      sex: c.sex,
      showClassId: c.showClassId ?? `class ${i}`,
      block,
      judge: c.judge ?? null,
    };
  });
  return catalogueBlocks({ allShowClasses, judgesByBreedName: breedJudges }, []).map((b) => {
    const c = first.get(b.key)!;
    return { ...b, groupName: blockOf(c).groupName, special: blockOf(c).kind === 'special', ccOffered: c.ccOffered === true };
  });
}

/** Rows kept together under one heading: more than fits a page cannot be. */
const MOST_CLASSES_TOGETHER = 60;

/** react-pdf fails outright ("unsupported number: -1.2e+22") when one flowing
 *  <Page> runs past about ten sheets (22 Dec 2026: 10 drew, 11 did not). So a
 *  long list starts a fresh one: before a group once it is a good length, and
 *  between two breeds before it gets near. In points; a sheet holds about 510. */
const GOOD_LENGTH = 2500;
const LONGEST = 3800;

const small = { fontFamily: 'Inter', fontSize: 7.5, color: C.textDark } as const;

function ClassLine({ cls, sexSaid }: { cls: BlockClass<never>; sexSaid: boolean }) {
  const sex = sexSaid || !cls.sex ? '' : cls.sex === 'dog' ? ' Dog' : ' Bitch';
  return (
    <View style={{ flexDirection: 'row', paddingVertical: 1.2 }}>
      <Text style={{ ...small, width: 26, fontWeight: 'bold' }}>{cls.label}</Text>
      <Text style={{ ...small, flex: 1 }}>
        {cls.name}{sex}
        {cls.judge ? <Text style={{ color: C.textMedium }}>{` — ${cls.judge}`}</Text> : null}
      </Text>
    </View>
  );
}

function Columns({ left, right, titles }: { left: BlockClass<never>[]; right: BlockClass<never>[]; titles?: [string, string] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      {[left, right].map((column, i) => (
        <View key={i} style={{ flex: 1 }}>
          {titles && <Text style={{ ...small, fontSize: 6.5, color: C.textLight, textTransform: 'uppercase', letterSpacing: 0.6 }}>{titles[i]}</Text>}
          {column.map((cls) => <ClassLine key={cls.key} cls={cls} sexSaid={!!titles} />)}
        </View>
      ))}
    </View>
  );
}

function ClassColumns({ classes }: { classes: BlockClass<never>[] }) {
  const of = (sex: string | null) => classes.filter((c) => (c.sex ?? null) === sex);
  const [dogs, bitches, mixed] = [of('dog'), of('bitch'), of(null)];
  const halves = (list: BlockClass<never>[]) => {
    const half = Math.ceil(list.length / 2);
    return <Columns left={list.slice(0, half)} right={list.slice(half)} />;
  };
  if (dogs.length === 0 || bitches.length === 0) return halves(classes);
  // A mixed class is judged before the dogs, or after the bitches: it stays on its own side of them.
  const before = mixed.filter((c) => classes.indexOf(c) < classes.indexOf(dogs[0]!));
  const after = mixed.filter((c) => !before.includes(c));
  return (
    <>
      {before.length > 0 && halves(before)}
      <Columns left={dogs} right={bitches} titles={['Dogs', 'Bitches']} />
      {after.length > 0 && halves(after)}
    </>
  );
}

function BlockHeading({ title, judge, ccOffered }: { title: string | null; judge: string | null; ccOffered: boolean }) {
  if (!title && !judge) return null;
  return (
    <View style={{ borderBottomWidth: 0.5, borderBottomColor: C.cardBorder, marginBottom: 1.5, paddingBottom: 1 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        {title && <Text style={{ fontFamily: 'Inter', fontSize: 8.5, fontWeight: 'bold', color: C.primary, flex: 1 }}>{title}</Text>}
        {judge && <Text style={{ ...small, maxWidth: title ? '55%' : '100%', textAlign: title ? 'right' : 'left' }}>Judge: {judge}</Text>}
      </View>
      {ccOffered && (
        <Text style={{ fontFamily: 'Inter', fontSize: 6.5, fontWeight: 'bold', color: C.primary }}>CHALLENGE CERTIFICATES OFFERED: DOG AND BITCH</Text>
      )}
    </View>
  );
}

function GroupJudges({ judges }: { judges: readonly SchedulePanelJudge[] }) {
  if (judges.length === 0) return null;
  return (
    <View style={{ paddingVertical: 3, paddingHorizontal: 8, marginBottom: 3, backgroundColor: C.cardBg, borderBottomWidth: 0.5, borderBottomColor: C.cardBorder }}>
      {judges.map((j, i) => (
        <Text key={i} style={{ ...small, marginVertical: 0.5 }}>
          <Text style={{ fontWeight: 'bold', color: C.primary }}>{j.roleShortLabel ?? j.roleName}:</Text> {j.displayLabel}
        </Text>
      ))}
    </View>
  );
}

export function breedClassPages({
  show,
  classes,
  breedJudges,
  panelJudges,
  footer,
}: {
  show: Pick<ScheduleShowInfo, 'showType' | 'showScope'>;
  classes: readonly ScheduleClass[];
  breedJudges?: Record<string, string>;
  panelJudges: readonly SchedulePanelJudge[];
  footer: React.ReactNode;
}) {
  const blocks = scheduleBlocks(classes, breedJudges);
  // One group, or one breed's varieties: a band over all of it says nothing.
  const bandTitle = (b: ScheduleBlock) => {
    if (isVarietiesShow(show) && b.breedName) return null;
    return b.groupName ? `${b.groupName.toUpperCase()} GROUP` : b.band.toUpperCase();
  };
  const showBands = new Set(blocks.map(bandTitle)).size > 1 || blocks.some((b) => !b.groupName && !b.breedName);
  const anyMixed = blocks.some((b) => !b.special && b.band !== 'Junior Handling' && b.classes.some((c) => !c.sex));

  // A block too long to keep together is cut into parts, each under its heading.
  // No breed classes yet: still one page, for the heading.
  const runs: { block: ScheduleBlock; newBand: string | null; continued: boolean; classes: BlockClass<never>[] }[][] = [[]];
  let length = 0;
  blocks.forEach((block, bi) => {
    const band = showBands ? bandTitle(block) : null;
    const newBand = bi === 0 || bandTitle(blocks[bi - 1]!) !== band ? band : null;
    for (let i = 0; i < block.classes.length; i += MOST_CLASSES_TOGETHER) {
      const part = block.classes.slice(i, i + MOST_CLASSES_TOGETHER);
      const startsBand = i === 0 && newBand != null;
      const height = 40 + Math.ceil(part.length / 2) * 12 + (startsBand ? 50 : 0);
      if (length > 0 && (length + height > LONGEST || (startsBand && length > GOOD_LENGTH))) {
        runs.push([]);
        length = 0;
      }
      runs.at(-1)!.push({ block, newBand: startsBand ? newBand : null, continued: i > 0, classes: part });
      length += height;
    }
  });

  return runs.map((run, ri) => (
    <Page key={`classes-${ri}`} size="A5" style={s.page}>
      {ri === 0 && (
        <>
          <SectionBand title="Schedule of Classes" />
          {/* Best practice in seven Higham Press championship schedules
              (7 May 2026): the schedule is out before the rings are drawn up. */}
          <Text style={{ fontFamily: 'Times', fontSize: 7.5, fontStyle: 'italic', color: C.textMedium, textAlign: 'center', marginBottom: 6 }}>
            {breedsRunAtoZ(classes)
              ? `Classification is in alphabetical order${isVarietiesShow(show) ? '' : ' within each Group'} — not in ring order.`
              : 'Classification is not in ring order.'}
            {anyMixed ? ' Unless it says Dog or Bitch, a class is for both.' : ''}
          </Text>
        </>
      )}
      {run.map((part, pi) => {
        const { block, newBand } = part;
        const title = block.heading ?? (block.classes.length > 0 && !showBands ? block.band : null);
        return (
          <View key={`${block.key} ${pi}`} wrap={false} style={{ marginBottom: 5 }}>
            {newBand && <View style={{ marginBottom: 4 }}><TwoColSectionHeader title={newBand} /></View>}
            {newBand && (
              <GroupJudges
                judges={panelJudges
                  .filter((j) => j.isGroupLevel && j.groupName && j.groupName === block.groupName)
                  .toSorted((a, b) => a.roleSortOrder - b.roleSortOrder)}
              />
            )}
            <BlockHeading
              title={part.continued ? `${title ?? block.band} (continued)` : title}
              judge={part.continued ? null : block.judge}
              ccOffered={!part.continued && block.ccOffered && show.showType === 'championship'}
            />
            <ClassColumns classes={part.classes} />
            {block.special && part.classes.at(-1) === block.classes.at(-1) && (
              <Text style={{ fontFamily: 'Times', fontStyle: 'italic', fontSize: 7.5, lineHeight: 1.4, color: C.textMedium, marginTop: 4 }}>
                Special Awards are scheduled by kind permission of the Royal Kennel Club to enable aspiring judges to gain more experience. Exhibits beaten in Special Awards but unbeaten in the main show classes are deemed to remain unbeaten when competing for Best in Show in the main show. Entries must be made on the entry form in the usual way.
              </Text>
            )}
          </View>
        );
      })}
      {footer}
    </Page>
  ));
}
