'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { planChanges, type ClassificationPlan } from '@/lib/classification';
import { ClassificationEditor } from '@/components/shows/classification-editor';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/** The breed-by-breed class editor on an all-breed show that already exists. */
export function BreedClassesCard({ showId, status }: { showId: string; status: string }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [edited, setEdited] = useState<{ from: ClassificationPlan; to: ClassificationPlan } | null>(null);
  const { data } = trpc.secretary.getClassification.useQuery({ showId }, { enabled: open });
  const save = trpc.secretary.saveClassification.useMutation({
    onSuccess: async ({ numbers }) => {
      await Promise.all([
        utils.secretary.getClassification.invalidate({ showId }),
        utils.secretary.getShowBreedCcSettings.invalidate({ showId }),
        utils.secretary.getPhaseBlockers.invalidate({ showId }),
        utils.shows.getById.invalidate(),
      ]);
      setEdited(null);
      toast.success(numbers ? 'Classes saved and numbered' : 'Classes saved');
    },
    onError: (err) => toast.error(err.message || 'Could not save the classes'),
  });

  const changes = edited ? planChanges(edited.from, edited.to) : { add: [], remove: [] };
  const count = changes.add.length + changes.remove.length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change breeds and classes</CardTitle>
        <CardDescription>
          Find a breed, then add or take out a class.{' '}
          {status === 'draft'
            ? 'The class numbers sort themselves out when you save.'
            : 'Your schedule is out, so the class numbers stay as they are. A new class has no number until you press Auto-number.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!open ? (
          <Button type="button" className="min-h-12" onClick={() => setOpen(true)}>Change breeds and classes</Button>
        ) : !data ? (
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        ) : (
          <>
            <ClassificationEditor
              plan={edited?.to ?? data.plan}
              onChange={(to) => setEdited((now) => ({ from: now?.from ?? data.plan, to }))}
            />
            {count > 0 && (
              <div className="sticky bottom-20 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 shadow-lg md:bottom-4">
                <span className="min-w-0 flex-1 text-sm">
                  {changes.add.length > 0 && `${changes.add.length} added`}
                  {changes.add.length > 0 && changes.remove.length > 0 && ', '}
                  {changes.remove.length > 0 && `${changes.remove.length} taken out`}
                </span>
                <Button type="button" variant="outline" className="min-h-11" disabled={save.isPending} onClick={() => setEdited(null)}>Cancel</Button>
                <Button type="button" className="min-h-11" disabled={save.isPending} onClick={() => save.mutate({ showId, ...changes })}>
                  {save.isPending && <Loader2 className="size-4 animate-spin" />} Save classes
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
