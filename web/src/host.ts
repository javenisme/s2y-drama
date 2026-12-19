import type {
  CapabilityId, HostInvokeResult, UniversalHostBridge,
} from '@opendesignai/contracts';
import { parseUiLocale, type UiLocale } from '../../shared/ui-preferences.ts';
import type { ShellSdk } from '@opendesignai/shell-sdk';

export type ClientPlatform = 'darwin' | 'win32' | 'linux';
type Theme = 'dark' | 'light';
type ThemeSource = Theme | 'system';
type SelectFolder = () => Promise<string | null>;
type OpenResult = { ok: boolean; error?: string };

interface Preload {
  platform?: ClientPlatform;
  insetLeft?: number;
  canvasDrafts?: import('../../shared/canvas-drafts.ts').DesktopDrafts;
  selectFolder?: SelectFolder;
  getAppInfo?: () => Promise<unknown>;
  checkForUpdates?: () => Promise<void>;
  subscribeUpdateChecking?: (callback: (checking: boolean) => void) => () => void;
  switchApiEnvironment?: (environment: 'test' | 'prod') => Promise<void>;
  windowMinimize?: () => Promise<void>;
  windowToggleMaximize?: () => Promise<void>;
  windowClose?: () => Promise<void>;
  setLocale?: (locale: UiLocale) => Promise<void>;
  setTheme?: (theme: Theme, themeSource?: ThemeSource) => Promise<void>;
  openExternal?: (url: string) => Promise<OpenResult>;
  subscribeMenuActions?: (callback: (action: string) => void) => () => void;
}

interface HostWindow {
  __OPENTV_DESKTOP__?: Preload;
  opentvDesktop?: { selectFolder?: SelectFolder };
  navigator?: Pick<Navigator, 'platform' | 'userAgent'>;
}

export function desktopCanvasDrafts() {
  return typeof window !== 'undefined' ? (window as HostWindow).__OPENTV_DESKTOP__?.canvasDrafts : undefined;
}

// Local extensions. The platform's chrome@1 does not define desktop IPC methods.
export const folder = 'opentv.folder@1';
export const external = 'opentv.external@1';
export const nativeLocale = 'opentv.locale@1';
export const nativeTheme = 'opentv.theme@1';
export const menu = 'opentv.menu@1';
export const nativeCanvasFlush = 'opentv.nativeCanvasFlush@1';
export const projectShortcuts = 'opentv.projectShortcuts@1';
export const apiEnvironment = 'opentv.apiEnvironment@1';
export const appUpdates = 'opentv.updates@1';
export const appInfo = 'opentv.appInfo@1';
export const windowControls = 'opentv.window@1';
export const titleBar = 'opentv.titleBar@1';

export interface ProductHost extends UniversalHostBridge {
  available: ShellSdk['available'];
  platform: ClientPlatform;
  surface: 'web' | 'desktop';
  insets?: { paddingLeft?: number; paddingRight?: number };
}

function clientPlatform(nav?: HostWindow['navigator']): ClientPlatform {
  const raw = `${nav?.platform ?? ''} ${nav?.userAgent ?? ''}`.toLowerCase();
  if (raw.includes('mac')) return 'darwin';
  if (raw.includes('win')) return 'win32';
  return 'linux';
}

const noop = () => {};
type Handler = (params: Record<string, unknown>) => Promise<HostInvokeResult> | HostInvokeResult;
interface Provider {
  id: CapabilityId;
  methods: Record<string, Handler>;
  events?: string[];
}
const invalid = { ok: false, error: { code: 'INVALID_PARAMS', message: 'Invalid host parameters' } } as const;
const hostOk = (data: unknown): HostInvokeResult => ({ ok: true, data });

