/**
 * The class pages of an all-breed catalogue: the band and breed headings every
 * format uses, and the number-and-name pages the standard and the stewards'
 * catalogue share. What goes where is catalogueBlocks' (./catalogue-blocks.ts).
 */
import { Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { Style } from '@react-pdf/types';
import { blockClassTitle, blockRuns, catalogueBlocks, splitBlock, startsBand, type BlockClass, type CatalogueBlock } from './catalogue-blocks';
import { CC_AWARDS } from '@/lib/award-plan';
import { isVarietiesShow } from '@/lib/show-scope';
import { C } from './catalogue-styles';
import type { CatalogueEntry, CatalogueShowInfo } from './catalogue-types';
import { buildSponsorLines, displayEntryName } from './catalogue-utils';

const s = StyleSheet.create({
  band: {
    backgroundColor: C.primary, color: C.textOnPrimary, fontFamily: 'LibreBaskerville', fontSize: 12, fontWeight: 'bold',
    textAlign: 'center', textTransform: 'uppercase', letterSpacing: 2, paddingVertical: 3, marginBottom: 4,
  },
  heading: {
    // "Dachshund (Miniature Long Haired)" and its two judges don't fit on one line: the judges go under it.
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 8, rowGap: 3,
    borderBottomWidth: 0.75, borderBottomColor: C.primary, paddingBottom: 1.5, marginTop: 6, marginBottom: 3,
  },
  breed: { fontFamily: 'LibreBaskerville', fontSize: 10.5, fontWeight: 'bold', color: C.primary, maxWidth: '100%' },
  judge: { fontFamily: 'Inter', fontSize: 8, fontStyle: 'italic', color: C.textMedium, maxWidth: '100%' },
  classRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 3, marginBottom: 1.5 },
  className: { fontFamily: 'Inter', fontSize: 8.5, fontWeight: 'bold', color: C.textDark },
  count: { fontFamily: 'Inter', fontSize: 7.5, color: C.textMedium },
  empty: { fontFamily: 'Inter', fontSize: 7.5, color: C.textMedium, marginTop: 2 },
  sponsor: { fontFamily: 'Inter', fontSize: 7, fontStyle: 'italic', color: C.textMedium, marginBottom: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingLeft: 4 },
  cell: { width: '50%', flexDirection: 'row', paddingRight: 6, paddingVertical: 0.8 },
  number: { fontFamily: 'Inter', fontSize: 8, fontWeight: 'bold', color: C.primary, width: 24 },
  name: { fontFamily: 'Inter', fontSize: 7.5, color: C.textDark, flex: 1 },
  lines: { flexDirection: 'row', marginTop: 7, marginBottom: 3, paddingLeft: 4 },
  slot: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', paddingRight: 6 },
  slotLabel: { fontFamily: 'Inter', fontSize: 7, fontWeight: 'bold', color: C.textMedium, marginRight: 3 },
  slotLine: { flex: 1, borderBottomWidth: 0.5, borderBottomColor: C.textMedium },
});

/** The band (when it starts here) and the breed with its judge. Put it inside
 *  the first non-wrapping piece of the block, so it can't be left on its own. */
export function BlockHeading({ block, withBand }: { block: CatalogueBlock; withBand: boolean }) {
  return (
    <View>
      {withBand && <Text style={s.band}>{block.band}</Text>}
      {(block.heading || block.judge) && (
        <View style={s.heading}>
          <Text style={s.breed}>{block.heading ?? ''}{block.heading && block.follows ? ' (continued)' : ''}</Text>
          {block.judge && <Text style={s.judge}>Judge: {block.judge}</Text>}
        </View>
      )}
    </View>
  );
}

function WriteIn({ labels }: { labels: readonly string[] }) {
  return (
    <View style={s.lines} wrap={false}>
      {labels.map((label) => (
        <View key={label} style={s.slot}>
          <Text style={s.slotLabel}>{label}</Text>
          <View style={s.slotLine} />
        </View>
      ))}
    </View>
  );
}

