import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'open-design-ui/fonts.css';
import 'open-design-ui/styles.css';
import './styles/tokens.css';
import './styles/global.css';
import './components/billing/billing.css';
import { HostedApp, installChargeConfirmation } from './dispike/HostedApp';
import { getHost } from './host';
import { initializeStore, useAppStore } from './store/useAppStore';
import { localPreferences } from './store/preferences';
import { installVitePreloadErrorHandler } from './utils/lazyWithRetry';
import { installGlobalClientDiagnostics } from './diagnostics/clientDiagnostics';

installChargeConfirmation();
installVitePreloadErrorHandler();
installGlobalClientDiagnostics();
initializeStore(localPreferences());
window.addEventListener('opentv:service-offline', () => {
  const { locale, pushToast } = useAppStore.getState();
  const shortcut = getHost().platform === 'darwin' ? '⌘R' : 'Ctrl+R';
  pushToast(locale === 'zh-CN'
    ? `本地服务已离线，按 ${shortcut} 重试`
    : `Local service offline. Press ${shortcut} to retry.`, 'error');
});
window.addEventListener('opentv:service-recovered', () => {
  const { locale, pushToast } = useAppStore.getState();
  pushToast(locale === 'zh-CN' ? '本地服务已恢复' : 'Local service restored');
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HostedApp />
  </StrictMode>,
);
