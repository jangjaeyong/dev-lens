import { useEffect, useRef, useState } from 'react';
import type { RecordedAction, ReplayStepResult } from '@shared/types/recorder';
import {
  formatElapsedTime,
  getMaskedValueInfo,
  getNavigationKindLabel,
} from '@shared/utils/recorderExporter';

interface RecorderTimelineItemProps {
  action: RecordedAction;
  stepNumber: number;
  maskPasswords: boolean;
  expanded: boolean;
  replayResult?: ReplayStepResult;
  onToggleExpand: () => void;
  onDelete: () => void;
}

function formatPreciseClock(timestamp: number): string {
  const date = new Date(timestamp);
  const base = date.toLocaleTimeString('ko-KR', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${base}.${ms}`;
}

function formatScrollDirection(deltaX: number, deltaY: number): string {
  const parts: string[] = [];
  if (deltaY !== 0) {
    parts.push(`${deltaY > 0 ? '↓' : '↑'} ${Math.abs(deltaY)}px`);
  }
  if (deltaX !== 0) {
    parts.push(`${deltaX > 0 ? '→' : '←'} ${Math.abs(deltaX)}px`);
  }
  return parts.length > 0 ? parts.join(' · ') : '0px';
}

function getBadgeMeta(type: RecordedAction['type']): {
  label: string;
  className: string;
} {
  switch (type) {
    case 'assertion':
      return { label: '검증', className: 'rec-type-assertion' };
    case 'click':
      return { label: 'CLICK', className: 'rec-type-click' };
    case 'input':
      return { label: 'INPUT', className: 'rec-type-input' };
    case 'change':
      return { label: 'CHANGE', className: 'rec-type-change' };
    case 'navigation':
      return { label: 'NAV', className: 'rec-type-nav' };
    case 'scroll':
      return { label: 'SCROLL', className: 'rec-type-scroll' };
  }
}

export function RecorderTimelineItem({
  action,
  stepNumber,
  maskPasswords,
  expanded,
  replayResult,
  onToggleExpand,
  onDelete,
}: RecorderTimelineItemProps) {
  const [copiedSelector, setCopiedSelector] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const badge = getBadgeMeta(action.type);
  const replayStatus = replayResult?.status;

  useEffect(() => {
    if (replayStatus === 'running') {
      cardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [replayStatus]);

  const selectorText =
    action.type === 'assertion' ||
    action.type === 'click' ||
    action.type === 'input' ||
    action.type === 'change'
      ? action.selector
      : action.type === 'scroll'
        ? action.selector ?? 'window'
        : undefined;

  const handleCopySelector = async () => {
    if (!selectorText) return;
    try {
      await navigator.clipboard.writeText(selectorText);
      setCopiedSelector(true);
      window.setTimeout(() => setCopiedSelector(false), 1400);
    } catch {
      // Ignore clipboard failures
    }
  };

  const replayClass =
    replayStatus && replayStatus !== 'pending'
      ? `is-replay-${replayStatus}`
      : '';

  return (
    <div
      ref={cardRef}
      className={`rec-step-card ${expanded ? 'is-expanded' : ''} ${replayClass}`}
    >
      <div className="rec-step-row">
        <button
          type="button"
          className="rec-step-trigger"
          onClick={onToggleExpand}
          aria-expanded={expanded}
        >
          <div className="rec-step-top">
            <div className="rec-step-left-meta">
              <span className="rec-step-num">#{stepNumber}</span>
              {replayStatus === 'running' && (
                <span
                  className="rec-replay-pill replay-running"
                  title="현재 실행 중인 단계"
                >
                  ▶ 실행 중
                </span>
              )}
              {replayStatus === 'stopped' && <span className="rec-replay-pill" title="이 단계에서 재생을 중지했습니다">중지됨</span>}
              {replayStatus === 'success' && (
                <span
                  className="rec-replay-pill replay-ok"
                  title="재생 성공"
                >
                  ✓
                </span>
              )}
              {replayStatus === 'warning' && (
                <span
                  className="rec-replay-pill replay-warn"
                  title={replayResult?.message ?? '경고'}
                >
                  ⚠
                </span>
              )}
              {replayStatus === 'error' && (
                <span
                  className="rec-replay-pill replay-err"
                  title={replayResult?.message ?? '실패'}
                >
                  ✕
                </span>
              )}
              <span className={`rec-type-badge ${badge.className}`}>
                {badge.label}
              </span>
              {action.type === 'click' && (
                <span className="rec-tag-chip">&lt;{action.tagName}&gt;</span>
              )}
              {(action.type === 'input' || action.type === 'change') && (
                <span className="rec-tag-chip">{action.inputType}</span>
              )}
              {action.type === 'navigation' && (
                <span className="rec-tag-chip">
                  {getNavigationKindLabel(action.navigationKind)}
                </span>
              )}
              {action.type === 'scroll' && (
                <span className="rec-tag-chip">
                  {formatScrollDirection(action.deltaX, action.deltaY)}
                </span>
              )}
            </div>
            <span
              className="rec-step-time"
              title={`기록 시각: ${formatPreciseClock(action.timestamp)}`}
            >
              +{formatElapsedTime(action.elapsedMs)}
            </span>
          </div>

          <div className="rec-step-summary">
            {action.type === 'click' && (
              <>
                <code className="rec-selector-line" title={action.selector}>
                  {action.selector}
                </code>
                <div className="rec-step-subline">
                  {action.text ? (
                    <span className="rec-text-preview" title={action.text}>
                      &ldquo;{action.text}&rdquo;
                    </span>
                  ) : (
                    <span className="rec-muted-inline">(텍스트 없음)</span>
                  )}
                  <span
                    className="rec-coord-pill"
                    title={`Viewport (${action.x}, ${action.y}) · Page (${action.pageX}, ${action.pageY})`}
                  >
                    ({action.x}, {action.y})
                  </span>
                </div>
              </>
            )}

            {(action.type === 'input' || action.type === 'change') &&
              (() => {
                const { displayValue, isMasked } = getMaskedValueInfo(
                  action,
                  maskPasswords,
                );
                return (
                  <>
                    <code className="rec-selector-line" title={action.selector}>
                      {action.selector}
                    </code>
                    <div className="rec-step-subline">
                      {action.fieldLabel && (
                        <span className="rec-field-label">
                          {action.fieldLabel}:
                        </span>
                      )}
                      {action.type === 'change' &&
                      (action.inputType === 'checkbox' ||
                        action.inputType === 'radio') ? (
                        <span
                          className={`rec-bool-pill ${action.checked ? 'is-on' : 'is-off'}`}
                        >
                          {action.checked ? 'Checked' : 'Unchecked'}
                        </span>
                      ) : isMasked ? (
                        <span
                          className="rec-masked-pill"
                          title="비밀번호 필드가 마스킹되었습니다"
                        >
                          🔒 {displayValue}
                        </span>
                      ) : (
                        <span
                          className="rec-value-preview"
                          title={displayValue}
                        >
                          {action.type === 'change' && action.selectedLabel
                            ? `${action.selectedLabel} (${displayValue})`
                            : displayValue || '(빈 값)'}
                        </span>
                      )}
                    </div>
                  </>
                );
              })()}

            {action.type === 'assertion' && (
              <>
                <code className="rec-selector-line">{action.selector}</code>
                <div className="rec-step-subline">{action.condition === 'visible' ? '요소가 표시되어야 함' : `표시할 문구 · ${action.expectedText}`}</div>
              </>
            )}

            {action.type === 'navigation' && (
              <>
                <code className="rec-selector-line rec-url-line" title={action.url}>
                  {action.url}
                </code>
                {action.pageTitle && (
                  <div className="rec-step-subline">
                    <span className="rec-text-preview" title={action.pageTitle}>
                      {action.pageTitle}
                    </span>
                  </div>
                )}
              </>
            )}

            {action.type === 'scroll' && (
              <>
                <code
                  className="rec-selector-line"
                  title={action.selector ?? 'window'}
                >
                  {action.isWindow ? 'window' : action.selector ?? 'element'}
                </code>
                <div className="rec-step-subline">
                  <span className="rec-coord-pill">
                    X: {action.scrollX}, Y: {action.scrollY}
                  </span>
                  <span className="rec-muted-inline">
                    ({action.isWindow ? '페이지 스크롤' : '컨테이너 스크롤'})
                  </span>
                </div>
              </>
            )}
          </div>
        </button>

        <button
          type="button"
          className="rec-step-delete"
          onClick={onDelete}
          aria-label={`Delete step #${stepNumber}`}
          title="이 액션 단계 삭제"
        >
          ✕
        </button>
      </div>

      {replayResult?.message &&
        (replayStatus === 'warning' || replayStatus === 'error') && (
          <div
            className={`rec-step-replay-msg ${
              replayStatus === 'error' ? 'is-error' : 'is-warn'
            }`}
          >
            {replayResult.message}
          </div>
        )}

      {expanded && (
        <div className="rec-step-detail">
          {selectorText && (
            <div className="rec-detail-row">
              <span className="rec-detail-key">Selector</span>
              <code className="rec-detail-val">{selectorText}</code>
              <button
                type="button"
                className="rec-mini-copy"
                onClick={() => void handleCopySelector()}
              >
                {copiedSelector ? '✓ 복사됨' : '복사'}
              </button>
            </div>
          )}

          <div className="rec-detail-row">
            <span className="rec-detail-key">URL</span>
            <code className="rec-detail-val">{action.url}</code>
          </div>

          <div className="rec-detail-meta">
            <span>시각: {formatPreciseClock(action.timestamp)}</span>
            <span>경과: +{formatElapsedTime(action.elapsedMs)}</span>
            {action.type === 'click' && (
              <>
                <span>
                  Client: ({action.x}, {action.y})
                </span>
                <span>
                  Page: ({action.pageX}, {action.pageY})
                </span>
                {action.button !== 0 && (
                  <span>
                    Button: {action.button === 2 ? 'Right' : 'Middle'}
                  </span>
                )}
              </>
            )}
            {action.type === 'click' && action.href && (
              <span>href: {action.href}</span>
            )}
            {(action.type === 'input' || action.type === 'change') &&
              action.isPassword && (
                <span>
                  보안: {action.masked || maskPasswords ? '마스킹 적용' : '원본 기록됨'} (
                  {action.valueLength}자)
                </span>
              )}
            {action.type === 'navigation' && action.fromUrl && (
              <span>이전 URL: {action.fromUrl}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
