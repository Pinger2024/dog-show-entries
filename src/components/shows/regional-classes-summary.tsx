/**
 * The classes Remi adds by itself when a regional (WUSV/SV) show is created -
 * told to the secretary on the new-show Review page, in place of "No classes
 * selected" (Mandy, 22 Dec 2026: "could lead to confusion where it says no
 * classes but the next page the classes are there").
 *
 * Reads the same class definitions and sex / coat combinations that
 * services/wusv-class-setup.ts creates the rows from, so what this promises is
 * what she gets (checked in regional-classes-summary.test.tsx).
 */
import { Badge } from '@/components/ui/badge';
import { SV_CLASSES_PER_AGE, svDisplayAge } from '@/lib/class-labels';

const JUNIOR_HANDLING = ['Junior Handling 6–11', 'Junior Handling 12–16'];

export function regionalClassesToAdd(
  classDefinitions: ReadonlyArray<{ name: string; type: string; sortOrder?: number | null }>,
): { names: string[]; total: number } {
  const ages = classDefinitions
    .filter((cd) => cd.type === 'sv_age')
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((cd) => svDisplayAge(cd.name));
  return {
    names: [...ages, ...JUNIOR_HANDLING],
    total: ages.length * SV_CLASSES_PER_AGE + JUNIOR_HANDLING.length,
  };
}

export function RegionalClassesSummary({
  classDefinitions,
}: {
  classDefinitions: ReadonlyArray<{ name: string; type: string; sortOrder?: number | null }>;
}) {
  const { names, total } = regionalClassesToAdd(classDefinitions);
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">Remi adds all {total} classes for you when you create the show.</p>
      <div className="flex flex-wrap gap-1.5">
        {names.map((name) => (
          <Badge key={name} variant="secondary">
            {name}
          </Badge>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        Each age has Dog and Bitch classes in Long Coat and Short Coat. You can change them afterwards on the{' '}
        <strong>SV Classes</strong> page.
      </p>
    </div>
  );
}
