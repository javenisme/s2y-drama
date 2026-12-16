import { use, useEffect, useRef, useState } from 'react';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import RiBox2Line from 'open-design-ui/icons/box-2-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiShieldCheckLine from 'open-design-ui/icons/shield-check-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import { Dialog } from '@base-ui/react/dialog';
import { Button, buttonClasses, buttonSizes } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import type { AssetItem, AssetRef, ProjectArchiveMode } from '@shared/types';
import { PortalContainer } from '../../productRoot';
import { api } from '../../api/client';
import { planLabel, useCanvasSaveStatus, useAppStore, type ExportModalTab } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { displayNodeLabel } from '../../utils/nodeVisuals';
import { isPaidMultimodalPlan } from '../../utils/monetization';
import { AttributedOutboundLink } from '../common/AttributedOutboundLink';
import { ProjectDownload } from '../ProjectDownload';
import { SelectDropdown } from '../common/SelectDropdown';
import { LazyStyle } from '../common/LazyStyle';
import exportModalCss from './export-modal.css?inline';
import {
  EXPORT_ASPECT_RATIOS,
  exportPlan,
  exportSizes,
  fileStem,
  resolveDefaultExportAspectRatio,
  type ExportAspectRatio,
} from './exportPlan';
import { createTrackingEntryId, trackUiClick } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';

