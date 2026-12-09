import { useEffect, useMemo, useState } from 'react';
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
  return new Date(ts).toLocaleTimeString();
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

  // Close transient forms/prompts when switching tab, storage area, or origin
  useEffect(() => {
    setIsCreating(false);
    setConfirmClear(false);
  }, [activeSubTab, activeTab?.tabId, origin]);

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
        <div className="stg-origin-info" title={origin || 'Origin 없음'}>
          <span className="stg-origin-label">Origin</span>
          <code className="stg-origin-value">
            {isInspectable && origin ? origin : 'N/A'}
          </code>
        </div>
        <span
          className="stg-sync-time"
          title="브라우저/페이지 저장소와 마지막으로 동기화된 시각"
        >
          {isLoading ? '동기화 중...' : `동기화 ${formatTime(snapshot?.timestamp)}`}
        </span>
      </div>

      {/* 3 Storage Sub-Tabs */}
      <div
        className="stg-subtabs"
        role="tablist"
        aria-label="Storage area tabs"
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
            disabled={!connected || !isInspectable || isMutating}
            onClick={() => {
              setConfirmClear(false);
              setIsCreating((prev) => !prev);
            }}
            title={`${activeTabLabel}에 새 항목 추가`}
          >
            <span>{isCreating ? '✕ 닫기' : '+ 추가'}</span>
          </button>

          <button
            type="button"
            className="net-tool-btn"
            disabled={!connected || !isInspectable || isLoading}
            onClick={() => void refresh()}
            title="현재 탭의 Storage 데이터 수동 새로고침"
          >
            {isLoading ? '새로고침...' : '↻ 새로고침'}
          </button>

          <button
            type="button"
            className="net-tool-btn stg-clear-btn"
            disabled={
              !connected ||
              !isInspectable ||
              isMutating ||
              activeTotalCount === 0
            }
            onClick={() => {
              setIsCreating(false);
              setConfirmClear((prev) => !prev);
            }}
            title={`현재 ${activeTabLabel}의 모든 항목 비우기 (Clear All)`}
          >
            Clear All
          </button>
        </div>

        <span
          className="net-count-summary"
          title="표시된 항목 수 / 전체 항목 수 · 대략적인 크기"
        >
          {hasActiveFilter
            ? `${activeFilteredCount}/${activeTotalCount}`
            : `${activeTotalCount}개`}{' '}
          · {activeSizeLabel}
        </span>
      </div>

      {/* Inline Clear All Confirmation Bar */}
      {confirmClear && (
        <div className="stg-confirm-bar" role="alertdialog" aria-label="Clear all confirmation">
          <span className="stg-confirm-text">
            현재 <strong>{activeTabLabel}</strong>의{' '}
            <strong>{activeTotalCount}개</strong> 항목을 모두 비울까요?
          </span>
          <div className="stg-confirm-actions">
            <button
              type="button"
              className="stg-btn stg-btn-secondary stg-btn-xs"
              onClick={() => setConfirmClear(false)}
              disabled={isMutating}
            >
              취소
            </button>
            <button
              type="button"
              className="stg-btn stg-btn-danger stg-btn-xs"
              onClick={() => void handleConfirmClearAll()}
              disabled={isMutating}
            >
              전체 비우기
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
                ? 'Name, Value, Domain, Path 기준 필터링...'
                : 'Key 또는 Value 기준 필터링...'
            }
            aria-label="Filter storage entries"
            spellCheck={false}
          />
          {searchQuery && (
            <button
              type="button"
              className="net-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search query"
              title="검색어 지우기"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Error Banner */}
      {displayError && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{displayError}</span>
          <div className="stg-banner-actions">
            <button
              type="button"
              className="net-banner-retry"
              onClick={() => void refresh()}
              disabled={isLoading}
            >
              재시도
            </button>
            {error && (
              <button
                type="button"
                className="stg-banner-close"
                onClick={clearError}
                aria-label="Dismiss error"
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
            {syncNotice.message}{' '}
            <span className="stg-notice-time">
              ({formatTime(syncNotice.timestamp)})
            </span>
          </span>
          <button
            type="button"
            className="stg-banner-close"
            onClick={clearNotice}
            aria-label="Dismiss notice"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="stg-body">
        {!connected ? (
          <div className="net-empty-state">
            <div className="net-empty-title">확장 프로그램 연결 대기 중</div>
            <p className="net-empty-desc">
              Background Service Worker와 연결되면 현재 탭의 Storage를 자동으로
              불러옵니다.
            </p>
          </div>
        ) : !isInspectable ? (
          <div className="net-empty-state">
            <div className="net-empty-title">
              이 페이지의 Storage는 검사할 수 없습니다
            </div>
            <p className="net-empty-desc">
              <code>chrome://</code>, 새 탭, Chrome Web Store 등 브라우저 보호
              페이지에서는 보안 정책상 쿠키 및 Web Storage에 접근할 수 없습니다.
              일반 <code>http://</code> 또는 <code>https://</code> 웹페이지로
              이동하세요.
            </p>
          </div>
        ) : isLoading && !snapshot ? (
          <div className="net-empty-state">
            <div className="net-empty-title">Storage 불러오는 중...</div>
            <p className="net-empty-desc">
              <code>{origin || activeTab?.url}</code>의 Cookies, Local Storage,
              Session Storage를 조회하고 있습니다.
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
