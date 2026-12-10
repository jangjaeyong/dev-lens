import { t } from '../../../shared/uiLanguage';
import { useCallback } from 'react';
import type { KeyboardEvent } from 'react';
import type { NetworkRequestRecord } from '@shared/types/network';
import {
  formatBytes,
  formatDuration,
  getUrlDisplayParts,
} from '@shared/utils/networkParser';

interface NetworkRequestListProps {
  requests: NetworkRequestRecord[];
  totalCount: number;
  selectedRequestId: string | null;
  capturing: boolean;
  isInspectable: boolean;
  hasActiveFilter: boolean;
  onSelect: (id: string | null) => void;
  onResetFilters: () => void;
}

function getMethodClass(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'method-get';
    case 'POST':
      return 'method-post';
    case 'PUT':
      return 'method-put';
    case 'PATCH':
      return 'method-patch';
    case 'DELETE':
      return 'method-delete';
    default:
      return 'method-other';
  }
}

function getStatusPresentation(req: NetworkRequestRecord): {
  label: string;
  className: string;
} {
  if (req.state === 'failed') {
    return {
      label: req.canceled ? 'CXL' : 'ERR',
      className: 'status-err',
    };
  }
  if (req.state === 'pending' && req.status === undefined) {
    return {
      label: '...',
      className: 'status-pending',
    };
  }
  const code = req.status ?? 0;
  if (code >= 200 && code < 300) {
    return { label: String(code), className: 'status-2xx' };
  }
  if (code >= 300 && code < 400) {
    return { label: String(code), className: 'status-3xx' };
  }
  if (code >= 400 && code < 500) {
    return { label: String(code), className: 'status-4xx' };
  }
  if (code >= 500) {
    return { label: String(code), className: 'status-5xx' };
  }
  return {
    label: code ? String(code) : '—',
    className: 'status-pending',
  };
}

function getShortTypeLabel(req: NetworkRequestRecord): string {
  switch (req.category) {
    case 'fetch-xhr':
      return req.resourceType.toUpperCase() === 'XHR' ? 'XHR' : 'Fetch';
    case 'document':
      return 'Doc';
    case 'js':
      return 'JS';
    case 'css':
      return 'CSS';
    case 'img':
      return 'Img';
    case 'media':
      return 'Media';
    case 'font':
      return 'Font';
    default:
      return req.resourceType || 'Other';
  }
}

export function NetworkRequestList({
  requests,
  totalCount,
  selectedRequestId,
  capturing,
  isInspectable,
  hasActiveFilter,
  onSelect,
  onResetFilters,
}: NetworkRequestListProps) {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (requests.length === 0) return;

      if (e.key === 'Escape') {
        onSelect(null);
        return;
      }

      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();

      const currentIdx = selectedRequestId
        ? requests.findIndex((r) => r.id === selectedRequestId)
        : -1;

      if (e.key === 'ArrowDown') {
        const nextIdx =
          currentIdx < 0 ? 0 : Math.min(requests.length - 1, currentIdx + 1);
        onSelect(requests[nextIdx].id);
      } else if (e.key === 'ArrowUp') {
        const prevIdx = currentIdx <= 0 ? 0 : currentIdx - 1;
        onSelect(requests[prevIdx].id);
      }
    },
    [requests, selectedRequestId, onSelect],
  );

  if (requests.length === 0) {
    return (
      <div className="net-empty-state">
        {!isInspectable ? (
          <>
            <div className="net-empty-title">{t('검사할 수 없는 페이지입니다', 'This page cannot be inspected')}</div>
            <p className="net-empty-desc">
              <code>http://</code>{t(' 또는 ', ' or ')}<code>https://</code>{t(' 웹 페이지 탭으로 이동하면 네트워크 요청이 실시간으로 캡처됩니다.', ' pages support live network capture.')}
            </p>
          </>
        ) : totalCount > 0 && hasActiveFilter ? (
          <>
            <div className="net-empty-title">{t('일치하는 요청이 없습니다', 'No matching requests')}</div>
            <p className="net-empty-desc">
              {t(
                `전체 ${totalCount}건 중 현재 검색어 또는 리소스 필터와 일치하는 항목이 없습니다.`,
                `No matches among ${totalCount} captured requests. Try changing your search or resource filter.`,
              )}
            </p>
            <button
              type="button"
              className="net-btn-subtle"
              onClick={onResetFilters}
            >
              {t('필터 초기화', 'Reset filters')}
            </button>
          </>
        ) : capturing ? (
          <>
            <div className="net-empty-title">{t('네트워크 요청 대기 중...', 'Waiting for network requests...')}</div>
            <p className="net-empty-desc">
              {t('현재 탭을 새로고침(F5)하거나 페이지에서 API/리소스 요청을 발생시키면 여기에 실시간으로 표시됩니다.', 'Reload the current tab (F5) or trigger an API or resource request to see it here.')}
            </p>
          </>
        ) : (
          <>
            <div className="net-empty-title">{t('캡처가 중지되어 있습니다', 'Capture is stopped')}</div>
            <p className="net-empty-desc">
              {t('상단의 ', 'Select ')}<strong>{t('캡처 시작', 'Start capture')}</strong>{t(' 버튼을 눌러 현재 탭의 HTTP/HTTPS 요청 수집을 시작하세요.', ' to capture HTTP/HTTPS requests in the current tab.')}
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <div
      className="net-list-container"
      role="listbox"
      aria-label={t('캡처된 네트워크 요청', 'Captured network requests')}
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <div className="net-list-head" aria-hidden="true">
        <span>Method / Request</span>
        <span className="col-right">Status</span>
        <span className="col-right">Type</span>
        <span className="col-right">Time</span>
      </div>

      <div className="net-list-body">
        {requests.map((req) => {
          const isSelected = req.id === selectedRequestId;
          const { name, host } = getUrlDisplayParts(req.url);
          const status = getStatusPresentation(req);
          const isErrorRow =
            req.state === 'failed' || (req.status !== undefined && req.status >= 400);

          return (
            <button
              key={req.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`net-row ${isSelected ? 'selected' : ''} ${
                isErrorRow ? 'row-error' : ''
              }`}
              onClick={() => onSelect(req.id)}
              title={`${req.method} ${req.url}`}
            >
              <div className="net-row-main">
                <span className={`method-badge ${getMethodClass(req.method)}`}>
                  {req.method}
                </span>
                <div className="net-row-url-wrap">
                  <span className="net-row-name">{name}</span>
                  <span className="net-row-host">
                    {host}
                    {req.fromCache ? ' · cache' : ''}
                    {req.fromServiceWorker ? ' · SW' : ''}
                  </span>
                </div>
              </div>

              <span className={`net-status-pill ${status.className}`}>
                {status.label}
              </span>

              <span className={`net-type-tag net-type-${req.category}`}>
                {getShortTypeLabel(req)}
              </span>

              <div className="net-row-metrics">
                <span className="net-duration">
                  {req.state === 'pending' ? 'pending' : formatDuration(req.durationMs)}
                </span>
                <span className="net-size">
                  {req.transferSize !== undefined
                    ? formatBytes(req.transferSize)
                    : ''}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
