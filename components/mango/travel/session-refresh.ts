import type { AccountProfile } from './identity';

type SessionPayload = { userId: string | null; account?: AccountProfile | null };

type SessionRefreshState = {
  version: number;
  inFlight: Promise<string | null> | null;
  latest: { version: number; promise: Promise<string | null> } | null;
};

export function createSessionRefreshState(): SessionRefreshState {
  return { version: 0, inFlight: null, latest: null };
}

/** Used on logout or unmount so no in-flight check can restore stale account state. */
export function invalidateSessionRefresh(state: SessionRefreshState) {
  state.version++;
  state.inFlight = null;
  state.latest = null;
}

/**
 * Confirms `/api/session`. When a forced recheck (such as window focus) supersedes
 * an earlier in-flight check, earlier callers wait for the newest check's result
 * instead of failing with a stale-check error.
 */
export async function runSessionRefresh(
  state: SessionRefreshState,
  force: boolean,
  handlers: {
    fetchSession?: () => Promise<Response>;
    isMounted: () => boolean;
    onResolved: (value: SessionPayload) => void;
    onFailed: () => void;
  },
): Promise<string | null> {
  if (state.inFlight && !force) return state.inFlight;
  const probeVersion = ++state.version;
  const fetchSession = handlers.fetchSession || (() => fetch('/api/session', {
    cache: 'no-store',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(15000),
  }));
  const probe = (async () => {
    try {
      // A stalled connection must not leave callers (e.g. a finished save) waiting forever.
      const response = await fetchSession();
      if (!response.ok) throw new Error('暂时无法确认登录账户。');
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !('userId' in data) || (data.userId !== null && typeof data.userId !== 'string')) {
        throw new Error('账户信息未能读取。');
      }
      if (!handlers.isMounted()) throw new Error('账户校验已更新。');
      if (probeVersion !== state.version) {
        if (state.latest && state.latest.version === state.version) return await state.latest.promise;
        throw new Error('账户校验已更新。');
      }
      const value = data as SessionPayload;
      handlers.onResolved(value);
      return value.userId;
    } catch (error) {
      if (handlers.isMounted() && probeVersion !== state.version && state.latest && state.latest.version === state.version) {
        return await state.latest.promise;
      }
      // A confirmed account can keep using its in-memory/offline state during an outage.
      // A fresh offline page never assumes that the previous browser user is still signed in.
      if (handlers.isMounted() && probeVersion === state.version) handlers.onFailed();
      throw error;
    }
  })();
  probe.catch(() => {});
  state.inFlight = probe;
  state.latest = { version: probeVersion, promise: probe };
  try {
    return await probe;
  } finally {
    if (state.inFlight === probe) state.inFlight = null;
  }
}
