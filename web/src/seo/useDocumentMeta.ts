import { pricingLabels } from '../i18n/pricing';
import { PortalContainer } from '../productRoot';
import { use, useEffect } from 'react';
import { resolveThemeMode } from 'open-design-ui/dark-mode';
import { getHost, nativeLocale, nativeTheme } from '../host';
import { useAppStore } from '../store/useAppStore';

function upsertMeta(attrName: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector(`meta[${attrName}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/**
 * Keeps page `<title>`, `lang`, `theme-color`, TDK meta, Open Graph, and Twitter tags
 * synchronized with active route, workspace view, project name, locale, and theme.
 */
export function useDocumentMeta(): void {
  const productRoot = use(PortalContainer);
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const theme = useAppStore((s) => s.theme);
  const route = useAppStore((s) => s.route);
  const homeTab = useAppStore((s) => s.homeTab);
  const viewMode = useAppStore((s) => s.viewMode);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const projects = useAppStore((s) => s.projects);

  const preference = useAppStore((s) => s.languagePreference);
  useEffect(() => {
    if (productRoot) return;
    const host = getHost();
    if (host.available(nativeLocale)) {
      // System can resolve to a new language without changing the saved preference.
      void host.invoke(nativeLocale, 'setLocale', { locale });
    }
  }, [productRoot, locale]);

  useEffect(() => {
    if (productRoot || preference !== 'system') return;
    const sync = () => setLocale('system', { persist: false });
    window.addEventListener('languagechange', sync);
    return () => window.removeEventListener('languagechange', sync);
  }, [productRoot, preference, setLocale]);

  useEffect(() => {
    if (productRoot) return;
    const isZh = locale === 'zh-CN';
    const activeProject = activeProjectId ? projects.find((p) => p.id === activeProjectId) : undefined;

    let title: string;
    let description: string;

    if (route === 'workspace' && activeProject) {
      if (viewMode === 'storyboard') {
        title = isZh
          ? `${activeProject.name} · 分镜故事板与多轨成片 — Dispike Drama`
          : `${activeProject.name} · Storyboard & Multi-Track Timeline — Dispike Drama`;
        description = isZh
          ? `正在 Dispike Drama 分镜故事板编辑《${activeProject.name}》：锁定角色画风一致性、调整多轨配音与字幕，一键合成成品 MP4。`
          : `Editing ${activeProject.name} in Dispike Drama Storyboard: character consistency lock, multi-track TTS/BGM timeline, and FFmpeg SRT export.`;
      } else {
        title = isZh
          ? `${activeProject.name} · 无限画布工作台 — Dispike Drama`
          : `${activeProject.name} · Infinite Canvas — Dispike Drama`;
        description = isZh
          ? `正在 Dispike Drama 无限画布编排《${activeProject.name}》：结合 GPT 6.3 Astra / Codex / Antigravity 与 1/10 成本多模态模型制作短剧与漫剧。`
          : `Orchestrating ${activeProject.name} on Dispike Drama Infinite Canvas with reasoning agents and 1/10-cost multimodal video models.`;
      }
    } else if (route === 'settings') {
      title = isZh ? '设置中心 · Dispike Drama 无限画布视频工作站' : 'Settings · Dispike Drama AI Video Studio';
      description = isZh
        ? '在 Dispike Drama 设置中心配置 OpenDesign 云端账号、AtlasCloud / Fal / WaveSpeed 等多模态供应商、本地 Codex / Antigravity / Claude Code Agent 与 MCP 连接。'
        : 'Configure OpenDesign Cloud sign-in, BYOK multimodal providers (AtlasCloud, Fal, WaveSpeed), local Agents (Codex, Antigravity, Claude Code), and MCP tools in Dispike Drama.';
    } else {
      const tabTitlesZh: Record<string, string> = {
        home: 'Dispike Drama — 开源 AI 短剧、漫剧与无限画布视频工作站 | Open-Source Alternative to Higgsfield & LibTV',
        projects: '全部本地项目 · Dispike Drama 无限画布视频工作站',
        assets: '生成历史与素材库 · Dispike Drama 无限画布视频工作站',
        mcp: 'Headless MCP 工具与外部 Agent 接入 · Dispike Drama',
        plugins: '插件扩展与内置创作技能 · Dispike Drama',
        usage: '积分、消耗与 1/10 成本对比统计 · Dispike Drama',
        academy: '短剧与漫剧实战学院 · Dispike Drama',
        featured: '全部模板 · Dispike Drama',
        challenge: '创作者挑战赛与榜单 · Dispike Drama',
        skills: '技能广场 · Dispike Drama',
      };
      const tabTitlesEn: Record<string, string> = {
        home: 'Dispike Drama — Open-Source Alternative to Higgsfield & LibTV · Code-to-Everything AI Video Studio',
        projects: 'All Local Projects · Dispike Drama AI Video Studio',
        assets: 'Assets & Generation History · Dispike Drama AI Video Studio',
        mcp: 'Headless MCP Tools & Local Agent Hub · Dispike Drama',
        plugins: 'Plugins, Importers & Built-In Director Skills · Dispike Drama',
        usage: 'Usage, Cost & 1/10-Cost Savings Analytics · Dispike Drama',
        academy: 'Short Drama & Motion Comic Academy · Dispike Drama',
        featured: 'All templates · Dispike Drama',
        challenge: 'Creator Arena & Challenges · Dispike Drama',
        skills: 'Skills · Dispike Drama',
      };
      const titles = isZh ? tabTitlesZh : tabTitlesEn;
      title = homeTab === 'pricing' ? `${pricingLabels[locale]} · Dispike Drama` : titles[homeTab] ?? titles.home;
      description = isZh
        ? 'Dispike Drama（opendesign.tv）是 Higgsfield 与 LibTV 的开源替代方案与无限画布 AI 视频工作站。结合 GPT 6.3 Astra、Codex、Antigravity 与 MiniMax H3、HappyWan、MAGI-2 等 1/10 成本多模态模型，一站式打造 AI 短剧与漫剧。'
        : 'Dispike Drama (opendesign.tv) is an open-source alternative to Higgsfield & LibTV — an infinite-canvas AI video studio pairing GPT 6.3 Astra, Codex & Antigravity with 1/10-cost video models (MiniMax H3, HappyWan, MAGI-2) for short dramas & motion comics.';
    }

    const keywords = isZh
      ? 'Dispike Drama, Dispike Drama, opendesign.tv, AI视频创作, AI短剧, AI漫剧, 无限画布, Higgsfield替代, LibTV替代, Higgsfield alternative, LibTV alternative, OpenDesign, GPT 6.3 Astra, MiniMax H3, HappyWan, MAGI-2, Nano Banana 3, MCP, Codex, Antigravity, Claude Code'
      : 'Dispike Drama, Dispike Drama, opendesign.tv, AI video studio, AI short drama, motion comic, infinite canvas, open-source Higgsfield alternative, open-source LibTV alternative, OpenDesign, GPT 6.3 Astra, MiniMax H3, HappyWan, MAGI-2, Nano Banana 3, MCP, Codex, Antigravity';

    const origin =
      typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin) && !window.location.hostname.startsWith('127.') && window.location.hostname !== 'localhost'
        ? window.location.origin
        : 'https://drama.dispike.com';
    const ogImageUrl = `${origin}/${isZh ? 'og-image.png' : 'og-image-en.png'}`;

    document.title = title;
    document.documentElement.setAttribute('lang', locale === 'en-US' ? 'en' : locale);

    const syncThemeColor = (notifyNative = false) => {
      const resolvedTheme = resolveThemeMode(theme);
      document.documentElement.setAttribute('data-theme', resolvedTheme);
      document.documentElement.style.colorScheme = resolvedTheme;
      const themeColorMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
      if (themeColorMeta) {
        const nextColor = resolvedTheme === 'light'
          ? themeColorMeta.getAttribute('data-light') || '#f7f8fa'
          : themeColorMeta.getAttribute('data-dark') || '#0d0d10';
        themeColorMeta.setAttribute('content', nextColor);
      }
      if (notifyNative) {
        const host = getHost();
        if (host.available(nativeTheme)) {
          void host.invoke(nativeTheme, 'setTheme', { theme: resolvedTheme, source: theme });
        }
      }
    };
    syncThemeColor();

    let mq: MediaQueryList | null = null;
    const onSystemThemeChange = () => syncThemeColor(true);
    if (theme === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', onSystemThemeChange);
    }

    upsertMeta('name', 'description', description);
    upsertMeta('name', 'keywords', keywords);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:locale', locale.replace('-', '_'));
    upsertMeta('property', 'og:image', ogImageUrl);
    upsertMeta('property', 'og:image:secure_url', ogImageUrl);
    upsertMeta(
      'property',
      'og:image:alt',
      isZh
        ? 'Dispike Drama 无限画布 AI 短剧与漫剧工作站：多节点工作流与 1/10 成本模型展示'
        : 'Dispike Drama infinite-canvas AI short drama and motion comic production studio',
    );
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', ogImageUrl);
    upsertMeta(
      'name',
      'twitter:image:alt',
      isZh
        ? 'Dispike Drama 无限画布 AI 短剧与漫剧工作站：多节点工作流与 1/10 成本模型展示'
        : 'Dispike Drama infinite-canvas AI short drama and motion comic production studio',
    );

    return () => {
      mq?.removeEventListener('change', onSystemThemeChange);
    };
  }, [productRoot, locale, theme, route, homeTab, viewMode, activeProjectId, projects]);
}
