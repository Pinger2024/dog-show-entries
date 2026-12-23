import { createSerwistRoute } from '@serwist/turbopack';

// No files to fetch in advance (globPatterns empty): see src/app/sw.ts. It also
// means the worker only changes when its own code does, so a release doesn't
// ask every steward to update.
export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } =
  createSerwistRoute({
    globPatterns: [],
    injectionPoint: undefined,
    swSrc: 'src/app/sw.ts',
    useNativeEsbuild: true,
  });
