import { t, uiMessage } from '../../../shared/uiLanguage';
import { useEffect, useState } from 'react';
import type { NetworkResourceCategory } from '@shared/types/network';
import type { TabContext } from '@shared/types/tab';
import {
  buildNetworkDiagnosePrompt,
  buildNetworkOverviewPrompt,
  buildNetworkTsTypesPrompt,
} from '@shared/utils/aiPrompts';
import type { useAiAssistant } from '../../hooks/useAiAssistant';
import type { useNetworkInspector } from '../../hooks/useNetworkInspector';
import { NetworkDetailPanel } from './NetworkDetailPanel';
import { NetworkRequestList } from './NetworkRequestList';

type NetworkInspectorState = ReturnType<typeof useNetworkInspector>;
type AiAssistantState = ReturnType<typeof useAiAssistant>;

interface NetworkPanelProps {
  activeTab: TabContext | null;
  connected: boolean;
  inspector: NetworkInspectorState;
  ai: AiAssistantState;
}

const RESOURCE_FILTERS: Array<{
  id: NetworkResourceCategory;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'fetch-xhr', label: 'Fetch/XHR' },
  { id: 'document', label: 'Doc' },
  { id: 'js', label: 'JS' },
  { id: 'css', label: 'CSS' },
  { id: 'img', label: 'Img' },
  { id: 'media', label: 'Media' },
  { id: 'font', label: 'Font' },
  { id: 'other', label: 'Other' },
];

