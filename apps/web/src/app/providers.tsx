import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';

import {
  isSessionExpiredError,
  SESSION_QUERY_KEY,
} from '../features/auth/session.js';

export function AppProviders({ children }: { children: ReactNode }) {
  // One client for the whole session. Created once, never on a re-render.
  const [client] = useState(() => {
    const holder: { client?: QueryClient } = {};
    // A guarded request answered 401: the session expired while screens were
    // working. Dropping the cached user sends every guard back to the entrance
    // (plan §5.3), and whatever the user was doing stays on screen until then.
    const dropExpiredSession = (error: unknown): void => {
      if (isSessionExpiredError(error)) {
        holder.client?.setQueryData(SESSION_QUERY_KEY, null);
      }
    };
    const created = new QueryClient({
      queryCache: new QueryCache({ onError: dropExpiredSession }),
      mutationCache: new MutationCache({ onError: dropExpiredSession }),
      defaultOptions: {
        queries: {
          retry: false,
          // Screens in a restaurant are touched, not focused. Data refreshes by polling or by event.
          refetchOnWindowFocus: false,
        },
      },
    });
    holder.client = created;
    return created;
  });

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
