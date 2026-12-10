import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { getUiLanguage, setUiLanguage, subscribeUiLanguage, t, uiMessage } from '@shared/uiLanguage';
import { sendToBackground } from '@shared/messaging';
import type { FeatureTab } from '@shared/types/tab';
import { AiResultDrawer } from './components/ai/AiResultDrawer';
import { AiSettingsModal } from './components/ai/AiSettingsModal';
import { NetworkPanel } from './components/network/NetworkPanel';
import { PerformancePanel } from './components/performance/PerformancePanel';
import { RecorderPanel } from './components/recorder/RecorderPanel';
import { ScreenshotPanel } from './components/screenshot/ScreenshotPanel';
import { StoragePanel } from './components/storage/StoragePanel';
import { useActionRecorder } from './hooks/useActionRecorder';
import { useAiAssistant } from './hooks/useAiAssistant';
import {
  REDOCK_FEATURE_KEY_PREFIX,
  useExtensionBridge,
} from './hooks/useExtensionBridge';
import { useNetworkInspector } from './hooks/useNetworkInspector';
import { usePerformanceInspector } from './hooks/usePerformanceInspector';
import { useScreenshotCapture } from './hooks/useScreenshotCapture';
import { useStorageInspector } from './hooks/useStorageInspector';

interface TabMeta {
  id: FeatureTab;
  label: string;
  title: [string, string];
}

const FEATURE_TABS: TabMeta[] = [
  {
    id: 'network',
    label: 'Network',
    title: ['HTTP 요청/응답 실시간 캡처 및 필터 검사', 'Capture, filter, and inspect HTTP requests and responses'],
  },
  {
    id: 'storage',
    label: 'Storage',
    title: ['Cookies, LocalStorage, SessionStorage 조회 및 편집', 'Inspect and edit cookies, localStorage, and sessionStorage'],
  },
  {
    id: 'performance',
    label: 'Performance',
    title: ['Navigation Timing, Core Web Vitals, 리소스 성능 분석', 'Analyze Navigation Timing, Core Web Vitals, and resource performance'],
  },
  {
    id: 'screenshot',
    label: 'Capture',
    title: ['전체 페이지(Full-page) 스크롤 캡처 및 고해상도 PNG 병합', 'Capture the full page as a high-resolution PNG'],
  },
  {
    id: 'recorder',
    label: 'Recorder',
    title: ['브라우저 액션 녹화 및 JSON / Playwright / Puppeteer / 동영상 내보내기', 'Record actions and export JSON, Playwright, Puppeteer, or video'],
  },
];

const VALID_TAB_IDS = new Set<FeatureTab>(FEATURE_TABS.map((t) => t.id));

