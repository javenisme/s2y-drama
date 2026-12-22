import { uploadBundle } from './import-bundle.ts';
import { API_ENV, desktopEnvironment } from '../../shared/api-environment.ts';
import { app, autoUpdater, BrowserWindow, Notification, dialog, ipcMain, Menu, nativeTheme, powerMonitor, session, shell, type BrowserWindowConstructorOptions, type MessageBoxOptions } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DesktopAppInfo, DesktopMenuAction, DesktopPlatform } from './preload.ts';
import { parseUiLocale, type UiLocale } from '../../shared/ui-preferences.ts';
import { isAllowedExternalUrl, isAllowedWebExternalUrl } from '../../shared/external-urls.ts';
import { updateReadiness, type UpdateChannel } from './updatePolicy.ts';
import { createDesktopUpdates, createShutdown } from './updates.ts';
import { createDesktopTracker } from './desktopTracking.ts';
import { createSessionHealth } from './sessionHealth.ts';
import { createUpdateTracking } from './updateTracking.ts';
import { guardCanvasLeave } from './canvasLeave.ts';
import { readPersistedDesktopPreferences, resolveDesktopStartupTheme } from './preferences.ts';
import { desktopRecovery } from './desktopRecovery.ts';
import { DesktopSidecarManager } from './sidecar.ts';

const __filename = fileURLToPath(import.meta.url);
const srcDir = path.dirname(__filename);

function normalizePlatform(raw: NodeJS.Platform = process.platform): DesktopPlatform {
  if (raw === 'darwin' || raw === 'win32') return raw;
  return 'linux';
}

const platform = normalizePlatform(process.platform);
const candidate = desktopEnvironment?.candidate;
declare const __OPENTV_UPDATE_CHANNEL__: UpdateChannel;
const updateChannel = typeof __OPENTV_UPDATE_CHANNEL__ === 'undefined' ? 'none' : __OPENTV_UPDATE_CHANNEL__;

// Pin the 0.1.0 profile before the singleton lock, session or updater can read it.
const profileName = updateChannel === 'test' || candidate ? 'OpenTV Test' : 'OpenTV';
const profile = path.join(app.getPath('appData'), profileName);
const crashDumps = path.join(profile, 'Crashpad');
const logs = platform === 'darwin'
  ? path.join(app.getPath('home'), 'Library', 'Logs', profileName)
  : path.join(profile, 'logs');
// Recursive creation also prepares the profile on first launch.
mkdirSync(crashDumps, { recursive: true });
mkdirSync(logs, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.setPath('crashDumps', crashDumps);
app.setPath('logs', logs);

// Electron 43 takes the macOS Keychain service and Linux password store name
// from app.name during PostCreateMainMessageLoop, before ready.
if (platform !== 'win32') app.setName('OpenTV');
if (platform === 'win32' && app.isPackaged) app.setAppUserModelId('io.opentv.desktop');

function resolveAppRoot(): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const packagedRoot = resourcesPath ? path.join(resourcesPath, 'app-server') : '';
  if (app.isPackaged && packagedRoot) {
    return packagedRoot;
  }
  return path.resolve(srcDir, '..', '..');
}

function resolveProjectsDir(): string {
  return process.env.OPENTV_PROJECTS_DIR?.trim() || path.join(os.homedir(), 'OpenTVProjects');
}

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
  process.exit(0);
}

const appRoot = resolveAppRoot();
const projectsDir = resolveProjectsDir();

interface DesktopOpenTarget {
  projectId?: string;
  canvasId?: string;
  view?: string;
}

function parseOpenTargetArgs(argv: readonly string[]): DesktopOpenTarget | null {
  let projectId: string | undefined;
  let canvasId: string | undefined;
  let view: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--open-project' && argv[i + 1]) {
      projectId = argv[++i];
    } else if (token?.startsWith('--open-project=')) {
      projectId = token.slice('--open-project='.length);
    } else if (token === '--open-canvas' && argv[i + 1]) {
      canvasId = argv[++i];
    } else if (token?.startsWith('--open-canvas=')) {
      canvasId = token.slice('--open-canvas='.length);
    } else if (token === '--open-view' && argv[i + 1]) {
      view = argv[++i];
    } else if (token?.startsWith('--open-view=')) {
      view = token.slice('--open-view='.length);
    }
  }
  if (!projectId && !view) return null;
  return {
    ...(projectId ? { projectId } : {}),
    ...(canvasId ? { canvasId } : {}),
    ...(view ? { view } : {}),
  };
}

