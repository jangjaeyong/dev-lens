import { useEffect, useRef, useState } from 'react';
import { AI_PROVIDER_META } from '@shared/types/ai';
import { t, uiMessage } from '../../../shared/uiLanguage';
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
  const title = uiMessage(session.title);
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
      aria-label={title}
    >
      <div className="ai-drawer-sheet">
        {/* Header */}
        <div className="ai-drawer-head">
          <div className="ai-drawer-title-group">
            <span className="ai-sparkle-icon" aria-hidden="true">
              ✦
            </span>
            <span className="ai-drawer-title" title={title}>
              {title}
            </span>
          </div>
          <button
            type="button"
            className="stg-banner-close"
            onClick={onClose}
            aria-label={t('AI 결과 닫기', 'Close AI result')}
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
                title={`${t('자동 마스킹된 항목', 'Redacted fields')}: ${session.redactedFields.join(', ')}`}
              >
                🔒 {t(`민감정보 ${session.redactionCount}건 마스킹`, `Redactions: ${session.redactionCount}`)}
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
                ■ {t('중지', 'Stop')}
              </button>
            ) : (
              <button
                type="button"
                className="net-tool-btn"
                onClick={onRetry}
                title={t('현재 설정된 AI 모델로 다시 분석합니다', 'Run again with the selected AI model')}
              >
                ↻ {t('다시 분석', 'Run again')}
              </button>
            )}

            <button
              type="button"
              className={`net-tool-btn ${showPrompt ? 'ai-btn-active' : ''}`}
              onClick={() => setShowPrompt((v) => !v)}
              title={t('AI에 전달되는 프롬프트 원문 확인', 'View the prompt sent to the AI provider')}
            >
              {showPrompt ? t('답변 보기', 'Show response') : t('프롬프트', 'Prompt')}
            </button>

            {session.content && !showPrompt && (
              <button
                type="button"
                className={`net-tool-btn ${copiedKey === 'result' ? 'rec-btn-copied' : ''}`}
                onClick={() => copyText('result', session.content)}
              >
                {copiedKey === 'result' ? t('✓ 복사됨', '✓ Copied') : t('복사', 'Copy')}
              </button>
            )}

            <button
              type="button"
              className="net-tool-btn"
              onClick={onOpenSettings}
              title={t('AI 제공자 및 API 키 설정', 'Configure the AI provider and API key')}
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
                <span>{t('전송 프롬프트 미리보기', 'Prompt preview')}</span>
                <button
                  type="button"
                  className={`net-tool-btn ${copiedKey === 'prompt' ? 'rec-btn-copied' : ''}`}
                  onClick={() => copyText('prompt', fullPromptText)}
                >
                  {copiedKey === 'prompt' ? t('✓ 복사됨', '✓ Copied') : t('📋 프롬프트 복사', '📋 Copy prompt')}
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
                {t(`${providerLabel} API 키가 설정되지 않았습니다`, `No API key configured for ${providerLabel}`)}
              </div>
              <p className="net-empty-desc">
                {t(
                  'Gemini, OpenAI 또는 Claude API 키를 설정하면 DevLens 안에서 분석 결과를 실시간으로 받을 수 있습니다.',
                  'Add a Gemini, OpenAI, or Claude API key to stream the analysis in DevLens.',
                )}
                <br />
                {t(
                  'API 키가 없다면 디버깅 프롬프트를 복사해 ChatGPT, Claude 또는 Gemini에 붙여넣을 수 있습니다.',
                  'You can also copy the debugging prompt and paste it into ChatGPT, Claude, or Gemini.',
                )}
              </p>
              <div className="ai-setup-cta-row">
                <button
                  type="button"
                  className="cap-primary-btn"
                  onClick={onOpenSettings}
                >
                  ⚙ {t('AI 키 설정하기', 'Set up API key')}
                </button>
                <button
                  type="button"
                  className={`net-tool-btn ${copiedKey === 'prompt' ? 'rec-btn-copied' : ''}`}
                  onClick={() => copyText('prompt', fullPromptText)}
                >
                  {copiedKey === 'prompt'
                    ? t('✓ 프롬프트 복사됨', '✓ Prompt copied')
                    : t('📋 프롬프트만 복사', '📋 Copy prompt')}
                </button>
              </div>
            </div>
          ) : (
            <>
              {session.status === 'streaming' && !session.content && (
                <div className="ai-streaming-placeholder">
                  <span className="perf-spinner" aria-hidden="true" />
                  <span>
                    {t(
                      `${providerLabel} (${session.model})가 분석 중입니다...`,
                      `${providerLabel} (${session.model}) is analyzing…`,
                    )}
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
                  <span className="net-banner-text">{uiMessage(session.error)}</span>
                  <button
                    type="button"
                    className="net-banner-retry"
                    onClick={onOpenSettings}
                  >
                    {t('설정 확인', 'Check settings')}
                  </button>
                </div>
              )}

              {session.status === 'cancelled' && (
                <div className="net-banner banner-warn ai-drawer-error" role="status">
                  <span className="net-banner-text">
                    {t('AI 분석이 중지되었습니다.', 'AI analysis stopped.')}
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