export function createStandaloneHost(win?: HostWindow): ProductHost {
  const desktop = win?.__OPENTV_DESKTOP__;
  const select = desktop?.selectFolder ?? win?.opentvDesktop?.selectFolder;
  const platform = desktop?.platform ?? clientPlatform(win?.navigator);
  const insets = desktop
    ? desktop.platform === 'win32' ? { paddingRight: 138 } : { paddingLeft: desktop.insetLeft ?? 76 }
    : undefined;

  const providers: Provider[] = [];
  // Electron calls flushCanvasSaves before showing its native discard dialog.
  if (desktop) providers.push({ id: nativeCanvasFlush, methods: {} });
  // These shells delegate Ctrl+N/O to the renderer so it can check focus and overlays.
  if (desktop?.platform === 'win32' || desktop?.platform === 'linux') {
    providers.push({ id: projectShortcuts, methods: {} });
  }
  const { getAppInfo, setLocale, setTheme, openExternal, subscribeMenuActions } = desktop ?? {};
  if (typeof select === 'function') providers.push({ id: folder, methods: { selectFolder: async () => hostOk(await select()) } });
  if (insets) providers.push({ id: titleBar, methods: { getInsets: () => hostOk(insets) } });
  const switchEnvironment = desktop?.switchApiEnvironment;
  if (switchEnvironment) {
    providers.push({
      id: apiEnvironment,
      methods: {
        async switchApiEnvironment({ environment }) {
          if (environment !== 'prod' && environment !== 'test') return invalid;
          await switchEnvironment(environment);
          return hostOk(null);
        },
      },
    });
  }
  const { checkForUpdates, subscribeUpdateChecking } = desktop ?? {};
  if (typeof checkForUpdates === 'function') {
    providers.push({
      id: appUpdates,
      methods: { checkForUpdates: async () => hostOk(await checkForUpdates()) },
      events: subscribeUpdateChecking ? ['checking'] : [],
    });
  }
  if (typeof getAppInfo === 'function') providers.push({ id: appInfo, methods: { getAppInfo: async () => hostOk(await getAppInfo()) } });
  if (typeof setLocale === 'function') {
    providers.push({
      id: nativeLocale,
      methods: {
        async setLocale({ locale }) {
          const preference = parseUiLocale(locale);
          if (!preference || preference !== locale) return invalid;
          await setLocale(preference);
          return hostOk(null);
        },
      },
    });
  }
  if (typeof setTheme === 'function') {
    providers.push({
      id: nativeTheme,
      methods: {
        async setTheme({ theme, source }) {
          if (theme !== 'dark' && theme !== 'light') return invalid;
          if (source !== undefined && source !== 'dark' && source !== 'light' && source !== 'system') {
            return invalid;
          }
          if (source !== undefined) {
            await setTheme(theme, source);
          } else {
            await setTheme(theme);
          }
          return hostOk(null);
        },
      },
    });
  }
  if (typeof openExternal === 'function') {
    providers.push({
      id: external,
      methods: { openExternal: async ({ url }) => typeof url === 'string' ? hostOk(await openExternal(url)) : invalid },
    });
  }
  const controls: Record<string, Handler> = {};
  for (const method of ['windowMinimize', 'windowToggleMaximize', 'windowClose'] as const) {
    const run = desktop?.[method];
    if (typeof run !== 'function') continue;
    controls[method] = async () => {
      await run();
      return hostOk(null);
    };
  }
  if (Object.keys(controls).length) providers.push({ id: windowControls, methods: controls });
  if (typeof subscribeMenuActions === 'function') providers.push({ id: menu, methods: {}, events: ['action'] });

  return {
    platform, insets, surface: desktop ? 'desktop' : 'web',
    info: async () => ({
      // A legacy folder picker alone does not establish a desktop surface.
      hostKind: desktop ? 'electron' : 'web',
      // The standalone preload has no platform shell version.
      shellVersion: '0.0.0', specVersion: '1', product: 'opentv',
    }),
    capabilities: async () => providers.map(({ id, methods, events }) => ({
      name: id.split('@')[0], version: '1.0.0', status: 'available',
      methods: Object.keys(methods), events: events?.slice() ?? [],
    })),
    available: id => providers.some(provider => provider.id === id),
    async invoke<T>(id: string, method: string, params: Record<string, unknown> = {}): Promise<HostInvokeResult<T>> {
      const provider = providers.find(provider => provider.id === id);
      if (!provider || !Object.hasOwn(provider.methods, method)) {
        return { ok: false, error: { code: 'UNSUPPORTED', message: 'Unavailable host method' } };
      }
      if (!params || typeof params !== 'object' || Array.isArray(params)) return invalid;
      try {
        return await provider.methods[method](params) as HostInvokeResult<T>;
      } catch {
        return { ok: false, error: { code: 'EXEC_FAILED', message: 'Native call failed' } };
      }
    },
    subscribe(id, event, callback) {
      try {
        if (id === appUpdates && event === 'checking' && checkForUpdates) return subscribeUpdateChecking?.(callback) ?? noop;
        if (id === menu && event === 'action') return subscribeMenuActions?.(callback) ?? noop;
        return noop;
      } catch {
        return noop;
      }
    },
  };
}

declare const __OPENTV_MOUNTED__: boolean;

// Never probe a shell's preload when an explicit product host is present.
let current: ProductHost | undefined;

export function getHost(): ProductHost {
  if (!current) {
    if (typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__) {
      throw new Error('Dispike Drama host is not bound');
    }
    try {
      current = createStandaloneHost(typeof window === 'undefined' ? undefined : window as HostWindow);
    } catch {
      current = createStandaloneHost();
    }
  }
  return current;
}

export function bindHost(host: ProductHost) {
  current = host;
  return () => {
    if (current === host) current = undefined;
  };
}

// The shell supplies a bridge, never a standalone preload. Forward methods
// with their receiver intact, including bridges implemented as class instances.
export function bindShellHost(sdk: ShellSdk) {
  const { bridge } = sdk;
  return bindHost({
    surface: 'web',
    platform: clientPlatform(window.navigator),
    available: id => sdk.available(id),
    info: () => bridge.info(),
    capabilities: () => bridge.capabilities(),
    invoke: (...args) => bridge.invoke(...args),
    subscribe: (...args) => bridge.subscribe(...args),
  });
}
