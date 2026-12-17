import { animateSpinner } from '@/utils/animateSpinner';
import React, { useState } from 'react';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiClapperboardLine from 'open-design-ui/icons/clapperboard-line';
import RiCursorLine from 'open-design-ui/icons/cursor-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiExpandDiagonalLine from 'open-design-ui/icons/expand-diagonal-line';
import RiFlowChart from 'open-design-ui/icons/flow-chart';
import RiHand from 'open-design-ui/icons/hand';
import RiLayoutGridLine from 'open-design-ui/icons/layout-grid-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMacbookLine from 'open-design-ui/icons/macbook-line';
import RiMap2Line from 'open-design-ui/icons/map-2-line';
import RiMouseLine from 'open-design-ui/icons/mouse-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import type { WorkflowScope } from '@shared/workflow-scope';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Divider } from 'open-design-ui/divider';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { Slider } from 'open-design-ui/slider';
import { useNavigate } from 'react-router';
import { buildWorkspacePath } from '@/router/paths';
import { useAppStore, type CanvasToolMode, type ViewMode } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { useI18n } from '@/store/useI18n';
import type { CanvasInputMode } from '@/utils/canvasInput';
import { useCanvasInteraction } from './CanvasInteractionContext';

interface CanvasBottomBarProps {
  workflowDisabledReasonFor: (nodeIds?: string[]) => string | undefined;
  activeTool: CanvasToolMode;
  zoomPercent: number;
  onSetZoom: (zoom: number, immediate?: boolean) => void;
  onFitView: () => void;
  onAutoLayout: () => void;
}

