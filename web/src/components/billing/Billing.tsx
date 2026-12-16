import { HOSTED } from '../../dispike/environment';
import { useDispikeAccount } from '../../dispike/account';
/// <reference types="vite/client" />
import { rechargeIntentUrl } from '@shared/link-billing';
import {
  buildFallbackPricingConfig,
  DEFAULT_FIRST_TOPUP_BONUS_PERCENT,
  DEFAULT_PRESETS_USD,
  DEFAULT_MIN_CUSTOM_USD,
  type OpenTvPricingCmsConfig,
  type RepeatBonusTier,
} from '@shared/prism-pricing';
import { apiFetch } from '../../api/transport';
import { external, getHost } from '../../host';
import { isHostChromeMode } from '../../utils/hostChrome';
import { createBalancePolling } from './balancePolling';
import { pricingText } from '../../i18n/pricing';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import RiInformationLine from 'open-design-ui/icons/information-line';
import { useAppStore } from '../../store/useAppStore';
import { repeatPercent } from './bonus';

export const amounts = [...DEFAULT_PRESETS_USD];
export const preview = import.meta.env.DEV && import.meta.env.MODE === 'pricing';
declare const __OPENTV_MOUNTED__: boolean;
const mounted = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;
export function canOpenPricingPage(standalone: boolean, hostChrome = false) {
  return !mounted && standalone && !hostChrome && !isHostChromeMode();
}
export const usd = (value: number) => '$' + value.toLocaleString('en-US', { maximumFractionDigits: 2 });
type Wallet = {
  workspaceId: string;
  workspaceName: string;
  balanceCents: number;
  firstTopUp?: boolean;
  canRecharge?: boolean;
  repeatCampaign?: { startsAt: string; endsBefore: string };
  firstRechargeMaxUsd?: number;
  bonusCents?: Record<number, number>;
};
const scenario = preview ? new URLSearchParams(window.location.search).get('account') : null;
const guestPreview = scenario === 'guest';
const sample: Wallet = {
  workspaceId: 'preview', workspaceName: 'Personal workspace', balanceCents: 2000,
  firstTopUp: scenario !== 'repeat' && scenario !== 'inactive', bonusCents: {},
  repeatCampaign: scenario === 'repeat' ? { startsAt: '2000-01-01T00:00:00Z', endsBefore: '2100-01-01T00:00:00Z' } : undefined,
};

export interface OfferOptions {
  firstBonusPercent?: number;
  repeatTiers?: readonly RepeatBonusTier[];
}

