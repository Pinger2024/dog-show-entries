'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { compareBreedGroups, placeForBreed } from '@/lib/class-order';
import {
  addBreed,
  addClass,
  classesAt,
  planCounts,
  removeClass,
  sameClass,
  usualClasses,
  withClassesAt,
  type ClassSex,
  type ClassificationPlan,
  type PlanClass,
  type PlanPlace,
} from '@/lib/classification';
import {
  GROUP_VARIETY_KINDS,
  VARIETY_KIND_LABEL,
  VARIETY_LEVELS,
  varietyClassName,
  type VarietyKind,
} from '@/lib/variety-class';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const HANDLING = [
  'Junior Handler (6-11)', 'Junior Handler (12-16)',
  'JHA Handling (6-11)', 'JHA Handling (12-16)', 'JHA Handling (17-24)',
  'YKC Handling (6-11)', 'YKC Handling (12-17)', 'YKC Handling (18-24)',
];
const SEXES: { value: ClassSex; label: string }[] = [
  { value: null, label: 'Dog or Bitch' },
  { value: 'dog', label: 'Dog' },
  { value: 'bitch', label: 'Bitch' },
];

export const planClassLabel = (cls: PlanClass) => cls.name + (cls.sex === 'dog' ? ' Dog' : cls.sex === 'bitch' ? ' Bitch' : '');
const countLabel = (n: number, one: string, many = `${one}es`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

const pill = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors';

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(pill, on ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}
    >
      {children}
    </button>
  );
}

