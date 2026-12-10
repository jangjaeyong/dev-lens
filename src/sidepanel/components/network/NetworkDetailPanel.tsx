import { t, uiMessage } from '../../../shared/uiLanguage';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  NetworkHeader,
  NetworkRequestRecord,
  NetworkResponseBodyResult,
} from '@shared/types/network';
import {
  formatBytes,
  formatDuration,
  getHeaderValue,
  getUrlDisplayParts,
  isImageMime,
  parseRequestBody,
  tryFormatJson,
} from '@shared/utils/networkParser';
import {
  detectStaticPreviewKind,
  isStaticFileCategory,
} from '@shared/utils/staticPreviewUtils';
import { JsonViewer } from './JsonViewer';
import { StaticAssetPreview } from './StaticAssetPreview';

import type { PinnedResponse } from '@shared/utils/responseComparison';
import { ResponseComparison } from './ResponseComparison';

export type DetailTab = 'general' | 'headers' | 'payload' | 'preview' | 'response' | 'compare';

interface NetworkDetailPanelProps {
  request: NetworkRequestRecord;
  responseBody?: NetworkResponseBodyResult;
  baseline: PinnedResponse | null;
  onPinResponse: () => void;
  onUnpinResponse: () => void;
  isLoadingBody: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onClose: () => void;
  onReloadBody: () => void;
  onAiDiagnose?: () => void;
  onAiGenerateTypes?: () => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function formatHeadersForCopy(headers: NetworkHeader[]): string {
  return headers.map((h) => `${h.name}: ${h.value}`).join('\n');
}

function getStatusBadgeClass(req: NetworkRequestRecord): string {
  if (req.state === 'failed') return 'status-err';
  if (req.status === undefined) return 'status-pending';
  if (req.status >= 200 && req.status < 300) return 'status-2xx';
  if (req.status >= 300 && req.status < 400) return 'status-3xx';
  if (req.status >= 400 && req.status < 500) return 'status-4xx';
  if (req.status >= 500) return 'status-5xx';
  return 'status-pending';
}

export function NetworkDetailPanel({
  request,
  responseBody,
  isLoadingBody,
  expanded,
  onToggleExpand,
  onClose,
  onReloadBody,
  onAiDiagnose,
  onAiGenerateTypes,
  baseline,
  onPinResponse,
  onUnpinResponse,
}: NetworkDetailPanelProps) {
  const [activeTab, setActiveTab] = useState<DetailTab>('general');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Headers collapse state
  const [resHeadersOpen, setResHeadersOpen] = useState(true);
  const [reqHeadersOpen, setReqHeadersOpen] = useState(true);

  // Payload & Response view toggles
  const [showRawQuery, setShowRawQuery] = useState(false);
  const [showRawRequestBody, setShowRawRequestBody] = useState(false);
  const [showRawResponse, setShowRawResponse] = useState(false);

  // Reset raw toggles when switching to another request
  useEffect(() => {
    setShowRawQuery(false);
    setShowRawRequestBody(false);
    setShowRawResponse(false);
  }, [request.id]);

  const triggerCopy = useCallback((key: string, text: string) => {
    void copyText(text).then((ok) => {
      if (!ok) return;
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1400);
    });
  }, []);

  const requestContentType = useMemo(
    () => getHeaderValue(request.requestHeaders, 'content-type'),
    [request.requestHeaders],
  );

  const parsedRequestBody = useMemo(
    () => parseRequestBody(request.requestBody, requestContentType),
    [request.requestBody, requestContentType],
  );

  const responseJson = useMemo(() => {
    if (!responseBody || responseBody.base64Encoded || !responseBody.body) {
      return null;
    }
    const res = tryFormatJson(responseBody.body);
    return res.ok ? res.formatted : null;
  }, [responseBody]);

  const { name } = useMemo(
    () => getUrlDisplayParts(request.url),
    [request.url],
  );

  const payloadBadgeCount =
    request.queryParams.length +
    (request.requestBody ? 1 : 0) +
    request.requestCookies.length;

