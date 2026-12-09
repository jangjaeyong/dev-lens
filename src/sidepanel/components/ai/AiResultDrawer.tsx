import { useEffect, useRef, useState } from 'react';
import { AI_PROVIDER_META } from '@shared/types/ai';
import type { AiDrawerSession } from '../../hooks/useAiAssistant';
import { AiMarkdownView } from './AiMarkdownView';

interface AiResultDrawerProps {
  open: boolean;
  session: AiDrawerSession | null;
  onClose: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onOpenSettings: () => void;
}

export function AiResultDrawer({
  open,
  session,
  onClose,
  onCancel,
  onRetry,
  onOpenSettings,
}: AiResultDrawerProps) {
  const [showPrompt, setShowPrompt] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'result' | 'prompt' | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setShowPrompt(false);
    setCopiedKey(null);
  }, [session?.requestId]);

  // Smoothly keep bottom visible while streaming if user hasn't scrolled up
  useEffect(() => {
    if (session?.status !== 'streaming') return;
    const el = bodyScrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (dist < 100) {
      el.scrollTop = el.scrollHeight;
    }
  }, [session?.content, session?.status]);

  if (!open || !session) return null;

  const providerLabel = AI_PROVIDER_META[session.provider].shortLabel;
  const fullPromptText = `[System]\n${session.systemPrompt}\n\n[User]\n${session.userPrompt}`;

  const copyText = (key: 'result' | 'prompt', text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1600);
    });
  };

  return (
    <section
      className="ai-drawer-backdrop"
      role="dialog"
      aria-label={session.title}
    >
      <div className="ai-drawer-sheet">
        {/* Header */}
        <div className="ai-drawer-head">
          <div className="ai-drawer-title-group">
            <span className="ai-sparkle-icon" aria-hidden="true">
              ✦
            </span>
            <span className="ai-drawer-title" title={session.title}>
              {session.title}
            </span>
          </div>
          <button
            type="button"
            className="stg-banner-close"
            onClick={onClose}
            aria-label="Close AI result"
          >
            ✕
          </button>
        </div>

        {/* Meta & Action Strip */}
        <div className="ai-drawer-bar">
          <div className="ai-drawer-pills">
            <span className="cap-meta-pill">
              {providerLabel} · {session.model}
            </span>
            {session.redactionCount > 0 && (
              <span
                className="rec-security-pill is-safe"
                title={`자동 마스킹된 항목: ${session.redactedFields.join(', ')}`}
              >
                🔒 민감정보 {session.redactionCount}건 마스킹
              </span>
            )}
            {session.durationMs !== undefined && session.status === 'done' && (
              <span className="cap-meta-pill">
                {(session.durationMs / 1000).toFixed(1)}s
              </span>
            )}
          </div>

          <div className="ai-drawer-actions">
            {session.status === 'streaming' ? (
              <button
                type="button"
                className="stg-btn stg-btn-danger stg-btn-xs"
                onClick={onCancel}
              >
                ■ 중지
              </button>
            ) : (
              <button
                type="button"
                className="net-tool-btn"
                onClick={onRetry}
                title="현재 설정된 AI 모델로 다시 분석합니다"
              >
                ↻ 다시 분석
              </button>
            )}

            <button
              type="button"
              className={`net-tool-btn ${showPrompt ? 'ai-btn-active' : ''}`}
              onClick={() => setShowPrompt((v) => !v)}
              title="AI에 전달되는 마스킹된 프롬프트 원문 확인"
            >
              {showPrompt ? '답변 보기' : '프롬프트'}
            </button>

            {session.content && !showPrompt && (
              <button
                type="button"
                className={`net-tool-btn ${copiedKey === 'result' ? 'rec-btn-copied' : ''}`}
                onClick={() => copyText('result', session.content)}
              >
                {copiedKey === 'result' ? '✓ 복사됨' : '복사'}
              </button>
            )}

            <button
              type="button"
              className="net-tool-btn"
              onClick={onOpenSettings}
              title="AI 제공자 및 API 키 설정"
            >
              ⚙
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="ai-drawer-body" ref={bodyScrollRef}>
          {showPrompt ? (
            <div className="ai-prompt-preview">
              <div className="ai-prompt-preview-head">
                <span>전송 프롬프트 미리보기 (민감 정보 마스킹 적용됨)</span>
                <button
                  type="button"
                  className={`net-tool-btn ${copiedKey === 'prompt' ? 'rec-btn-copied' : ''}`}
                  onClick={() => copyText('prompt', fullPromptText)}
                >
                  {copiedKey === 'prompt' ? '✓ 복사됨' : '📋 프롬프트 복사'}
                </button>
              </div>
              <pre className="ai-prompt-pre">{fullPromptText}</pre>
            </div>
          ) : session.status === 'needs-key' ? (
            <div className="ai-setup-empty">
              <div className="ai-setup-icon" aria-hidden="true">
                ✦
              </div>
              <div className="net-empty-title">
                {providerLabel} API 키가 설정되지 않았습니다
              </div>
              <p className="net-empty-desc">
                <strong>Gemini · OpenAI · Claude</strong> API 키를 설정하면
                DevLens 안에서 즉시 실시간 분석 결과를 받을 수 있습니다.
                <br />
                API 키가 없다면 아래 버튼으로{' '}
                <strong>마스킹된 디버깅 프롬프트</strong>만 복사해 ChatGPT ·
                Claude · Gemini 웹에 바로 붙여넣을 수도 있습니다.
              </p>
              <div className="ai-setup-cta-row">
                <button
                  type="button"
                  className="cap-primary-btn"
                  onClick={onOpenSettings}
                >
                  ⚙ AI 키 설정하기
                </button>
                <button
                  type="button"
                  className={`net-tool-btn ${copiedKey === 'prompt' ? 'rec-btn-copied' : ''}`}
                  onClick={() => copyText('prompt', fullPromptText)}
                >
                  {copiedKey === 'prompt'
                    ? '✓ 프롬프트 복사됨'
                    : '📋 프롬프트만 복사'}
                </button>
              </div>
            </div>
          ) : (
            <>
              {session.status === 'streaming' && !session.content && (
                <div className="ai-streaming-placeholder">
                  <span className="perf-spinner" aria-hidden="true" />
                  <span>
                    {providerLabel} ({session.model})가 분석 중입니다...
                  </span>
                </div>
              )}

              {session.content && (
                <AiMarkdownView
                  markdown={session.content}
                  streaming={session.status === 'streaming'}
                />
              )}

              {session.status === 'error' && session.error && (
                <div className="net-banner banner-error ai-drawer-error" role="alert">
                  <span className="net-banner-text">{session.error}</span>
                  <button
                    type="button"
                    className="net-banner-retry"
                    onClick={onOpenSettings}
                  >
                    설정 확인
                  </button>
                </div>
              )}

              {session.status === 'cancelled' && (
                <div className="net-banner banner-warn ai-drawer-error" role="status">
                  <span className="net-banner-text">
                    AI 분석이 중지되었습니다.
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
