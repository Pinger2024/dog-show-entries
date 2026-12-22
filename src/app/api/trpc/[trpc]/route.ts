import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { appRouter } from '@/server/trpc/router';
import { createTRPCContext } from '@/server/trpc/init';
import { faultDetail } from '@/lib/faults';
import { faultPerson, reportFault } from '@/server/services/fault-alerts';

const handler = (req: Request) =>
  fetchRequestHandler({
    endpoint: '/api/trpc',
    req,
    router: appRouter,
    createContext: () => createTRPCContext({ headers: req.headers }),
    // Anything we refuse on purpose has its own code. This one is a fault.
    onError: ({ error, path, type, ctx }) => {
      if (error.code !== 'INTERNAL_SERVER_ERROR') return;
      void reportFault({
        kind: type === 'mutation' ? 'save' : 'load',
        detail: faultDetail(error.cause ?? error),
        where: path ?? 'unknown',
        who: faultPerson(ctx?.session?.user),
      });
    },
  });

export { handler as GET, handler as POST };