export const CanvasBottomBar: React.FC<CanvasBottomBarProps> = ({
  workflowDisabledReasonFor,
  activeTool,
  zoomPercent,
  onSetZoom,
  onFitView,
  onAutoLayout,
}) => {
  const navigate = useNavigate();
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const setCanvasToolMode = useAppStore((s) => s.setCanvasToolMode);
  const canvasInputMode = useAppStore((s) => s.canvasInputMode);
  const setCanvasInputMode = useAppStore((s) => s.setCanvasInputMode);
  const viewMode = useAppStore((s) => s.viewMode);
  const setViewMode = useAppStore((s) => s.setViewMode);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const minimapVisible = useAppStore((s) => s.minimapVisible);
  const toggleMinimap = useAppStore((s) => s.toggleMinimap);
  const runWorkflow = useAppStore((s) => s.runWorkflow);
  const { directorBranches } = useCanvasInteraction();
  const [runMenuOpen, setRunMenuOpen] = useState(false);

  const [barEl, setBarEl] = useState<HTMLDivElement | null>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [inputMenuOpen, setInputMenuOpen] = useState(false);

  const handleSwitchViewMode = (mode: ViewMode) => {
    setViewMenuOpen(false);
    setViewMode(mode);
    if (activeProjectId) {
      void navigate(buildWorkspacePath(activeProjectId, mode, activeCanvasId));
    }
  };

  const isZh = locale === 'zh-CN';
  const nodeCount = canvas?.nodes.length ?? 0;
  const isWorkflowRunning = Boolean(
    canvas?.nodes.some((n) => n.data.status === 'running' || n.data.status === 'queued'),
  );
  const currentIds = directorBranches ? [...directorBranches.current] : undefined;
  const workflowDisabledReason = currentIds?.length === 0
    ? (isZh ? '未找到当前分镜，请重新拆解或手动选择节点' : 'Rebuild the shots or select nodes manually')
    : workflowDisabledReasonFor(currentIds);
  const hasOtherBranches = Boolean(directorBranches?.other.size);
  const allDisabledReason = hasOtherBranches && runMenuOpen ? workflowDisabledReasonFor() : undefined;
  const runLabel = currentIds
    ? (isZh ? `运行当前分镜 (${currentIds.length})` : `Run current shots (${currentIds.length})`)
    : (isZh ? '运行全部' : 'Run All');

  const handleRun = (scope: WorkflowScope) => {
    const currentShots = 'nodeIds' in scope;
    trackUiClick('canvas_run', currentShots ? 'run_selected' : 'run_all', {
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
      ...(currentShots ? { option_value: 'current_shots' } : {}),
    });
    void runWorkflow(scope);
  };

  const inputModes: Array<{ id: CanvasInputMode; label: string; icon: React.ReactNode }> = [
    { id: 'auto', label: isZh ? '自动识别' : 'Auto', icon: <RiEqualizerLine size={13} /> },
    { id: 'trackpad', label: isZh ? '触控板 (Mac)' : 'Trackpad (Mac)', icon: <RiMacbookLine size={13} /> },
    { id: 'mouse', label: isZh ? '鼠标 (Win)' : 'Mouse (Win)', icon: <RiMouseLine size={13} /> },
  ];

  const anyMenuOpen = inputMenuOpen || viewMenuOpen || zoomMenuOpen || runMenuOpen;

  return (
    <div
      ref={setBarEl}
      className="otv-canvas-bottom-bar nowheel"
      style={anyMenuOpen ? { zIndex: 85 } : undefined}
    >
      {nodeCount > 0 && workflowDisabledReason && !isWorkflowRunning && !anyMenuOpen && (
        <div id="canvas-run-reason" role="status" className="otv-icon-tooltip"
          style={{ position: 'absolute', bottom: '100%', right: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
          {workflowDisabledReason}
        </div>
      )}
      <div className="otv-canvas-bottom-bar-track">
      <Button
        type="button"
        variant="ghost"
        className="otv-editor-toggle"
        size="xs"
        icon={<RiCursorLine size={14} aria-hidden="true" />}
        title={isZh ? '选择工具 (V)' : 'Select (V)'}
        aria-label={isZh ? '选择工具' : 'Select'}
        aria-pressed={activeTool === 'select'}
        onClick={() => {
          trackUiClick('canvas_bottom_bar', 'switch_tool_mode', { option_value: 'select' });
          setCanvasToolMode('select');
        }}
      />
      <Button
        type="button"
        variant="ghost"
        className="otv-editor-toggle"
        size="xs"
        icon={<RiHand size={14} aria-hidden="true" />}
        title={isZh ? '抓手平移 (H / 按住空格)' : 'Pan (H / Hold Space)'}
        aria-label={isZh ? '抓手平移' : 'Pan'}
        aria-pressed={activeTool === 'pan'}
        onClick={() => {
          trackUiClick('canvas_bottom_bar', 'switch_tool_mode', { option_value: 'pan' });
          setCanvasToolMode('pan');
        }}
      />

      {/* Input device settings */}
      <Popover
        open={inputMenuOpen}
        onOpenChange={(open) => {
          if (open) trackUiClick('canvas_bottom_bar', 'open_tool_menu');
          setInputMenuOpen(open);
          if (open) {
            setViewMenuOpen(false);
            setZoomMenuOpen(false);
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="xs"
              icon={<RiEqualizerLine size={14} aria-hidden="true" />}
              className="otv-editor-toggle"
              aria-label={isZh ? '操作方式' : 'Input Device'}
              data-testid="canvas-input-mode-btn"
            />
          }
        />
        <PopoverContent
          placement="top-start"
          arrow={false}
          sideOffset={8}
          container={barEl}
          positionerClassName="otv-od-positioner"
          className="otv-popover"
          style={{
            minWidth: 196,
            padding: 'var(--od-space-6)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--od-space-2)',
          }}
        >
          <div
            className="otv-subtle"
            style={{ fontSize: 'var(--od-text-xs)', fontWeight: 600, padding: 'var(--od-space-4) var(--od-space-6)' }}
          >
            {isZh ? '操作方式' : 'Input Device'}
          </div>
          {inputModes.map((item) => (
            <Button
              key={item.id}
              type="button"
              variant="plain"
              className={cn('otv-mention-item', canvasInputMode === item.id && 'active')}
              data-testid={`canvas-input-mode-option-${item.id}`}
              onClick={() => {
                trackUiClick('canvas_bottom_bar', 'switch_input_mode', { option_value: item.id });
                setCanvasInputMode(item.id);
                setInputMenuOpen(false);
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                {item.icon}
                <span>{item.label}</span>
              </span>
              {canvasInputMode === item.id && <RiCheckLine size={13} aria-hidden="true" />}
            </Button>
          ))}
        </PopoverContent>
      </Popover>

      <span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />

      {/* View Switcher Popover (节点画布 <-> 故事板) */}
      <Popover
        open={viewMenuOpen}
        onOpenChange={(open) => {
          if (open) trackUiClick('canvas_bottom_bar', 'open_view_menu');
          setViewMenuOpen(open);
          if (open) {
            setZoomMenuOpen(false);
            setInputMenuOpen(false);
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="otv-bar-icon-trigger otv-editor-toggle"
              title={viewMode === 'storyboard' ? (isZh ? '当前：故事板视图（点击切换）' : 'Storyboard View') : isZh ? '当前：节点画布（点击切换）' : 'Node Canvas'}
              aria-label={viewMode === 'storyboard' ? (isZh ? '故事板' : 'Storyboard') : isZh ? '节点画布' : 'Node Canvas'}
            >
              {viewMode === 'storyboard' ? (
                <RiClapperboardLine size={14} aria-hidden="true" />
              ) : (
                <RiFlowChart size={14} aria-hidden="true" />
              )}
              <span className="otv-bar-view-label otv-sr-only">
                {viewMode === 'storyboard' ? (isZh ? '故事板' : 'Storyboard') : isZh ? '节点画布' : 'Node Canvas'}
              </span>
            </Button>
          }
        />
        <PopoverContent
          placement="top-start"
          arrow={false}
          sideOffset={8}
          container={barEl}
          positionerClassName="otv-od-positioner"
          className="otv-popover"
          style={{
            minWidth: 180,
            padding: 'var(--od-space-6)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--od-space-2)',
          }}
        >
          <Button
            type="button"
            variant="plain"
            className={cn('otv-mention-item', viewMode === 'canvas' && 'active')}
            onClick={() => handleSwitchViewMode('canvas')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiFlowChart size={14} aria-hidden="true" />
              {isZh ? '节点画布' : 'Node Canvas'}
            </span>
            {viewMode === 'canvas' && <RiCheckLine size={13} aria-hidden="true" />}
          </Button>
          <Button
            type="button"
            variant="plain"
            className={cn('otv-mention-item', viewMode === 'storyboard' && 'active')}
            onClick={() => handleSwitchViewMode('storyboard')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiClapperboardLine size={14} aria-hidden="true" />
              {isZh ? '故事板' : 'Storyboard'}
            </span>
            {viewMode === 'storyboard' && <RiCheckLine size={13} aria-hidden="true" />}
          </Button>
        </PopoverContent>
      </Popover>

      <Button
        type="button"
        variant="ghost"
        size="xs"
        icon={<RiLayoutGridLine size={14} aria-hidden="true" />}
        title={t.workspace.autoLayoutTooltip}
        aria-label={t.workspace.autoLayoutDesc}
        data-testid="canvas-auto-layout-btn"
        onClick={() => {
          trackUiClick('canvas_bottom_bar', 'auto_layout');
          onAutoLayout();
        }}
      />

      <span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />

      {/* Zoom % Popover (also houses Fit View & MiniMap toggle) */}
      <Popover
        open={zoomMenuOpen}
        onOpenChange={(open) => {
          if (open) trackUiClick('canvas_bottom_bar', 'open_zoom_menu');
          setZoomMenuOpen(open);
          if (open) {
            setViewMenuOpen(false);
            setInputMenuOpen(false);
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button type="button" variant="ghost" size="xs" className="otv-bar-zoom-btn otv-editor-toggle">
              <span>{zoomPercent}%</span>
              <RiArrowDownSLine size={11} className="otv-btn-chevron" aria-hidden="true" />
            </Button>
          }
        />
        <PopoverContent
          placement="top-start"
          arrow={false}
          sideOffset={8}
          container={barEl}
          positionerClassName="otv-od-positioner"
          className="otv-popover"
          style={{
            minWidth: 192,
            padding: 'var(--od-space-6)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--od-space-2)',
          }}
        >
          <div
            style={{
              padding: 'var(--od-space-4) var(--od-space-6) var(--od-space-8)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--od-space-6)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 'var(--od-text-xs)' }}>
              <span className="otv-subtle">{isZh ? '缩放比例' : 'Zoom'}</span>
              <span style={{ fontFamily: 'var(--otv-font-mono)', fontWeight: 600 }}>{zoomPercent}%</span>
            </div>
            <Slider
              label={isZh ? '画布缩放比例' : 'Canvas zoom'}
              value={Math.min(200, Math.max(25, zoomPercent))}
              min={25}
              max={200}
              step={5}
              onPreview={(val) => onSetZoom(val / 100, true)}
              onCommit={(val) => {
                trackUiClick('canvas_bottom_bar', 'set_zoom', { option_value: 'slider' });
                onSetZoom(val / 100, true);
              }}
            />
          </div>
          <Divider hairline="subtle" className="my-1" />
          {[50, 75, 100, 125, 150].map((pct) => (
            <Button
              key={pct}
              type="button"
              variant="plain"
              className={cn('otv-mention-item', zoomPercent === pct && 'active')}
              onClick={() => {
                trackUiClick('canvas_bottom_bar', 'set_zoom', { option_value: String(pct) });
                onSetZoom(pct / 100);
                setZoomMenuOpen(false);
              }}
            >
              <span>{pct}%</span>
              {zoomPercent === pct && <RiCheckLine size={13} aria-hidden="true" />}
            </Button>
          ))}
          <Divider hairline="subtle" className="my-1" />
          <Button
            type="button"
            variant="plain"
            className="otv-mention-item"
            onClick={() => {
              trackUiClick('canvas_bottom_bar', 'fit_view');
              onFitView();
              setZoomMenuOpen(false);
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiExpandDiagonalLine size={13} aria-hidden="true" />
              <span>{isZh ? '适应画布画面' : 'Fit to Canvas'}</span>
            </span>
          </Button>
          <Button
            type="button"
            variant="plain"
            className={cn('otv-mention-item', minimapVisible && 'active')}
            onClick={() => {
              trackUiClick('canvas_bottom_bar', 'toggle_minimap', {
                option_value: minimapVisible ? 'off' : 'on',
              });
              toggleMinimap();
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiMap2Line size={13} aria-hidden="true" />
              <span>{isZh ? '小地图导航' : 'MiniMap'}</span>
            </span>
            {minimapVisible && <RiCheckLine size={13} aria-hidden="true" />}
          </Button>
        </PopoverContent>
      </Popover>

      {nodeCount > 0 && (
        <>
          <span className="otv-canvas-bottom-bar-sep" aria-hidden="true" />
          <Button
            type="button"
            variant="secondary"
            size="xs"
            className="otv-bar-run-btn"
            disabled={isWorkflowRunning || Boolean(workflowDisabledReason)}
            icon={
              isWorkflowRunning ? (
                <RiLoader4Line ref={animateSpinner} size={12} className="otv-spin" aria-hidden="true" />
              ) : (
                <RiPlayLine size={12} aria-hidden="true" />
              )
            }
            onClick={() => handleRun(currentIds ? { nodeIds: currentIds } : { all: true })}
            aria-label={runLabel}
            aria-describedby={workflowDisabledReason && !isWorkflowRunning && !anyMenuOpen ? 'canvas-run-reason' : undefined}
            title={workflowDisabledReason ?? (currentIds
              ? (isZh ? '仅运行当前分镜，不重新拆解剧本' : 'Run current shots without rerunning the director.')
              : (isZh ? '按顺序运行整条画布工作流' : 'Run canvas workflow'))}
          >
            <span className="otv-bar-run-label">
              {isWorkflowRunning ? (isZh ? '运行中…' : 'Running…') : runLabel}
            </span>
          </Button>
          {hasOtherBranches && (
            <Popover open={runMenuOpen} onOpenChange={setRunMenuOpen}>
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    icon={<RiArrowDownSLine size={13} aria-hidden="true" />}
                    aria-label={isZh ? '选择运行范围' : 'Choose run scope'}
                    data-testid="director-run-options"
                  />
                }
              />
              <PopoverContent
                placement="top-end"
                arrow={false}
                sideOffset={8}
                container={barEl}
                positionerClassName="otv-od-positioner"
                className="otv-popover"
                style={{ width: 248, padding: 'var(--od-space-10)' }}
              >
                <p className="otv-subtle" style={{ margin: '0 0 var(--od-space-8)', fontSize: 'var(--od-text-xs)' }}>
                  {isZh
                    ? '运行全部会同时执行其他分支，包括保留的旧稿，可能产生额外费用。'
                    : 'Run All includes other branches and saved drafts. Additional charges may apply.'}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="director-run-all"
                  disabled={isWorkflowRunning || Boolean(allDisabledReason)}
                  title={allDisabledReason}
                  onClick={() => {
                    setRunMenuOpen(false);
                    handleRun({ all: true });
                  }}
                >
                  {isZh ? `运行全部 (${nodeCount})` : `Run All (${nodeCount})`}
                </Button>
                {allDisabledReason && <p className="otv-subtle" role="status">{allDisabledReason}</p>}
              </PopoverContent>
            </Popover>
          )}
        </>
      )}
      </div>
    </div>
  );
};