export function NetworkPanel({
  activeTab,
  connected,
  inspector,
  ai,
}: NetworkPanelProps) {
  const [detailExpanded, setDetailExpanded] = useState(false);

  const {
    requests,
    filteredRequests,
    categoryCounts,
    capturing,
    isToggling,
    preserveLog,
    setPreserveLog,
    captureError,
    statusNotice,
    searchQuery,
    setSearchQuery,
    resourceFilter,
    setResourceFilter,
    selectedRequest,
    selectedRequestId,
    setSelectedRequestId,
    selectedResponseBody,
    isLoadingBody,
    startCapture,
    stopCapture,
    clearRequests,
    reloadResponseBody,
  } = inspector;

  useEffect(() => {
    if (!selectedRequest) setDetailExpanded(false);
  }, [selectedRequest]);

  const isInspectable = Boolean(activeTab?.isInspectable);
  const hasActiveFilter =
    searchQuery.trim().length > 0 || resourceFilter !== 'all';
  const failedRequestCount = requests.filter(
    (r) => r.state === 'failed' || (r.status !== undefined && r.status >= 400),
  ).length;

  const handleToolbarAiDiagnose = () => {
    if (selectedRequest) {
      const built = buildNetworkDiagnosePrompt(
        selectedRequest,
        selectedResponseBody,
        ai.promptOptions,
      );
      void ai.runBuiltPrompt(built);
      return;
    }
    if (requests.length === 0) return;
    const built = buildNetworkOverviewPrompt(
      requests,
      activeTab,
      ai.promptOptions,
    );
    void ai.runBuiltPrompt(built);
  };

  const handleCloseDetail = () => {
    setSelectedRequestId(null);
    setDetailExpanded(false);
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setResourceFilter('all');
  };

  return (
    <div className="net-panel">
      {/* Top Toolbar: Capture toggle, Clear, Preserve log, Count */}
      <div className="net-toolbar">
        <div className="net-toolbar-left">
          <button
            type="button"
            className={`net-capture-btn ${capturing ? 'is-capturing' : ''}`}
            disabled={!connected || !isInspectable || isToggling}
            onClick={() => void (capturing ? stopCapture() : startCapture())}
            title={
              capturing
                ? t('네트워크 캡처 중지 (chrome.debugger 분리)', 'Stop capturing network requests (detach chrome.debugger)')
                : t('네트워크 캡처 시작 (chrome.debugger 연결)', 'Start capturing network requests (attach chrome.debugger)')
            }
          >
            <span className={`rec-dot ${capturing ? 'live' : ''}`} />
            <span>{capturing ? t('캡처 중', 'Capturing') : t('캡처 시작', 'Start capture')}</span>
          </button>

          <button
            type="button"
            className="net-tool-btn"
            onClick={() => void clearRequests()}
            disabled={requests.length === 0}
            title={t('요청 목록 초기화 (Clear)', 'Clear the request list')}
          >
            Clear
          </button>

          <label
            className="net-preserve-toggle"
            title={t('체크 해제 시 페이지 새로고침/이동 시 목록을 자동으로 초기화합니다', 'Clear the list on reload or navigation when unchecked')}
          >
            <input
              type="checkbox"
              checked={preserveLog}
              onChange={(e) => setPreserveLog(e.target.checked)}
            />
            <span>Preserve</span>
          </label>

          <button
            type="button"
            className={`ai-trigger-btn ${failedRequestCount > 0 ? 'ai-trigger-alert' : ''}`}
            disabled={requests.length === 0}
            onClick={handleToolbarAiDiagnose}
            title={
              requests.length === 0
                ? t('먼저 네트워크 요청을 캡처하면 AI 분석을 실행할 수 있습니다', 'Capture a request to enable AI analysis')
                : selectedRequest
                  ? t('현재 선택한 요청을 AI로 상세 진단합니다 (JSON 응답은 상세 패널에서 TS/Zod 생성 가능)', 'Analyze the selected request. Generate TypeScript or Zod from a JSON response in the details panel.')
                  : t('캡처된 전체 네트워크 요청과 오류/병목을 AI로 종합 진단합니다', 'Analyze captured requests for errors and bottlenecks with AI')
            }
          >
            <span aria-hidden="true">✦</span>
            <span>
              {selectedRequest
                ? t('AI 요청 분석', 'Analyze request')
                : failedRequestCount > 0
                  ? t(`AI 에러 진단 (${failedRequestCount})`, `Diagnose errors (${failedRequestCount})`)
                  : t('AI 분석', 'AI analysis')}
            </span>
          </button>
        </div>

        <span
          className="net-count-summary"
          title={t('필터링된 요청 수 / 전체 캡처된 요청 수', 'Matching requests / total captured requests')}
        >
          {hasActiveFilter
            ? `${filteredRequests.length} / ${requests.length}`
            : `${requests.length} req`}
        </span>
      </div>

      {/* Search & Filter Bar */}
      <div className="net-filter-bar">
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
            placeholder={t('URL, Method(POST), Status(404/4xx), 파라미터·바디 검색...', 'Search URL, method (POST), status (404/4xx), parameters, or body...')}
            aria-label={t('네트워크 요청 필터', 'Filter network requests')}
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

        <div
          className="net-type-pills"
          role="group"
          aria-label={t('리소스 유형 필터', 'Resource type filter')}
        >
          {RESOURCE_FILTERS.map((f) => {
            const count = categoryCounts[f.id];
            const active = resourceFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                className={`type-pill ${active ? 'active' : ''}`}
                onClick={() => setResourceFilter(f.id)}
              >
                <span>{f.label}</span>
                {count > 0 && f.id !== 'all' && (
                  <span className="type-pill-count">{count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Error / Status Banner */}
      {captureError && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{uiMessage(captureError)}</span>
          <button
            type="button"
            className="net-banner-retry"
            onClick={() => void startCapture()}
            disabled={isToggling}
          >
            {t('다시 시도', 'Retry')}
          </button>
        </div>
      )}

      {!captureError && statusNotice && (
        <div className="net-banner banner-info" role="status">
          <span className="net-banner-text">{uiMessage(statusNotice)}</span>
        </div>
      )}

      {/* Split View: Request List + Detail Inspector */}
      <div
        className={`net-workspace ${
          selectedRequest
            ? detailExpanded
              ? 'detail-only'
              : 'split-open'
            : ''
        }`}
      >
        {(!detailExpanded || !selectedRequest) && (
          <div className="net-list-pane">
            <NetworkRequestList
              requests={filteredRequests}
              totalCount={requests.length}
              selectedRequestId={selectedRequestId}
              capturing={capturing}
              isInspectable={isInspectable}
              hasActiveFilter={hasActiveFilter}
              onSelect={setSelectedRequestId}
              onResetFilters={handleResetFilters}
            />
          </div>
        )}

        {selectedRequest && (
          <NetworkDetailPanel
            request={selectedRequest}
            baseline={inspector.baseline}
            onPinResponse={() => { inspector.pinResponse(); setDetailExpanded(false); }}
            onUnpinResponse={inspector.unpinResponse}
            responseBody={selectedResponseBody}
            isLoadingBody={isLoadingBody}
            expanded={detailExpanded}
            onToggleExpand={() => setDetailExpanded((v) => !v)}
            onClose={handleCloseDetail}
            onReloadBody={reloadResponseBody}
            onAiDiagnose={() => {
              const built = buildNetworkDiagnosePrompt(
                selectedRequest,
                selectedResponseBody,
                ai.promptOptions,
              );
              void ai.runBuiltPrompt(built);
            }}
            onAiGenerateTypes={() => {
              const built = buildNetworkTsTypesPrompt(
                selectedRequest,
                selectedResponseBody,
                ai.promptOptions,
              );
              void ai.runBuiltPrompt(built);
            }}
          />
        )}
      </div>
    </div>
  );
}
