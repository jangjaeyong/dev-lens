import { useEffect, useState } from 'react';
import { t, uiMessage } from '../../../shared/uiLanguage';
import {
  AI_PROVIDER_META,
  type AiProvider,
  type AiSettings,
  type AiTestConnectionResult,
} from '@shared/types/ai';

interface AiSettingsModalProps {
  open: boolean;
  settings: AiSettings;
  discoveredModels: Partial<Record<AiProvider, string[]>>;
  onSave: (next: AiSettings) => Promise<{ ok: boolean; error?: string }>;
  onTestConnection: (
    provider: AiProvider,
    apiKey: string,
    model?: string,
  ) => Promise<
    { ok: true; data: AiTestConnectionResult } | { ok: false; error: string }
  >;
  onClose: () => void;
}

const PROVIDER_ORDER: AiProvider[] = ['gemini', 'openai', 'claude'];

export function AiSettingsModal({
  open,
  settings,
  discoveredModels,
  onSave,
  onTestConnection,
  onClose,
}: AiSettingsModalProps) {
  const [draft, setDraft] = useState<AiSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [testNotice, setTestNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(structuredClone(settings));
      setShowKey(false);
      setTestNotice(null);
    }
  }, [open, settings]);

  if (!open) return null;

  const activeProvider = draft.provider;
  const meta = AI_PROVIDER_META[activeProvider];
  const providerCfg = draft.providers[activeProvider];
  const availableModels =
    discoveredModels[activeProvider] &&
    discoveredModels[activeProvider]!.length > 0
      ? discoveredModels[activeProvider]!
      : meta.presetModels;

  const updateProviderField = (field: 'apiKey' | 'model', value: string) => {
    setDraft((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [activeProvider]: {
          ...prev.providers[activeProvider],
          [field]: value,
        },
      },
    }));
  };

  const handleTest = async () => {
    setIsTesting(true);
    setTestNotice(null);
    try {
      const res = await onTestConnection(
        activeProvider,
        providerCfg.apiKey,
        providerCfg.model,
      );
      if (res.ok) {
        setTestNotice({ kind: 'ok', text: res.data.message });
        // If current model isn't in fetched live list and live list has items, suggest smoothly
        if (
          res.data.models.length > 0 &&
          !providerCfg.model.trim()
        ) {
          updateProviderField('model', res.data.models[0]);
        }
      } else {
        setTestNotice({ kind: 'error', text: res.error });
      }
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    setTestNotice(null);
    try {
      const res = await onSave(draft);
      if (res.ok) {
        onClose();
      } else {
        setTestNotice({
          kind: 'error',
          text: res.error || '',
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const openConsoleUrl = () => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url: meta.consoleUrl });
    } else {
      window.open(meta.consoleUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      className="ai-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('AI 어시스턴트 설정', 'AI assistant settings')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ai-modal-card">
        <div className="ai-modal-head">
          <div className="ai-modal-title-wrap">
            <span className="ai-sparkle-icon" aria-hidden="true">
              ✦
            </span>
            <h2>{t('AI 어시스턴트 설정 (BYOK)', 'AI assistant settings (BYOK)')}</h2>
          </div>
          <button
            type="button"
            className="stg-banner-close"
            onClick={onClose}
            aria-label={t('AI 설정 닫기', 'Close AI settings')}
          >
            ✕
          </button>
        </div>

        <div className="ai-modal-body">
          {/* Provider Selector Tabs */}
          <div className="ai-field">
            <label className="ai-label">{t('AI 제공자 선택', 'AI provider')}</label>
            <div className="ai-provider-tabs" role="tablist">
              {PROVIDER_ORDER.map((pid) => {
                const pMeta = AI_PROVIDER_META[pid];
                const hasKey = draft.providers[pid].apiKey.trim().length > 0;
                const active = activeProvider === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`ai-provider-tab ${active ? 'active' : ''}`}
                    onClick={() => {
                      setDraft((prev) => ({ ...prev, provider: pid }));
                      setTestNotice(null);
                      setShowKey(false);
                    }}
                  >
                    <span>{pMeta.shortLabel}</span>
                    {hasKey && (
                      <span
                        className="ai-provider-ready-dot"
                        title={t('API 키 입력됨', 'API key entered')}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* API Key Input */}
          <div className="ai-field">
            <div className="ai-label-row">
              <label className="ai-label" htmlFor="devlens-ai-key">
                {meta.label} API Key
              </label>
              <button
                type="button"
                className="ai-link-btn"
                onClick={openConsoleUrl}
              >
                {t(`${meta.consoleLabel}에서 발급`, `Get a key from ${meta.consoleLabel}`)} ↗
              </button>
            </div>
            <div className="ai-key-input-wrap">
              <input
                id="devlens-ai-key"
                type={showKey ? 'text' : 'password'}
                className="ai-text-input"
                value={providerCfg.apiKey}
                onChange={(e) => updateProviderField('apiKey', e.target.value)}
                placeholder={meta.keyPlaceholder}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="net-tool-btn ai-key-toggle"
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? t('숨김', 'Hide') : t('보기', 'Show')}
              </button>
            </div>
          </div>

          {/* Model Selection + Live Fetch */}
          <div className="ai-field">
            <div className="ai-label-row">
              <label className="ai-label" htmlFor="devlens-ai-model">
                {t('모델 ID (직접 입력 또는 선택)', 'Model ID (enter or select)')}
              </label>
              <button
                type="button"
                className="net-tool-btn ai-test-btn"
                disabled={isTesting || !providerCfg.apiKey.trim()}
                onClick={() => void handleTest()}
                title={t(
                  'API 키 유효성을 확인하고 계정에서 사용 가능한 최신 모델 목록을 불러옵니다',
                  'Check the API key and fetch the models available to your account',
                )}
              >
                {isTesting ? t('연결 확인 중...', 'Connecting…') : t('↻ 연결 테스트 · 모델 불러오기', '↻ Test connection and load models')}
              </button>
            </div>

            <input
              id="devlens-ai-model"
              type="text"
              className="ai-text-input"
              value={providerCfg.model}
              onChange={(e) => updateProviderField('model', e.target.value)}
              placeholder={meta.defaultModel}
              spellCheck={false}
            />

            <div className="ai-model-chips">
              {availableModels.slice(0, 8).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`ai-model-chip ${providerCfg.model === m ? 'active' : ''}`}
                  onClick={() => updateProviderField('model', m)}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {/* Test / Error Notice */}
          {testNotice && (
            <div
              className={`net-banner ${testNotice.kind === 'ok' ? 'banner-verified' : 'banner-error'}`}
              role="status"
            >
              <span className="net-banner-text">
                {testNotice.text ? uiMessage(testNotice.text) : t('설정 저장에 실패했습니다.', 'Could not save settings.')}
              </span>
            </div>
          )}

          {/* Privacy & Language Options */}
          <div className="ai-prefs-box">
            <label className="cap-option-check">
              <input
                type="checkbox"
                checked={draft.redactSensitiveData}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    redactSensitiveData: e.target.checked,
                  }))
                }
              />
              <span>
                🔒 {t(
                  '전송 전 민감 정보 자동 마스킹 (Authorization, Cookie, JWT, 비밀번호)',
                  'Redact sensitive data before sending (Authorization, cookies, JWTs, passwords)',
                )}
              </span>
            </label>

            <div className="ai-lang-row">
              <span className="ai-label" id="devlens-ai-response-language">{t('답변 언어', 'Response language')}</span>
              <div className="rec-format-group rec-format-compact" role="group" aria-labelledby="devlens-ai-response-language">
                <button
                  type="button"
                  className={`rec-format-btn ${draft.language === 'ko' ? 'active' : ''}`}
                  lang="ko"
                  aria-pressed={draft.language === 'ko'}
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, language: 'ko' }))
                  }
                >
                  한국어
                </button>
                <button
                  type="button"
                  className={`rec-format-btn ${draft.language === 'en' ? 'active' : ''}`}
                  lang="en"
                  aria-pressed={draft.language === 'en'}
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, language: 'en' }))
                  }
                >
                  English
                </button>
              </div>
            </div>
          </div>

          <p className="ai-privacy-foot">
            {t('API 키는 브라우저 로컬 저장소(', 'DevLens stores API keys in your browser (')}
            <code>chrome.storage.local</code>
            {t(
              ')에 저장됩니다. 연결 테스트나 AI 분석을 실행하면 선택한 제공자 API로 직접 요청을 보냅니다.',
              ') and contacts the selected provider directly when you test the connection or run an analysis.',
            )}
          </p>
        </div>

        <div className="ai-modal-foot">
          <button type="button" className="net-tool-btn" onClick={onClose}>
            {t('취소', 'Cancel')}
          </button>
          <button
            type="button"
            className="cap-primary-btn"
            disabled={isSaving}
            onClick={() => void handleSave()}
          >
            {isSaving ? t('저장 중...', 'Saving…') : t('설정 저장', 'Save settings')}
          </button>
        </div>
      </div>
    </div>
  );
}