  const statusTextDisplay = useMemo(() => {
    if (request.state === 'failed') {
      return request.errorText || (request.canceled ? 'Canceled' : 'Failed');
    }
    if (request.status === undefined) {
      return request.state === 'pending' ? 'Pending...' : '—';
    }
    const parts = [String(request.status)];
    if (request.statusText) parts.push(request.statusText);
    if (request.fromCache) parts.push('(from cache)');
    if (request.fromServiceWorker) parts.push('(from ServiceWorker)');
    return parts.join(' ');
  }, [request]);

  const isStaticAsset = isStaticFileCategory(request.category);
  const previewKindBadge = useMemo(() => {
    const kind = detectStaticPreviewKind(
      request,
      responseBody?.mimeType || request.mimeType,
      Boolean(responseJson),
    );
    switch (kind) {
      case 'image':
        return 'IMG';
      case 'svg':
        return 'SVG';
      case 'js':
        return 'JS';
      case 'css':
        return 'CSS';
      case 'font':
        return 'FONT';
      case 'video':
      case 'audio':
        return 'MEDIA';
      default:
        return null;
    }
  }, [request, responseBody?.mimeType, responseJson]);

  const renderGeneralTab = () => (
    <div className="detail-section">
      <div className="detail-section-head">
        <span>General</span>
        <div className="section-actions">
          {isStaticAsset && (
            <button
              type="button"
              className="mini-action-btn mini-action-accent"
              onClick={() => setActiveTab('preview')}
              title={t('정적 리소스(이미지/JS/CSS 등) 미리보기 열기', 'Preview this static resource (image, JS, CSS, etc.)')}
            >
              {t('미리보기', 'Preview')}
            </button>
          )}
          <button
            type="button"
            className="mini-action-btn"
            onClick={() => triggerCopy('url', request.url)}
          >
            {copiedKey === 'url' ? t('복사됨', 'Copied') : t('URL 복사', 'Copy URL')}
          </button>
        </div>
      </div>
      <dl className="kv-grid">
        <dt>Request URL</dt>
        <dd className="kv-break">{request.url}</dd>

        <dt>Request Method</dt>
        <dd>
          <span className="kv-mono-strong">{request.method}</span>
        </dd>

        <dt>Status Code</dt>
        <dd>
          <span className={`net-status-pill ${getStatusBadgeClass(request)}`}>
            {statusTextDisplay}
          </span>
        </dd>

        <dt>Remote Address</dt>
        <dd className="kv-mono">
          {request.remoteAddress ||
            (request.fromCache
              ? '(from cache)'
              : request.fromServiceWorker
                ? '(ServiceWorker)'
                : '—')}
        </dd>

        <dt>Protocol</dt>
        <dd className="kv-mono">{request.protocol || '—'}</dd>

        <dt>Resource Type</dt>
        <dd className="kv-mono">{request.resourceType || 'Other'}</dd>

        <dt>MIME Type</dt>
        <dd className="kv-mono">{request.mimeType || '—'}</dd>

        <dt>Duration</dt>
        <dd className="kv-mono">
          {request.state === 'pending'
            ? 'Pending...'
            : formatDuration(request.durationMs)}
        </dd>

        <dt>Transfer Size</dt>
        <dd className="kv-mono">{formatBytes(request.transferSize)}</dd>

        {request.initiatorUrl && (
          <>
            <dt>Initiator</dt>
            <dd className="kv-break">
              {request.initiatorType ? `[${request.initiatorType}] ` : ''}
              {request.initiatorUrl}
            </dd>
          </>
        )}

        <dt>Timestamp</dt>
        <dd className="kv-mono">
          {new Date(request.wallTime).toLocaleTimeString(t('ko-KR', 'en-US'), {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })}
          .{String(request.wallTime % 1000).padStart(3, '0')}
        </dd>
      </dl>
    </div>
  );

