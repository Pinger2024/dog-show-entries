import { Document, Page, View, Text } from '@react-pdf/renderer';
import { styles } from './catalogue-styles';
import {
  CoverPage,
  FrontMatterPage,
  NotForCompetitionPage,
  TrophiesPage,
  BestsWriteInPage,
  createBreedIndexRenderer,
  isMultiBreedChampionship,
} from './catalogue-front-matter';
import { AdvertPage } from '@/components/schedule/shared/advert-page';
import { BlockHeading } from './catalogue-block-pages';
import { blockClassTitle, blockRuns, catalogueBlocks, splitBlock, startsBand, type BlockClass, type CatalogueBlock } from './catalogue-blocks';
import { buildSponsorLines, formatDobKC, formatPedigreeKC, formatOwnerKC } from './catalogue-utils';
import type { CatalogueEntry, CatalogueShowInfo } from './catalogue-types';
import { catalogueBackMatter } from '@/lib/catalogue-back-matter';

interface Props {
  show: CatalogueShowInfo;
  entries: CatalogueEntry[];
}

/** "12. Puppy Dog (2 entries): 1, 2" */
function classSummaryLine(cls: BlockClass<CatalogueEntry>) {
  const count = cls.entries.length;
  const numbers = cls.entries.map((e) => e.catalogueNumber ?? '—').join(', ');
  const judge = cls.judge ? `  ·  Judge: ${cls.judge}` : '';
  return count === 0
    ? `Class ${blockClassTitle(cls)}: no entries${judge}`
    : `Class ${blockClassTitle(cls)} (${count} ${count === 1 ? 'entry' : 'entries'}): ${numbers}${judge}`;
}

/** One dog (or handler) in full. The breed is named where the heading above isn't it. */
function DogInFull({ entry, showBreed }: { entry: CatalogueEntry; showBreed: boolean }) {
  const catNo = entry.catalogueNumber ?? '—';
  const owners = entry.owners.length > 0 && (
    <Text style={styles.entryDetail}>
      <Text style={styles.entryDetailLabel}>Owner{entry.owners.length > 1 ? 's' : ''}: </Text>
      {formatOwnerKC(entry.owners, entry.withholdFromPublication)}
    </Text>
  );
  if (entry.entryType === 'junior_handler') {
    return (
      <View style={styles.entryRowWrap} wrap={false}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
          <Text style={styles.catalogueNumber}>{catNo}</Text>
          <Text style={styles.dogName}>{entry.jhHandlerName ?? entry.handler ?? entry.exhibitor ?? 'Unnamed Handler'}</Text>
        </View>
        {entry.dogName && (
          <Text style={styles.entryDetail}><Text style={styles.entryDetailLabel}>Dog: </Text>{entry.dogName}</Text>
        )}
        {owners}
      </View>
    );
  }
  const pedigree = formatPedigreeKC(entry.sire, entry.dam);
  return (
    <View style={styles.entryRowWrap} wrap={false}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={styles.catalogueNumber}>{catNo}</Text>
        <Text style={styles.dogName}>{entry.dogName ?? 'Unnamed'}</Text>
      </View>
      <Text style={styles.entryDetail}>
        {[
          showBreed ? entry.breed : null,
          entry.kcRegNumber,
          entry.dateOfBirth ? `D.O.B: ${formatDobKC(entry.dateOfBirth)}` : null,
          entry.colour,
          entry.sex === 'dog' ? 'Dog' : entry.sex === 'bitch' ? 'Bitch' : null,
        ].filter(Boolean).join('  —  ')}
      </Text>
      {pedigree && <Text style={styles.entryDetail}>{pedigree}</Text>}
      {entry.breeder && (
        <Text style={styles.entryDetail}><Text style={styles.entryDetailLabel}>Breeder: </Text>{entry.breeder}</Text>
      )}
      {owners}
      {entry.handler && entry.handler !== entry.exhibitor && (
        <Text style={styles.entryDetail}><Text style={styles.entryDetailLabel}>Handler: </Text>{entry.handler}</Text>
      )}
    </View>
  );
}

