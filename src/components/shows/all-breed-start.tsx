'use client';

import { useState } from 'react';
import { CopyCheck, FileUp, ListChecks, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import type { ClassificationPlan } from '@/lib/classification';
import { AllBreedClassSetup, type AllBreedClassData } from '@/components/shows/all-breed-class-setup';
import { ClassificationEditor } from '@/components/shows/classification-editor';
import { ScheduleUpload } from '@/components/shows/schedule-upload';
import { demoFeatureOn } from '@/lib/demo-features';
import { Button } from '@/components/ui/button';

/**
 * How an all-breed show gets its classes: from an earlier schedule, the same as
 * an earlier show on Remi, or breed by breed (Mandy 8462, 8 Dec 2026: setting
 * one up "feels quite clunky… down to the sheer volume of breeds").
 */
export function AllBreedStart({
  organisationId,
  onScheduleWaiting,
  ...setup
}: React.ComponentProps<typeof AllBreedClassSetup> & {
  organisationId: string;
  /** True while an uploaded schedule is on screen and not yet used. */
  onScheduleWaiting: (waiting: boolean) => void;
}) {
  const { value, onChange, showType } = setup;
  const [way, setWay] = useState<'upload' | 'pick' | null>(value.selectedBreedIds.length > 0 ? 'pick' : null);
  const [copying, setCopying] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const { data: earlier } = trpc.secretary.previousClassifications.useQuery({ organisationId }, { enabled: !!organisationId && demoFeatureOn('copyClasses') });

  const use = (found: { plan: ClassificationPlan; ccBreedIds: string[]; sourceName: string }) => {
    onChange({
      ...value,
      ccBreedIds: [],
      classification: { plan: found.plan, sourceName: found.sourceName, offeredCcBreedIds: found.ccBreedIds },
    });
    window.scrollTo({ top: 0 });
  };

  async function copyShow(show: { id: string; name: string }) {
    setCopying(show.id);
    try {
      use({ ...(await utils.secretary.getClassification.fetch({ showId: show.id })), sourceName: show.name });
    } catch {
      toast.error('Could not copy the classes. Please try again.');
    } finally {
      setCopying(null);
    }
  }

  if (value.classification) {
    const { plan, sourceName, offeredCcBreedIds } = value.classification;
    const inPlan = new Set(plan.breeds.map((b) => b.breedId));
    const offered = offeredCcBreedIds.filter((id) => inPlan.has(id));
    const setCc = (ccBreedIds: string[]): AllBreedClassData => ({ ...value, ccBreedIds });
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Copied from {sourceName}. Change anything you like here, or leave it and carry on. You can come back to it once the show is created.
        </p>
        {showType === 'championship' && offered.length > 0 && (
          <div className="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-4 text-sm">
            <p>
              <span className="font-medium">Challenge Certificates.</span>{' '}
              {value.ccBreedIds.length > 0
                ? `Ticked for ${value.ccBreedIds.length} breeds, the same as last time. Please check them against this year's RKC allocation once the show is created.`
                : `Last time there were Challenge Certificates for ${offered.length} breeds.`}
            </p>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => onChange(setCc(value.ccBreedIds.length > 0 ? [] : offered))}
            >
              {value.ccBreedIds.length > 0 ? 'Take the ticks off' : `Tick the same ${offered.length}`}
            </Button>
          </div>
        )}
        <ClassificationEditor
          plan={plan}
          onChange={(next) => onChange({ ...value, classification: { plan: next, sourceName, offeredCcBreedIds } })}
        />
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          onClick={() => {
            onChange({ ...value, ccBreedIds: [], classification: null });
            setWay(null);
          }}
        >
          Start the classes again
        </Button>
      </div>
    );
  }

  // Copying an earlier schedule or show waits on Mandy (lib/demo-features.ts):
  // until then an all-breed show starts from its breeds, with nothing to choose.
  if (!demoFeatureOn('copyClasses')) return <AllBreedClassSetup {...setup} />;

  if (way === 'upload') return <ScheduleUpload onUse={use} onBack={() => setWay(null)} onWaiting={onScheduleWaiting} />;

  if (way === 'pick') {
    return (
      <div className="space-y-4">
        <Button type="button" variant="ghost" className="min-h-11" onClick={() => setWay(null)}>Back</Button>
        <AllBreedClassSetup {...setup} />
      </div>
    );
  }

  const option = 'flex min-h-16 w-full items-center gap-4 rounded-lg border p-4 text-left hover:bg-muted/50 disabled:opacity-60';
  return (
    <div className="space-y-3">
      <button type="button" className={option} onClick={() => setWay('upload')}>
        <FileUp className="size-6 shrink-0 text-primary" />
        <span>
          <span className="block font-medium">Start from a previous schedule</span>
          <span className="block text-sm text-muted-foreground">Upload the PDF or Word file and Remi copies the breeds and classes.</span>
        </span>
      </button>
      {(earlier ?? []).slice(0, 3).map((show) => (
        <button key={show.id} type="button" className={option} disabled={copying != null} onClick={() => void copyShow(show)}>
          {copying === show.id ? <Loader2 className="size-6 shrink-0 animate-spin text-primary" /> : <CopyCheck className="size-6 shrink-0 text-primary" />}
          <span>
            <span className="block font-medium">Same classes as {show.name}</span>
            <span className="block text-sm text-muted-foreground">
              {show.startDate.slice(0, 4)}: {show.breeds} breeds, {show.classes.toLocaleString('en-GB')} classes
            </span>
          </span>
        </button>
      ))}
      <button type="button" className={option} onClick={() => setWay('pick')}>
        <ListChecks className="size-6 shrink-0 text-primary" />
        <span>
          <span className="block font-medium">Pick the breeds myself</span>
          <span className="block text-sm text-muted-foreground">Tick the breeds, then choose the classes they all start with.</span>
        </span>
      </button>
    </div>
  );
}
