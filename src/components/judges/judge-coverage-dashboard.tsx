'use client';

import { CheckCircle2, AlertCircle, Plus, Loader2, Pencil } from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

import { sexLabel } from './utils';
import type { ClassNeed } from '@/lib/judging/class-judge';

interface JudgeCoverageDashboardProps {
  showId: string;
  onAddJudge?: (
    breedId: string | null,
    sex: string | null,
    isSpecialAwards: boolean,
    /** The kind of judge the line needs, and its class for a stakes /
     *  variety line — the wizard ticks that box. */
    need?: ClassNeed,
    showClassId?: string | null,
  ) => void;
}

export function JudgeCoverageDashboard({ showId, onAddJudge }: JudgeCoverageDashboardProps) {
  const { data, isLoading } = trpc.secretary.getJudgeCoverage.useQuery({ showId });

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  if (!data || data.totalCount === 0) return null;

  const allCovered = data.coveredCount === data.totalCount;

  return (
    <Card className={cn(allCovered ? 'border-se-fresh-line bg-se-fresh-soft/50' : 'border-se-honey-line bg-se-honey-soft/50')}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              {allCovered ? (
                <CheckCircle2 className="size-5 text-se-fresh-deep" />
              ) : (
                <AlertCircle className="size-5 text-se-honey-deep" />
              )}
              Judge Coverage
            </CardTitle>
            <CardDescription>
              {allCovered
                ? 'All breed/sex combinations have judges assigned'
                : `${data.coveredCount} of ${data.totalCount} covered — ${data.totalCount - data.coveredCount} still need${data.totalCount - data.coveredCount === 1 ? 's' : ''} a judge`}
            </CardDescription>
          </div>
          <Badge variant={allCovered ? 'default' : 'secondary'} className={cn(allCovered && 'bg-se-fresh-deep')}>
            {data.coveredCount}/{data.totalCount}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {data.coverage.map((item, i) => (
          <div
            key={i}
            className={cn(
              'flex items-center justify-between rounded-md border px-3 py-2',
              item.covered
                ? 'border-se-fresh-line bg-white'
                : 'border-se-honey-line bg-white',
            )}
          >
            <div className="flex items-center gap-2 min-w-0">
              {item.covered ? (
                <CheckCircle2 className="size-4 shrink-0 text-se-fresh-deep" />
              ) : (
                <AlertCircle className="size-4 shrink-0 text-se-honey-deep" />
              )}
              <div className="min-w-0">
                <span className="text-sm font-medium">
                  {item.label ?? item.breedName ?? 'All Breeds'}
                </span>
                {item.sex && (
                  <span className="ml-1.5 text-xs text-muted-foreground">
                    — {sexLabel(item.sex)}
                  </span>
                )}
                <span className="ml-1.5 text-xs text-muted-foreground">
                  ({item.classCount} class{item.classCount !== 1 ? 'es' : ''})
                </span>
              </div>
            </div>
            <div className="shrink-0 ml-2 flex items-center gap-2">
              {item.covered ? (
                <>
                  <span className="text-sm text-se-fresh-deep">
                    {(item.judges?.length ?? 0) > 0
                      ? item.judges!.map((j: { judgeName: string }) => j.judgeName).join(', ')
                      : item.judgeName}
                  </span>
                  <button
                    type="button"
                    onClick={() => onAddJudge?.(item.breedId, item.sex, item.isSpecialAwards ?? false, item.need, item.showClassId)}
                    className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                    title="Change judge"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 min-h-[2.75rem] text-xs"
                  onClick={() => onAddJudge?.(item.breedId, item.sex, item.isSpecialAwards ?? false, item.need, item.showClassId)}
                >
                  <Plus className="size-3" />
                  Add
                </Button>
              )}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