function buildDesktopTargetUrl(baseUrl: string, target: DesktopOpenTarget): string {
  const origin = baseUrl.replace(/\/+$/, '');
  if (target.projectId) {
    const base = `${origin}/projects/${encodeURIComponent(target.projectId)}/canvas`;
    return target.canvasId ? `${base}/${encodeURIComponent(target.canvasId)}` : base;
  }
  const viewPaths: Record<string, string> = {
    home: '/',
    projects: '/projects',
    assets: '/assets',
    plugins: '/plugins',
    featured: '/featured',
    settings: '/settings/providers',
    canvas: '/',
  };
  return `${origin}${viewPaths[target.view ?? 'home'] ?? '/'}`;
}

let pendingOpenTarget: DesktopOpenTarget | null = parseOpenTargetArgs(process.argv.slice(1));

function navigateToOpenTarget(target: DesktopOpenTarget): void {
  if (!sidecarAppUrl || !mainWindow || mainWindow.isDestroyed()) {
    pendingOpenTarget = target;
    return;
  }
  const win = mainWindow;
  const targetUrl = buildDesktopTargetUrl(sidecarAppUrl, target);
  focusMainWindow(win);
  if (afterCanvasSave) {
    void afterCanvasSave('reload', () => {
      if (!win.isDestroyed()) void win.loadURL(targetUrl);
    });
  } else {
    void win.loadURL(targetUrl);
  }
}

const sidecar = new DesktopSidecarManager({
  resolveProxy: url => session.defaultSession.resolveProxy(url),
  appRoot,
  packaged: app.isPackaged,
  projectsDir,
  appVersion: app.getVersion(),
  isPackaged: app.isPackaged,
  onFocusStudio: (payload) => {
    if (shutdown.active) return;
    const target: DesktopOpenTarget | null =
      payload.projectId || payload.view
        ? {
            ...(payload.projectId ? { projectId: payload.projectId } : {}),
            ...(payload.canvasId ? { canvasId: payload.canvasId } : {}),
            ...(payload.view ? { view: payload.view } : {}),
          }
        : null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      focusMainWindow(mainWindow);
      // If SSE was paused/disconnected (e.g. hidden tab), navigate directly.
      if (target && payload.activeClients === 0) {
        navigateToOpenTarget(target);
      }
    } else if (app.isReady()) {
      if (target) {
        pendingOpenTarget = target;
      }
      void openMainWindow();
    }
  },
});

function readDesktopPreferences() {
  return readPersistedDesktopPreferences({ candidateHome: candidate?.home, apiEnv: API_ENV, appRoot, env: process.env });
}

// Match the renderer's first-run default before its preference sync is available.
const startupPreferences = readDesktopPreferences();
let nativeLocale: UiLocale = startupPreferences.locale ?? 'zh-CN';

function usesChinese(): boolean {
  return nativeLocale === 'system' ? app.getLocale().startsWith('zh') : nativeLocale === 'zh-CN';
}

let mainWindow: BrowserWindow | null = null;
let startupFailed = false;
let currentTheme: 'light' | 'dark' = 'dark';
let sidecarAppUrl: string | null = null;
let drainingBundles = false;
const pendingBundlePaths: string[] = [];

function isBundleFilePath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return lower.endsWith('.zip');
}

function findBundleArg(argv: string[]): string | null {
  for (const arg of argv) {
    if (typeof arg !== 'string' || arg.startsWith('-')) continue;
    if (isBundleFilePath(arg) && existsSync(arg)) {
      return arg;
    }
  }
  return null;
}

const initialBundleArg = findBundleArg(process.argv.slice(1));
if (initialBundleArg) {
  pendingBundlePaths.push(initialBundleArg);
}