/** Dog or Bitch / Dog / Bitch, then tap the class. */
function ClassPicker({
  names,
  isOn,
  onPick,
  label = (name) => name,
  withSex = true,
  startSex = null,
}: {
  names: readonly string[];
  isOn: (cls: PlanClass) => boolean;
  onPick: (cls: PlanClass) => void;
  label?: (name: string) => string;
  withSex?: boolean;
  startSex?: ClassSex;
}) {
  const [sex, setSex] = useState<ClassSex>(startSex);
  return (
    <div className="space-y-3">
      {withSex && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Who the class is for">
          {SEXES.map((s) => (
            <Choice key={s.label} on={sex === s.value} onClick={() => setSex(s.value)}>{s.label}</Choice>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {names.filter((name) => !isOn({ name, sex: withSex ? sex : null })).map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => onPick({ name, sex: withSex ? sex : null })}
            className={cn(pill, 'border-dashed bg-background hover:bg-muted')}
          >
            <Plus className="size-3.5" />
            {label(name)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One breed's (or one group's, or the show's) classes: tap one off, add another. */
function ClassesBox({
  classes,
  onRemove,
  children,
}: {
  classes: PlanClass[];
  onRemove: (cls: PlanClass) => void;
  children: React.ReactNode;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-3 px-3 pb-4">
      {classes.length > 0 && <p className="text-sm text-muted-foreground">Tap a class to take it out.</p>}
      <div className="flex flex-wrap gap-2">
        {classes.map((cls) => (
          <button
            key={planClassLabel(cls)}
            type="button"
            onClick={() => onRemove(cls)}
            aria-label={`Take out ${planClassLabel(cls)}`}
            className={cn(pill, 'border-primary/30 bg-primary/10 text-foreground hover:bg-primary/20')}
          >
            {planClassLabel(cls)}
            <X className="size-3.5" />
          </button>
        ))}
      </div>
      {adding ? (
        <div className="space-y-3 rounded-lg border p-3">
          <p className="text-sm font-medium">Tap a class to add it</p>
          {children}
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setAdding(false)}>Done</Button>
        </div>
      ) : (
        <Button type="button" variant="outline" className="min-h-11" onClick={() => setAdding(true)}>
          <Plus className="size-4" /> Add a class
        </Button>
      )}
    </div>
  );
}

function Row({ title, detail, open, onToggle, children }: {
  title: string;
  detail: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b last:border-b-0">
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/50">
        {open ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 flex-1 text-sm font-medium">{title}</span>
        <span className="shrink-0 text-sm text-muted-foreground">{detail}</span>
      </button>
      {open && children}
    </div>
  );
}

/**
 * An all-breed show's classes, breed by breed (Mandy 8462, 8 Dec 2026: "an easy
 * way to add/delete a class"). Find a breed and tap a class off or add one; add
 * or take out a breed; change every breed in a group in one go. Used when a show
 * is set up and again on the show's own page, so it is learnt once.
 */
export function ClassificationEditor({
  plan,
  onChange,
}: {
  plan: ClassificationPlan;
  onChange: (plan: ClassificationPlan) => void;
}) {
  const [search, setSearch] = useState('');
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const { data: allBreeds } = trpc.breeds.list.useQuery();

  const groups = useMemo(() => {
    const byName = new Map<string, { name: string; sortOrder: number; breeds: { id: string; name: string }[] }>();
    for (const breed of allBreeds ?? []) {
      if (!breed.group) continue;
      const group = byName.get(breed.group.name) ?? { name: breed.group.name, sortOrder: breed.group.sortOrder, breeds: [] };
      group.breeds.push({ id: breed.id, name: breed.name });
      byName.set(group.name, group);
    }
    const list = [...byName.values()].sort(compareBreedGroups);
    for (const g of list) g.breeds.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [allBreeds]);

  const counts = planCounts(plan);
  // breed id → its place: the breeds are listed in the order they will run.
  const inShow = useMemo(() => new Map(plan.breeds.map((b, i) => [b.breedId, i])), [plan.breeds]);
  const firstPlace = (group: (typeof groups)[number]) => Math.min(...group.breeds.map((b) => inShow.get(b.id) ?? Infinity));
  // Same-place groups (none of their breeds in the show) keep the RKC order.
  const groupsInOrder = [...groups].sort((a, b) => (firstPlace(a) === firstPlace(b) ? 0 : firstPlace(a) - firstPlace(b)));
  const breedsHere = (group: (typeof groups)[number]) =>
    group.breeds.filter((b) => inShow.has(b.id)).sort((a, b) => inShow.get(a.id)! - inShow.get(b.id)!);
  // Most breeds run Dog and Bitch classes separately → start the picker there.
  const usualSex: ClassSex = plan.breeds.flatMap((b) => b.classes).some((c) => c.sex === null) ? null : 'dog';

  function change(next: ClassificationPlan, message: string) {
    const before = plan;
    onChange(next);
    toast.success(message, { action: { label: 'Undo', onClick: () => onChange(before) } });
  }
  const toggle = (key: string) => setOpenRow((now) => (now === key ? null : key));

  const box = (place: PlanPlace, where: string, picker: React.ReactNode) => (
    <ClassesBox
      classes={classesAt(plan, place)}
      onRemove={(cls) => change(removeClass(plan, place, cls), `${planClassLabel(cls)} taken out of ${where}`)}
    >
      {picker}
    </ClassesBox>
  );
  const pickerFor = (place: PlanPlace, where: string) => ({
    isOn: (cls: PlanClass) => classesAt(plan, place).some((c) => sameClass(c, cls)),
    onPick: (cls: PlanClass) => change(addClass(plan, place, cls), `${planClassLabel(cls)} added to ${where}`),
  });

  const breedRow = (group: (typeof groups)[number], breed: { id: string; name: string }) => {
    const place = { breedId: breed.id };
    if (!inShow.has(breed.id)) {
      return (
        <div key={breed.id} className="flex min-h-12 items-center gap-2 border-b px-3 py-2 last:border-b-0">
          <span className="min-w-0 flex-1 text-sm text-muted-foreground">{breed.name} (not in this show)</span>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 shrink-0"
            onClick={() => {
              const classes = usualClasses(plan, new Set(group.breeds.map((b) => b.id)));
              const here = breedsHere(group);
              const before = here[placeForBreed(here.map((b) => b.name), breed.name)];
              change(addBreed(plan, breed.id, classes, before?.id), `${breed.name} added with ${countLabel(classes.length, 'class')}`);
              setOpenRow(breed.id);
            }}
          >
            <Plus className="size-4" /> Add
          </Button>
        </div>
      );
    }
    return (
      <Row
        key={breed.id}
        title={breed.name}
        detail={countLabel(classesAt(plan, place).length, 'class')}
        open={openRow === breed.id}
        onToggle={() => toggle(breed.id)}
      >
        {box(place, breed.name, <ClassPicker names={VARIETY_LEVELS} startSex={usualSex} {...pickerFor(place, breed.name)} />)}
        <div className="px-3 pb-4">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 text-destructive"
            onClick={() => change(withClassesAt(plan, place, []), `${breed.name} taken out of the show`)}
          >
            Take {breed.name} out of the show
          </Button>
        </div>
      </Row>
    );
  };

  const query = search.trim().toLowerCase();
  const matches = query
    ? groups.flatMap((g) => g.breeds.filter((b) => b.name.toLowerCase().includes(query)).map((b) => ({ group: g, breed: b })))
    : [];

  return (
    <div className="space-y-4">
      <p className="text-sm font-medium">
        {countLabel(counts.breeds, 'breed', 'breeds')}, {countLabel(counts.classes, 'class')}
      </p>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Find a breed"
          aria-label="Find a breed"
          className="h-12 pl-9"
        />
      </div>

      {query ? (
        <div className="rounded-lg border">
          {matches.map(({ group, breed }) => breedRow(group, breed))}
          {matches.length === 0 && <p className="p-4 text-sm text-muted-foreground">No breed called &ldquo;{search}&rdquo;.</p>}
        </div>
      ) : (
        <>
          {groupsInOrder.map((group) => {
            const here = breedsHere(group);
            const place = { groupName: group.name };
            const own = classesAt(plan, place);
            const open = openGroup === group.name;
            const total = own.length + here.reduce((n, b) => n + classesAt(plan, { breedId: b.id }).length, 0);
            return (
              <div key={group.name} className="rounded-lg border">
                <Row
                  title={group.name}
                  detail={`${countLabel(here.length, 'breed', 'breeds')}, ${countLabel(total, 'class')}`}
                  open={open}
                  onToggle={() => setOpenGroup(open ? null : group.name)}
                >
                  <div className="border-t">
                    {here.length > 0 && (
                      <Row title={`Change every ${group.name} breed`} detail="" open={openRow === `all:${group.name}`} onToggle={() => toggle(`all:${group.name}`)}>
                        <WholeGroup
                          groupName={group.name}
                          plan={plan}
                          breedIds={here.map((b) => b.id)}
                          startSex={usualSex}
                          onChange={change}
                        />
                      </Row>
                    )}
                    {here.map((breed) => breedRow(group, breed))}
                    <Row
                      title={`Any Variety ${group.name} classes`}
                      detail={countLabel(own.length, 'class')}
                      open={openRow === `av:${group.name}`}
                      onToggle={() => toggle(`av:${group.name}`)}
                    >
                      {box(place, `the ${group.name} group`, <GroupClassPicker {...pickerFor(place, `the ${group.name} group`)} />)}
                    </Row>
                  </div>
                </Row>
              </div>
            );
          })}
          <div className="rounded-lg border">
            <Row title="Any Variety, stakes and handling" detail={countLabel(plan.show.length, 'class')} open={openRow === 'show'} onToggle={() => toggle('show')}>
              {box('show', 'the show', (
                <>
                  <p className="text-sm text-muted-foreground">Any Variety, open to every breed</p>
                  <ClassPicker names={VARIETY_LEVELS.map((l) => varietyClassName('any', l))} {...pickerFor('show', 'the show')} />
                  <p className="text-sm text-muted-foreground">Stakes</p>
                  <ClassPicker names={VARIETY_LEVELS.map((l) => varietyClassName('stakes', l))} {...pickerFor('show', 'the show')} />
                  <p className="text-sm text-muted-foreground">Handling</p>
                  <ClassPicker names={HANDLING} withSex={false} {...pickerFor('show', 'the show')} />
                </>
              ))}
            </Row>
          </div>
          <p className="text-sm text-muted-foreground">To add a breed, type its name in the box above.</p>
        </>
      )}
    </div>
  );
}

function GroupClassPicker(props: { isOn: (cls: PlanClass) => boolean; onPick: (cls: PlanClass) => void }) {
  const [kind, setKind] = useState<VarietyKind>('nsc');
  return (
    <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Kind of class">
        {GROUP_VARIETY_KINDS.map((k) => (
          <Choice key={k} on={kind === k} onClick={() => setKind(k)}>{VARIETY_KIND_LABEL[k]}</Choice>
        ))}
      </div>
      <ClassPicker
        names={VARIETY_LEVELS.map((l) => varietyClassName(kind, l))}
        label={(name) => name.slice(varietyClassName(kind, 'Open').length - 'Open'.length)}
        {...props}
      />
    </>
  );
}

/** "Add Veteran to every Gundog breed." */
function WholeGroup({ groupName, plan, breedIds, startSex, onChange }: {
  groupName: string;
  plan: ClassificationPlan;
  breedIds: string[];
  startSex: ClassSex;
  onChange: (plan: ClassificationPlan, message: string) => void;
}) {
  const [mode, setMode] = useState<'add' | 'remove'>('add');
  const having = (cls: PlanClass) => breedIds.filter((breedId) => classesAt(plan, { breedId }).some((c) => sameClass(c, cls)));
  const apply = (cls: PlanClass) => {
    const changeOne = mode === 'add' ? addClass : removeClass;
    const next = breedIds.reduce((p, breedId) => changeOne(p, { breedId }, cls), plan);
    const n = mode === 'add' ? breedIds.length - having(cls).length : having(cls).length;
    onChange(next, `${planClassLabel(cls)} ${mode === 'add' ? 'added to' : 'taken out of'} ${countLabel(n, 'breed', 'breeds')}`);
  };
  return (
    <div className="space-y-3 px-3 pb-4">
      <div className="flex flex-wrap gap-2">
        <Choice on={mode === 'add'} onClick={() => setMode('add')}>Add a class</Choice>
        <Choice on={mode === 'remove'} onClick={() => setMode('remove')}>Take out a class</Choice>
      </div>
      <p className="text-sm text-muted-foreground">
        {mode === 'add' ? `Tap a class to add it to every ${groupName} breed in the show.` : `Tap a class to take it out of every ${groupName} breed. A breed with no other class leaves the show.`}
      </p>
      <ClassPicker
        key={mode}
        names={VARIETY_LEVELS}
        startSex={startSex}
        isOn={(cls) => (mode === 'add' ? having(cls).length === breedIds.length : having(cls).length === 0)}
        onPick={apply}
      />
    </div>
  );
}
