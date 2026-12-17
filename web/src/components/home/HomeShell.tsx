import RiSideBarLine from 'open-design-ui/icons/side-bar-line';
import { useDispikeAccount } from '../../dispike/account';
import { HOSTED } from '../../dispike/environment';
import { PortalContainer } from '../../productRoot';
import { use, useEffect, useLayoutEffect, useRef, useState } from 'react';
import RiKanbanView from 'open-design-ui/icons/kanban-view';
import RiAwardLine from 'open-design-ui/icons/award-line';
import RiBookOpenLine from 'open-design-ui/icons/book-open-line';
import RiChat3Line from 'open-design-ui/icons/chat-3-line';
import RiCloudLine from 'open-design-ui/icons/cloud-line';
import RiCoinsLine from 'open-design-ui/icons/coins-line';
import RiEditBoxLine from 'open-design-ui/icons/edit-box-line';
import RiKeyboardBoxLine from 'open-design-ui/icons/keyboard-box-line';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiLogoutBoxRLine from 'open-design-ui/icons/logout-box-r-line';
import RiMultiImageLine from 'open-design-ui/icons/multi-image-line';
import RiPaletteLine from 'open-design-ui/icons/palette-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import RiPriceTag3Line from 'open-design-ui/icons/price-tag-3-line';
import RiPuzzleLine from 'open-design-ui/icons/puzzle-line';
import RiQuestionLine from 'open-design-ui/icons/question-line';
import RiSettings3Line from 'open-design-ui/icons/settings-3-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiTranslate2 from 'open-design-ui/icons/translate-2';
import RiVipDiamondLine from 'open-design-ui/icons/vip-diamond-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import { Avatar } from 'open-design-ui/avatar';
import { Button } from 'open-design-ui/button';
import { DarkMode } from 'open-design-ui/dark-mode';
import { Divider } from 'open-design-ui/divider';
import { IconButton } from 'open-design-ui/icon-button';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { preloadHomeTab } from '../../router/lazyPages';
import { homeTabToPath, pathToHomeTab } from '../../router/paths';
import { showAccountAction, planLabel, showPricing, useAppStore, type HomeTab } from '../../store/useAppStore';
import { pricingLabels } from '../../i18n/pricing';
import { useI18n } from '../../store/useI18n';
import { trackUiClick } from '../../tracking/tracert';
import { canOpenPricingPage, useDisplayedWallet } from '../billing/Billing';
import { isHostChromeMode } from '../../utils/hostChrome';
import { formatWorkspaceScope } from '../../utils/accountBilling';
import { LazyBoundary } from '../common/RouteBoundary';
import './home-motion.css';

function sidebarPlanLabel(plan: string | undefined, isZh: boolean) {
  const tier = plan?.trim();
  if (!tier) return null;
  if (tier.toLowerCase() === 'free') return isZh ? '免费版' : 'Free plan';
  const name = tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase();
  return isZh ? `${name} 套餐` : `${name} plan`;
}

function SidebarUsage({ balance }: { balance?: number }) {
  const standalone = useAppStore(s => s.standalone);
  const syncFailed = useAppStore(s => s.standalone && s.accountStatus?.signedIn && !!s.accountStatus.billingSyncWarning);
  const hostBalance = useAppStore(s => s.billing.available ? s.billing.balance : null);
  const t = useI18n();
  const locale = useAppStore(s => s.locale);
  const amount = !standalone ? hostBalance : balance == null ? null : HOSTED ? balance.toFixed(2) : '$' + balance.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
  const value = amount ?? (syncFailed ? t.workspace.syncFailed : null);
  const description = value ? `${t.app.cloudBalance} ${value}` : t.app.usageDetails;

  return (
    <span
      className="otv-sidebar-usage"
      data-testid="account-usage"
      title={description}
      data-long-amount={(amount && amount.length > 6) || undefined}
    >
      {value ? HOSTED && amount !== null ? `Balance： ${amount}` : <><span>{t.app.sidebarBalance} </span>{value}</> : t.app.usageDetails}
    </span>
  );
}

