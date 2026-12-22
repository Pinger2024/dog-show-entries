'use client';

import { useState, useMemo } from 'react';
import { Check, ChevronsUpDown, Gavel, Loader2, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { isVarietiesShow } from '@/lib/show-scope';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { GROUP_KINDS, KIND_META, SHOW_KINDS, isPanelRow, type JudgeAssignmentKind } from '@/lib/judging/kinds';

interface GroupJudgesPanelProps {
  showId: string;
}

/** The roles a show runs first; the rest sit behind "More roles" so the
 *  panel stays short on a phone (progressive disclosure). */
const FIRST_GROUP_KINDS: readonly JudgeAssignmentKind[] = ['group'];
const FIRST_SHOW_KINDS: readonly JudgeAssignmentKind[] = ['best_in_show', 'best_puppy_in_show', 'best_veteran_in_show'];

interface AssignDialogState {
  kind: JudgeAssignmentKind;
  breedGroupId: string | null;
  groupName: string | null;
  roleName: string;
  /** "Change": the row being handed to someone else. */
  replaceAssignmentId?: string;
}

/** A role's words, from the kind (src/lib/judging/kinds.ts): "Group Judge",
 *  "Best in Show Judge", "Best Special Beginner in Show". */
const roleName = (kind: JudgeAssignmentKind) => KIND_META[kind].stockRoleName ?? KIND_META[kind].label;

export function GroupJudgesPanel({ showId }: GroupJudgesPanelProps) {
  const [dialogState, setDialogState] = useState<AssignDialogState | null>(null);
  const [judgePopoverOpen, setJudgePopoverOpen] = useState(false);
  const [judgeSearch, setJudgeSearch] = useState('');
  const [selectedJudgeId, setSelectedJudgeId] = useState('');
  const [showMoreRoles, setShowMoreRoles] = useState(false);
  const utils = trpc.useUtils();

  const { data: showData } = trpc.shows.getById.useQuery({ id: showId });
  const { data: assignments } = trpc.secretary.getShowJudges.useQuery({ showId });
  const { data: searchResults, isLoading: searching } = trpc.secretary.searchJudges.useQuery(
    { query: judgeSearch, limit: 10 },
    { enabled: judgeSearch.trim().length >= 2 }
  );
  const { data: allJudges } = trpc.secretary.getJudges.useQuery();

  const assignMutation = trpc.secretary.assignGroupJudge.useMutation({
    onSuccess: () => {
      toast.success('Judge assigned');
      setDialogState(null);
      setSelectedJudgeId('');
      setJudgeSearch('');
      utils.secretary.getShowJudges.invalidate({ showId });
    },
    onError: (err) => toast.error(err.message ?? 'Failed to assign judge'),
  });

  const removeMutation = trpc.secretary.removeJudgeAssignment.useMutation({
    onSuccess: () => {
      toast.success('Assignment removed');
      utils.secretary.getShowJudges.invalidate({ showId });
    },
    onError: () => toast.error('Failed to remove assignment'),
  });

  // Derive distinct breed groups from show classes. A breed club's varieties
  // are not judged as a group.
  const varieties = isVarietiesShow(showData);
  const breedGroups = useMemo(() => {
    if (varieties) return [];
    const map = new Map<string, { id: string; name: string; sortOrder: number }>();
    for (const sc of showData?.showClasses ?? []) {
      const g = sc.breed?.group;
      if (g && !map.has(g.id)) {
        map.set(g.id, { id: g.id, name: g.name, sortOrder: g.sortOrder });
      }
    }
    return [...map.values()].sort((a, b) => a.sortOrder - b.sortOrder);
  }, [showData, varieties]);

  // Panel rows by what they ARE — kind and group — never by a judge_roles row.
  const assignmentIndex = useMemo(() => {
    const idx = new Map<string, { id: string; judgeName: string; judgeId: string }>();
    for (const a of assignments ?? []) {
      if (!isPanelRow(a) || a.kind === 'custom') continue;
      idx.set(`${a.breedGroupId ?? 'show'}::${a.kind}`, { id: a.id, judgeName: a.judge.name, judgeId: a.judgeId });
    }
    return idx;
  }, [assignments]);

  const judgeOptions = useMemo(() => {
    if (judgeSearch.trim().length >= 2) return searchResults ?? [];
    return (allJudges ?? []).slice(0, 20);
  }, [judgeSearch, searchResults, allJudges]);

  function openDialog(state: AssignDialogState) {
    setDialogState(state);
    setSelectedJudgeId('');
    setJudgeSearch('');
  }

  function handleAssign() {
    if (!dialogState || !selectedJudgeId) return;
    assignMutation.mutate({
      showId,
      judgeId: selectedJudgeId,
      kind: dialogState.kind,
      breedGroupId: dialogState.breedGroupId,
      replaceAssignmentId: dialogState.replaceAssignmentId,
    });
  }

  function getAssignment(breedGroupId: string | null, kind: JudgeAssignmentKind) {
    return assignmentIndex.get(`${breedGroupId ?? 'show'}::${kind}`);
  }

  /** The roles to list: the first ones, then — under "More roles", or when
   *  someone already holds one — the rest. */
  function rolesToList(kinds: readonly JudgeAssignmentKind[], first: readonly JudgeAssignmentKind[], breedGroupId: string | null) {
    return kinds.filter((k) => first.includes(k) || showMoreRoles || !!getAssignment(breedGroupId, k));
  }
  const hasMoreRoles =
    SHOW_KINDS.some((k) => !FIRST_SHOW_KINDS.includes(k)) ||
    (breedGroups.length > 0 && GROUP_KINDS.some((k) => !FIRST_GROUP_KINDS.includes(k)));

  function roleRow(kind: JudgeAssignmentKind, group: { id: string; name: string } | null) {
    const assignment = getAssignment(group?.id ?? null, kind);
    const open = (replaceAssignmentId?: string) =>
      openDialog({
        kind,
        breedGroupId: group?.id ?? null,
        groupName: group?.name ?? null,
        roleName: roleName(kind),
        replaceAssignmentId,
      });
    return (
      <RoleRow
        key={kind}
        roleName={roleName(kind)}
        roleShortLabel={KIND_META[kind].shortLabel}
        assignment={assignment}
        onAssign={() => open()}
        onChange={assignment ? () => open(assignment.id) : undefined}
        onRemove={assignment ? () => removeMutation.mutate({ assignmentId: assignment.id }) : undefined}
      />
    );
  }

  if (!breedGroups.length && !SHOW_KINDS.length) return null;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{varieties ? 'Best in Show Judges' : <>Group &amp; Show Judges</>}</CardTitle>
          <CardDescription>
            {varieties
              ? 'Who chooses Best in Show from each variety’s Best of Breed. They are named in the schedule.'
              : <>Assign judges for Best in Show, Best in Group, and sub-judge roles. These appear on the &ldquo;BIS &amp; Group Judges&rdquo; panel page of the schedule.</>}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Show-level judges (BIS, BPIS, BVIS) */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Show Level
            </p>
            <div className="space-y-2">
              {rolesToList(SHOW_KINDS, FIRST_SHOW_KINDS, null).map((kind) => roleRow(kind, null))}
            </div>
          </div>

          {/* Per-group judges */}
          {breedGroups.map((group) => (
            <div key={group.id} className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {group.name} Group
              </p>
              <div className="space-y-2">
                {rolesToList(GROUP_KINDS, FIRST_GROUP_KINDS, group.id).map((kind) => roleRow(kind, group))}
              </div>
            </div>
          ))}

          {breedGroups.length === 0 && !varieties && (
            <p className="text-sm text-muted-foreground">
              Add breeds to your show first — groups will appear here once classes are set up.
            </p>
          )}

          {hasMoreRoles && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-auto min-h-[2.75rem] whitespace-normal px-2 text-left text-sm"
              onClick={() => setShowMoreRoles((v) => !v)}
            >
              {showMoreRoles ? 'Hide the other roles' : varieties ? 'More roles' : 'More roles — puppy, veteran and other group and show awards'}
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Assign judge dialog */}
      <Dialog open={!!dialogState} onOpenChange={(open) => { if (!open) setDialogState(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{dialogState?.replaceAssignmentId ? 'Change Judge' : 'Assign Judge'}</DialogTitle>
            <DialogDescription>
              {dialogState?.groupName
                ? `${dialogState.roleName} — ${dialogState.groupName} Group`
                : dialogState?.roleName}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <Label>Judge</Label>
            <Popover open={judgePopoverOpen} onOpenChange={setJudgePopoverOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  className="w-full justify-between"
                >
                  {selectedJudgeId
                    ? (allJudges?.find((j) => j.id === selectedJudgeId)?.name ??
                      searchResults?.find((j) => j.id === selectedJudgeId)?.name ??
                      'Judge selected')
                    : 'Search for a judge…'}
                  <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-full max-w-[calc(100vw-2rem)] p-0" align="start">
                <Command>
                  <CommandInput
                    placeholder="Type a name…"
                    value={judgeSearch}
                    onValueChange={setJudgeSearch}
                  />
                  <CommandList>
                    {searching && (
                      <div className="flex items-center justify-center py-4">
                        <Loader2 className="size-4 animate-spin text-muted-foreground" />
                      </div>
                    )}
                    {!searching && judgeOptions.length === 0 && (
                      <CommandEmpty>No judges found.</CommandEmpty>
                    )}
                    <CommandGroup>
                      {judgeOptions.map((judge) => (
                        <CommandItem
                          key={judge.id}
                          value={judge.name}
                          onSelect={() => {
                            setSelectedJudgeId(judge.id);
                            setJudgePopoverOpen(false);
                          }}
                        >
                          <Check
                            className={cn(
                              'mr-2 size-4',
                              selectedJudgeId === judge.id ? 'opacity-100' : 'opacity-0'
                            )}
                          />
                          <div>
                            <span className="font-medium">{judge.name}</span>
                            {judge.kennelClubAffix && (
                              <span className="ml-1 text-muted-foreground text-xs">
                                ({judge.kennelClubAffix})
                              </span>
                            )}
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogState(null)}>
              Cancel
            </Button>
            <Button
              onClick={handleAssign}
              disabled={!selectedJudgeId || assignMutation.isPending}
            >
              {assignMutation.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
              Assign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ── Role Row ──────────────────────────────────────────────────

interface RoleRowProps {
  roleName: string;
  roleShortLabel: string | null;
  assignment: { id: string; judgeName: string; judgeId: string } | undefined;
  onAssign: () => void;
  /** Hand the role to someone else (replaces the row). */
  onChange?: () => void;
  onRemove?: () => void;
}

function RoleRow({ roleName, roleShortLabel, assignment, onAssign, onChange, onRemove }: RoleRowProps) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-background p-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{roleName}</span>
          {roleShortLabel && (
            <Badge variant="outline" className="shrink-0 text-xs">
              {roleShortLabel}
            </Badge>
          )}
        </div>
        {assignment ? (
          <p className="mt-0.5 text-sm text-foreground/80">{assignment.judgeName}</p>
        ) : (
          <p className="mt-0.5 text-xs text-muted-foreground">Not assigned</p>
        )}
      </div>

      {assignment ? (
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="outline" size="sm" className="min-h-[2.75rem]" onClick={onChange ?? onAssign}>
            Change
          </Button>
          {onRemove && (
            <Button
              variant="ghost"
              size="icon"
              className="size-11 text-muted-foreground/60 hover:text-destructive"
              onClick={onRemove}
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>
      ) : (
        <Button variant="outline" size="sm" className="shrink-0 min-h-[2.75rem]" onClick={onAssign}>
          <Plus className="mr-1 size-3.5" />
          Assign
        </Button>
      )}
    </div>
  );
}