export function App() {
  const language = useSyncExternalStore(subscribeUiLanguage, getUiLanguage);
  const [languageSaveError, setLanguageSaveError] = useState(false);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  function toggleLanguage() {
    setLanguageSaveError(false);
    void setUiLanguage(language === 'ko' ? 'en' : 'ko').catch(() => setLanguageSaveError(true));
  }

  const {
    connected,
    activeTab,
    isDetached,
    pinnedTabId,
    sourceWindowId,
    initialFeatureTab,
    currentWindowId,
    pinnedTabClosed,
    subscribe,
    refreshActiveTab,
  } = useExtensionBridge();

  const [selectedTab, setSelectedTab] = useState<FeatureTab>(
    initialFeatureTab ?? 'network',
  );
  const [isDockTransitioning, setIsDockTransitioning] = useState(false);
  const [dockError, setDockError] = useState<string | null>(null);

  // Restore feature tab seamlessly when re-docking from a detached popup back into the Side Panel
  useEffect(() => {
    if (isDetached || currentWindowId === undefined) return;
    if (typeof chrome === 'undefined' || !chrome.storage?.session) return;

    const key = `${REDOCK_FEATURE_KEY_PREFIX}${currentWindowId}`;
    void chrome.storage.session
      .get(key)
      .then((stored) => {
        const nextTab = stored[key] as FeatureTab | undefined;
        if (nextTab && VALID_TAB_IDS.has(nextTab)) {
          setSelectedTab(nextTab);
          void chrome.storage.session.remove(key).catch(() => {});
        }
      })
      .catch(() => {});
  }, [isDetached, currentWindowId]);

  // Keep OS window title descriptive when multiple detached per-tab DevLens windows are open
  useEffect(() => {
    if (!isDetached) {
      document.title = 'DevLens';
      return;
    }
    const idLabel = pinnedTabId !== undefined ? `Tab #${pinnedTabId}` : 'Detached';
    const pageTitle = activeTab?.title?.trim();
    document.title = pageTitle
      ? `DevLens · ${pageTitle} (${idLabel})`
      : `DevLens (${idLabel})`;
  }, [isDetached, pinnedTabId, activeTab?.title]);

  const networkInspector = useNetworkInspector({
    activeTab,
    connected,
    subscribe,
  });

  const storageInspector = useStorageInspector({
    activeTab,
    connected,
    isActive: selectedTab === 'storage',
    subscribe,
  });

  const performanceInspector = usePerformanceInspector({
    activeTab,
    connected,
    isActive: selectedTab === 'performance',
    subscribe,
  });

  const screenshotCapture = useScreenshotCapture({
    activeTab,
    connected,
    subscribe,
  });

  const actionRecorder = useActionRecorder({
    activeTab,
    connected,
    subscribe,
  });

  const aiAssistant = useAiAssistant({
    activeTab,
    connected,
    subscribe,
  });

  const handleUndockToNewWindow = useCallback(async () => {
    if (!activeTab || isDockTransitioning) return;
    setDockError(null);
    setIsDockTransitioning(true);
    try {
      const res = await sendToBackground('SYSTEM:OPEN_DETACHED_WINDOW', {
        tabId: activeTab.tabId,
        sourceWindowId: activeTab.windowId,
        featureTab: selectedTab,
      });
      if (!res.ok) {
        setDockError(res.error.message);
        return;
      }
      // Close the right-hand Side Panel so DevLens cleanly pops out into its own window
      window.close();
    } finally {
      setIsDockTransitioning(false);
    }
  }, [activeTab, isDockTransitioning, selectedTab]);

  const handleRedockToSidePanel = useCallback(() => {
    if (isDockTransitioning) return;
    setDockError(null);

    const targetWindowId = activeTab?.windowId ?? sourceWindowId;
    if (targetWindowId === undefined) {
      setDockError('오른쪽 사이드 패널을 열 대상 브라우저 창을 찾을 수 없습니다.');
      return;
    }
    if (typeof chrome === 'undefined' || !chrome.sidePanel?.open) {
      setDockError('현재 브라우저 버전에서 사이드 패널 열기 API를 지원하지 않습니다.');
      return;
    }

    setIsDockTransitioning(true);

    // IMPORTANT: Call chrome.sidePanel.open() synchronously inside the click handler
    // BEFORE any await so Chrome's strict user-gesture check always succeeds.
    const openPromise = chrome.sidePanel.open({ windowId: targetWindowId });

    // Persist active feature tab so the re-docked Side Panel opens on the exact same module
    if (chrome.storage?.session) {
      const key = `${REDOCK_FEATURE_KEY_PREFIX}${targetWindowId}`;
      void chrome.storage.session.set({ [key]: selectedTab }).catch(() => {});
    }

    // Bring the pinned tab & its browser window to focus cleanly
    if (pinnedTabId !== undefined && !pinnedTabClosed) {
      void chrome.tabs.update(pinnedTabId, { active: true }).catch(() => {});
    }
    void chrome.windows.update(targetWindowId, { focused: true }).catch(() => {});

    void openPromise
      .then(() => {
        window.close();
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        setDockError(
          `오른쪽 창에 붙이지 못했습니다 (원래 브라우저 창이 닫혔을 수 있습니다): ${msg}`,
        );
        setIsDockTransitioning(false);
      });
  }, [
    activeTab?.windowId,
    sourceWindowId,
    isDockTransitioning,
    selectedTab,
    pinnedTabId,
    pinnedTabClosed,
  ]);

  return (
    <div className="shell">
      <header className="header">
        <div className="brand">
          <span className="brand-dot" />
          <h1>DevLens</h1>
          <span className="version">v0.1</span>
        </div>

        <div className="header-right">
          {aiAssistant.session && !aiAssistant.isDrawerOpen && (
            <button
              type="button"
              className="ai-header-btn ai-header-result-btn"
              onClick={aiAssistant.openDrawer}
              title={t('최근 AI 분석 결과 다시 열기', 'Reopen the latest AI analysis')}
            >
              <span aria-hidden="true">✦</span>
              <span>{aiAssistant.isStreaming ? t('분석 중...', 'Analyzing…') : t('결과', 'Results')}</span>
            </button>
          )}
          <button
            type="button"
            className={`ai-header-btn ${aiAssistant.isConfigured ? 'is-ready' : ''}`}
            onClick={aiAssistant.openSettings}
            title={
              aiAssistant.isConfigured
                ? t(`AI 설정 (${aiAssistant.activeProviderLabel} 연결됨)`, `AI settings (${aiAssistant.activeProviderLabel} connected)`)
                : t('AI 어시스턴트 설정 (Gemini / OpenAI / Claude BYOK)', 'AI assistant settings (Gemini / OpenAI / Claude BYOK)')
            }
          >
            <span aria-hidden="true">✦</span>
            <span>AI</span>
            {aiAssistant.isConfigured && (
              <span className="ai-ready-dot" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="dock-toggle-btn language-toggle"
            onClick={toggleLanguage}
            lang={language === 'ko' ? 'en' : 'ko'}
            aria-label={t('Switch to English', '한국어로 전환')}
            title={t('Switch to English', '한국어로 전환')}
          >
            <span lang="ko" className={language === 'ko' ? 'current-language' : ''}>한</span>
            <span aria-hidden="true">/</span>
            <span lang="en" className={language === 'en' ? 'current-language' : ''}>EN</span>
          </button>

          {isDetached ? (
            <button
              type="button"
              className="dock-toggle-btn dock-btn-redock"
              onClick={handleRedockToSidePanel}
              disabled={isDockTransitioning}
              title={t('이 창을 닫고 원래 브라우저 창의 오른쪽 사이드 패널로 다시 붙입니다', 'Dock DevLens in the original browser window')}
            >
              <span aria-hidden="true">⇥</span>
              <span>{t('오른쪽 붙이기', 'Dock')}</span>
            </button>
          ) : (
            <button
              type="button"
              className="dock-toggle-btn"
              onClick={() => void handleUndockToNewWindow()}
              disabled={!connected || !activeTab || isDockTransitioning}
              title={t('현재 탭 전용 DevLens를 독립된 새 창으로 띄웁니다 (탭마다 여러 창 가능)', 'Open a separate DevLens window pinned to this tab')}
            >
              <span aria-hidden="true">↗</span>
              <span>{t('새 창', 'New window')}</span>
            </button>
          )}

          <span
            className={`status-badge ${connected ? 'status-online' : 'status-offline'}`}
            title={
              connected
                ? t('Background Service Worker 연결됨', 'Connected to the background service worker')
                : t('Background Service Worker 연결 끊김', 'Disconnected from the background service worker')
            }
          >
            {connected ? 'Connected' : 'Offline'}
          </span>
        </div>
      </header>

      {languageSaveError && (
        <div className="net-banner banner-warn" role="status">
          {t('언어를 전환했지만 설정을 저장하지 못했습니다.', 'The language switched, but the preference could not be saved.')}
        </div>
      )}

      {dockError && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{uiMessage(dockError)}</span>
          <button
            type="button"
            className="stg-banner-close"
            onClick={() => setDockError(null)}
            aria-label={t('도킹 오류 닫기', 'Dismiss dock error')}
          >
            ✕
          </button>
        </div>
      )}

      {isDetached && pinnedTabClosed && (
        <div className="net-banner banner-warn" role="status">
          <span className="net-banner-text">
            {t(
              `연결되어 있던 탭(Tab #${pinnedTabId})이 닫혔습니다. 이미 수집한 데이터는 계속 확인하거나 내보낼 수 있습니다.`,
              `Tab #${pinnedTabId} closed. You can still inspect and export the data you collected.`,
            )}
          </span>
          <button
            type="button"
            className="net-banner-retry"
            onClick={() => window.close()}
          >
            {t('창 닫기', 'Close window')}
          </button>
        </div>
      )}

      <section className="tab-bar-info" aria-label={t('활성 탭 정보', 'Active Tab Context')}>
        <div className="tab-meta">
          <div className="tab-title" title={activeTab?.title ?? ''}>
            {activeTab
              ? activeTab.title
              : isDetached && pinnedTabClosed
                ? t(`Tab #${pinnedTabId} (닫힘)`, `Tab #${pinnedTabId} (closed)`)
                : t('활성 탭을 찾을 수 없습니다', 'No active tab detected')}
          </div>
          <div className="tab-url" title={activeTab?.url ?? ''}>
            {activeTab?.url ||
              (isDetached && pinnedTabClosed
                ? t('원본 브라우저 탭이 종료되었습니다', 'The original browser tab has closed')
                : t('검사할 HTTP 또는 HTTPS 탭을 여세요', 'Open an HTTP or HTTPS tab to inspect'))}
          </div>
        </div>
        <div className="tab-bar-right">
          {isDetached && pinnedTabId !== undefined && (
            <span
              className="pin-tab-pill"
              title={t(`이 창은 다른 탭으로 전환해도 Tab #${pinnedTabId}에 고정됩니다`, `This window stays pinned to Tab #${pinnedTabId} when you switch tabs`)}
            >
              {t(`Tab #${pinnedTabId} 고정`, `Pinned to Tab #${pinnedTabId}`)}
            </span>
          )}
          <button
            type="button"
            className="tab-refresh-btn"
            onClick={() => void refreshActiveTab()}
            disabled={!connected}
            title={t('대상 탭 정보 새로고침', 'Refresh target tab details')}
            aria-label={t('대상 탭 정보 새로고침', 'Refresh target tab context')}
          >
            ↻
          </button>
          <span
            className={`inspect-pill ${
              activeTab?.isInspectable ? 'pill-ok' : 'pill-warn'
            }`}
          >
            {activeTab?.isInspectable ? 'Inspectable' : 'Restricted'}
          </span>
        </div>
      </section>

      <nav
        className="feature-nav"
        role="tablist"
        aria-label={t('DevLens 검사 도구', 'DevLens Inspector Modules')}
      >
        {FEATURE_TABS.map((tab) => {
          const isSelected = selectedTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`devlens-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`devlens-panel-${tab.id}`}
              className={`nav-btn ${isSelected ? 'active' : ''}`}
              onClick={() => setSelectedTab(tab.id)}
              title={t(...tab.title)}
            >
              <span className="nav-btn-label">{tab.label}</span>
              {tab.id === 'network' && networkInspector.capturing && (
                <span
                  className="nav-live-dot"
                  aria-label={t('Network 캡처 중', 'Network capturing active')}
                />
              )}
              {tab.id === 'performance' && performanceInspector.isRemeasuring && (
                <span
                  className="nav-live-dot nav-live-dot-accent"
                  aria-label={t('Performance 다시 측정 중', 'Performance re-measuring')}
                />
              )}
              {tab.id === 'screenshot' && screenshotCapture.isCapturing && (
                <span
                  className="nav-live-dot nav-live-dot-accent"
                  aria-label={t('전체 페이지 캡처 중', 'Full-page screenshot capturing')}
                />
              )}
              {tab.id === 'recorder' &&
                actionRecorder.status === 'recording' && (
                  <span
                    className="nav-live-dot nav-live-dot-pulse"
                    aria-label={t('액션 녹화 중', 'Action recording active')}
                  />
                )}
              {tab.id === 'recorder' && actionRecorder.status === 'paused' && (
                <span
                  className="nav-live-dot nav-live-dot-warn"
                  aria-label={t('액션 녹화 일시정지', 'Action recording paused')}
                />
              )}
              {tab.id === 'recorder' && actionRecorder.isReplaying && (
                <span
                  className="nav-live-dot nav-live-dot-accent"
                  aria-label={t('액션 재생 중', 'Action replay running')}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Keep all 5 feature panels mounted so scroll, filters, forms, zoom & selection states persist across tab switches */}
      <main className="tab-panels">
        <section
          id="devlens-panel-network"
          role="tabpanel"
          aria-labelledby="devlens-tab-network"
          className="tab-panel"
          hidden={selectedTab !== 'network'}
        >
          <NetworkPanel
            activeTab={activeTab}
            connected={connected}
            inspector={networkInspector}
            ai={aiAssistant}
          />
        </section>

        <section
          id="devlens-panel-storage"
          role="tabpanel"
          aria-labelledby="devlens-tab-storage"
          className="tab-panel"
          hidden={selectedTab !== 'storage'}
        >
          <StoragePanel
            key={`${activeTab?.tabId}|${storageInspector.origin}|${storageInspector.activeSubTab}|${connected}`}
            activeTab={activeTab}
            connected={connected}
            inspector={storageInspector}
          />
        </section>

        <section
          id="devlens-panel-performance"
          role="tabpanel"
          aria-labelledby="devlens-tab-performance"
          className="tab-panel"
          hidden={selectedTab !== 'performance'}
        >
          <PerformancePanel
            activeTab={activeTab}
            connected={connected}
            inspector={performanceInspector}
            ai={aiAssistant}
          />
        </section>

        <section
          id="devlens-panel-screenshot"
          role="tabpanel"
          aria-labelledby="devlens-tab-screenshot"
          className="tab-panel"
          hidden={selectedTab !== 'screenshot'}
        >
          <ScreenshotPanel
            activeTab={activeTab}
            connected={connected}
            capture={screenshotCapture}
          />
        </section>

        <section
          id="devlens-panel-recorder"
          role="tabpanel"
          aria-labelledby="devlens-tab-recorder"
          className="tab-panel"
          hidden={selectedTab !== 'recorder'}
        >
          <RecorderPanel
            activeTab={activeTab}
            connected={connected}
            recorder={actionRecorder}
            networkRequests={networkInspector.requests}
            ai={aiAssistant}
          />
        </section>
      </main>

      <AiResultDrawer
        open={aiAssistant.isDrawerOpen}
        session={aiAssistant.session}
        onClose={aiAssistant.closeDrawer}
        onCancel={() => void aiAssistant.cancelCurrent()}
        onRetry={aiAssistant.retryLast}
        onOpenSettings={aiAssistant.openSettings}
      />

      <AiSettingsModal
        open={aiAssistant.isSettingsOpen}
        settings={aiAssistant.settings}
        discoveredModels={aiAssistant.discoveredModels}
        onSave={aiAssistant.saveSettings}
        onTestConnection={aiAssistant.testConnection}
        onClose={aiAssistant.closeSettings}
      />
    </div>
  );
}
