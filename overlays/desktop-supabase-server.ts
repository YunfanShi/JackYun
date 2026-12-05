import { fetchWithReadRecovery } from '@/lib/supabase/read-recovery';
import { createServerClient, type SetAllCookies } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { cache } from 'react';

function isDesktopOfflineMode() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  return process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && (!url || url.includes('offline.invalid'));
}

function createOfflineQueryBuilder() {
  const result = { data: null, error: null, count: 0 };
  const builder: Record<string, unknown> = {};
  const chainMethods = [
    'select', 'insert', 'update', 'upsert', 'delete',
    'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in',
    'contains', 'containedBy', 'order', 'limit', 'range', 'match', 'or', 'not', 'filter',
  ];
  for (const method of chainMethods) {
    builder[method] = () => builder;
  }
  builder.single = () => Promise.resolve(result);
  builder.maybeSingle = () => Promise.resolve(result);
  builder.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve({ data: [], error: null, count: 0 }).then(resolve, reject);
  return builder;
}

function createDesktopOfflineClient() {
  return {
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
      getClaims: async () => ({ data: { claims: null }, error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
      signOut: async () => ({ error: null }),
    },
    from: () => createOfflineQueryBuilder(),
    rpc: async () => ({ data: null, error: null }),
  };
}

export const createClient = cache(async (response?: NextResponse, timeoutMs = 8_000) => {
  const cookieStore = await cookies();
  if (isDesktopOfflineMode()) {
    return createDesktopOfflineClient() as unknown as ReturnType<typeof createServerClient>;
  }

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetchWithReadRecovery(input, init, timeoutMs) },
      cookies: {
        getAll() {
          try { return cookieStore.getAll(); } catch { return []; }
        },
        setAll(cookiesToSet: Parameters<SetAllCookies>[0]) {
          if (response) {
            cookiesToSet.forEach(({ name, value, options }) =>
              response.cookies.set(name, value, options)
            );
          } else {
            try {
              cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
            } catch {
              // Ignored inside Server Components
            }
          }
        },
      },
    }
  );
});
