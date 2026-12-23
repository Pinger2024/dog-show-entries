import { describe, expect, it } from 'vitest';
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

  it('the worker never answers for Remi, and is only for stewards', () => {
    const worker = read('app/sw.ts').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    expect(worker).not.toMatch(/\/api|defaultCache|__SW_MANIFEST/);
    expect(read('components/pwa/steward-worker.tsx')).toContain("{ scope: '/steward' }");
    expect(read('components/pwa/sw-registration.tsx')).not.toContain('.register(');
  });
});