function Dogs({ entries }: { entries: readonly CatalogueEntry[] }) {
  return (
    <View style={s.grid}>
      {entries.map((entry, i) => (
        <View key={`${entry.catalogueNumber ?? 'none'}-${i}`} style={s.cell} wrap={false}>
          <Text style={s.number}>{entry.catalogueNumber ?? '—'}</Text>
          <Text style={s.name}>{displayEntryName(entry)}</Text>
        </View>
      ))}
    </View>
  );
}

/** Rows of a 2-column grid kept with the class title, so it is never left alone. */
const KEPT = 4;

export function BlockClassPages({
  show, entries, pageStyle, footerStyle, footerRender,
}: {
  show: CatalogueShowInfo;
  entries: CatalogueEntry[];
  pageStyle: Style;
  footerStyle: Style;
  footerRender: (page: { pageNumber: number; totalPages: number }) => string;
}) {
  const places = show.showType === 'championship' ? ['1st', '2nd', '3rd', 'Res', 'VHC'] : ['1st', '2nd', '3rd', 'Res'];
  const sponsorLines = (cls: BlockClass<CatalogueEntry>) =>
    buildSponsorLines((show.classSponsorships ?? []).filter((sp) => (sp.classLabel ?? String(sp.classNumber ?? '')) === cls.label && cls.label));

  const renderClass = (cls: BlockClass<CatalogueEntry>, lead: React.ReactNode, close: React.ReactNode) => {
    const title = blockClassTitle(cls);
    const judge = cls.judge ? `  ·  Judge: ${cls.judge}` : '';
    const sponsors = sponsorLines(cls);
    if (cls.entries.length === 0) {
      return (
        <View key={cls.key} wrap={false}>
          {lead}
          <Text style={s.empty}>{title}  ·  No entries{judge}</Text>
          {sponsors.map((line) => <Text key={line} style={s.sponsor}>{line}</Text>)}
          {close}
        </View>
      );
    }
    return (
      <View key={cls.key} wrap={cls.entries.length > 8}>
        <View wrap={false}>
          {lead}
          <View style={s.classRow}>
            <Text style={s.className}>{title}</Text>
            <Text style={s.count}>{cls.entries.length} {cls.entries.length === 1 ? 'entry' : 'entries'}{judge}</Text>
          </View>
          {sponsors.map((line) => <Text key={line} style={s.sponsor}>{line}</Text>)}
          <Dogs entries={cls.entries.slice(0, KEPT)} />
        </View>
        {cls.entries.length > KEPT && <Dogs entries={cls.entries.slice(KEPT)} />}
        <WriteIn labels={places} />
        {close}
      </View>
    );
  };

  /** A breed's awards that only some shows go on to judge. */
  const more = (block: CatalogueBlock) => [
    ...(show.showType === 'championship' || isVarietiesShow(show) ? ['Best Veteran'] : []),
    ...(block.classes.some((c) => /special beginner/i.test(c.name)) ? ['Best Special Beginner'] : []),
  ];

  const blocks = catalogueBlocks(show, entries).flatMap((b) => splitBlock(b, 'classes', 100));
  const runs = blockRuns(blocks, (b) => b.classes.reduce((n, c) => n + 1 + c.entries.length, 0), 120);
  return (
    <>
      {runs.map((run) => (
        <Page key={run[0]!.key} size="A5" style={pageStyle} wrap>
          {run.map((block, i) => (
            <View key={block.key}>
              {block.classes.map((cls, j) =>
                renderClass(
                  cls,
                  j === 0 ? <BlockHeading block={block} withBand={startsBand(run, i)} /> : null,
                  // Kept with the last class: alone at the top of a page it doesn't say which breed.
                  j === block.classes.length - 1 && block.breedName && block.dogs.length + cls.entries.length > 0 && !block.continues ? (
                    <>
                      {block.cc && <WriteIn labels={CC_AWARDS.map(([, label]) => label.replace('Reserve', 'Res'))} />}
                      <WriteIn labels={['Best of Breed', 'Res Best of Breed', 'Best Puppy']} />
                      {more(block).length > 0 && <WriteIn labels={more(block)} />}
                    </>
                  ) : null,
                ),
              )}
            </View>
          ))}
          <Text style={footerStyle} render={footerRender} fixed />
        </Page>
      ))}
    </>
  );
}