  const renderHeadersTab = () => (
    <div className="detail-stack">
      <div className="detail-section">
        <div className="detail-section-head">
          <button
            type="button"
            className="section-toggle-btn"
            onClick={() => setResHeadersOpen((v) => !v)}
          >
            <span className="caret">{resHeadersOpen ? '▾' : '▸'}</span>
            <span>Response Headers</span>
            <span className="count-chip">{request.responseHeaders.length}</span>
          </button>
          {request.responseHeaders.length > 0 && (
            <button
              type="button"
              className="mini-action-btn"
              onClick={() =>
                triggerCopy(
                  'res-headers',
                  formatHeadersForCopy(request.responseHeaders),
                )
              }
            >
              {copiedKey === 'res-headers' ? t('복사됨', 'Copied') : t('복사', 'Copy')}
            </button>
          )}
        </div>
        {resHeadersOpen &&
          (request.responseHeaders.length === 0 ? (
            <div className="detail-muted">
              {request.state === 'pending'
                ? t('응답 헤더 수신 대기 중...', 'Waiting for response headers...')
                : t('수신된 Response Headers가 없습니다.', 'No response headers received.')}
            </div>
          ) : (
            <dl className="kv-grid">
              {request.responseHeaders.map((h, idx) => (
                <div key={`${h.name}-${idx}`} className="kv-row">
                  <dt>{h.name}</dt>
                  <dd className="kv-break kv-mono">{h.value}</dd>
                </div>
              ))}
            </dl>
          ))}
      </div>

      <div className="detail-section">
        <div className="detail-section-head">
          <button
            type="button"
            className="section-toggle-btn"
            onClick={() => setReqHeadersOpen((v) => !v)}
          >
            <span className="caret">{reqHeadersOpen ? '▾' : '▸'}</span>
            <span>Request Headers</span>
            <span className="count-chip">{request.requestHeaders.length}</span>
          </button>
          {request.requestHeaders.length > 0 && (
            <button
              type="button"
              className="mini-action-btn"
              onClick={() =>
                triggerCopy(
                  'req-headers',
                  formatHeadersForCopy(request.requestHeaders),
                )
              }
            >
              {copiedKey === 'req-headers' ? t('복사됨', 'Copied') : t('복사', 'Copy')}
            </button>
          )}
        </div>
        {reqHeadersOpen &&
          (request.requestHeaders.length === 0 ? (
            <div className="detail-muted">{t('Request Headers가 없습니다.', 'No request headers.')}</div>
          ) : (
            <dl className="kv-grid">
              {request.requestHeaders.map((h, idx) => (
                <div key={`${h.name}-${idx}`} className="kv-row">
                  <dt>{h.name}</dt>
                  <dd className="kv-break kv-mono">{h.value}</dd>
                </div>
              ))}
            </dl>
          ))}
      </div>
    </div>
  );