async function drainPendingBundleImports(): Promise<void> {
  if (drainingBundles || !sidecarAppUrl || !mainWindow || mainWindow.isDestroyed() || pendingBundlePaths.length === 0) {
    return;
  }
  drainingBundles = true;
  try {
    while (pendingBundlePaths.length > 0 && sidecarAppUrl && mainWindow && !mainWindow.isDestroyed()) {
      const filePath = pendingBundlePaths.shift()!;
      try {
        const payload = await uploadBundle(sidecarAppUrl, filePath) as {
          project?: { id?: string; activeCanvasId?: string };
          canvas?: { id?: string };
        };
        const projectId = payload.project?.id;
        if (projectId && mainWindow && !mainWindow.isDestroyed()) {
          const canvasId = payload.canvas?.id || payload.project?.activeCanvasId;
          const targetUrl = canvasId
            ? `${sidecarAppUrl}/projects/${encodeURIComponent(projectId)}/canvas/${encodeURIComponent(canvasId)}`
            : `${sidecarAppUrl}/projects/${encodeURIComponent(projectId)}/canvas`;
          const win = mainWindow;
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
          if (afterCanvasSave) {
            void afterCanvasSave('reload', () => {
              if (!win.isDestroyed()) void win.loadURL(targetUrl);
            });
          } else {
            void win.loadURL(targetUrl);
          }
        }
      } catch (err) {
        const zh = usesChinese();
        dialog.showErrorBox(
          'OpenDesign TV',
          zh
            ? `导入项目包失败：${err instanceof Error ? err.message : String(err)}`
            : `Failed to import bundle: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  } finally {
    drainingBundles = false;
  }
}
// Installation errors can arrive after the sidecar has exited.
const tracker = app.isPackaged ? createDesktopTracker(appRoot, app.getVersion(), candidate?.home) : undefined;
const health = tracker && createSessionHealth(tracker, profile, app.getVersion(), candidate || updateChannel !== 'stable' ? 'candidate' : 'stable');
app.on('quit', () => health?.end());
const updateTracking = tracker && !candidate && updateChannel === 'stable'
  ? createUpdateTracking(appRoot, profile, app.getVersion(), tracker)
  : undefined;
const recovery = desktopRecovery({
  app, Window: BrowserWindow, dialogs: dialog, manager: sidecar,
  chinese: usesChinese, shuttingDown: () => startupFailed || shutdown.active,
  rendererGone: reason => { health?.rendererGone(reason); },
  publish: url => { sidecarAppUrl = url; },
  ready: () => { void drainPendingBundleImports(); },
});
const shutdown = createShutdown(
  () => {
    // Shutdown has been approved. Stopping the sidecar can reject startup
    // before Electron emits quit, while the final telemetry flush is pending.
    health?.cancelLaunch();
    return recovery.stop();
  },
  () => app.quit(),
  reason => {
    const zh = usesChinese();
    const detail = reason === 'withdrawn'
      ? (zh ? '此更新已撤回或已更换。请重新检查更新。' : 'This update was withdrawn or replaced. Check for updates again.')
      : reason === 'offline'
        ? (zh ? '无法联网确认更新。请连接网络后重试。' : 'Could not verify the update online. Reconnect and try again.')
        : reason === 'failed'
          ? (zh ? '无法验证安装包。请重新检查更新或手动下载。' : 'Could not verify the installer. Check again or download it manually.')
          : (zh ? '更新安装失败。OpenDesign TV 将退出，请重新打开应用后重试。'
            : 'Update installation failed. OpenDesign TV will quit. Reopen the app to try again.');
    dialog.showErrorBox('OpenDesign TV', detail);
  },
  updateTracking && { ...updateTracking, staged: () => updates?.staged },
  async mode => updates ? updates.prepareInstall(mode) : { status: 'withdrawn' },
);

let afterCanvasSave: ReturnType<typeof guardCanvasLeave>;

async function confirmDiscard(win: BrowserWindow) {
  const zh = usesChinese();
  const result = await dialog.showMessageBox(win, {
    title: 'OpenDesign TV',
    type: 'info',
    message: zh ? '无法确认画布是否已保存' : 'Could not verify canvas saves',
    detail: zh ? '离开可能会丢失未保存的更改。' : 'Leaving may discard unsaved edits.',
    buttons: zh ? ['留下', '放弃并离开'] : ['Stay', 'Discard and leave'],
    defaultId: 0,
    cancelId: 0,
  });
  return result.response === 1;
}

function resolveDesktopIconPath(): string | undefined {
  const candidates = [
    path.resolve(srcDir, '..', 'build', 'icon.png'),
    path.resolve(appRoot, 'web', 'dist', 'icon-512.png'),
  ];
  return candidates.find((p) => existsSync(p));
}

function buildWindowOptions(preloadPath: string): BrowserWindowConstructorOptions {
  const backgroundColor = currentTheme === 'light' ? '#f7f7f8' : '#080808';
  const iconPath = resolveDesktopIconPath();
  const base: BrowserWindowConstructorOptions = {
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'OpenDesign TV',
    ...(iconPath ? { icon: iconPath } : {}),
    backgroundColor,
    webPreferences: {
      backgroundThrottling: true,
      preload: preloadPath,
      ...(candidate ? { partition: 'persist:opentv-candidate-' + API_ENV } : {}),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  };

  if (platform === 'darwin') {
    return {
      ...base,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 14 },
    };
  }

  if (platform === 'win32') {
    return {
      ...base,
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: backgroundColor,
        symbolColor: currentTheme === 'light' ? '#111111' : '#f5f5f5',
        height: 40,
      },
    };
  }

  return base;
}

function dispatchMenuAction(action: DesktopMenuAction): void {
  if (action === 'reload-app' && mainWindow && !mainWindow.isDestroyed()) {
    recovery.reload();
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    mainWindow.webContents.send('opentv:menu-action', action);
  }
}

let updates: ReturnType<typeof createDesktopUpdates>;

function sendUpdateStatus() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('opentv:update-checking', updates.manual);
  }
}

function checkForUpdates() {
  if (shutdown.active) return;
  if (updates.manual) return updates.check('manual');
  const check = updates.check('manual');
  sendUpdateStatus();
  return check.finally(sendUpdateStatus);
}

function registerIpc(): void {
  function handle<Args extends unknown[]>(channel: string, run: (win: BrowserWindow, ...args: Args) => unknown) {
    ipcMain.handle(channel, (event, ...args: Args) => {
      const win = mainWindow;
      const frame = event.senderFrame;
      if (!win || win.isDestroyed() || !sidecarAppUrl || event.sender !== win.webContents ||
          !frame || frame !== win.webContents.mainFrame) return;
      const page = URL.parse(frame.url);
      if (!page || !['http:', 'https:'].includes(page.protocol) || page.origin !== new URL(sidecarAppUrl).origin) return;
      return run(win, ...args);
    });
  }

  handle('opentv:check-for-updates', () => checkForUpdates());

  if (candidate) {
    handle('opentv:switch-api-environment', async (win, next: unknown) => {
      if ((next !== 'prod' && next !== 'test') || next === API_ENV || shutdown.active) return;
      const zh = usesChinese();
      const { response } = await dialog.showMessageBox(win, {
        title: 'OpenDesign TV',
        type: 'info',
        message: zh ? `切换到 ${next.toUpperCase()} 环境并重启？` : `Restart in ${next.toUpperCase()}?`,
        detail: (next === 'prod' ? (zh ? '生产环境会真实扣款。' : 'Production charges are real. ') : '') +
          (zh ? '运行中的任务会中断，重启后需要重新登录。' : 'Running tasks will stop. Sign in again after restart.'),
        buttons: zh ? ['取消', '切换并重启'] : ['Cancel', 'Switch and restart'],
        defaultId: 0, cancelId: 0,
      });
      if (response !== 1 || win !== mainWindow || shutdown.active) return;
      await afterCanvasSave('quit', () => {
        candidate.saveSelection(next);
        app.relaunch();
        win.hide();
        void shutdown.quit();
      });
    });
  }

  handle('opentv:select-folder', async parent => {
    const zh = usesChinese();
    const options = {
      title: zh ? '连接本地 OpenDesign TV 文件夹' : 'Connect Local OpenDesign TV Folder',
      buttonLabel: zh ? '选择文件夹' : 'Select Folder',
      defaultPath: projectsDir,
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
    };
    const result = await dialog.showOpenDialog(parent, options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });

  handle('opentv:get-app-info', (): DesktopAppInfo => ({
    isDesktop: true,
    platform,
    arch: process.arch,
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron ?? '',
    chromeVersion: process.versions.chrome ?? '',
    nodeVersion: process.versions.node ?? '',
    isPackaged: app.isPackaged,
    projectsDir,
  }));

  handle('opentv:set-locale', (_win, value: unknown) => {
    const next = parseUiLocale(value);
    if (!next || next !== value) return;
    nativeLocale = next;
    // Electron's system locale may already have changed since the last menu was built.
    if (usesChinese() !== menuUsesChinese) installMenu();
  });

  handle(
    'opentv:set-theme',
    (_win, theme: 'light' | 'dark', themeSource?: 'light' | 'dark' | 'system') => {
      if (themeSource === 'system') {
        // Restore OS theme tracking before reading shouldUseDarkColors so window chrome matches OS immediately.
        nativeTheme.themeSource = 'system';
        currentTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
      } else {
        currentTheme = theme === 'light' ? 'light' : 'dark';
        nativeTheme.themeSource = currentTheme;
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        const bg = currentTheme === 'light' ? '#f7f7f8' : '#080808';
        try {
          mainWindow.setBackgroundColor(bg);
        } catch {
          // Ignore on unsupported Electron platforms.
        }
        if (platform === 'win32') {
          try {
            mainWindow.setTitleBarOverlay({
              color: bg,
              symbolColor: currentTheme === 'light' ? '#111111' : '#f5f5f5',
              height: 40,
            });
          } catch {
            // Ignore on unsupported Electron platforms.
          }
        }
      }
    },
  );

  handle('opentv:open-external', async (_win, url: string) => {
    if (!isAllowedExternalUrl(url)) {
      return { ok: false, error: 'Unsupported external URL protocol' };
    }
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  handle('opentv:window-minimize', win => win.minimize());
  handle('opentv:window-toggle-maximize', win => {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  handle('opentv:window-close', win => win.close());
}

// Preserve the passive restart command across locale changes, including with no open window.
let menuUpdateVersion: string | undefined;
let menuUsesChinese: boolean;
function installMenu(): void {
  const readyVersion = menuUpdateVersion;
  const zh = usesChinese();
  const checkItem = {
    label: zh ? '检查更新…' : 'Check for Updates…',
    enabled: app.isPackaged && updateChannel !== 'none',
    click: () => { void checkForUpdates()?.catch(() => {}); },
  };
  const template: Array<Record<string, unknown>> = [
    ...(platform === 'darwin'
      ? [{
          label: 'OpenDesign TV',
          submenu: [
            { role: 'about', label: zh ? '关于 OpenDesign TV' : 'About OpenDesign TV' },
            checkItem,
            ...(readyVersion ? [{
              label: zh ? `重启以安装 ${readyVersion}` : `Restart to Install ${readyVersion}`,
              click: () => {
                const staged = updates.staged;
                if (staged?.target === readyVersion) void restartAndInstall(staged.updater, readyVersion);
              },
            }] : []),
            { type: 'separator' },
            { label: zh ? '设置…' : 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => dispatchMenuAction('open-settings') },
            { type: 'separator' },
            { role: 'hide', label: zh ? '隐藏 OpenDesign TV' : 'Hide OpenDesign TV' },
            { role: 'hideOthers', label: zh ? '隐藏其他应用' : 'Hide Others' },
            { role: 'unhide', label: zh ? '全部显示' : 'Show All' },
            { type: 'separator' },
            { role: 'quit', label: zh ? '退出 OpenDesign TV' : 'Quit OpenDesign TV' },
          ],
        }]
      : []),
    {
      label: zh ? '文件' : 'File',
      submenu: [
        // On Windows/Linux the renderer checks focus and dialogs before handling these shortcuts.
        {
          label: zh ? '新建项目' : 'New Project',
          accelerator: 'CmdOrCtrl+N',
          registerAccelerator: platform === 'darwin',
          click: () => dispatchMenuAction('new-project'),
        },
        {
          label: zh ? '连接本地文件夹…' : 'Connect Local Folder…',
          accelerator: 'CmdOrCtrl+O',
          registerAccelerator: platform === 'darwin',
          click: () => dispatchMenuAction('link-folder'),
        },
        { type: 'separator' },
        ...(platform === 'darwin'
          ? [{ role: 'close', label: zh ? '关闭窗口' : 'Close Window' }]
          : [{ role: 'quit', label: zh ? '退出' : 'Quit' }]),
      ],
    },
    {
      label: zh ? '编辑' : 'Edit',
      submenu: [
        { role: 'undo', label: zh ? '撤销' : 'Undo' },
        { role: 'redo', label: zh ? '重做' : 'Redo' },
        { type: 'separator' },
        { role: 'cut', label: zh ? '剪切' : 'Cut' },
        { role: 'copy', label: zh ? '复制' : 'Copy' },
        { role: 'paste', label: zh ? '粘贴' : 'Paste' },
        { role: 'selectAll', label: zh ? '全选' : 'Select All' },
      ],
    },
    {
      label: zh ? '显示' : 'View',
      submenu: [
        { label: zh ? '重新加载' : 'Reload', accelerator: 'CmdOrCtrl+R', click: () => dispatchMenuAction('reload-app') },
        { role: 'toggleDevTools', label: zh ? '切换开发者工具' : 'Toggle Developer Tools' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: zh ? '切换全屏' : 'Toggle Full Screen' },
      ],
    },
    ...(platform === 'darwin' ? [{
      role: 'windowMenu',
      label: zh ? '窗口' : 'Window',
      submenu: [
        { role: 'minimize', label: zh ? '最小化' : 'Minimize' },
        { role: 'zoom', label: zh ? '缩放' : 'Zoom' },
        { type: 'separator' },
        { role: 'front', label: zh ? '前置全部窗口' : 'Bring All to Front' },
      ],
    }] : []),
    // Windows uses a hidden title bar with an overlay. Settings exposes About & Updates.
    ...(platform === 'linux' ? [{ label: zh ? '帮助' : 'Help', submenu: [checkItem] }] : []),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  menuUsesChinese = zh;
}

async function openMainWindow(preferences = readDesktopPreferences(), initial = false): Promise<void> {
  const preloadPath = path.join(srcDir, 'preload.cjs');

  const savedTheme = preferences.theme;
  if (savedTheme === 'system' || savedTheme === undefined) {
    // Set themeSource to 'system' before sampling shouldUseDarkColors so reopened windows reflect live OS theme.
    nativeTheme.themeSource = 'system';
  }
  const startupTheme = resolveDesktopStartupTheme(
    savedTheme,
    Boolean(nativeTheme.shouldUseDarkColors),
  );
  currentTheme = startupTheme.resolved;
  nativeTheme.themeSource = startupTheme.themeSource;

  const win = new BrowserWindow(buildWindowOptions(preloadPath));
  mainWindow = win;
  win.webContents.on('did-finish-load', sendUpdateStatus);
  void win.webContents.setVisualZoomLevelLimits(1, 1);

  let closing = false;
  win.on('session-end', () => health?.end());
  win.once('ready-to-show', () => {
    if (closing || startupFailed || shutdown.active) return;
    win.show();
    health?.windowRevealed();
    if (platform === 'darwin' && typeof win.setWindowButtonPosition === 'function') {
      try {
        win.setWindowButtonPosition({ x: 16, y: 14 });
      } catch {
        // Ignore on unsupported Electron states.
      }
    }
  });

  // On macOS closing a window can abort navigation before 'closed' without
  // quitting the app. A cancelled save prompt must leave startup untouched.
  afterCanvasSave = guardCanvasLeave(win, () => startupFailed || shutdown.active, () => confirmDiscard(win), {
    canFlush: recovery.canFlush,
    onCloseApproved() {
      closing = true;
      health?.cancelLaunch();
    },
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      health?.cancelLaunch();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedWebExternalUrl(url)) {
      void shell.openExternal(url).catch(() => undefined);
    }
    return { action: 'deny' };
  });

  await recovery.open(win, afterCanvasSave, {
    closing: () => closing,
    initialUrl(origin) {
      const target = pendingOpenTarget;
      pendingOpenTarget = null;
      return target ? buildDesktopTargetUrl(origin, target) : origin;
    },
    launch: initial ? {
      sidecarReady: () => health?.sidecarReady(),
      loaded: () => health?.loaded(),
      failed: failStartup,
    } : undefined,
  });
}

app.on('open-file', (event, filePath) => {
  if (!isBundleFilePath(filePath) || !existsSync(filePath)) return;
  event.preventDefault();
  pendingBundlePaths.push(filePath);
  if (app.isReady()) {
    if (!mainWindow) void openMainWindow();
    else void drainPendingBundleImports();
  }
});

function focusMainWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  const wasMinimized = win.isMinimized();
  const applyFocus = () => {
    if (win.isDestroyed()) return;
    if (platform === 'darwin') {
      app.focus?.({ steal: true });
    }
    if (!win.isVisible()) win.show();
    if (typeof win.moveTop === 'function') win.moveTop();
    win.focus();
    win.webContents.focus?.();
  };
  if (wasMinimized) {
    win.once('restore', () => {
      applyFocus();
    });
    win.restore();
    applyFocus();
    if (platform === 'darwin') {
      // macOS deminiaturize animation can settle after restore() returns and drop key window focus.
      setTimeout(() => applyFocus(), 150);
    }
    return;
  }
  applyFocus();
}

app.on('second-instance', (_event, argv) => {
  const openTarget = parseOpenTargetArgs(argv);
  if (mainWindow && !mainWindow.isDestroyed()) {
    focusMainWindow(mainWindow);
    if (openTarget) {
      navigateToOpenTarget(openTarget);
    }
  } else {
    if (openTarget) {
      pendingOpenTarget = openTarget;
    }
    if (app.isReady() && !shutdown.active) {
      void openMainWindow();
    }
  }
  const bundleArg = findBundleArg(argv);
  if (bundleArg) {
    pendingBundlePaths.push(bundleArg);
    void drainPendingBundleImports();
  }
});

app.on('window-all-closed', () => {
  if (platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (shutdown.active) return;
  if (!mainWindow && app.isReady()) {
    void openMainWindow();
  } else if (mainWindow && !mainWindow.isDestroyed()) {
    focusMainWindow(mainWindow);
  }
});

app.on('before-quit', event => {
  if (startupFailed || !mainWindow || mainWindow.isDestroyed() || shutdown.active) return shutdown.beforeQuit(event);
  event.preventDefault();
  const win = mainWindow;
  void afterCanvasSave('quit', async () => {
    if (updates?.mandatory && await updateReadiness(sidecar.origin) === 'busy') {
      const zh = usesChinese();
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning', message: zh ? '仍有任务在运行，确定中断并退出？' : 'Stop running tasks and quit?',
        buttons: zh ? ['继续等待', '中断并退出'] : ['Keep waiting', 'Stop and quit'],
        defaultId: 0, cancelId: 0,
      });
      if (response !== 1) return false as const;
    }
    win.hide();
    shutdown.beforeQuit(event);
  });
});

const restartAndInstall: typeof shutdown.restartAndInstall = async (updater, version) => {
  if (updates.staged?.target !== version) return;
  if (await updateReadiness(sidecar.origin) !== 'idle') {
    if (!updates.mandatory) dialog.showErrorBox('OpenDesign TV', usesChinese()
      ? '仍有任务在运行或无法确认任务状态。请在任务完成后重试更新。'
      : 'Wait for generation to finish and the local service to respond, then retry the update.');
    return;
  }
  const win = mainWindow;
  if (!win || win.isDestroyed()) return shutdown.restartAndInstall(updater, version);
  await afterCanvasSave('quit', async () => {
    // Never hide the window or stop the service until the final check succeeds.
    win.setEnabled(false);
    try {
      await shutdown.restartAndInstall(updater, version);
      if (!shutdown.active) return false as const;
    } finally {
      if (!shutdown.active && !win.isDestroyed()) win.setEnabled(true);
    }
  });
};

function createUpdates() {
  let waitingForJobs: string | undefined;
  // The macOS application menu remains available after closing the last window.
  function show(options: MessageBoxOptions) {
    options.title = 'OpenDesign TV';
    return mainWindow && !mainWindow.isDestroyed()
      ? dialog.showMessageBox(mainWindow, options)
      : dialog.showMessageBox(options);
  }

  return createDesktopUpdates({
    report: updateTracking?.report,
    packaged: app.isPackaged,
    channel: updateChannel,
    currentVersion: app.getVersion(),
    invalidated() {
      if (menuUpdateVersion) {
        menuUpdateVersion = undefined;
        installMenu();
      }
    },
    async required(version, ready, url) {
      const zh = usesChinese();
      const state = await updateReadiness(sidecar.origin);
      if (shutdown.active) return;
      const message = zh ? '请更新到 OpenDesign TV ' + version : 'Update to OpenDesign TV ' + version;
      if (state === 'busy') {
        // Leave the canvas usable so the user can inspect or cancel stuck work.
        if (waitingForJobs !== version && Notification.isSupported()) {
          waitingForJobs = version;
          const notice = new Notification({
            title: message, silent: true,
            body: zh ? '正在等待任务完成。你可以在画布中查看或取消任务。'
              : 'Waiting for work to finish. You can review or cancel tasks on the canvas.',
          });
          notice.show();
        }
        return 'wait';
      }
      waitingForJobs = undefined;
      const install = state === 'idle' && ready;
      const { response } = await show({
        type: 'warning', message,
        detail: state === 'unavailable'
          ? (zh ? '本地服务暂时无法响应，已暂停重启。你可以重试或退出。'
            : 'The local service is unavailable. Restart is paused. You can retry or quit.')
          : install
            ? (zh ? '当前版本已停止支持。应用会先保存画布，再重启安装更新。' : 'This version is no longer supported. Your canvas will be saved before restarting.')
            : (zh ? '当前版本已停止支持。请重试更新或手动下载安装。' : 'This version is no longer supported. Retry the update or download the installer manually.'),
        buttons: [
          install ? (zh ? '保存并重启' : 'Save and restart') : (zh ? '重新检查' : 'Check again'),
          zh ? '手动下载' : 'Download manually',
          zh ? '退出…' : 'Quit…',
        ],
        defaultId: 0, cancelId: 2,
      });
      if (shutdown.active) return;
      if (response === 0) return install ? 'restart' : 'retry';
      if (response === 1) {
        await shell.openExternal(url).catch(() => dialog.showErrorBox('OpenDesign TV', url));
      } else {
        // Escape also reaches this path. Never exit or launch a browser implicitly.
        const confirm = await show({
          type: 'question', message: zh ? '退出 OpenDesign TV？' : 'Quit OpenDesign TV?',
          buttons: zh ? ['取消', '退出'] : ['Cancel', 'Quit'], defaultId: 0, cancelId: 0,
        });
        if (confirm.response === 1) app.quit();
      }
      return 'wait';
    },
    async notify(notice) {
      if (shutdown.active) return;
      const zh = usesChinese();
      const details = {
        current: zh ? `当前版本 ${app.getVersion()}` : `Current version: ${app.getVersion()}`,
        development: zh ? '开发版不支持检查更新。' : 'Development builds cannot check for updates.',
        unsupported: zh ? '此安装方式不支持检查更新。' : 'This installation does not support update checks.',
        failed: zh ? '无法获取版本信息。请检查网络连接后重试。' : 'Could not retrieve version information. Check your connection and try again.',
        download: zh ? '无法下载更新。请稍后重试。' : 'Could not download the update. Try again later.',
        open: zh ? '无法在浏览器中开始下载。请稍后重试。' : 'Could not start the download in your browser. Try again later.',
      };
      await show({
        type: 'info',
        message: notice === 'current'
          ? (zh ? 'OpenDesign TV 已是最新版本' : 'OpenDesign TV is up to date')
          : (zh ? 'OpenDesign TV 检查更新失败' : 'OpenDesign TV could not check for updates'),
        detail: details[notice],
        buttons: [zh ? '好' : 'OK'],
        defaultId: 0,
        cancelId: 0,
      });
    },
    userData: app.getPath('userData'),
    openExternal: url => shell.openExternal(url),
    async promptRelease(version, shown) {
      if (shutdown.active || (!updates.manual && (!mainWindow || mainWindow.isDestroyed()))) return;
      const zh = usesChinese();
      const dialog = show({
        type: 'info',
        message: zh ? `发现新版本 OpenDesign TV ${version}` : `OpenDesign TV ${version} is available`,
        detail: zh ? '可通过浏览器下载安装包，手动更新。' : 'Download the installer in your browser to update manually.',
        buttons: zh ? ['下载新版本', '稍后', '不再提示这个版本'] : ['Download update', 'Later', 'Skip this version'],
        defaultId: 1,
        cancelId: 1,
      });
      shown();
      const { response } = await dialog;
      if (response === 0) return 'open';
      return response === 2 ? 'skip' : 'later';
    },
    nativeMacUpdater: autoUpdater,
    showReady(version, restart, shown, failed) {
      if (shutdown.active) return;
      // On macOS isSupported() can be true even when the user hasn't granted
      // permission. Keep a passive command available even with no window open.
      if (platform === 'darwin') {
        menuUpdateVersion = version;
        installMenu();
      }
      if (!Notification.isSupported()) return;
      const zh = usesChinese();
      const notification = new Notification({
        title: zh ? `OpenDesign TV ${version} 已准备好` : `OpenDesign TV ${version} is ready`,
        body: zh ? '退出时将自动更新。点击此通知立即重启。' : 'Updates automatically when you quit. Click to restart now.',
        silent: true,
        ...(platform === 'darwin' ? { actions: [{ type: 'button' as const, text: zh ? '立即重启' : 'Restart now' }] } : {}),
      });
      if (platform === 'win32') {
        // Electron 43's default toast has no launch arguments. A click in
        // Action Center can arrive via COM after the live banner times out.
        const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        notification.toastXml = `<toast launch="type=click&amp;tag=${notification.id}">` +
          `<visual><binding template="ToastGeneric"><text>${xml(notification.title)}</text>` +
          `<text>${xml(notification.body)}</text></binding></visual><audio silent="true"/></toast>`;
        // Keep this notification alive and ignore other or stale activations.
        // The live click and COM callback share the same one-shot restart.
        Notification.handleActivation(details => {
          if (details.type === 'click' && details.arguments === `type=click&tag=${notification.id}` &&
              !shutdown.active && updates.staged?.target === version) restart();
        });
      }
      notification.once('show', shown);
      notification.once('failed', failed);
      notification.once('click', restart);
      notification.once('action', restart);
      notification.show();
    },
    async confirmRestart(version, shown) {
      if (shutdown.active) return;
      const zh = usesChinese();
      const dialog = show({
        type: 'info',
        message: zh ? `OpenDesign TV ${version} 已下载，是否重启安装？` : `Restart to install OpenDesign TV ${version}?`,
        detail: zh ? '选择稍后，退出应用时将自动更新。' : 'Choose Later to update automatically when you quit.',
        buttons: zh ? ['立即重启', '稍后'] : ['Restart now', 'Later'],
        defaultId: 1,
        cancelId: 1,
      });
      shown();
      const result = await dialog;
      if (!shutdown.active) return result.response === 0;
    },
    restartAndInstall,
  });
}

void app.whenReady().then(async () => {
  health?.electronReady();
  if (platform !== 'win32') powerMonitor.on('shutdown', () => health?.end());
  app.setName('OpenDesign TV');
  updates = createUpdates();
  registerIpc();
  installMenu();
  await openMainWindow(startupPreferences, true);
  if (startupFailed || shutdown.active) return;
  app.on('browser-window-focus', () => sidecar.refreshProjects());
  powerMonitor.on('resume', () => sidecar.refreshProjects());
  const stopUpdates = updates.start(powerMonitor);
  app.on('will-quit', stopUpdates);
}).catch(failStartup);

// A renderer crash can also reject loadURL, or arrive after it resolves but
// before the first paint. Report and shut down once for either ordering.
async function failStartup(error: unknown) {
  if (startupFailed || shutdown.active) return;
  startupFailed = true;
  await health?.failed(error);
  dialog.showErrorBox('OpenDesign TV', usesChinese()
    ? `无法启动 OpenDesign TV：${String(error)}`
    : `Unable to start OpenDesign TV: ${String(error)}`);
  // The failed window cannot service a canvas save request.
  await shutdown.quit();
}