export function HomeShell({ hostChrome: hostChromeProp }: { hostChrome?: boolean } = {}) {
  const portalContainer = use(PortalContainer);
  const hostChrome = hostChromeProp ?? (!portalContainer && isHostChromeMode());
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const location = useLocation();
  const navigate = useNavigate();

  const syncHomeRoute = useAppStore((s) => s.syncHomeRoute);
  const setLocale = useAppStore((s) => s.setLocale);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const providers = useAppStore((s) => s.providers);
  const accountAction = useAppStore(showAccountAction);
  const loginOpenDesign = useAppStore((s) => s.loginOpenDesign);
  const logoutOpenDesign = useAppStore((s) => s.logoutOpenDesign);
  const openModal = useAppStore((s) => s.openModal);
  const pricing = useAppStore(showPricing);
  const openPricingPage = useAppStore(s => s.openPricingPage);
  const plan = useAppStore(planLabel);
  const standalone = useAppStore(s => s.standalone);

  const { account: dispikeAccount } = useDispikeAccount();
  const hostedName = HOSTED ? dispikeAccount?.firstName : undefined;
  const wallet = useDisplayedWallet();
  const showWallet = pricing && canOpenPricingPage(standalone, hostChrome);
  const pricingLabel = showWallet ? pricingLabels[locale] : t.app.memberCenter;

  const [showUserMenu, setShowUserMenu] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const matchedTab = pathToHomeTab(location.pathname);
  const mainRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const media = window.matchMedia('(max-width: 720px)');
    if (!media.matches) { setMobileNavOpen(false); return; }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () => Array.from(navRef.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),[tabindex="0"]') ?? []).filter(el => el.getClientRects().length);
    focusable()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMobileNavOpen(false); return; }
      if (event.key !== 'Tab') return;
      const items = focusable(); const first = items[0]; const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    const onResize = () => { if (!media.matches) setMobileNavOpen(false); };
    document.addEventListener('keydown', onKeyDown);
    media.addEventListener('change', onResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      media.removeEventListener('change', onResize);
      menuButtonRef.current?.focus();
    };
  }, [mobileNavOpen]);

  // The scroll container survives navigation. Reset it only when changing sections.
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [matchedTab]);

  useEffect(() => {
    setMobileNavOpen(false);
    syncHomeRoute(matchedTab ?? 'home');
  }, [matchedTab, syncHomeRoute]);

  const mainNav: Array<{ id: HomeTab; label: string; icon: typeof RiEditBoxLine }> = [
    { id: 'home', label: t.app.home, icon: RiEditBoxLine },
    { id: 'remake', label: t.app.adaptDrama, icon: RiFilmLine },
    { id: 'interactive', label: t.app.interactiveFilm, icon: RiGitBranchLine },
    { id: 'projects', label: t.app.projects, icon: RiKanbanView },
    { id: 'assets', label: t.app.assets, icon: RiMultiImageLine },
    { id: 'mcp', label: t.app.mcp, icon: RiPlugLine },
    { id: 'plugins', label: t.app.plugins, icon: RiPuzzleLine },
  ];

  const communityNav: Array<{ id: HomeTab; label: string; icon: typeof RiBookOpenLine }> = [
    { id: 'featured', label: t.app.featured, icon: RiSparkling2Line },
    { id: 'skills', label: t.app.skills, icon: RiStackLine },
    { id: 'academy', label: t.app.academy, icon: RiBookOpenLine },
    { id: 'challenge', label: t.app.challenge, icon: RiAwardLine },
  ];

  const isZh = locale === 'zh-CN';
  const hasLocalByokKey = providers.some(
    (p) => p.enabled && p.kind !== 'opendesign-account' && Boolean(p.hasApiKey || p.apiKey?.trim()),
  );
  const scope = formatWorkspaceScope(accountStatus, isZh);
  const accountPlan = accountStatus?.signedIn ? sidebarPlanLabel(plan, isZh) : null;
  const avatarInitial = accountStatus?.signedIn
    ? (hostedName || accountStatus.displayName || accountStatus.email || 'O').slice(0, 1).toUpperCase()
    : 'L';
  const userLabel = accountStatus?.signedIn
    ? hostedName || accountStatus.displayName || accountStatus.email || 'Dispike'
    : standalone
      ? hasLocalByokKey
        ? t.app.byokMode
        : isZh
          ? '未登录 / 配置模型'
          : 'Not signed in · Connect models'
      : t.app.signIn;

  return (
    <div className="otv-home-shell" data-testid="home-shell">
      {!hostChrome && (
      <>
      <Button
        type="button"
        variant="secondary"
        ref={menuButtonRef}
        className="otv-mobile-navigation-toggle"
        aria-label={isZh ? '打开功能菜单' : 'Open navigation'}
        title={isZh ? '打开功能菜单' : 'Open navigation'}
        aria-expanded={mobileNavOpen}
        aria-controls="home-navigation"
        onClick={() => setMobileNavOpen(open => !open)}
      >
        <RiSideBarLine size={20} aria-hidden="true" />
      </Button>
      {mobileNavOpen && <button type="button" className="otv-mobile-navigation-backdrop" aria-label={isZh ? '关闭菜单' : 'Close menu'} onClick={() => setMobileNavOpen(false)} />}
      <aside ref={navRef} onClick={event => { if ((event.target as Element).closest('a[href]')) setMobileNavOpen(false); }} role={mobileNavOpen ? 'dialog' : undefined} aria-modal={mobileNavOpen || undefined} id="home-navigation" aria-label={isZh ? '功能导航' : 'Main navigation'} className="otv-home-sidebar" data-mobile-open={mobileNavOpen}>

        <Button type="button" variant="ghost" className="otv-mobile-navigation-close" onClick={() => setMobileNavOpen(false)}>{isZh ? '关闭菜单' : 'Close menu'}</Button>
        <div className="otv-sidebar-scroll">
          {mainNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.id}
                to={homeTabToPath(item.id)}
                end={item.id === 'home'}
                className={({ isActive }) => `otv-nav-item ${isActive ? 'active' : ''}`}
                data-testid={`nav-${item.id}`}
                onMouseEnter={() => void preloadHomeTab(item.id)}
                onFocus={() => void preloadHomeTab(item.id)}
                onClick={() =>
                  trackUiClick('sidebar', 'nav_item', {
                    option_value: item.id,
                    nav_target: item.id,
                  })
                }
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}

          <div className="otv-nav-section-label">{t.app.community}</div>
          {communityNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.id}
                to={homeTabToPath(item.id)}
                className={({ isActive }) => `otv-nav-item ${isActive ? 'active' : ''}`}
                data-testid={`nav-${item.id}`}
                onMouseEnter={() => void preloadHomeTab(item.id)}
                onFocus={() => void preloadHomeTab(item.id)}
                onClick={() =>
                  trackUiClick('sidebar', 'nav_item', {
                    option_value: item.id,
                    nav_target: item.id,
                  })
                }
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </div>

        <div className="otv-sidebar-footer" style={{ position: 'relative' }}>
          <NavLink
            to={homeTabToPath('usage')}
            className={({ isActive }) => `otv-nav-item ${isActive ? 'active' : ''}`}
            data-testid="nav-usage"
            onMouseEnter={() => void preloadHomeTab('usage')}
            onFocus={() => void preloadHomeTab('usage')}
            onClick={() =>
              trackUiClick('sidebar', 'nav_item', {
                option_value: 'usage',
                nav_target: 'usage',
              })
            }
          >
            <RiCoinsLine size={15} />
            <span>{t.app.creditsCost}</span>
          </NavLink>
          {(!standalone || pricing) && (showWallet ? (
            <NavLink
              to={homeTabToPath('pricing')}
              className={({ isActive }) => `otv-nav-item ${isActive ? 'active' : ''}`}
              data-testid="nav-pricing"
              onClick={() => openPricingPage('sidebar_pricing', true)}
            >
              <RiPriceTag3Line size={15} />
              <span>{pricingLabel}</span>
            </NavLink>
          ) : (
            <Button
              type="button"
              variant="plain"
              className="otv-nav-item otv-nav-item--member"
              disabled={!pricing}
              title={pricing ? undefined : t.app.hostBillingUnavailable}
              data-testid="sidebar-pricing-btn"
              onClick={() => {
                trackUiClick('sidebar', 'open_pricing', { hook_id: 'sidebar_pricing' });
                openModal('pricing', undefined, 'sidebar_pricing');
              }}
            >
              <span className="otv-nav-item--member-left">
                <RiVipDiamondLine size={15} />
                <span>{t.app.memberCenter}</span>
              </span>
              {!accountPlan && standalone && (
                <span className="otv-member-micro-pill">{accountStatus?.signedIn ? 'CLOUD' : '1/10'}</span>
              )}
            </Button>
          ))}

          {!accountStatus?.signedIn && (
            <Button
              type="button"
              variant="primary"
              size="md"
              style={{ width: '100%', justifyContent: 'center', marginTop: 'var(--od-space-4)' }}
              icon={<RiLoginBoxLine size={13} aria-hidden="true" />}
              disabled={!accountAction}
              title={accountAction ? undefined : t.app.hostSignInUnavailable}
              data-testid="sidebar-quick-signin-btn"
              onClick={() => void loginOpenDesign({ hookId: 'sidebar_signin' })}
            >
              <span>{t.app.signIn}</span>
            </Button>
          )}

          <Divider hairline="subtle" className="my-1.5 otv-sidebar-divider" />

          <Popover
            open={showUserMenu}
            onOpenChange={(nextOpen) => {
              if (nextOpen) trackUiClick('sidebar', 'open_account_menu');
              setShowUserMenu(nextOpen);
            }}
          >
            <div className="otv-sidebar-account">
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-nav-item otv-sidebar-user"
                    data-testid="sidebar-user-btn"
                  >
                    <Avatar className="otv-sidebar-avatar" size={28} variant="accent" fallback={avatarInitial} alt="" />
                    <span className="otv-sidebar-identity">
                      <span className="otv-sidebar-name" title={userLabel}>
                        {accountStatus?.signedIn
                          ? userLabel
                          : standalone
                            ? hasLocalByokKey
                              ? t.app.localKeys
                              : t.app.connectModels
                            : userLabel}
                      </span>
                      {accountPlan && <span className="otv-sidebar-plan" title={accountPlan}>{accountPlan}</span>}
                    </span>
                    <SidebarUsage
                      balance={
                        accountStatus?.signedIn
                          ? showWallet && wallet
                            ? wallet.balanceCents / 100
                            : accountStatus.billing?.balanceUsd
                          : undefined
                      }
                    />
                  </Button>
                }
              />
            </div>

            <PopoverContent
              container={portalContainer}
              placement="top-start"
              arrow={false}
              sideOffset={6}
              positionerClassName="otv-od-positioner"
              className="otv-user-popover"
            >
              {accountStatus?.signedIn && (
                <>
                  <div className="otv-user-pref-row">
                    <span className="otv-user-pref-title">
                      <RiCloudLine size={14} aria-hidden="true" />
                      {scope.isTeam
                        ? `${isZh ? '团队' : 'Team'} · ${scope.displayName}`
                        : 'Dispike'}
                    </span>
                  </div>
                  <Divider hairline="subtle" />
                </>
              )}
              <div className="otv-user-pref-row">
                <span className="otv-user-pref-title">
                  <RiPaletteLine size={14} aria-hidden="true" />
                  <span>{isZh ? '外观' : 'Theme'}</span>
                </span>
                <DarkMode
                  size="sm"
                  value={theme}
                  onValueChange={(mode) => {
                    trackUiClick('sidebar', 'switch_theme', { option_value: mode });
                    setTheme(mode);
                  }}
                  aria-label={isZh ? '切换主题模式' : 'Switch theme mode'}
                  labels={
                    isZh
                      ? { system: '跟随系统', light: '浅色', dark: '深色' }
                      : { system: 'System', light: 'Light', dark: 'Dark' }
                  }
                />
              </div>

              <div className="otv-user-pref-row">
                <span className="otv-user-pref-title">
                  <RiTranslate2 size={14} aria-hidden="true" />
                  <span>{t.app.language}</span>
                </span>
                <div className="otv-locale-segment" role="group" aria-label={t.app.language}>
                  <Button
                    type="button"
                    variant="plain"
                    className={`otv-locale-segment-btn ${locale === 'zh-CN' ? 'active' : ''}`}
                    onClick={() => {
                      trackUiClick('sidebar', 'switch_locale', { option_value: 'zh-CN' });
                      setLocale('zh-CN');
                    }}
                    data-testid="locale-zh-btn"
                  >
                    中文
                  </Button>
                  <Button
                    type="button"
                    variant="plain"
                    className={`otv-locale-segment-btn ${locale === 'en-US' ? 'active' : ''}`}
                    onClick={() => {
                      trackUiClick('sidebar', 'switch_locale', { option_value: 'en-US' });
                      setLocale('en-US');
                    }}
                    data-testid="locale-en-btn"
                  >
                    EN
                  </Button>
                </div>
              </div>

              <Divider hairline="subtle" />

              {pricing && (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-nav-item"
                  data-testid="sidebar-membership-btn"
                  onClick={() => {
                    setShowUserMenu(false);
                    if (showWallet) return openPricingPage('sidebar_pricing');
                    trackUiClick('sidebar', 'open_pricing', { hook_id: 'sidebar_pricing' });
                    openModal('pricing', undefined, 'sidebar_pricing');
                  }}
                >
                  <RiVipDiamondLine size={14} style={{ color: 'var(--otv-member-ink)' }} aria-hidden="true" />
                  <span>{pricingLabel}</span>
                </Button>
              )}
              <Button
                type="button"
                variant="plain"
                className="otv-nav-item"
                data-testid="sidebar-settings-btn"
                onClick={() => {
                  setShowUserMenu(false);
                  trackUiClick('sidebar', 'open_settings', { option_value: 'models' });
                  openModal('settings', 'models');
                }}
              >
                <RiSettings3Line size={14} aria-hidden="true" />
                <span>{t.app.settings}</span>
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-nav-item"
                data-testid="sidebar-shortcuts-btn"
                onClick={() => {
                  setShowUserMenu(false);
                  trackUiClick('sidebar', 'open_shortcuts');
                  openModal('shortcuts');
                }}
              >
                <RiKeyboardBoxLine size={14} aria-hidden="true" />
                <span>{t.app.shortcuts}</span>
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-nav-item"
                data-testid="sidebar-feedback-btn"
                onClick={() => {
                  setShowUserMenu(false);
                  trackUiClick('sidebar', 'open_feedback');
                  openModal('settings', 'feedback');
                }}
              >
                <RiChat3Line size={14} aria-hidden="true" />
                <span>{t.app.feedback}</span>
              </Button>
              <Divider hairline="subtle" />
              {accountAction && (accountStatus?.signedIn ? (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-nav-item"
                  onClick={() => {
                    setShowUserMenu(false);
                    void logoutOpenDesign();
                  }}
                >
                  <RiLogoutBoxRLine size={14} aria-hidden="true" />
                  <span>{t.app.signOut}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-nav-item"
                  onClick={() => {
                    setShowUserMenu(false);
                    void loginOpenDesign({ hookId: 'sidebar_signin' });
                  }}
                >
                  <RiLoginBoxLine size={14} aria-hidden="true" />
                  <span>{t.app.signIn}</span>
                </Button>
              ))}
            </PopoverContent>
          </Popover>
        </div>
      </aside>
      </>
      )}

      <main
        ref={mainRef}
        className="otv-home-main"
        style={hostChrome ? { padding: 'var(--od-space-16) var(--od-space-20)' } : undefined}
      >
        <div className="otv-home-container">
          {hostChrome && (matchedTab === 'academy' || matchedTab === 'featured' || matchedTab === 'challenge') && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)', marginBottom: 'var(--od-space-14)' }}>
              {communityNav.map((item) => {
                const Icon = item.icon;
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant={matchedTab === item.id ? 'primary' : 'secondary'}
                    size="md"
                    onMouseEnter={() => void preloadHomeTab(item.id)}
                    onFocus={() => void preloadHomeTab(item.id)}
                    onClick={() => {
                      trackUiClick('sidebar', 'nav_item', {
                        option_value: item.id,
                        nav_target: item.id,
                        trigger: 'host_pills',
                      });
                      void navigate(homeTabToPath(item.id));
                    }}
                  >
                    <Icon size={13} aria-hidden="true" />
                    <span>{item.label}</span>
                  </Button>
                );
              })}
            </div>
          )}
          <LazyBoundary
            variant="content"
            resetKey={location.pathname}
            onGoHome={() => void navigate('/')}
          >
            <Outlet />
          </LazyBoundary>
        </div>
      </main>

      <IconButton
        type="button"
        variant="plain"
        className="otv-home-help-fab"
        title={t.app.help}
        aria-label={t.app.help}
        icon={<RiQuestionLine size={16} aria-hidden="true" />}
        onClick={() => {
          trackUiClick('sidebar', 'open_help');
          openModal('help');
        }}
      />
    </div>
  );
}
