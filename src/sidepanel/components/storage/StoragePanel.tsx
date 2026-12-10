import { t, uiMessage } from '../../../shared/uiLanguage';
import { useMemo, useState } from 'react';
import type { StorageAreaTab } from '@shared/types/storage';
import type { TabContext } from '@shared/types/tab';
import { formatStorageBytes } from '@shared/utils/storageUtils';
import type { useStorageInspector } from '../../hooks/useStorageInspector';
import { CookieStorageList } from './CookieStorageList';
import { WebStorageList } from './WebStorageList';

type StorageInspectorState = ReturnType<typeof useStorageInspector>;

interface StoragePanelProps {
  activeTab: TabContext | null;
  connected: boolean;
  inspector: StorageInspectorState;
}

const STORAGE_TABS: Array<{ id: StorageAreaTab; label: string }> = [
  { id: 'cookies', label: 'Cookies' },
  { id: 'localStorage', label: 'Local Storage' },
  { id: 'sessionStorage', label: 'Session Storage' },
];

function formatTime(ts?: number): string {
  if (!ts) return '--:--:--';
  return new Date(ts).toLocaleTimeString(t('ko-KR', 'en-US'));
}

export function StoragePanel({
  activeTab,
  connected,
  inspector,
}: StoragePanelProps) {
  const [isCreating, setIsCreating] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const {
    activeSubTab,
    setActiveSubTab,
    snapshot,
    origin,
    hostname,
    localStorageItems,
    sessionStorageItems,
    filteredCookies,
    filteredLocalStorage,
    filteredSessionStorage,
    counts,
    areaBytes,
    searchQuery,
    setSearchQuery,
    isLoading,
    isMutating,
    error,
    activeAreaError,
    syncNotice,
    clearError,
    clearNotice,
    refresh,
    saveWebItem,
    deleteWebItem,
    clearWebArea,
    saveCookie,
    deleteCookie,
    clearCookies,
  } = inspector;

  const isInspectable = Boolean(activeTab?.isInspectable);
  const isHttps = origin.startsWith('https:');
  const hasActiveFilter = searchQuery.trim().length > 0;

  const activeTotalCount = counts[activeSubTab];
  const activeFilteredCount =
    activeSubTab === 'cookies'
      ? filteredCookies.length
      : activeSubTab === 'localStorage'
        ? filteredLocalStorage.length
        : filteredSessionStorage.length;
  const activeSizeLabel = formatStorageBytes(areaBytes[activeSubTab]);

  const activeTabLabel =
    STORAGE_TABS.find((t) => t.id === activeSubTab)?.label ?? 'Storage';

  const localKeySet = useMemo(
    () => new Set(localStorageItems.map((item) => item.key)),
    [localStorageItems],
  );
  const sessionKeySet = useMemo(
    () => new Set(sessionStorageItems.map((item) => item.key)),
    [sessionStorageItems],
  );

  const handleConfirmClearAll = async () => {
    setConfirmClear(false);
    if (activeSubTab === 'cookies') {
      await clearCookies();
    } else {
      await clearWebArea(activeSubTab);
    }
  };

  const displayError = error ?? activeAreaError;

  return (
    <div className="stg-panel">
      {/* Origin & Sync Status Strip */}
      <div className="stg-origin-bar">
        <div className="stg-origin-info" title={origin || t('Origin 없음', 'No origin')}>
          <span className="stg-origin-label">Origin</span>
          <code className="stg-origin-value">
            {isInspectable && origin ? origin : 'N/A'}
          </code>
        </div>
        <span
          className="stg-sync-time"
          title={t('브라우저/페이지 저장소와 마지막으로 동기화된 시각', 'Last sync with browser or page storage')}
        >
          {isLoading ? t('동기화 중...', 'Syncing...') : t('동기화 ', 'Synced ') + formatTime(snapshot?.timestamp)}
        </span>
      </div>

      {/* 3 Storage Sub-Tabs */}
      <div
        className="stg-subtabs"
        role="tablist"
        aria-label={t('Storage 영역 선택', 'Storage area tabs')}
      >
        {STORAGE_TABS.map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`stg-subtab-btn ${active ? 'active' : ''}`}
              onClick={() => setActiveSubTab(tab.id)}
            >
              <span>{tab.label}</span>
              <span className="tab-dot-count">{counts[tab.id]}</span>
            </button>
          );
        })}
      </div>

      {/* Action Toolbar */}
      <div className="stg-toolbar">
        <div className="stg-toolbar-left">
          <button
            type="button"
            className={`stg-add-btn ${isCreating ? 'is-open' : ''}`}
            disabled={!snapshot || isMutating}
            onClick={() => {
              setConfirmClear(false);
              setIsCreating((prev) => !prev);
            }}
            title={t(`${activeTabLabel}에 새 항목 추가`, `Add an item to ${activeTabLabel}`)}
          >
            <span>{isCreating ? t('✕ 닫기', '✕ Close') : t('+ 추가', '+ Add')}</span>
          </button>

          <button
            type="button"
            className="net-tool-btn"
            disabled={!connected || !isInspectable || isLoading}
            onClick={() => void refresh()}
            title={t('현재 탭의 Storage 데이터 수동 새로고침', 'Refresh storage for the current tab')}
          >
            {isLoading ? t('새로고침...', 'Refreshing...') : t('↻ 새로고침', '↻ Refresh')}
          </button>

          <button
            type="button"
            className="net-tool-btn stg-clear-btn"
            disabled={
              !connected ||
              !isInspectable ||
              !snapshot ||
              isMutating ||
              activeTotalCount === 0
            }
            onClick={() => {
              setIsCreating(false);
              setConfirmClear((prev) => !prev);
            }}
            title={t(`현재 ${activeTabLabel}의 모든 항목 비우기 (Clear All)`, `Clear all items in ${activeTabLabel}`)}
          >
            Clear All
          </button>
        </div>

        <span
          className="net-count-summary"
          title={t('표시된 항목 수 / 전체 항목 수 · 대략적인 크기', 'Visible items / total items · approximate size')}
        >
          {hasActiveFilter
            ? `${activeFilteredCount}/${activeTotalCount}`
            : t(`${activeTotalCount}개`, `${activeTotalCount}`)}{' '}
          · {activeSizeLabel}
        </span>
      </div>

      {/* Inline Clear All Confirmation Bar */}
      {confirmClear && (
        <div className="stg-confirm-bar" role="alertdialog" aria-label={t('전체 비우기 확인', 'Clear all confirmation')}>
          <span className="stg-confirm-text">
            {t(
              `현재 ${activeTabLabel}의 ${activeTotalCount}개 항목을 모두 비울까요?`,
              `Clear all items in ${activeTabLabel} (${activeTotalCount})?`,
            )}
          </span>
          <div className="stg-confirm-actions">
            <button
              type="button"
              className="stg-btn stg-btn-secondary stg-btn-xs"
              onClick={() => setConfirmClear(false)}
              disabled={isMutating}
            >
              {t('취소', 'Cancel')}
            </button>
            <button
              type="button"
              className="stg-btn stg-btn-danger stg-btn-xs"
              onClick={() => void handleConfirmClearAll()}
              disabled={!snapshot || isMutating}
            >
              {t('전체 비우기', 'Clear all')}
            </button>
          </div>
        </div>
      )}

      {/* Search Bar */}
      <div className="stg-search-bar">
        <div className="net-search-wrap">
          <span className="net-search-icon" aria-hidden="true">
            ⌕
          </span>
          <input
            type="text"
            className="net-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                e.stopPropagation();
                setSearchQuery('');
              }
            }}
            placeholder={
              activeSubTab === 'cookies'
                ? t('Name, Value, Domain, Path 기준 필터링...', 'Filter by name, value, domain, or path...')
                : t('Key 또는 Value 기준 필터링...', 'Filter by key or value...')
            }
            aria-label={t('Storage 항목 필터', 'Filter storage entries')}
            spellCheck={false}
          />
          {searchQuery && (
            <button
              type="button"
              className="net-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label={t('검색어 지우기', 'Clear search query')}
              title={t('검색어 지우기', 'Clear search')}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Error Banner */}
      {displayError && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{uiMessage(displayError)}</span>
          <div className="stg-banner-actions">
            <button
              type="button"
              className="net-banner-retry"
              onClick={() => void refresh()}
              disabled={isLoading}
            >
              {t('재시도', 'Retry')}
            </button>
            {error && (
              <button
                type="button"
                className="stg-banner-close"
                onClick={clearError}
                aria-label={t('오류 닫기', 'Dismiss error')}
              >
                ✕
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sync Confirmation Banner */}
      {!displayError && syncNotice && (
        <div
          className={`net-banner stg-sync-banner banner-${syncNotice.kind}`}
          role="status"
          aria-live="polite"
        >
          <span className="stg-sync-icon" aria-hidden="true">
            {syncNotice.kind === 'verified'
              ? '✓'
              : syncNotice.kind === 'warn'
                ? '!'
                : '↻'}
          </span>
          <span className="net-banner-text">
            {uiMessage(syncNotice.message)}{' '}
            <span className="stg-notice-time">
              ({formatTime(syncNotice.timestamp)})
            </span>
          </span>
          <button
            type="button"
            className="stg-banner-close"
            onClick={clearNotice}
            aria-label={t('알림 닫기', 'Dismiss notice')}
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="stg-body">
        {!connected ? (
          <div className="net-empty-state">
            <div className="net-empty-title">{t('확장 프로그램 연결 대기 중', 'Waiting for the extension to connect')}</div>
            <p className="net-empty-desc">
              {t('Background Service Worker와 연결되면 현재 탭의 Storage를 자동으로 불러옵니다.', 'Storage for the current tab loads when the background service worker connects.')}
            </p>
          </div>
        ) : !isInspectable ? (
          <div className="net-empty-state">
            <div className="net-empty-title">
              {t('이 페이지의 Storage는 검사할 수 없습니다', 'Storage is unavailable on this page')}
            </div>
            <p className="net-empty-desc">
              <code>chrome://</code>{t(', 새 탭, Chrome Web Store 등 브라우저 보호 페이지에서는 보안 정책상 쿠키 및 Web Storage에 접근할 수 없습니다. 일반 ', ', the new tab page, and the Chrome Web Store restrict access to cookies and web storage. Open an ')}<code>http://</code>{t(' 또는 ', ' or ')}<code>https://</code>{t(' 웹페이지로 이동하세요.', ' page.')}
            </p>
          </div>
        ) : isLoading && !snapshot ? (
          <div className="net-empty-state">
            <div className="net-empty-title">{t('Storage 불러오는 중...', 'Loading storage...')}</div>
            <p className="net-empty-desc">
              <code>{origin || activeTab?.url}</code>{t('의 Cookies, Local Storage, Session Storage를 조회하고 있습니다.', ' — reading cookies, local storage, and session storage.')}
            </p>
          </div>
        ) : activeSubTab === 'cookies' ? (
          <CookieStorageList
            cookies={filteredCookies}
            totalCount={counts.cookies}
            hostname={hostname}
            isHttps={isHttps}
            isCreating={isCreating}
            isMutating={isMutating}
            hasActiveFilter={hasActiveFilter}
            onCancelCreate={() => setIsCreating(false)}
            onSaveCookie={saveCookie}
            onDeleteCookie={deleteCookie}
            onResetFilter={() => setSearchQuery('')}
          />
        ) : (
          <WebStorageList
            area={activeSubTab}
            items={
              activeSubTab === 'localStorage'
                ? filteredLocalStorage
                : filteredSessionStorage
            }
            allKeys={
              activeSubTab === 'localStorage' ? localKeySet : sessionKeySet
            }
            totalCount={counts[activeSubTab]}
            isCreating={isCreating}
            isMutating={isMutating}
            hasActiveFilter={hasActiveFilter}
            onCancelCreate={() => setIsCreating(false)}
            onSaveItem={(key, value, previousKey) =>
              saveWebItem(activeSubTab, key, value, previousKey)
            }
            onDeleteItem={(key) => deleteWebItem(activeSubTab, key)}
            onResetFilter={() => setSearchQuery('')}
          />
        )}
      </div>
    </div>
  );
}
