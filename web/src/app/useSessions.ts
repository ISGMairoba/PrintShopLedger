import { cachedAccess, workspaceKey } from './offline-workspace.mjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { businessAuth, supabase } from '../cloud';
import type { FeedbackTone } from '../Feedback';
import { errorMessage, type Shop } from './shared';

/** Whether the browser reports a network connection; updates on online/offline events. */
export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/** Where a client keeps its sign-in on this device (Supabase's own storage key). */
export const sessionKey = (client: typeof supabase) =>
  (client?.auth as unknown as { storageKey?: string } | undefined)?.storageKey ?? '';

/**
 * Offline, Supabase can't renew a sign-in whose short-lived token has run out, and reports no
 * session. The sign-in is still kept on the device, so local work goes on with it; Supabase renews
 * it as soon as the connection is back, before anything syncs (sync needs a live sign-in).
 */
function keptOffline(client: typeof supabase, result: { data: { session: Session | null }; error: unknown }) {
  if (result.data.session || !result.error) return result.data.session;
  const offline =
    !navigator.onLine || (result.error as { name?: string } | null)?.name === 'AuthRetryableFetchError';
  if (!offline) return null;
  return storedSession(client);
}

function storedSession(client: typeof supabase) {
  try {
    const kept = JSON.parse(localStorage.getItem(sessionKey(client)) ?? 'null') as Session | null;
    return kept?.user?.id && kept.refresh_token ? kept : null;
  } catch {
    return null;
  }
}

/**
 * The two signed-in identities: the business account (businessAuth) and the staff member
 * using the till (supabase). Restores saved sessions on start and follows sign-in changes.
 * Changing `authEpoch` retries a stalled start-up.
 */
export function useAuthSessions(
  authEpoch: number,
  setMessage: (message: string, tone?: FeedbackTone) => void,
) {
  const [session, setSession] = useState<Session | null>(null);
  const [businessSession, setBusinessSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);
  const [authStartupError, setAuthStartupError] = useState('');
  /** The staff member whose sign-in was kept from before this opening (null: none), for the open lock. */
  const [keptStaff, setKeptStaff] = useState<string | null | undefined>(supabase ? undefined : null);
  const resumed = useRef(false);
  const [offlineKey, setOfflineKey] = useState('');
  function resumeOffline() {
    const staff = authReady ? session : storedSession(supabase);
    const business = authReady ? businessSession : storedSession(businessAuth);
    const key = cachedAccess(business, staff);
    if (!key || !staff || !business) return;
    if (!authReady) {
      resumed.current = true;
      setSession(staff);
      setBusinessSession(business);
      setKeptStaff(staff.user.id);
      setAuthReady(true);
    }
    setOfflineKey(key);
  }
  const canResume = useMemo(
    () =>
      !authReady
        ? cachedAccess(storedSession(businessAuth), storedSession(supabase))
        : !offlineKey && cachedAccess(businessSession, session),
    [authReady, offlineKey, businessSession, session],
  );
  useEffect(() => {
    if (offlineKey && offlineKey !== businessSession?.user.id + ':' + session?.user.id) setOfflineKey('');
  }, [offlineKey, businessSession, session]);
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    setAuthStartupError('');
    const deadline = setTimeout(() => {
      if (active && !resumed.current)
        setAuthStartupError(
          'Your saved sign-in is taking too long to load. Check your connection and retry.',
        );
    }, 25000);
    Promise.all([supabase.auth.getSession(), businessAuth!.auth.getSession()])
      .then(([staff, business]) => {
        clearTimeout(deadline);
        if (!active || resumed.current) return;
        const staffSession = keptOffline(supabase, staff);
        const businessKept = keptOffline(businessAuth, business);
        if ((staff.error && !staffSession) || (business.error && !businessKept))
          setMessage(staff.error?.message || business.error?.message || '', 'error');
        setSession(staffSession);
        setKeptStaff((kept) => (kept === undefined ? (staffSession?.user.id ?? null) : kept));
        setBusinessSession(businessKept);
        setAuthReady(true);
      })
      .catch((error) => {
        clearTimeout(deadline);
        if (active && !resumed.current) {
          setMessage(errorMessage(error), 'error');
          setAuthReady(true);
        }
      });
    // Offline, a sign-in Supabase can't renew is kept (keptOffline); only a real sign-out clears it.
    const { data: listener } = supabase.auth.onAuthStateChange((event, current) => {
      if (active && (current || event === 'SIGNED_OUT')) setSession(current);
    });
    const { data: businessListener } = businessAuth!.auth.onAuthStateChange((event, current) => {
      if (active && (current || event === 'SIGNED_OUT')) setBusinessSession(current);
    });
    return () => {
      active = false;
      clearTimeout(deadline);
      listener.subscription.unsubscribe();
      businessListener.subscription.unsubscribe();
    };
  }, [authEpoch]);
  return {
    offlineKey,
    setOfflineKey,
    resumeOffline: canResume ? resumeOffline : undefined,
    session,
    setSession,
    businessSession,
    setBusinessSession,
    authReady,
    authStartupError,
    keptStaff,
  };
}

/**
 * The business workspaces the signed-in business can open, merged with the staff member's
 * membership in each. Cached per device so a signed-in business can open offline.
 */