/** Every dog in full under its breed, then the breed's classes by number. For
 *  shows with more than one breed; a breed club's is catalogue-by-class.tsx. */
export function CatalogueByBreed({ show, entries }: Props) {
  // RKC F(1).11.b(6): a multi-breed championship show has an exhibitor index at
  // the start of each breed. Whether one prints at all is catalogueBackMatter's.
  const backMatter = catalogueBackMatter(show);
  const indexed = isMultiBreedChampionship(show) && backMatter.exhibitorIndex;
  const renderBreedIndex = createBreedIndexRenderer(show, entries, indexed);
  const weigh = (b: CatalogueBlock) => b.dogs.length * (indexed ? 1.5 : 1) + b.classes.length / 5 + 0.5;
  const runs = blockRuns(catalogueBlocks(show, entries).flatMap((b) => splitBlock(b, 'dogs', 45)), weigh, 60);
  const sponsorLines = (cls: BlockClass<CatalogueEntry>) =>
    buildSponsorLines((show.classSponsorships ?? []).filter((sp) => cls.label && (sp.classLabel ?? String(sp.classNumber ?? '')) === cls.label));

  return (
    <Document>
      <CoverPage show={show} />
      <AdvertPages adverts={show.adverts} position="inside_front" />
      <FrontMatterPage show={show} />
      {!show.skipTrophiesPage && <TrophiesPage show={show} sponsorships={show.classSponsorships ?? []} />}

      {runs.map((run) => (
        <Page key={run[0]!.key} size="A5" style={styles.page} wrap>
          {run.map((block, i) => {
            const index = block.breedName ? renderBreedIndex(block.breedName) : null;
            const [first, ...rest] = index ? [] : block.dogs;
            const others = index ? block.dogs : rest;
            const row = (entry: CatalogueEntry, n: number) => (
              <DogInFull key={`${entry.catalogueNumber ?? 'none'}-${n}`} entry={entry} showBreed={entry.breed !== block.breedName} />
            );
            return (
              <View key={block.key}>
                {/* The heading travels with the first dog, never on its own. */}
                <View wrap={false} minPresenceAhead={index ? 60 : undefined}>
                  <BlockHeading block={block} withBand={startsBand(run, i)} />
                  {first && row(first, 0)}
                </View>
                {index}
                {others.map((entry, n) => row(entry, n + 1))}
                <View style={{ marginTop: 3, marginBottom: 4 }}>
                  {block.classes.map((cls) => (
                    <View key={cls.key} wrap={false}>
                      <Text style={styles.classListSummary}>{classSummaryLine(cls)}</Text>
                      {sponsorLines(cls).map((line) => (
                        <Text key={line} style={{ ...styles.sponsorLine, fontSize: 7, marginBottom: 1 }}>{line}</Text>
                      ))}
                    </View>
                  ))}
                </View>
              </View>
            );
          })}
          <Text
            style={styles.footer}
            render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}  ·  Generated by Remi`}
            fixed
          />
        </Page>
      ))}
      {backMatter.awardsWriteIn && <BestsWriteInPage show={show} />}
      {backMatter.notForCompetition && <NotForCompetitionPage entries={entries} />}
      <AdvertPages adverts={show.adverts} position="inside_back" />
      <AdvertPages adverts={show.adverts} position="last_page" />
    </Document>
  );
}

function AdvertPages({
  adverts,
  position,
}: {
  adverts: CatalogueShowInfo['adverts'];
  position: 'inside_front' | 'inside_back' | 'last_page';
}) {
  const matching = (adverts ?? [])
    .filter((a) => a.position === position && a.imageUrl)
    .toSorted((a, b) => a.sortOrder - b.sortOrder);
  if (matching.length === 0) return null;
  return (
    <>
      {matching.map((ad) => (
        <AdvertPage key={`ad-${position}-${ad.id}`} advert={ad} />
      ))}
    </>
  );
}
