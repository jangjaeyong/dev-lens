import { getUiLanguage, t, uiMessage } from '@shared/uiLanguage';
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
  const base = date.toLocaleTimeString(t('ko-KR', 'en-US'), {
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
      return { label: t('검증', 'Assertion'), className: 'rec-type-assertion' };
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
  const recordedTime = formatPreciseClock(action.timestamp);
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
                  title={t('현재 실행 중인 단계', 'Current replay step')}
                >
                  {t('▶ 실행 중', '▶ Running')}
                </span>
              )}
              {replayStatus === 'stopped' && <span className="rec-replay-pill" title={t('이 단계에서 재생을 중지했습니다', 'Replay stopped at this step')}>{t('중지됨', 'Stopped')}</span>}
              {replayStatus === 'success' && (
                <span
                  className="rec-replay-pill replay-ok"
                  title={t('재생 성공', 'Step passed')}
                >
                  ✓
                </span>
              )}
              {replayStatus === 'warning' && (
                <span
                  className="rec-replay-pill replay-warn"
                  title={replayResult?.message ? uiMessage(replayResult.message) : t('경고', 'Warning')}
                >
                  ⚠
                </span>
              )}
              {replayStatus === 'error' && (
                <span
                  className="rec-replay-pill replay-err"
                  title={replayResult?.message ? uiMessage(replayResult.message) : t('실패', 'Failed')}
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
                  {getNavigationKindLabel(action.navigationKind, getUiLanguage())}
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
              title={t(`기록 시각: ${recordedTime}`, `Recorded at ${recordedTime}`)}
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
                    <span className="rec-muted-inline">{t('(텍스트 없음)', '(no text)')}</span>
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
                          title={t('비밀번호 필드가 마스킹되었습니다', 'Password value is masked')}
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
                            : displayValue || t('(빈 값)', '(empty)')}
                        </span>
                      )}
                    </div>
                  </>
                );
              })()}

            {action.type === 'assertion' && (
              <>
                <code className="rec-selector-line">{action.selector}</code>
                <div className="rec-step-subline">{action.condition === 'visible' ? t('요소가 표시되어야 함', 'Element must be visible') : t(`표시할 문구 · ${action.expectedText}`, `Expected visible text · ${action.expectedText}`)}</div>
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
                    ({action.isWindow ? t('페이지 스크롤', 'Page scroll') : t('컨테이너 스크롤', 'Container scroll')})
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
          aria-label={t(`${stepNumber}번 단계 삭제`, `Delete step #${stepNumber}`)}
          title={t('이 액션 단계 삭제', 'Delete this step')}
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
            {uiMessage(replayResult.message)}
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
                {copiedSelector ? t('✓ 복사됨', '✓ Copied') : t('복사', 'Copy')}
              </button>
            </div>
          )}

          <div className="rec-detail-row">
            <span className="rec-detail-key">URL</span>
            <code className="rec-detail-val">{action.url}</code>
          </div>

          <div className="rec-detail-meta">
            <span>{t('시각: ', 'Time: ')}{recordedTime}</span>
            <span>{t('경과: +', 'Elapsed: +')}{formatElapsedTime(action.elapsedMs)}</span>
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
                  {t('보안: ', 'Password: ')}{action.masked || maskPasswords ? t('마스킹 적용', 'masked') : t('원본 기록됨', 'recorded in plain text')} (
                  {action.valueLength}{t('자)', ' characters)')}
                </span>
              )}
            {action.type === 'navigation' && action.fromUrl && (
              <span>{t('이전 URL: ', 'Previous URL: ')}{action.fromUrl}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