  const renderPayloadCookiesTab = () => (
    <div className="detail-stack">
      {/* 1. Query String Parameters */}
      <div className="detail-section">
        <div className="detail-section-head">
          <div className="section-title-group">
            <span>Query String Parameters</span>
            <span className="count-chip">{request.queryParams.length}</span>
          </div>
          {request.queryParams.length > 0 && (
            <div className="section-actions">
              <button
                type="button"
                className="mini-action-btn"
                onClick={() => setShowRawQuery((v) => !v)}
              >
                {showRawQuery ? 'Parsed' : 'Raw'}
              </button>
              <button
                type="button"
                className="mini-action-btn"
                onClick={() => triggerCopy('query', request.queryString)}
              >
                {copiedKey === 'query' ? t('복사됨', 'Copied') : t('복사', 'Copy')}
              </button>
            </div>
          )}
        </div>
        {request.queryParams.length === 0 ? (
          <div className="detail-muted">{t('Query String 파라미터가 없습니다.', 'No query string parameters.')}</div>
        ) : showRawQuery ? (
          <pre className="net-code-block">{request.queryString}</pre>
        ) : (
          <dl className="kv-grid">
            {request.queryParams.map((p, idx) => (
              <div key={`${p.name}-${idx}`} className="kv-row">
                <dt>{p.name}</dt>
                <dd className="kv-break kv-mono">{p.value || '(empty)'}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {/* 2. Request Body */}
      <div className="detail-section">
        <div className="detail-section-head">
          <div className="section-title-group">
            <span>Request Body</span>
            {parsedRequestBody.kind !== 'empty' && (
              <span className="type-badge">{parsedRequestBody.kind.toUpperCase()}</span>
            )}
            {request.requestBodyTruncated && (
              <span className="warn-chip">Truncated</span>
            )}
          </div>
          {parsedRequestBody.kind !== 'empty' && (
            <div className="section-actions">
              {(parsedRequestBody.kind === 'json' ||
                parsedRequestBody.kind === 'form' ||
                parsedRequestBody.kind === 'multipart') && (
                <button
                  type="button"
                  className="mini-action-btn"
                  onClick={() => setShowRawRequestBody((v) => !v)}
                >
                  {showRawRequestBody ? 'Parsed' : 'Raw'}
                </button>
              )}
              <button
                type="button"
                className="mini-action-btn"
                onClick={() =>
                  triggerCopy(
                    'req-body',
                    parsedRequestBody.kind === 'json' && !showRawRequestBody
                      ? parsedRequestBody.formatted
                      : parsedRequestBody.raw,
                  )
                }
              >
                {copiedKey === 'req-body' ? t('복사됨', 'Copied') : t('복사', 'Copy')}
              </button>
            </div>
          )}
        </div>

        {parsedRequestBody.kind === 'empty' ? (
          <div className="detail-muted">{t('전송된 Request Body가 없습니다.', 'No request body was sent.')}</div>
        ) : showRawRequestBody || parsedRequestBody.kind === 'text' ? (
          <pre className="net-code-block">{parsedRequestBody.raw}</pre>
        ) : parsedRequestBody.kind === 'json' ? (
          <JsonViewer formattedJson={parsedRequestBody.formatted} />
        ) : parsedRequestBody.kind === 'form' ? (
          <dl className="kv-grid">
            {parsedRequestBody.entries.map((entry, idx) => (
              <div key={`${entry.name}-${idx}`} className="kv-row">
                <dt>{entry.name}</dt>
                <dd className="kv-break kv-mono">{entry.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <dl className="kv-grid">
            {parsedRequestBody.entries.map((entry, idx) => (
              <div key={`${entry.name}-${idx}`} className="kv-row">
                <dt>
                  {entry.name}
                  {entry.filename ? ` (${entry.filename})` : ''}
                </dt>
                <dd className="kv-break kv-mono">
                  {entry.contentType && (
                    <span className="cookie-attr">{entry.contentType}</span>
                  )}{' '}
                  {entry.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {/* 3. Request Cookies */}
      <div className="detail-section">
        <div className="detail-section-head">
          <div className="section-title-group">
            <span>Request Cookies</span>
            <span className="count-chip">{request.requestCookies.length}</span>
          </div>
          {request.requestCookies.length > 0 && (
            <button
              type="button"
              className="mini-action-btn"
              onClick={() =>
                triggerCopy(
                  'cookies',
                  request.requestCookies
                    .map((c) => `${c.name}=${c.value}`)
                    .join('; '),
                )
              }
            >
              {copiedKey === 'cookies' ? t('복사됨', 'Copied') : t('복사', 'Copy')}
            </button>
          )}
        </div>

        {request.requestCookies.length === 0 ? (
          <div className="detail-muted">{t('이 요청에 포함된 Cookie가 없습니다.', 'This request contains no cookies.')}</div>
        ) : (
          <div className="cookie-list">
            {request.requestCookies.map((cookie, idx) => (
              <div key={`${cookie.name}-${idx}`} className="cookie-item">
                <div className="cookie-head">
                  <span className="cookie-name">{cookie.name}</span>
                  <div className="cookie-attrs">
                    {cookie.httpOnly && (
                      <span className="cookie-attr">HttpOnly</span>
                    )}
                    {cookie.secure && (
                      <span className="cookie-attr">Secure</span>
                    )}
                    {cookie.sameSite && (
                      <span className="cookie-attr">
                        SameSite={cookie.sameSite}
                      </span>
                    )}
                    {cookie.domain && (
                      <span className="cookie-attr">{cookie.domain}</span>
                    )}
                  </div>
                </div>
                <div className="cookie-value kv-break kv-mono">
                  {cookie.value || '(empty)'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const renderResponseTab = () => {
    const mimeType = responseBody?.mimeType || request.mimeType || '';
    const isImage = isImageMime(mimeType);
    const isSvgText =
      mimeType.toLowerCase().includes('svg') &&
      Boolean(responseBody && !responseBody.base64Encoded && responseBody.body);

    const imageDataSrc =
      isImage && responseBody?.body
        ? responseBody.base64Encoded
          ? `data:${mimeType};base64,${responseBody.body}`
          : isSvgText
            ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(responseBody.body)}`
            : null
        : null;

    return (
      <div className="detail-section detail-section-fill">
        <div className="detail-section-head">
          <div className="section-title-group">
            <span>Response Preview</span>
            {mimeType && <span className="type-badge">{mimeType}</span>}
            {responseBody && responseBody.size > 0 && (
              <span className="count-chip">{formatBytes(responseBody.size)}</span>
            )}
            {responseBody?.truncated && (
              <span className="warn-chip">Truncated</span>
            )}
          </div>
          <div className="section-actions">
            {responseJson && (
              <button
                type="button"
                className="mini-action-btn"
                onClick={() => setShowRawResponse((v) => !v)}
              >
                {showRawResponse ? 'Formatted' : 'Raw'}
              </button>
            )}
            {responseBody?.body && !responseBody.base64Encoded && (
              <button
                type="button"
                className="mini-action-btn"
                onClick={() =>
                  triggerCopy(
                    'res-body',
                    responseJson && !showRawResponse
                      ? responseJson
                      : responseBody.body,
                  )
                }
              >
                {copiedKey === 'res-body' ? t('복사됨', 'Copied') : t('복사', 'Copy')}
              </button>
            )}
            <button
              type="button"
              className="mini-action-btn"
              onClick={onReloadBody}
              disabled={isLoadingBody || request.state === 'pending'}
            >
              {t('새로고침', 'Refresh')}
            </button>
          </div>
        </div>

        {request.state === 'pending' ? (
          <div className="detail-muted">{t('요청 완료를 기다리는 중...', 'Waiting for the request to complete...')}</div>
        ) : isLoadingBody ? (
          <div className="detail-muted">{t('응답 본문을 불러오는 중...', 'Loading response body...')}</div>
        ) : responseBody?.unavailableReason ? (
          <div className="detail-muted">{uiMessage(responseBody.unavailableReason)}</div>
        ) : !responseBody || !responseBody.body ? (
          <div className="detail-muted">{t('응답 본문이 비어 있습니다.', 'The response body is empty.')}</div>
        ) : imageDataSrc ? (
          <div className="net-image-preview-wrap">
            <img
              src={imageDataSrc}
              alt={name}
              className="net-image-preview"
            />
          </div>
        ) : responseBody.base64Encoded ? (
          <div className="detail-muted">
            {t('바이너리 응답 데이터 (', 'Binary response (')}{mimeType || 'application/octet-stream'},{' '}
            {formatBytes(responseBody.size)}{t(') — 텍스트 미리보기를 지원하지 않는 형식입니다.', '). This format has no text preview.')}
          </div>
        ) : responseJson && !showRawResponse ? (
          <JsonViewer formattedJson={responseJson} />
        ) : (
          <pre className="net-code-block">{responseBody.body}</pre>
        )}
      </div>
    );
  };

  return (
    <section
      className={`net-detail-panel ${expanded ? 'expanded' : ''}`}
      aria-label={t('네트워크 요청 상세', 'Network Request Detail')}
    >
      <div className="net-detail-header">
        <div className="net-detail-title-wrap" title={request.url}>
          <span className="net-detail-method">{request.method}</span>
          <span className="net-detail-name">{name}</span>
          <span className={`net-status-pill ${getStatusBadgeClass(request)}`}>
            {request.state === 'failed'
              ? 'ERR'
              : request.status !== undefined
                ? request.status
                : '...'}
          </span>
        </div>
        <div className="net-detail-controls">
          {onAiDiagnose && (
            <button
              type="button"
              className={`ai-trigger-btn ${
                request.state === 'failed' ||
                (request.status !== undefined && request.status >= 400)
                  ? 'ai-trigger-alert'
                  : ''
              }`}
              onClick={onAiDiagnose}
              title={
                request.state === 'failed' ||
                (request.status !== undefined && request.status >= 400)
                  ? t('AI로 이 실패/오류 요청의 원인과 해결 방법을 진단합니다', 'Diagnose this failed request and suggest fixes with AI')
                  : t('AI로 이 HTTP 요청·응답의 구조, 캐싱 및 개선점을 분석합니다', 'Analyze the HTTP exchange, caching, and possible improvements with AI')
              }
            >
              <span aria-hidden="true">✦</span>
              <span>
                {request.state === 'failed' ||
                (request.status !== undefined && request.status >= 400)
                  ? t('에러 진단', 'Diagnose error')
                  : t('AI 분석', 'AI analysis')}
              </span>
            </button>
          )}
          {onAiGenerateTypes && responseJson && (
            <button
              type="button"
              className="ai-trigger-btn"
              onClick={onAiGenerateTypes}
              title={t('JSON 응답을 기반으로 TypeScript 인터페이스, Zod 스키마, Mock 데이터를 생성합니다', 'Generate TypeScript interfaces, Zod schemas, and mock data from the JSON response')}
            >
              <span aria-hidden="true">✦</span>
              <span>TS/Zod</span>
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleExpand}
            title={expanded ? t('목록과 함께 보기', 'Show alongside the request list') : t('상세 패널 크게 보기', 'Expand request details')}
            aria-label={expanded ? t('상세 패널 축소', 'Collapse detail panel') : t('상세 패널 확대', 'Expand detail panel')}
          >
            {expanded ? '⤡' : '⤢'}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            title={t('상세 패널 닫기 (Esc)', 'Close details (Esc)')}
            aria-label={t('상세 패널 닫기', 'Close detail panel')}
          >
            ✕
          </button>
        </div>
      </div>

      <div className="net-detail-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'general'}
          className={`detail-tab-btn ${activeTab === 'general' ? 'active' : ''}`}
          onClick={() => setActiveTab('general')}
        >
          General
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'headers'}
          className={`detail-tab-btn ${activeTab === 'headers' ? 'active' : ''}`}
          onClick={() => setActiveTab('headers')}
        >
          Headers
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'payload'}
          className={`detail-tab-btn ${activeTab === 'payload' ? 'active' : ''}`}
          onClick={() => setActiveTab('payload')}
        >
          Payload
          {payloadBadgeCount > 0 && (
            <span className="tab-dot-count">{payloadBadgeCount}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'preview'}
          className={`detail-tab-btn ${activeTab === 'preview' ? 'active' : ''}`}
          onClick={() => setActiveTab('preview')}
          title={t('이미지·JS·CSS·SVG·폰트·JSON 리소스 미리보기', 'Preview images, JS, CSS, SVG, fonts, and JSON')}
        >
          Preview
          {previewKindBadge && (
            <span className="tab-dot-count tab-dot-static">
              {previewKindBadge}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'response'}
          className={`detail-tab-btn ${activeTab === 'response' ? 'active' : ''}`}
          onClick={() => setActiveTab('response')}
        >
          Response
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'compare'} className={`detail-tab-btn ${activeTab === 'compare' ? 'active' : ''}`} onClick={() => setActiveTab('compare')}>{t('응답 비교', 'Compare')}</button>
      </div>

      <div className="net-detail-body">
        {activeTab === 'compare' && <ResponseComparison request={request} body={responseBody} baseline={baseline} onPin={onPinResponse} onUnpin={onUnpinResponse} />}
        {activeTab === 'general' && renderGeneralTab()}
        {activeTab === 'headers' && renderHeadersTab()}
        {activeTab === 'payload' && renderPayloadCookiesTab()}
        {activeTab === 'preview' && (
          <StaticAssetPreview
            request={request}
            responseBody={responseBody}
            responseJson={responseJson}
            isLoadingBody={isLoadingBody}
            onReloadBody={onReloadBody}
          />
        )}
        {activeTab === 'response' && renderResponseTab()}
      </div>
    </section>
  );
}
