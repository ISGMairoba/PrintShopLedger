import { useEffect, useRef, useState } from 'react';
import { supabase } from './cloud';
import { resolveLogo } from './logo-variants.mjs';
import { withBranchSettings } from './branches.mjs';
import { defaultBranding, validateBranding, themeVariables, themeColors } from './business-branding.mjs';
export type Branding = ReturnType<typeof defaultBranding>;
type Saved = { settings: Branding; version: number; modified_at?: string; modified_by?: string };
export default function useBusinessBranding(
  shopId: string,
  scope: string,
  name: string,
  online: boolean,
  demo: boolean,
  /** The device's branch: its own colours and logos, when it keeps them (branches.mjs). */
  branchId = 'main',
) {
  const [saved, setSaved] = useState<Saved>({ settings: defaultBranding(), version: 0 }),
    [sidebarLogo, setSidebarLogo] = useState(''),
    [ready, setReady] = useState(false),
    [error, setError] = useState(''),
    [preference, setPreference] = useState('business');
  const key = `printshopledger:branding:v1:${scope}`;
  const current = useRef(scope);
  current.current = scope;
  const latest = useRef(saved);
  latest.current = saved;
  async function reload() {
    if (!scope) return;
    if (demo) {
      setReady(true);
      return;
    }
    if (!online || !supabase) {
      setReady(true);
      return;
    }
    const expected = scope;
    // Check the version first (a few bytes); download the settings (logos included) only when
    // they changed since this device last saw them.
    if (latest.current.version > 0) {
      const { data: head, error: headError } = await supabase
        .from('business_settings')
        .select('version')
        .eq('shop_id', shopId)
        .maybeSingle();
      if (current.current !== expected) return;
      if (!headError && head && head.version === latest.current.version) {
        setReady(true);
        return;
      }
    }
    const { data, error } = await supabase
      .from('business_settings')
      .select('settings,version,modified_at,modified_by')
      .eq('shop_id', shopId)
      .maybeSingle();
    if (current.current !== expected) return;
    let row = data as Saved | null;
    let failed = error?.message ?? '';
    // Someone who may not see costs can't read the row itself: the server gives them the settings
    // without the templates they don't need.
    if (!row && !failed) {
      const visible = await supabase.rpc('get_business_settings', {
        p_shop: shopId,
        p_version: latest.current.version,
      });
      if (current.current !== expected) return;
      // (A server without this function has nothing hidden: there are no settings yet.)
      if (visible.error && visible.error.code !== 'PGRST202') failed = visible.error.message;
      else row = (visible.data as Saved | null) ?? null;
      if (row && !row.settings) {
        setReady(true);
        return;
      }
    }
    if (failed) {
      setError(failed);
      setReady(true);
      return;
    }
    const value: Saved = row
      ? { ...row, settings: validateBranding(row.settings) }
      : { settings: { ...defaultBranding(), businessName: name }, version: 0 };
    if (value.version < latest.current.version) {
      setReady(true);
      return;
    }
    latest.current = value;
    setSaved(value);
    setError('');
    setReady(true);
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      setError('Settings loaded, but this device could not cache them for offline use.');
    }
  }
  useEffect(() => {
    setReady(false);
    setError('');
    latest.current = { settings: { ...defaultBranding(), businessName: name }, version: 0 };
    setSaved(latest.current);
    setPreference('business');
    try {
      const cache = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (cache) {
        cache.settings = validateBranding(cache.settings);
        latest.current = cache;
        setSaved(cache);
      }
      const pref = localStorage.getItem(`printshopledger:theme:${scope}`);
      if (pref && ['business', 'light', 'dark', 'system'].includes(pref)) setPreference(pref);
    } catch {}
    if (!scope) return;
    void reload();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, 5 * 60000);
    const listener = (event: StorageEvent) => {
      if (event.key === key) void reload();
    };
    window.addEventListener('storage', listener);
    return () => {
      clearInterval(timer);
      window.removeEventListener('storage', listener);
    };
  }, [scope, shopId, online, demo]);
  async function save(settings: Branding, version: number) {
    const value = validateBranding(settings);
    if (!scope) throw Error('Sign in first.');
    if (!demo && (!navigator.onLine || !supabase)) throw Error('Connect to save business settings.');
    const expected = scope;
    let result: Saved = { settings: value, version: version + 1, modified_at: new Date().toISOString() };
    if (!demo) {
      const { data, error } = await supabase!.rpc('save_business_settings', {
        p_shop: shopId,
        p_version: version,
        p_settings: value,
      });
      if (error) throw Error(error.message);
      result = data;
    }
    if (current.current !== expected)
      throw Error('The settings were saved. Reopen the business to review them.');
    latest.current = result;
    setSaved(result);
    setError('');
    try {
      localStorage.setItem(key, JSON.stringify(result));
    } catch {
      setError('Saved online; offline caching failed.');
    }
    return result;
  }
  function setTheme(value: string) {
    if (!['business', 'light', 'dark', 'system'].includes(value)) return;
    try {
      localStorage.setItem(`printshopledger:theme:${scope}`, value);
      setPreference(value);
    } catch {
      setError('Could not save your device theme preference.');
      throw Error('Could not save your device theme preference.');
    }
  }
  useEffect(() => {
    const settings = scope ? (withBranchSettings(saved.settings, branchId) as Branding) : defaultBranding(),
      media = matchMedia('(prefers-color-scheme: dark)');
    const mode = scope && preference !== 'business' ? preference : settings.theme;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const originalHref = favicon?.getAttribute('href');
    const originalType = favicon?.getAttribute('type');
    const apply = () => {
      const resolved = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode;
      document.documentElement.dataset.theme = resolved;
      // Follow the actual sidebar surface, including custom background colors.
      const background = themeColors(settings, resolved).ink === '#ffffff' ? 'dark' : 'light';
      setSidebarLogo(resolveLogo(settings, 'sidebar', background));
      if (favicon) {
        const icon = resolveLogo(settings, 'favicon', resolved);
        favicon.setAttribute('href', icon || originalHref || '/icon.svg');
        if (icon)
          favicon.setAttribute('type', icon.startsWith('data:image/png') ? 'image/png' : 'image/jpeg');
        else if (originalType) favicon.setAttribute('type', originalType);
      }
      for (const [key, value] of Object.entries(themeVariables(settings, resolved)))
        document.documentElement.style.setProperty(key, value);
    };
    apply();
    media.addEventListener('change', apply);
    return () => {
      media.removeEventListener('change', apply);
      if (favicon && originalHref) favicon.setAttribute('href', originalHref);
      if (favicon) {
        if (originalType) favicon.setAttribute('type', originalType);
        else favicon.removeAttribute('type');
      }
    };
  }, [saved.settings, scope, preference, branchId]);
  // The installed app's icon: point the manifest at this business's copy (served by the
  // app-icon function through /b/<business>/), so installing from here uses its icon and name.
  // iPhones read the apple-touch-icon instead.
  const appIcon = scope && !demo ? saved.settings.appIcon?.png : '';
  useEffect(() => {
    const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    let touch = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    const originalManifest = manifest?.getAttribute('href') ?? '/manifest.webmanifest';
    if (!appIcon || !/^[0-9a-f-]{36}$/i.test(shopId)) return;
    manifest?.setAttribute('href', `/b/${shopId}/manifest.webmanifest`);
    const added = !touch;
    if (!touch) {
      touch = document.createElement('link');
      touch.rel = 'apple-touch-icon';
      document.head.append(touch);
    }
    const originalTouch = touch.getAttribute('href');
    touch.setAttribute('href', appIcon);
    return () => {
      manifest?.setAttribute('href', originalManifest);
      if (added) touch?.remove();
      else if (originalTouch) touch?.setAttribute('href', originalTouch);
    };
  }, [appIcon, shopId]);
  return {
    sidebarLogo,
    settings: { ...saved.settings, businessName: saved.settings.businessName || name },
    version: saved.version,
    modifiedAt: saved.modified_at,
    ready,
    error,
    save,
    reload,
    preference,
    setTheme,
  };
}
