import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), 'src', p), 'utf8');

/**
 * A steward's save that goes straight to Remi is lost when the signal drops, and
 * nothing says so (found 23 Dec 2026). They all go through the phone's own list
 * (lib/steward-outbox.ts), which is the only place that sends them.
 */
describe("a steward's saves have one way out of the phone", () => {
  const page = read('app/(steward)/steward/shows/[id]/classes/[classId]/page.tsx');
  const sender = read('components/steward/steward-outbox.tsx');

  it.each(['recordResult', 'removeResult', 'markAbsent', 'setClassGrades', 'recordSvMeasurement'])(
    '%s is sent by the list, never by the class page',
    (save) => {
      expect(page).not.toContain(`steward.${save}`);
      expect(sender).toContain(`call.${save}.mutate(`);
    },
  );

  it('every way out of Remi asks about them first', () => {
    const uses = execSync("grep -rlE \"signOut\\(\" src --include='*.tsx' --include='*.ts'", { encoding: 'utf8' }).trim().split('\n').filter((f) => !/__tests__|server\//.test(f));
    // Closing an account clears the phone itself, and there is nobody to come back.
    expect(uses.sort()).toEqual(['src/app/(dashboard)/settings/close-account-form.tsx', 'src/lib/leave-remi.ts']);
  });

  it('two stewards\' saves never share a request, so neither goes under the other\'s name', () => {
    const provider = read('lib/trpc/provider.tsx');
    expect(provider).toMatch(/splitLink\(\{[\s\S]*condition: \(op\) => typeof op\.context\[SAVED_BY_HEADER\] === 'string',\s*true: httpLink\(/);
    expect(provider).not.toMatch(/opList/);
  });

  it('the guard on every page fetches its extra code without being able to take the page down', () => {
    const guard = read('components/steward/phone-guard.tsx');
    expect(guard).not.toContain('next/dynamic');
    expect(guard).toMatch(/import\('@\/components\/steward\/steward-outbox'\)\.then\(\s*\(m\) =>[^\n]*\n\s*\(\) => \{\},/);
  });

  it('the worker never answers for Remi, and is only for stewards', () => {
    const worker = read('app/sw.ts').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    expect(worker).not.toMatch(/defaultCache|__SW_MANIFEST|CacheFirst|StaleWhile/);
    // The only mention of /api is to leave it alone.
    expect(worker.match(/\/api/g)).toHaveLength(1);
    expect(worker).toContain("!url.pathname.startsWith('/api/')");
    expect(read('components/pwa/steward-worker.tsx')).toContain("{ scope: '/' }");
    expect(read('app/(steward)/layout.tsx')).toContain('<StewardWorker />');
    expect(read('components/pwa/sw-registration.tsx')).not.toContain('.register(');
  });
});
