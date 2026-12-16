import { useMemo, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowUpSLine from 'open-design-ui/icons/arrow-up-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiComputerLine from 'open-design-ui/icons/computer-line';
import RiCrosshairLine from 'open-design-ui/icons/crosshair-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiExternalLinkLine from 'open-design-ui/icons/external-link-line';
import RiFilter3Line from 'open-design-ui/icons/filter-3-line';
import RiFolderOpenLine from 'open-design-ui/icons/folder-open-line';
import RiRadarLine from 'open-design-ui/icons/radar-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiTerminalBoxLine from 'open-design-ui/icons/terminal-box-line';
import { resolveAgentBrandId } from '@shared/brand-icons';
import { formatReasoningLabel, getAgentModelItems } from '@shared/agent-utils';
import { Button, buttonClasses, buttonSizes } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { LocalAgentInfo } from '@shared/types';
import { useAppStore } from '../../store/useAppStore';
import type { AgentModelsStatus } from '@shared/agent-models';
import { AgentAvatar, ModelAvatar, ProviderAvatar } from '../common/BrandIcons';
import { AgentModelsPanel } from './AgentModelsPanel';

export function LocalAgentsSection() {
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const supportedAgents = useAppStore((s) => s.localAgents);
  const customAgents = useAppStore((s) => s.customAgents);
  const localAgents = useMemo(() => [...supportedAgents, ...customAgents], [supportedAgents, customAgents]);
  const userSettings = useAppStore((s) => s.userSettings);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const refreshAgents = useAppStore((s) => s.refreshAgents);
  const inspectLocalAgent = useAppStore((s) => s.inspectLocalAgent);
  const addCustomAgent = useAppStore((s) => s.addCustomAgent);
  const deleteCustomAgent = useAppStore((s) => s.deleteCustomAgent);
  const setDefaultAgent = useAppStore((s) => s.setDefaultAgent);
  const addCustomAgentModel = useAppStore((s) => s.addCustomAgentModel);
  const createSession = useAppStore((s) => s.createSession);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const pushToast = useAppStore((s) => s.pushToast);

  const [goStatus, setGoStatus] = useState<AgentModelsStatus>();
  const [agentQuery, setAgentQuery] = useState('');
  const [onlyInstalled, setOnlyInstalled] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [installOpen, setInstallOpen] = useState(true);

  // Agent model selection & search
  const [modelQuery, setModelQuery] = useState('');
  const [selectedModelByAgent, setSelectedModelByAgent] = useState<Record<string, string>>({});
  const [selectedReasoningByAgent, setSelectedReasoningByAgent] = useState<Record<string, string>>({});
  const [inspecting, setInspecting] = useState(false);
  const [addingModel, setAddingModel] = useState(false);
  const [newModelId, setNewModelId] = useState('');

  // Custom agent form
  const [customId, setCustomId] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [customBin, setCustomBin] = useState('');
  const [customModels, setCustomModels] = useState('');

  const filteredAgents = useMemo(() => {
    const q = agentQuery.trim().toLowerCase();
    return localAgents.filter((a) => {
      if (onlyInstalled && !a.installed) return false;
      if (!q) return true;
      return (
        a.label.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.bin.toLowerCase().includes(q)
      );
    });
  }, [localAgents, agentQuery, onlyInstalled]);

  const activeAgent =
    localAgents.find((a) => a.id === selectedId) ?? filteredAgents[0] ?? localAgents[0] ?? null;

  const goId = activeAgent?.id === 'agy' ? 'antigravity' : activeAgent?.id;
  const goSelected = goStatus?.enabled && selectedId === null;
  const followsGo = goStatus?.enabled && goStatus.agents.some(a => a.id === goId && a.state === 'switched' && !!a.model);

  const requestedModel = activeAgent
    ? selectedModelByAgent[activeAgent.id] ??
      (userSettings.defaultAgent?.agentId === activeAgent.id
        ? userSettings.defaultAgent.modelId ?? ''
        : '')
    : '';

  const activeAgentSelectedModel = activeAgent?.models.includes(requestedModel) ? requestedModel : '';

  const activeAgentSelectedReasoning = activeAgent
    ? selectedReasoningByAgent[activeAgent.id] ??
      (userSettings.defaultAgent?.agentId === activeAgent.id
        ? userSettings.defaultAgent.reasoning ?? ''
        : '')
    : '';

  const activeAgentModelItems = useMemo(() => {
    return getAgentModelItems(activeAgent ?? undefined);
  }, [activeAgent]);

  const filteredAgentModels = useMemo(() => {
    if (!activeAgent) return [];
    const q = modelQuery.trim().toLowerCase();
    return activeAgentModelItems.filter(
      (item) => !q || item.id.toLowerCase().includes(q) || item.label.toLowerCase().includes(q),
    );
  }, [activeAgent, activeAgentModelItems, modelQuery]);

  const handleInspectActive = async () => {
    if (!activeAgent) return;
    setInspecting(true);
    try {
      const updated = await inspectLocalAgent(activeAgent.id);
      if (updated) {
        pushToast(
          isZh
            ? `已探测 ${updated.label}（识别 ${getAgentModelItems(updated).length} 个模型）`
            : `Inspected ${updated.label} (${getAgentModelItems(updated).length} models)`,
          'success',
        );
      }
    } finally {
      setInspecting(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAgents(true);
      pushToast(isZh ? '已重新扫描本机 Agent' : 'Local Agents rescanned', 'success');
    } finally {
      setRefreshing(false);
    }
  };

  const handleAddCustomAgent = async () => {
    if (!customId.trim() || !customBin.trim()) {
      pushToast(isZh ? '请填写 Agent ID 和命令路径' : 'Agent ID and binary are required', 'warning');
      return;
    }
    try {
      const id = customId.trim();
      await addCustomAgent({
        id,
        label: customLabel.trim() || id,
        bin: customBin.trim(),
        installed: true,
        models: customModels
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        supportsMcp: true,
        isCustom: true,
      });
      setSelectedId(id);
      setCreating(false);
      setCustomId('');
      setCustomLabel('');
      setCustomBin('');
      setCustomModels('');
      pushToast(isZh ? '已添加自定义 Agent' : 'Custom Agent added', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to save custom Agent', 'error');
    }
  };

  const handleAddCustomModel = async () => {
    if (!activeAgent || !newModelId.trim()) return;
    await addCustomAgentModel(activeAgent.id, newModelId.trim());
    setSelectedModelByAgent((prev) => ({ ...prev, [activeAgent.id]: newModelId.trim() }));
    setNewModelId('');
    setAddingModel(false);
    pushToast(isZh ? '已添加模型' : 'Model added', 'success');
  };

  const handleSetDefault = async () => {
    if (!activeAgent) return;
    await setDefaultAgent(
      activeAgent.id,
      activeAgentSelectedModel || undefined,
      activeAgentSelectedReasoning || undefined,
    );
    pushToast(
      isZh ? `已设 ${activeAgent.label} 为默认 Agent` : `Set ${activeAgent.label} as default Agent`,
      'success',
    );
  };

  const handleUseInProject = async () => {
    if (!activeAgent) return;
    if (!activeProjectId) {
      await handleSetDefault();
      return;
    }
    await createSession(activeProjectId, {
      title: `${activeAgent.label} Session`,
      agentId: activeAgent.id,
      modelId: activeAgentSelectedModel || undefined,
      reasoning: activeAgentSelectedReasoning || undefined,
    });
    closeSettings();
    pushToast(
      isZh ? `已在当前项目启用 ${activeAgent.label}` : `Switched project to ${activeAgent.label}`,
      'success',
    );
  };

  const isDefaultAgent = activeAgent && userSettings.defaultAgent?.agentId === activeAgent.id;

  return (
    <div className="otv-sc-split" data-testid="settings-agents-panel">
      {/* Middle Column: Connected Computers + Local Agents List */}
      <div className="otv-sc-list-col">
        <div className="otv-sc-list-top">
          <div className="otv-sc-connected-row">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
              <RiComputerLine size={14} />
              <span>{isZh ? '已连接电脑' : 'Connected Computers'}</span>
            </span>
            <span className="otv-sc-pill otv-sc-pill--success">1</span>
          </div>

          {goStatus?.enabled && (
            <Button
              type="button"
              variant="plain"
              className="otv-sc-list-item"
              data-active={!creating && goSelected}
              onClick={() => {
                setCreating(false);
                setSelectedId(null);
              }}
            >
              <ProviderAvatar providerId="opendesign" size="sm" />
              <span className="otv-sc-list-item-name">OpenDesign GO</span>
            </Button>
          )}

          <div className="otv-sc-list-search-row">
            <div className="otv-sc-search-wrap">
              <RiSearchLine size={13} />
              <input
                className="otv-sc-search-input"
                value={agentQuery}
                onChange={(e) => setAgentQuery(e.target.value)}
                placeholder={isZh ? '搜索 Agent...' : 'Search Agents...'}
              />
            </div>
            <IconButton
              type="button"
              variant={onlyInstalled ? 'primary' : 'secondary'}
              size="sm"
              title={isZh ? '仅显示已安装' : 'Show installed only'}
              aria-label={isZh ? '仅显示已安装' : 'Show installed only'}
              icon={<RiFilter3Line size={13} aria-hidden="true" />}
              onClick={() => setOnlyInstalled((v) => !v)}
            />
          </div>

          <div className="otv-sc-list-meta">
            <span>
              {isZh ? '本机 Agent' : 'Local Agents'} · {filteredAgents.length}
            </span>
            <IconButton
              type="button"
              variant="ghost"
              size="xs"
              title={isZh ? '重新扫描' : 'Rescan'}
              aria-label={isZh ? '重新扫描' : 'Rescan'}
              icon={<RiRadarLine size={12} aria-hidden="true" />}
              onClick={() => void handleRefresh()}
            />
          </div>
        </div>

        <div className="otv-sc-list-scroll">
          {filteredAgents.map((agent) => {
            const active = !creating && !goSelected && activeAgent?.id === agent.id;
            return (
              <Button
                key={agent.id}
                type="button"
                variant="plain"
                className="otv-sc-list-item"
                data-active={active ? 'true' : 'false'}
                onClick={() => {
                  setCreating(false);
                  setSelectedId(agent.id);
                  setModelQuery('');
                  setAddingModel(false);
                }}
              >
                <AgentAvatar agent={agent} size="sm" />
                <span className="otv-sc-list-item-name">{agent.label}</span>
                {agent.installed && <span className="otv-sc-dot" title={isZh ? '已安装' : 'Installed'} />}
              </Button>
            );
          })}
        </div>

        <div className="otv-sc-list-footer">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="w-full"
            icon={<RiAddLine size={14} aria-hidden="true" />}
            onClick={() => setCreating(true)}
          >
            <span>{isZh ? '添加自定义 Agent' : 'Add custom Agent'}</span>
          </Button>
          <div className="otv-sc-list-footer-hint">
            {isZh
              ? '直接使用本机已安装的编码与导演 Agent，复用其已有登录态。'
              : 'Use the Agents installed on this computer with their own accounts.'}
          </div>
        </div>
      </div>

      {/* Right Column: Agent Setup & Model Picker */}
      <div className="otv-sc-detail-col">
        <div className="otv-sc-detail-inner">
          {!creating && (!goStatus?.enabled || goSelected) && (
            <AgentModelsPanel status={goStatus} setStatus={setGoStatus} />
          )}
          {creating ? (
            <>
              <div className="otv-sc-page-header">
                <h2 className="otv-sc-page-title">{isZh ? '添加自定义本机 Agent' : 'Add custom Local Agent'}</h2>
                <p className="otv-sc-page-desc">
                  {isZh
                    ? '绑定本机任意支持命令行的 AI Agent，Dispike Drama 会通过本地进程和 MCP 与其协作。'
                    : 'Register any CLI-based Agent installed on this computer to drive Dispike Drama canvases via MCP.'}
                </p>
              </div>
              <div className="otv-sc-card">
                <div className="otv-sc-card-pad">
                  <div className="otv-sc-form-grid">
                    <label className="otv-sc-field">
                      <span className="otv-sc-field-label">Agent ID</span>
                      <input
                        className="otv-sc-input"
                        value={customId}
                        onChange={(e) => setCustomId(e.target.value)}
                        placeholder="e.g. my-director"
                      />
                    </label>
                    <label className="otv-sc-field">
                      <span className="otv-sc-field-label">{isZh ? '显示名称' : 'Display name'}</span>
                      <input
                        className="otv-sc-input"
                        value={customLabel}
                        onChange={(e) => setCustomLabel(e.target.value)}
                        placeholder="My Local Director"
                      />
                    </label>
                    <label className="otv-sc-field">
                      <span className="otv-sc-field-label">{isZh ? '命令行可执行文件' : 'CLI binary'}</span>
                      <input
                        className="otv-sc-input"
                        value={customBin}
                        onChange={(e) => setCustomBin(e.target.value)}
                        placeholder="codex / agy / claude"
                      />
                    </label>
                    <label className="otv-sc-field">
                      <span className="otv-sc-field-label">{isZh ? '模型列表（逗号分隔）' : 'Models (comma-separated)'}</span>
                      <input
                        className="otv-sc-input"
                        value={customModels}
                        onChange={(e) => setCustomModels(e.target.value)}
                        placeholder="gpt-5.4, claude-opus-4.6"
                      />
                    </label>
                  </div>
                  <div className="otv-sc-row-actions" style={{ justifyContent: 'flex-end' }}>
                    <Button type="button" variant="secondary" size="sm" onClick={() => setCreating(false)}>
                      {isZh ? '取消' : 'Cancel'}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => void handleAddCustomAgent()}
                    >
                      {isZh ? '保存 Agent' : 'Save Agent'}
                    </Button>
                  </div>
                </div>
              </div>
            </>
          ) : !goSelected && activeAgent ? (
            <>
              {/* Header */}
              <div className="otv-sc-detail-header">
                <div className="otv-sc-detail-ident">
                  <AgentAvatar agent={activeAgent} size="lg" />
                  <div>
                    <div className="otv-sc-detail-title-row">
                      <h2 className="otv-sc-detail-title">{activeAgent.label}</h2>
                      {isDefaultAgent && (
                        <span className="otv-sc-pill otv-sc-pill--accent">
                          {isZh ? '默认' : 'Default'}
                        </span>
                      )}
                    </div>
                    <p className="otv-sc-detail-sub">
                      {isZh ? '本机 Agent' : 'Local Agent'}
                      {activeAgent.version ? ` · v${activeAgent.version}` : ''}
                    </p>
                  </div>
                </div>

                <span
                  className={
                    activeAgent.installed
                      ? 'otv-sc-pill otv-sc-pill--success'
                      : 'otv-sc-pill'
                  }
                >
                  {activeAgent.installed
                    ? isZh
                      ? '已安装'
                      : 'Installed'
                    : isZh
                      ? '未安装'
                      : 'Not installed'}
                </span>
              </div>

              {/* 1 · Install Agent */}
              <div className="otv-sc-card">
                <Button
                  type="button"
                  variant="plain"
                  className="otv-sc-card-head"
                  style={{ width: '100%', background: 'transparent', border: 0, cursor: 'pointer', textAlign: 'left' }}
                  onClick={() => setInstallOpen((v) => !v)}
                >
                  <span className="otv-sc-card-title">
                    {isZh ? '1 · 安装 Agent' : '1 · Install Agent'}
                  </span>
                  {installOpen ? <RiArrowUpSLine size={15} aria-hidden="true" /> : <RiArrowDownSLine size={15} aria-hidden="true" />}
                </Button>
                {installOpen && (
                  <div className="otv-sc-card-pad" style={{ borderTop: '1px solid var(--otv-border-subtle)' }}>
                    <div className="otv-sc-row-desc">
                      {activeAgent.installed
                        ? isZh
                          ? `已在本机检测到 ${activeAgent.label}。更新由该 Agent 自行管理。`
                          : `Agent found on this computer. Updates are managed by the Agent.`
                        : activeAgent.description ||
                          (isZh
                            ? `未在当前系统 PATH 中检测到 ${activeAgent.bin}，请先按官方指南安装。`
                            : `${activeAgent.bin} was not found on PATH. Follow the official guide to install it.`)}
                    </div>
                    <div className="otv-sc-row-actions">
                      {activeAgent.website && (
                        <a
                          href={activeAgent.website}
                          target="_blank"
                          rel="noreferrer"
                          data-odui-component="button"
                          className={buttonClasses('secondary', buttonSizes.sm)}
                        >
                          <RiExternalLinkLine size={13} aria-hidden="true" />
                          <span>{isZh ? '官方指南' : 'Official guide'}</span>
                        </a>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={refreshing}
                        icon={refreshing ? undefined : <RiRadarLine size={13} aria-hidden="true" />}
                        onClick={() => void handleRefresh()}
                      >
                        <span>{isZh ? '重新检测' : 'Check again'}</span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* 2 · Sign in */}
              <div className="otv-sc-card">
                <div className="otv-sc-card-pad">
                  <div className="otv-sc-section-bar">
                    <span className="otv-sc-card-title">{isZh ? '2 · 登录态' : '2 · Sign in'}</span>
                    <span
                      className={
                        activeAgent.auth === 'ready'
                          ? 'otv-sc-pill otv-sc-pill--success'
                          : 'otv-sc-pill'
                      }
                    >
                      {activeAgent.auth === 'ready'
                        ? isZh
                          ? '已登录'
                          : 'Signed in'
                        : isZh
                          ? '由 Agent 自行管理登录'
                          : 'Sign-in managed by Agent'}
                    </span>
                  </div>
                  <div className="otv-sc-row-desc">
                    {isZh
                      ? '在 Agent 自己的终端或客户端完成登录。Dispike Drama 不会复制或保存你的登录凭据。'
                      : "Sign in inside the Agent's own terminal. Dispike Drama never copies your login credentials."}
                  </div>
                  {activeAgent.loginHint && (
                    <div className="otv-sc-row-actions">
                      <span className="otv-sc-kbd">
                        <RiTerminalBoxLine size={12} style={{ marginRight: 'var(--od-space-6)' }} />
                        {activeAgent.loginHint}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* 3 · Agent model */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-10)' }}>
                <div className="otv-sc-section-bar">
                  <h3 className="otv-sc-section-title">
                    {isZh ? '3 · Agent 模型' : '3 · Agent model'}
                  </h3>
                  <div className="otv-sc-row-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={inspecting}
                      disabled={inspecting || !activeAgent.installed}
                      icon={inspecting ? undefined : <RiCrosshairLine size={13} aria-hidden="true" />}
                      onClick={() => void handleInspectActive()}
                    >
                      <span>{isZh ? '探测当前' : 'Inspect'}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={refreshing}
                      icon={refreshing ? undefined : <RiRadarLine size={13} aria-hidden="true" />}
                      onClick={() => void handleRefresh()}
                    >
                      <span>{isZh ? '扫描全部' : 'Rescan all'}</span>
                    </Button>
                    <IconButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      title={isZh ? '添加自定义模型 ID' : 'Add custom model ID'}
                      aria-label={isZh ? '添加自定义模型 ID' : 'Add custom model ID'}
                      icon={<RiAddLine size={14} aria-hidden="true" />}
                      onClick={() => setAddingModel((v) => !v)}
                    />
                  </div>
                </div>

                {followsGo && (
                  <div className="otv-sc-row-desc">
                    {isZh ? '已切到 OpenDesign GO，模型跟随 GO 设置' : 'Using OpenDesign GO. The model follows your GO settings.'}
                  </div>
                )}
                {addingModel && (
                  <div className="otv-sc-row-actions" style={{ width: '100%' }}>
                    <input
                      className="otv-sc-input"
                      style={{ flex: 1 }}
                      value={newModelId}
                      onChange={(e) => setNewModelId(e.target.value)}
                      placeholder={isZh ? '输入自定义模型 ID，例如 gpt-5.4' : 'Enter model ID, e.g. gpt-5.4'}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleAddCustomModel();
                      }}
                    />
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => void handleAddCustomModel()}
                    >
                      {isZh ? '添加' : 'Add'}
                    </Button>
                  </div>
                )}

                <div className="otv-sc-search-wrap">
                  <RiSearchLine size={13} />
                  <input
                    className="otv-sc-search-input"
                    value={modelQuery}
                    onChange={(e) => setModelQuery(e.target.value)}
                    placeholder={isZh ? '搜索模型...' : 'Search models...'}
                  />
                </div>

                <div className="otv-sc-agent-models">
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-sc-agent-model-row"
                    data-active={activeAgentSelectedModel === '' ? 'true' : 'false'}
                    onClick={() =>
                      setSelectedModelByAgent((prev) => ({ ...prev, [activeAgent.id]: '' }))
                    }
                  >
                    <AgentAvatar agent={activeAgent} size="md" />
                    <div className="otv-sc-model-main">
                      <div className="otv-sc-model-name">
                        {isZh ? '跟随 Agent 默认模型' : 'Follow Agent default'}
                      </div>
                      <div className="otv-sc-model-meta">
                        {isZh ? '使用该 Agent 自身配置的默认模型' : "Use the Agent's own default model"}
                      </div>
                    </div>
                    {activeAgentSelectedModel === '' && <RiCheckLine size={15} aria-hidden="true" />}
                  </Button>

                  {filteredAgentModels.map((item) => {
                    const modelId = item.id;
                    const chosen = activeAgentSelectedModel === modelId;
                    return (
                      <Button
                        key={modelId}
                        type="button"
                        variant="plain"
                        className="otv-sc-agent-model-row"
                        data-active={chosen ? 'true' : 'false'}
                        onClick={() =>
                          setSelectedModelByAgent((prev) => ({ ...prev, [activeAgent.id]: modelId }))
                        }
                      >
                        <ModelAvatar
                          modelId={modelId}
                          fallbackBrand={resolveAgentBrandId(activeAgent)}
                          size="md"
                        />
                        <div className="otv-sc-model-main">
                          <div className="otv-sc-model-name">{item.label}</div>
                          <div className="otv-sc-model-meta">
                            {modelId} · {item.source === 'custom' ? (isZh ? '自定义' : 'Custom') : isZh ? '已识别' : 'Discovered'}
                            {item.reasoning?.length
                              ? ` · ${item.reasoning.map((r) => formatReasoningLabel(r, isZh)).join('/')}`
                              : ''}
                          </div>
                        </div>
                        {chosen && <RiCheckLine size={15} aria-hidden="true" />}
                      </Button>
                    );
                  })}
                </div>

                {(() => {
                  const chosenObj = activeAgentModelItems.find((i) => i.id === activeAgentSelectedModel);
                  const levels = chosenObj?.reasoning ?? [];
                  if (!levels.length) return null;
                  return (
                    <div className="otv-sc-row-actions" style={{ flexWrap: 'wrap', paddingTop: 'var(--od-space-4)' }}>
                      <span className="otv-muted" style={{ fontSize: 'var(--od-text-sm)' }}>
                        {isZh ? '默认思考深度:' : 'Default thinking:'}
                      </span>
                      {levels.map((lvl) => {
                        const isSel = (activeAgentSelectedReasoning || levels[0]) === lvl;
                        return (
                          <Button variant="plain"
                            key={lvl}
                            type="button"
                            className={`otv-sc-btn ${isSel ? 'otv-sc-btn--primary' : ''}`}
                            style={{ height: 26, fontSize: 'var(--od-text-xs)' }}
                            onClick={() =>
                              setSelectedReasoningByAgent((prev) => ({ ...prev, [activeAgent.id]: lvl }))
                            }
                          >
                            {formatReasoningLabel(lvl, isZh)}
                          </Button>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {/* Bottom Action Bar */}
              <div className="otv-sc-row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div className="otv-sc-row-actions">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={!activeAgent.installed || activeAgent.isCustom}
                    onClick={() => void handleSetDefault()}
                  >
                    {isZh ? '设为默认 Agent' : 'Set as default Agent'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    icon={<RiFolderOpenLine size={13} aria-hidden="true" />}
                    disabled={!activeAgent.installed || activeAgent.isCustom}
                    onClick={() => void handleUseInProject()}
                  >
                    <span>{isZh ? '在当前项目中使用' : 'Use in this project'}</span>
                  </Button>
                </div>

                {activeAgent.isCustom && (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    icon={<RiDeleteBinLine size={13} aria-hidden="true" />}
                    onClick={async () => {
                      await deleteCustomAgent(activeAgent.id);
                      setSelectedId(localAgents.find((a) => a.id !== activeAgent.id)?.id ?? 'agy');
                      pushToast(isZh ? '已移除自定义 Agent' : 'Custom Agent removed', 'info');
                    }}
                  >
                    <span>{isZh ? '移除' : 'Remove'}</span>
                  </Button>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