export function useOffers(wallet?: Wallet, options?: OfferOptions) {
  const [now, setNow] = useState(Date.now);
  const campaign = wallet?.repeatCampaign;
  const firstBonusPercent = options?.firstBonusPercent ?? DEFAULT_FIRST_TOPUP_BONUS_PERCENT;
  const activeRepeatTiers = options?.repeatTiers;
  useEffect(() => {
    if (!campaign) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [campaign]);
  const repeat = !!wallet && !wallet.firstTopUp && !!campaign &&
    Date.parse(campaign.startsAt) <= now && now < Date.parse(campaign.endsBefore);
  function bonusFor(amount: number) {
    if (!wallet) return undefined;
    if (wallet.firstTopUp && wallet.firstRechargeMaxUsd != null && amount > wallet.firstRechargeMaxUsd) return undefined;
    if (campaign && !repeat && !wallet.firstTopUp) return 0;
    const quoted = wallet.bonusCents?.[amount];
    if (quoted != null) return quoted;
    if (repeat) return Math.round(amount * repeatPercent(amount, activeRepeatTiers));
    if (wallet.firstTopUp && (preview || wallet.firstRechargeMaxUsd != null)) {
      return Math.round(amount * firstBonusPercent);
    }
    return wallet.firstTopUp ? undefined : 0;
  }
  return { repeat, bonusFor };
}

export function usePricingCms(locale: string): OpenTvPricingCmsConfig {
  const [loaded, setLoaded] = useState<{ locale: string; config: OpenTvPricingCmsConfig }>();
  useEffect(() => {
    const controller = new AbortController();
    apiFetch(`/pricing/config?locale=${encodeURIComponent(locale)}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: OpenTvPricingCmsConfig | null) => {
        if (!controller.signal.aborted && data && Array.isArray(data.presetsUsd) && data.presetsUsd.length > 0) {
          setLoaded({ locale, config: data });
        }
      })
      .catch(() => {
        // fail-open: keep bundled fallback defaults when local server or Prism CMS is offline.
      });
    return () => controller.abort();
  }, [locale]);
  return loaded?.locale === locale ? loaded.config : buildFallbackPricingConfig('prod', locale);
}

function useDispikeWallet() {
  const { account, refresh } = useDispikeAccount();
  const locale = useAppStore(s => s.locale);
  const t = pricingText(locale);
  const wallet: Wallet | undefined = account && account.credits !== null ? { workspaceId: account.userId, workspaceName: account.firstName || 'Dispike', balanceCents: account.credits * 100, canRecharge: true, firstTopUp: false } : undefined;
  return { wallet, busy: false, signedIn: !!account, stale: !!account && !wallet, locale, t,
    refresh: () => { void refresh(); }, checkout: async (_amount: number) => { window.open('https://dispike.com/dashboard/billing', '_blank', 'noopener,noreferrer'); } };
}

function useWallet() {
  if (HOSTED) return useDispikeWallet();
  const account = useAppStore(s => s.accountStatus);
  const standalone = useAppStore(s => s.standalone);
  const toast = useAppStore(s => s.pushToast);
  const locale = useAppStore(s => s.locale);
  const t = pricingText(locale);
  const enabled = useAppStore(s => s.runtimeConfig.featureFlags.pricingPageEnabled) && canOpenPricingPage(standalone);
  const signedIn = preview ? !guestPreview : !!account?.signedIn;
  const workspaceConfirmationRequired = !preview && Boolean(account?.workspaceConfirmationRequired);
  const scope = signedIn ? account?.accountScope : undefined;
  const workspaceId = account?.workspaceId;
  const [result, setResult] = useState<{ scope: string; wallet?: Wallet; stale: boolean }>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const polling = useRef<ReturnType<typeof createBalancePolling> | null>(null);
  const cached = !workspaceConfirmationRequired && scope && result?.scope === scope && result.wallet?.workspaceId === workspaceId
    ? result.wallet
    : undefined;
  const wallet = preview ? (guestPreview ? undefined : sample) : cached;
  const stale = !preview && signedIn && (workspaceConfirmationRequired || !scope || !workspaceId || (result?.scope === scope && result?.stale === true));
  useEffect(() => {
    setResult(undefined);
    if (!enabled || preview || !scope || !workspaceId || workspaceConfirmationRequired) return;
    const controller = createBalancePolling({
      window, document,
      async refresh(signal) {
        try {
          const res = await apiFetch('/billing/balance', {
            signal, headers: { 'X-OpenTV-Account-Scope': scope }, cache: 'no-store',
          });
          if (signal.aborted) return;
          if ([401, 403, 409].includes(res.status)) {
            setResult({ scope, stale: true });
            return;
          }
          if (!res.ok) throw Error();
          const data: Wallet = await res.json();
          if (signal.aborted) return;
          if (data.workspaceId !== workspaceId || !Number.isSafeInteger(data.balanceCents)) {
            setResult({ scope, stale: true });
            return;
          }
          setResult({ scope, wallet: data, stale: false });
          return data.balanceCents;
        } catch {
          if (!signal.aborted) setResult(prev => ({ scope, wallet: prev?.scope === scope ? prev.wallet : undefined, stale: true }));
        }
      },
    });
    polling.current = controller;
    return () => {
      controller.dispose();
      polling.current = null;
    };
  }, [enabled, scope, workspaceId, workspaceConfirmationRequired]);

  async function checkout(amount: number) {
    if (!enabled || lock.current || !Number.isSafeInteger(amount) || !Number.isSafeInteger(amount * 100) || amount < DEFAULT_MIN_CUSTOM_USD) return;
    if (guestPreview) return toast(t.guest);
    if (preview) return toast(t.demo.replace('{amount}', usd(amount)));
    if (!signedIn) return useAppStore.getState().loginOpenDesign({ hookId: 'pricing_modal_signin' });
    if (!wallet?.canRecharge || !scope || stale || workspaceConfirmationRequired) return toast(t.unavailable, 'error');
    lock.current = true;
    setBusy(true);
    const controller = polling.current;
    let tab: Window | null = null;
    try {
      const host = getHost();
      const native = host.available(external);
      if (!native) {
        // Reserve the tab while the click still has transient user activation.
        tab = window.open('about:blank', '_blank');
        if (!tab) throw new Error('Top-up tab blocked');
        tab.opener = null;
        const meta = tab.document.createElement('meta');
        meta.name = 'referrer';
        meta.content = 'no-referrer';
        tab.document.head.append(meta);
      }
      const res = await apiFetch('/billing/recharge', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OpenTV-Account-Scope': scope },
        body: JSON.stringify({ workspaceId: wallet.workspaceId, amountUsd: amount }),
      });
      if (!res.ok) {
        if (controller === polling.current) {
          setResult({ scope, stale: true });
          controller?.refresh();
        }
        throw Error();
      }
      const { intentId, loginBaseUrl } = await res.json();
      if (!controller || controller !== polling.current) return;
      if (typeof intentId !== 'string' || !intentId.trim()) throw Error();
      const url = rechargeIntentUrl(intentId, typeof loginBaseUrl === 'string' ? loginBaseUrl : undefined);
      if (native) {
        const opened = await host.invoke<{ ok: boolean }>(external, 'openExternal', { url });
        if (!opened.ok || !opened.data.ok) throw Error();
      } else {
        if (!tab || tab.closed || tab.location.href !== 'about:blank') throw new Error('Top-up tab unavailable');
        tab.location.replace(url);
        tab = null;
      }
      controller.markCheckout();
    } catch {
      if (controller === polling.current) toast(t.unavailable, 'error');
    } finally {
      tab?.close();
      lock.current = false;
      setBusy(false);
    }
  }
  return { wallet, busy: busy || !enabled, checkout, locale, t, signedIn, stale, refresh: () => polling.current?.refresh() };
}

const Billing = createContext<ReturnType<typeof useWallet> | null>(null);
function StandaloneBilling({ children }: { children: ReactNode }) {
  return <Billing.Provider value={useWallet()}>{children}</Billing.Provider>;
}

export function BillingProvider({ children }: { children: ReactNode }) {
  return mounted ? children : <StandaloneBilling>{children}</StandaloneBilling>;
}

export function useDisplayedWallet() {
  return useContext(Billing)?.wallet;
}
export function useBilling() {
  const billing = useContext(Billing);
  if (!billing) throw Error('Missing BillingProvider');
  return billing;
}

export const WalletBalance = mounted ? () => null : StandaloneWalletBalance;

function StandaloneWalletBalance() {
  const billing = useContext(Billing);
  if (!billing) return null;
  const { wallet, t, signedIn } = billing;
  const hint = t.balanceHint;
  return <div className="tv-balance">
    <strong tabIndex={0}>
      <span>{t.balance} · </span>
      {wallet ? (HOSTED ? (wallet.balanceCents / 100).toLocaleString() + ' Credits' : '$' + (wallet.balanceCents / 100).toFixed(2)) : '—'}
      <RiInformationLine size={14} />
      <small role="tooltip">{signedIn ? hint : (t.signIn)}</small>
    </strong>
  </div>;
}