export function useWorkspaces({
  businessSession,
  session,
  demo,
  online,
  staffEpoch,
  onBusinessExpired,
  offlineKey,
  setOfflineKey,
}: {
  businessSession: Session | null;
  session: Session | null;
  demo: boolean;
  online: boolean;
  staffEpoch: number;
  onBusinessExpired: () => Promise<void>;
  offlineKey: string;
  setOfflineKey: (key: string) => void;
}) {
  const [shops, setShops] = useState<Shop[]>([]);
  const [shop, setShop] = useState<Shop | null>(null);
  const [workspaceLookup, setWorkspaceLookup] = useState({ key: '', status: 'loading', error: '' });
  const workspaceIdentity = `${businessSession?.user.id ?? ''}:${session?.user.id ?? 'locked'}`;
  const manual = offlineKey === workspaceIdentity;
  const [denied, setDenied] = useState('');
  const current = useRef('');
  const recovered = useRef('');
  useEffect(() => {
    if (!businessSession || demo || !supabase) {
      current.current = '';
      setDenied('');
      setShops([]);
      setShop(null);
      return;
    }
    let active = true;
    // A successful retry already refreshed the membership. Do not fetch a second time.
    if (!manual && recovered.current === workspaceIdentity && online) {
      recovered.current = '';
      return;
    }
    recovered.current = '';
    let retry: ReturnType<typeof setTimeout> | undefined;
    const background = manual;
    if (!background) setWorkspaceLookup({ key: workspaceIdentity, status: 'loading', error: '' });
    // The SDK can wait for an auth lock before fetch starts, so fetch's abort
    // signal alone does not bound the time spent on this screen.
    const deadline = setTimeout(() => {
      if (active && !background)
        setWorkspaceLookup({
          key: workspaceIdentity,
          status: 'error',
          error: 'The business server is taking too long to respond. Please retry.',
        });
    }, 25000);
    const cacheKey = workspaceKey(workspaceIdentity);
    function schedule() {
      if (active && online) retry = setTimeout(() => void loadShops(true), 12000);
    }
    async function loadShops(remote: boolean) {
      try {
        let available: Shop[];
        if (remote) {
          const [businessResult, staff] = await Promise.all([
            businessAuth!.rpc('list_business_shops').abortSignal(AbortSignal.timeout(20000)),
            session
              ? supabase!.rpc('list_my_shops').abortSignal(AbortSignal.timeout(20000))
              : Promise.resolve({ data: [], error: null }),
          ]);
          const { data: businesses, error: businessError } = businessResult;
          if (!active) return;
          if ([businessResult, staff].some((r) => 'status' in r && [401, 403].includes(r.status))) {
            // A refusal invalidates the shortcut. Keep pending sales for a verified sign-in.
            try {
              localStorage.removeItem(cacheKey);
            } catch {}
            if (businessResult.status === 401) {
              clearTimeout(deadline);
              await onBusinessExpired();
              return;
            }
            setDenied(workspaceIdentity);
            current.current = '';
            setOfflineKey('');
            setShops([]);
            setShop(null);
            clearTimeout(deadline);
            setWorkspaceLookup({
              key: workspaceIdentity,
              status: 'error',
              error: businessError?.message || staff.error?.message || 'Sign in again to verify your access.',
            });
            return;
          }
          if (businessError) throw businessError;
          if (staff.error) throw staff.error;
          setDenied('');
          if (manual) recovered.current = workspaceIdentity;
          setOfflineKey('');
          available = (businesses ?? []).map((business: { id: string; name: string }) => ({
            ...business,
            userId: '',
            role: '',
            rank: 0,
            accessLevel: 0,
            username: '',
            staffName: '',
            ...(staff.data ?? []).find((membership: Shop) => membership.id === business.id),
          }));
          try {
            localStorage.setItem(cacheKey, JSON.stringify(available));
          } catch {
            /* A full device cache must not block a successful online sign-in. */
          }
        } else {
          available = JSON.parse(localStorage.getItem(cacheKey) ?? '[]');
          if (!available.length) throw Error('Connect to load your business workspace.');
        }
        if (active) {
          clearTimeout(deadline);
          current.current = workspaceIdentity;
          if (!remote && manual) schedule();
          setShops(available);
          setShop(
            (previous) =>
              available.find((item) => item.id === previous?.id) ??
              (previous && background
                ? null
                : (available.find((item) => item.accessLevel > 0) ?? available[0] ?? null)),
          );
          setWorkspaceLookup({ key: workspaceIdentity, status: 'ready', error: '' });
        }
      } catch (error) {
        clearTimeout(deadline);
        if (active && remote && background && current.current === workspaceIdentity) {
          schedule();
          return;
        }
        if (active)
          setWorkspaceLookup({ key: workspaceIdentity, status: 'error', error: errorMessage(error) });
      }
    }
    void loadShops(online && !manual);
    return () => {
      active = false;
      clearTimeout(retry);
      clearTimeout(deadline);
    };
  }, [businessSession?.user.id, session?.user.id, demo, online, staffEpoch, manual]);
  return {
    denied: denied === workspaceIdentity,
    shops,
    shop,
    setShop,
    workspaceLookup,
    setWorkspaceLookup,
    workspaceIdentity,
  };
}