function time(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function Preview({ asset, url, zh }: { asset: AssetRef; url: string; zh: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span>{zh ? '无法预览，请检查素材' : 'Preview unavailable. Check the source.'}</span>;
  return asset.kind === 'image'
    ? <img src={url} alt={asset.name} onError={() => setFailed(true)} />
    : <video src={url} aria-label={asset.name} controls playsInline preload="metadata" onError={() => setFailed(true)} />;
}

export function ExportModal({ initialTab = 'video' }: { initialTab?: ExportModalTab }) {
  const t = useI18n();
  const filenameRef = useRef<HTMLInputElement>(null);
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const project = useAppStore(s => s.getActiveProject());
  const canvas = useAppStore(s => s.getActiveCanvas());
  const projectAssets = useAppStore(s => s.projectAssets);
  const refreshProjectAssets = useAppStore(s => s.refreshProjectAssets);
  const plan = useAppStore(planLabel);
  const stitchCanvas = useAppStore(s => s.stitchCanvas);
  const saveStatus = useCanvasSaveStatus();
  const projectSync = useAppStore(s => s.syncState);
  const sync = saveStatus === 'synced' ? projectSync : saveStatus;
  const close = useAppStore(s => s.closeModal);
  const [tab, setTab] = useState<ExportModalTab>(initialTab);
  const lastSyncedTabRef = useRef<ExportModalTab>(initialTab);
  const [name, setName] = useState(() => fileStem(project?.name ?? '').slice(0, 76));
  const [destination, setDestination] = useState('local');
  const [manualRatio, setManualRatio] = useState<ExportAspectRatio | null>(null);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<AssetItem>();
  const [bundleMode, setBundleMode] = useState<ProjectArchiveMode>('full');
  const [includeSessions, setIncludeSessions] = useState(false);
  const [upgradeDismissed, setUpgradeDismissed] = useState(() => {
    try {
      return localStorage.getItem('opentv.firstExportUpgradeDismissed') === '1';
    } catch {
      return false;
    }
  });
  const [upgradeEntryId, setUpgradeEntryId] = useState<string>(() => createTrackingEntryId());
  const [modalViewKey] = useState<string>(() => `export_modal:${initialTab}:${createTrackingEntryId()}`);
  const [upgradeViewKey] = useState<string>(() => `export_upgrade:${upgradeEntryId}`);
  const showFirstExportUpgrade =
    useAppStore(s => s.runtimeConfig.featureFlags.pricingPageEnabled) && Boolean(result) && !upgradeDismissed && !isPaidMultimodalPlan(plan);
  useElementViewed(Boolean(project), modalViewKey, 'export_modal', 'modal', {
    option_value: initialTab,
    ...(project?.id ? { work_id: project.id } : {}),
  });
  useElementViewed(Boolean(project) && showFirstExportUpgrade, upgradeViewKey, 'export_modal', 'upgrade_banner', {
    hook_id: 'export_first_upgrade',
    entry_id: upgradeEntryId,
    ...(project?.id ? { work_id: project.id } : {}),
  });
  const dismissFirstExportUpgrade = () => {
    trackUiClick('export_modal', 'dismiss_upgrade', {
      hook_id: 'export_first_upgrade',
      entry_id: upgradeEntryId,
      ...(project?.id ? { work_id: project.id } : {}),
    });
    setUpgradeDismissed(true);
    try {
      localStorage.setItem('opentv.firstExportUpgradeDismissed', '1');
    } catch {
      // ignore storage errors
    }
  };
  const closeWithTracking = () => {
    trackUiClick('export_modal', 'dismiss', {
      option_value: tab,
      ...(project?.id ? { work_id: project.id } : {}),
    });
    close();
  };

  useEffect(() => {
    if (busy || initialTab === lastSyncedTabRef.current) return;
    lastSyncedTabRef.current = initialTab;
    setTab(initialTab);
  }, [initialTab, busy]);

  useEffect(() => {
    if (project?.id) {
      void refreshProjectAssets(project.id);
    }
  }, [project?.id, refreshProjectAssets]);

  // Disabling the focused button can move focus to the document. Keep Escape
  // from dismissing an in-flight export through the global workspace shortcut.
  useEffect(() => {
    if (!busy) return;
    const guard = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.stopPropagation();
    };
    window.addEventListener('keydown', guard, true);
    return () => window.removeEventListener('keydown', guard, true);
  }, [busy]);

  if (!project) return null;
  const { sources, stills, duration, missing, editors, audioCount } = exportPlan(canvas?.nodes ?? []);
  const current = Math.min(index, Math.max(0, sources.length - 1));
  const preview = result ?? sources[current];
  const defaultRatio = resolveDefaultExportAspectRatio(canvas?.nodes ?? [], project.aspectRatio);
  const ratio = manualRatio ?? defaultRatio;
  const aspectLabel = project.aspectRatio === 'auto' ? (zh ? '自适应' : 'Auto') : project.aspectRatio;
  const local = destination === 'local';
  const editor = editors.find(n => n.id === destination);
  const editorLabel = editor ? displayNodeLabel(editor.data) : '';
  const stem = fileStem(name);
  const file = stem ? stem + '.mp4' : '';
  const blocked = !canvas || !sources.length || sync !== 'synced' || (local ? !file : !editor);
  const url = (asset: AssetRef) => api.getAssetFileUrl(project.id, asset);
  const allAssets = projectAssets[project.id] ?? [];
  const videos = allAssets.filter(a => a.kind === 'video')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const finished = videos.filter(a => a.category === 'final' || a.role === 'final');
  const originals = videos.filter(a => a.category !== 'final' && a.role !== 'final');
  const canvasCount = project.canvases?.length ?? (canvas ? 1 : 0);
  const assetCount = allAssets.length;
  const bundleStem = fileStem(project.name) || project.id;
  const bundleFilename = `${bundleStem}.opendesign-tv.zip`;

  const handleExport = async () => {
    if (busy || blocked) return;
    trackUiClick('export_modal', 'start_stitch', {
      option_value: destination === 'local' ? 'local' : 'editor_node',
      work_id: project.id,
    });
    setBusy(true);
    setFailed(false);
    try {
      // Keep server-generated unique paths. The editable name belongs to the download only.
      const asset = await stitchCanvas({
        aspectRatio: ratio, clipPaths: sources.map(a => a.relativePath), nodeId: editor?.id,
        // Rendering to an editor still uses the size and frame rate shown in this dialog.
        ...(editor ? { resolution: ratio === '16:9' ? '720p' : '1080p', fps: 24 } : {}),
      });
      if (!asset) {
        setFailed(true);
        return;
      }
      setResult(asset);
      if (local) {
        const link = document.createElement('a');
        link.href = url(asset);
        link.download = file;
        link.click();
      }
    } finally {
      setBusy(false);
    }
  };

  const durationSec = result ? result.durationSec : duration;
  const modalTitle =
    tab === 'video' && result ? (zh ? '成片已导出' : 'Export complete') : t.modals.exportTitle;

  const popup = (
    <Dialog.Popup
      className="otv-modal otv-export"
      aria-modal="true"
      initialFocus={() => filenameRef.current && !filenameRef.current.disabled ? filenameRef.current : true}
      finalFocus
      onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}
    >
        <div className="otv-modal-header">
          <Dialog.Title className="otv-modal-title" id="export-title">{modalTitle}</Dialog.Title>
          <IconButton type="button" variant="ghost" size="xs" aria-label={t.app.close} disabled={busy}
            icon={<RiCloseLine size={16} aria-hidden="true" />} onClick={closeWithTracking} />
        </div>
        <div className="otv-modal-body">
          <div className="otv-export-tabs">
            <Tabs
              variant="pill"
              size="sm"
              value={tab}
              onValueChange={(value) => {
                if (busy) return;
                if (value === 'video' || value === 'bundle') setTab(value);
              }}
            >
              <TabsList aria-label={t.modals.exportTitle}>
                <TabsIndicator />
                <TabsTrigger
                  value="video"
                  disabled={busy}
                  icon={<RiFilmLine size={13} aria-hidden="true" />}
                  data-testid="export-tab-video"
                >
                  {t.workspace.exportSettings}
                </TabsTrigger>
                <TabsTrigger
                  value="bundle"
                  disabled={busy}
                  icon={<RiBox2Line size={13} aria-hidden="true" />}
                  data-testid="export-tab-bundle"
                >
                  {t.workspace.shareBundle}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {tab === 'video' ? (
            <>
              <div className="otv-export-layout">
                <div className="otv-export-view">
                  <div className="otv-export-preview">
                    {preview ? <Preview key={preview.relativePath} asset={preview} url={url(preview)} zh={zh} /> :
                      <><RiFilmLine size={24} aria-hidden="true" /><span>{zh ? '暂无可导出的画面' : 'No footage yet'}</span></>}
                  </div>
                  {!result && sources.length > 0 && (
                    <div className="otv-export-strip">
                      <IconButton type="button" variant="ghost" size="xs" aria-label={zh ? '上一镜' : 'Previous shot'}
                        disabled={current <= 0} icon={<RiArrowLeftSLine size={14} aria-hidden="true" />} onClick={() => setIndex(current - 1)} />
                      <span aria-live="polite">{zh ? '素材预览' : 'Source preview'} · {current + 1} / {sources.length}</span>
                      <IconButton type="button" variant="ghost" size="xs" aria-label={zh ? '下一镜' : 'Next shot'}
                        disabled={current + 1 >= sources.length} icon={<RiArrowRightSLine size={14} aria-hidden="true" />} onClick={() => setIndex(current + 1)} />
                    </div>
                  )}
                </div>
                <div className="otv-export-fields">
                  {result ? (
                    <>
                      <strong>{local ? file : result.name}</strong>
                      <span role="status">{local
                        ? (zh ? '已请求下载。若未开始，可重新下载。' : 'Download requested. You can download again if needed.')
                        : (zh ? `已更新画布节点「${editorLabel}」` : `Updated canvas node “${editorLabel}”`)}</span>
                      <span className="otv-muted">MP4 · {result.width} × {result.height} · 24 fps</span>
                      <a className={buttonClasses('secondary', buttonSizes.sm)} data-odui-component="link-button"
                        data-testid="export-download" href={url(result)} download={local ? file : result.name}>
                        <RiDownload2Line size={14} aria-hidden="true" /> {zh ? '下载 MP4' : 'Download MP4'}
                      </a>
                      {showFirstExportUpgrade && (
                        <div
                          className="otv-card otv-card-pad"
                          style={{
                            marginTop: 'var(--od-space-10)',
                            background: 'var(--otv-grad-banner)',
                            borderColor: 'var(--otv-accent)',
                            gap: 'var(--od-space-8)',
                          }}
                          data-testid="export-first-upgrade-card"
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                            <RiSparkling2Line size={14} style={{ color: 'var(--otv-cyan)', flexShrink: 0 }} aria-hidden="true" />
                            <strong style={{ fontSize: 'var(--od-text-sm)' }}>
                              {zh ? '首片已达成！批量做整集短剧更快' : 'First cut ready! Scale up your series'}
                            </strong>
                          </div>
                          <span className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>
                            {zh
                              ? '本地导出永久免费。升级 OpenDesign Plus 可免配密钥直连全套图/视/音模型，享更高并发队列。'
                              : 'Local export stays free forever. Upgrade to OpenDesign Plus for zero-key multimodal models and higher concurrency.'}
                          </span>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--od-space-6)' }}>
                            <AttributedOutboundLink
                              targetKind="billing_plan"
                              hookId="export_first_upgrade"
                              entryId={upgradeEntryId}
                              onEntryIdRotated={setUpgradeEntryId}
                              workId={project.id}
                              area="export_modal"
                              element="export_first_upgrade"
                              recommendedPlan="plus"
                              variant="primary"
                              size="sm"
                              icon={<RiArrowRightUpLine size={12} aria-hidden="true" />}
                            >
                              <span>{zh ? '升级 Plus 解锁多模态' : 'Upgrade to Plus'}</span>
                            </AttributedOutboundLink>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={dismissFirstExportUpgrade}
                            >
                              <span>{zh ? '不再提示' : 'Dismiss'}</span>
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="otv-export-row">
                        <span>{zh ? '导出位置' : 'Destination'}</span>
                        <SelectDropdown value={destination} disabled={busy || !sources.length || !editors.length} onValueChange={setDestination}
                          ariaLabel={zh ? '导出位置' : 'Destination'} testId="export-destination" options={[
                            { value: 'local', label: zh ? '本地下载' : 'Local download' },
                            ...editors.map(n => ({ value: n.id, label: (zh ? '画布 · ' : 'Canvas · ') + displayNodeLabel(n.data) })),
                          ]} />
                      </div>
                      {local ? (
                        <label className="otv-export-row">
                          <span>{zh ? '文件名' : 'File name'}</span>
                          <input className="otv-input" value={name} maxLength={76} disabled={busy || !sources.length}
                            ref={filenameRef} data-testid="export-filename" aria-invalid={!file} onChange={e => setName(e.target.value)} />
                        </label>
                      ) : <span className="otv-muted">{zh ? '将用新成片更新所选合成节点，原文件仍保留在项目中。' : 'Updates the selected editor node. Previous files remain in the project.'}</span>}
                      <div className="otv-export-row"><span>{zh ? '格式' : 'Format'}</span>MP4</div>
                      <div className="otv-export-row">
                        <span>{zh ? '分辨率' : 'Resolution'}</span>
                        <SelectDropdown
                          value={ratio}
                          disabled={busy || !sources.length}
                          onValueChange={(value) => {
                            if (value in exportSizes) {
                              setManualRatio(value as ExportAspectRatio);
                            }
                          }}
                          ariaLabel={zh ? '分辨率' : 'Resolution'}
                          testId="export-resolution"
                          options={EXPORT_ASPECT_RATIOS.map((ar) => ({
                            value: ar,
                            label: `${exportSizes[ar]} · ${ar}`,
                          }))}
                        />
                      </div>
                      <div className="otv-export-row"><span>{zh ? '帧率' : 'Frame rate'}</span>24 fps</div>
                      <div className="otv-export-row"><span>{zh ? '声音' : 'Audio'}</span>
                        {audioCount ? (zh ? `混入 ${audioCount} 条音轨` : `Mix in ${audioCount} audio track${audioCount === 1 ? '' : 's'}`)
                          : stills ? (zh ? '无声' : 'Silent') : (zh ? '保留原声' : 'Source audio')}
                      </div>
                    </>
                  )}
                </div>
              </div>
              {!result && <div className="otv-export-notice" role="status">
                {!sources.length ? (zh ? '返回画布，先给视频或图片节点添加素材。' : 'Add video or image nodes with media to your canvas.')
                  : sync === 'error' ? (zh ? '画布保存失败，请检查本地服务。' : 'Save failed. Check the local service.')
                  : sync === 'syncing' ? (zh ? '正在保存画布…' : 'Saving canvas…')
                  : failed ? (zh ? '导出失败，请检查素材和本地服务后重试。' : 'Export failed. Check your files and local service, then retry.')
                  : local && !file ? (zh ? '请输入文件名。' : 'Enter a file name.')
                  : stills ? (zh ? '当前仅使用图片，每张显示 3 秒。' : 'Images only. Each image lasts 3 seconds.')
                  : missing ? (zh ? `有 ${missing} 个视频节点缺少素材，仅导出现有片段。` : `${missing} video nodes have no media. Only available clips will be exported.`)
                  : null}
              </div>}
              {!busy && !result && (finished.length > 0 || originals.length > 0) && (
                <details className="otv-export-files">
                  <summary>{zh ? '历史成片与视频素材' : 'Previous exports & source videos'}</summary>
                  {[finished, originals].map((group, i) => group.length > 0 && (
                    <div key={i}>
                      <strong>{i ? (zh ? '视频素材' : 'Source videos') : (zh ? '历史成片' : 'Previous exports')}</strong>
                      {group.map(a => <div className="otv-form-row" key={a.id}>
                        <span className="otv-tab-label">{a.name}</span>
                        <a href={url(a)} download={a.name} aria-label={`${zh ? '下载' : 'Download'} ${a.name}`}>{zh ? '下载' : 'Download'}</a>
                      </div>)}
                    </div>
                  ))}
                </details>
              )}
            </>
          ) : (
            <div className="otv-export-bundle" data-testid="export-bundle-panel">
              <div className="otv-export-bundle-card">
                <div className="otv-export-bundle-head">
                  <span className="otv-export-bundle-icon" aria-hidden="true">
                    <RiBox2Line size={16} />
                  </span>
                  <strong className="otv-export-bundle-name" title={project.name}>{project.name}</strong>
                  <span className="otv-badge">.opendesign-tv.zip</span>
                </div>

                <div className="otv-export-bundle-meta">
                  <div className="otv-export-bundle-stat">
                    <span>{zh ? '画布' : 'Canvases'}</span>
                    <strong>{canvasCount}</strong>
                  </div>
                  <div className="otv-export-bundle-stat">
                    <span>{zh ? '现有素材' : 'Available assets'}</span>
                    <strong>{assetCount}</strong>
                  </div>
                  <div className="otv-export-bundle-stat">
                    <span>{zh ? '画幅' : 'Aspect ratio'}</span>
                    <strong>{aspectLabel}</strong>
                  </div>
                </div>
              </div>

              <div className="otv-export-bundle-options">
                <div
                  className="otv-export-bundle-modes"
                  role="radiogroup"
                  aria-label={zh ? '打包范围' : 'Bundle contents'}
                >
                  {(
                    [
                      {
                        id: 'full' as const,
                        title: zh ? '完整项目包' : 'Full project',
                        desc: zh ? '包含全部画布与媒体素材' : 'All canvases and media files',
                      },
                      {
                        id: 'lightweight' as const,
                        title: zh ? '轻量分享包' : 'Lightweight share',
                        desc: zh
                          ? '仅含当前在用素材，剔除未用文件与历史版本'
                          : 'Active media only, skips unused files & draft takes',
                      },
                    ] as const
                  ).map((opt) => {
                    const selected = bundleMode === opt.id;
                    return (
                      <Button
                        key={opt.id}
                        type="button"
                        variant="plain"
                        role="radio"
                        aria-checked={selected}
                        data-testid={`export-bundle-mode-${opt.id}`}
                        className={`otv-export-bundle-mode${selected ? ' is-selected' : ''}`}
                        onClick={() => setBundleMode(opt.id)}
                      >
                        <strong className="otv-export-bundle-mode-title">{opt.title}</strong>
                        <span className="otv-export-bundle-mode-desc">{opt.desc}</span>
                      </Button>
                    );
                  })}
                </div>

                <div className="otv-export-bundle-switch-row">
                  <div className="otv-export-bundle-switch-copy">
                    <strong>{zh ? '包含对话记录' : 'Include chat history'}</strong>
                    <span>
                      {zh
                        ? '默认关闭，分享时不包含历史对话内容。'
                        : 'Off by default so chat history stays out of shared files.'}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="plain"
                    role="switch"
                    aria-checked={includeSessions}
                    aria-label={zh ? '包含对话记录' : 'Include chat history'}
                    data-testid="export-bundle-include-sessions"
                    className="otv-export-switch"
                    onClick={() => setIncludeSessions((prev) => !prev)}
                  >
                    <span className="otv-export-switch-thumb" />
                  </Button>
                </div>
              </div>

              <div className="otv-export-bundle-notes">
                <p className="otv-export-bundle-note">
                  <RiShieldCheckLine size={14} aria-hidden="true" />
                  <span>
                    {includeSessions
                      ? zh
                        ? '打包前会检查画布引用的本地素材。包含全部画布（含提示词）、项目配置、媒体素材与对话记录。自动移除本机路径。'
                        : 'Checks local files before export. Includes all canvases, prompts, project settings, media, and chat history. Local paths are automatically stripped.'
                      : zh
                        ? '打包前会检查画布引用的本地素材。包含全部画布（含提示词）、项目配置和媒体素材。自动移除本机路径，不包含 Agent 历史对话。'
                        : 'Checks local files before export. Includes all canvases, prompts, project settings and media. Local paths are automatically stripped. Agent conversations are excluded.'}
                  </span>
                </p>
                <p className="otv-export-bundle-note">
                  <RiUpload2Line size={14} aria-hidden="true" />
                  <span>
                    {zh
                      ? '接收方导入方式：创作 → + → 导入项目包 (.opendesign-tv.zip)，或前往 项目 → 导入项目包 (.opendesign-tv.zip)。'
                      : 'How to open: Create → + → Import Bundle (.opendesign-tv.zip), or Projects → Import Bundle (.opendesign-tv.zip).'}
                  </span>
                </p>
                <p className="otv-export-bundle-note">
                  <RiBox2Line size={14} aria-hidden="true" />
                  <span>
                    {zh
                      ? '接收方也可直接将 .opendesign-tv.zip 文件拖入 Dispike Drama 窗口完成导入。'
                      : 'Recipients can also drag and drop a .opendesign-tv.zip file anywhere into Dispike Drama to import.'}
                  </span>
                </p>
              </div>

              {sync !== 'synced' && (
                <div className="otv-export-notice" role="status">
                  {sync === 'error'
                    ? (zh ? '画布保存失败，请检查本地服务。' : 'Save failed. Check the local service.')
                    : (zh ? '正在保存画布，稍候即可打包最新内容…' : 'Saving canvas…')}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="otv-modal-footer">
          {tab === 'video' ? (
            <>
              <span className="otv-muted">
                {durationSec ? `${zh ? '时长' : 'Duration'}${result ? ' ' : zh ? '约 ' : ' ~ '}${time(Math.round(durationSec))}` : null}
                {result?.sizeBytes ? ` · ${(result.sizeBytes / 1048576).toFixed(1)} MB` : null}
              </span>
              {result ? (
                <Button type="button" variant="primary" size="sm" onClick={close}>{zh ? '完成' : 'Done'}</Button>
              ) : (
                <>
                  <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={closeWithTracking}>
                    {sources.length ? (zh ? '取消' : 'Cancel') : (zh ? '返回画布' : 'Back to canvas')}
                  </Button>
                  <Button type="button" variant="primary" size="sm" data-testid="export-confirm"
                    disabled={busy || blocked} loading={busy} onClick={handleExport}>
                    {busy ? (zh ? '正在导出…' : 'Exporting…') : failed ? (zh ? '重试' : 'Retry') : (zh ? '导出' : 'Export')}
                  </Button>
                </>
              )}
            </>
          ) : (
            <>
              <span className="otv-muted otv-export-bundle-filename" title={bundleFilename}>
                {bundleFilename}
              </span>
              <Button type="button" variant="secondary" size="sm" onClick={closeWithTracking}>
                {t.app.close}
              </Button>
              <ProjectDownload
                projectId={project.id}
                disabled={sync !== 'synced'}
                exportOptions={{ mode: bundleMode, includeSessions }}
              />
            </>
          )}
        </div>
    </Dialog.Popup>
  );

  const dismissDialog = () => {
    if (result) close();
    else closeWithTracking();
  };

  return (
    <Dialog.Root open disablePointerDismissal={busy} onOpenChange={open => { if (!open && !busy) dismissDialog(); }}>
      <LazyStyle id="export-modal" css={exportModalCss} />
      <Dialog.Portal container={use(PortalContainer)}>
        <Dialog.Viewport
          className="otv-modal-backdrop"
          data-testid="export-modal"
          onClick={event => { if (!busy && event.target === event.currentTarget) dismissDialog(); }}
        >
          {popup}
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
