import { t, uiMessage } from '../../../shared/uiLanguage';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type {
  CookieSameSite,
  CookieWriteInput,
  StorageCookieItem,
} from '@shared/types/storage';
import {
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from '@shared/utils/storageUtils';
import type { StorageMutationOutcome } from '../../hooks/useStorageInspector';

interface CookieEditorFormProps {
  mode: 'create' | 'edit';
  defaultHostname: string;
  defaultSecure: boolean;
  initialCookie?: StorageCookieItem;
  focusField?: 'name' | 'value' | 'path' | 'expires';
  isMutating: boolean;
  onSubmit: (input: CookieWriteInput) => Promise<StorageMutationOutcome>;
  onCancel: () => void;
}

const EXPIRY_PRESETS = [
  { label: ['+1시간', '+1 hour'] as const, seconds: 3600 },
  { label: ['+1일', '+1 day'] as const, seconds: 86400 },
  { label: ['+7일', '+7 days'] as const, seconds: 86400 * 7 },
  { label: ['+30일', '+30 days'] as const, seconds: 86400 * 30 },
];

export function CookieEditorForm({
  mode,
  defaultHostname,
  defaultSecure,
  initialCookie,
  focusField = 'name',
  isMutating,
  onSubmit,
  onCancel,
}: CookieEditorFormProps) {
  const [name, setName] = useState(initialCookie?.name ?? '');
  const [value, setValue] = useState(initialCookie?.value ?? '');
  const [domain, setDomain] = useState(
    initialCookie?.domain ?? defaultHostname,
  );
  const [path, setPath] = useState(initialCookie?.path ?? '/');
  const [session, setSession] = useState(
    initialCookie ? initialCookie.session : true,
  );
  const [expiresInput, setExpiresInput] = useState(() => {
    if (initialCookie && !initialCookie.session && initialCookie.expirationDate) {
      return toDatetimeLocalValue(initialCookie.expirationDate);
    }
    return toDatetimeLocalValue(Math.floor(Date.now() / 1000) + 86400);
  });
  const [httpOnly, setHttpOnly] = useState(initialCookie?.httpOnly ?? false);
  const [secure, setSecure] = useState(
    initialCookie ? initialCookie.secure : defaultSecure,
  );
  const [sameSite, setSameSite] = useState<CookieSameSite>(
    initialCookie?.sameSite ?? 'lax',
  );
  const [localError, setLocalError] = useState<string | { ko: string; en: string } | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const valueInputRef = useRef<HTMLTextAreaElement>(null);
  const pathInputRef = useRef<HTMLInputElement>(null);
  const expiresInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusField === 'value') {
      valueInputRef.current?.focus();
      valueInputRef.current?.select();
    } else if (focusField === 'path') {
      pathInputRef.current?.focus();
      pathInputRef.current?.select();
    } else if (focusField === 'expires') {
      if (session) {
        setSession(false);
      }
      window.setTimeout(() => expiresInputRef.current?.focus(), 0);
    } else {
      nameInputRef.current?.focus();
      if (mode === 'edit') {
        nameInputRef.current?.select();
      }
    }
    // Only focus once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPreset = (offsetSeconds: number) => {
    setSession(false);
    setExpiresInput(
      toDatetimeLocalValue(Math.floor(Date.now() / 1000) + offsetSeconds),
    );
    setLocalError(null);
  };

  const handleSameSiteChange = (next: CookieSameSite) => {
    setSameSite(next);
    if (next === 'no_restriction' && !secure) {
      setSecure(true);
    }
    setLocalError(null);
  };

  const submitForm = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setLocalError({ ko: '쿠키 Name을 입력하세요.', en: 'Enter a cookie name.' });
      nameInputRef.current?.focus();
      return;
    }

    let expirationDate: number | undefined;
    if (!session) {
      expirationDate = fromDatetimeLocalValue(expiresInput);
      if (expirationDate === undefined) {
        setLocalError({ ko: '올바른 만료 날짜/시간을 입력하거나 Session을 선택하세요.', en: 'Enter a valid expiration date and time or select Session.' });
        return;
      }
    }

    if (sameSite === 'no_restriction' && !secure) {
      setLocalError({ ko: 'SameSite=None 쿠키는 Secure 체크가 필요합니다.', en: 'Cookies with SameSite=None require Secure.' });
      return;
    }

    setLocalError(null);
    const result = await onSubmit({
      name: trimmedName,
      value,
      domain: domain.trim() || defaultHostname,
      path: path.trim() || '/',
      session,
      expirationDate,
      httpOnly,
      secure,
      sameSite,
      storeId: initialCookie?.storeId,
      partitionKey: initialCookie?.partitionKey,
    });

    if (!result.ok && result.error) {
      setLocalError(result.error);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitForm();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitForm();
    }
  };

  return (
    <form
      className="stg-editor-card"
      onSubmit={handleFormSubmit}
      onKeyDown={handleKeyDown}
    >
      <div className="stg-editor-head">
        <span className="stg-editor-title">
          {mode === 'create' ? t('새 쿠키 추가', 'Add a cookie') : t(`쿠키 수정: ${initialCookie?.name}`, `Edit cookie: ${initialCookie?.name}`)}
        </span>
        <span className="stg-editor-shortcut">{t('Ctrl+Enter 저장 · Esc 취소', 'Ctrl+Enter to save · Esc to cancel')}</span>
      </div>

      <div className="stg-form-grid">
        <label className="stg-field stg-field-full">
          <span className="stg-field-label">Name *</span>
          <input
            ref={nameInputRef}
            type="text"
            className="stg-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('예: session_id', 'e.g. session_id')}
            spellCheck={false}
          />
        </label>

        <label className="stg-field stg-field-full">
          <span className="stg-field-label">Value</span>
          <textarea
            ref={valueInputRef}
            className="stg-textarea"
            rows={2}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t('쿠키 값 입력', 'Enter a cookie value')}
            spellCheck={false}
          />
        </label>

        <label
          className="stg-field"
          title={t('앞에 \'.\'을 붙이면 하위 도메인까지 적용되고, 생략하면 현재 호스트 전용(HostOnly)으로 저장됩니다.', 'Prefix the domain with a dot to include subdomains. Omit the dot to create a host-only cookie.')}
        >
          <span className="stg-field-label">Domain</span>
          <input
            type="text"
            className="stg-input"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder={defaultHostname}
            spellCheck={false}
          />
        </label>

        <label className="stg-field">
          <span className="stg-field-label">Path</span>
          <input
            ref={pathInputRef}
            type="text"
            className="stg-input"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="/"
            spellCheck={false}
          />
        </label>

        <div className="stg-field stg-field-full">
          <div className="stg-field-label-row">
            <span className="stg-field-label">{t('Expires (만료시간)', 'Expires')}</span>
            <label className="stg-inline-check">
              <input
                type="checkbox"
                checked={session}
                onChange={(e) => setSession(e.target.checked)}
              />
              <span>{t('Session 쿠키', 'Session cookie')}</span>
            </label>
          </div>
          {!session && (
            <div className="stg-expires-controls">
              <input
                ref={expiresInputRef}
                type="datetime-local"
                className="stg-input stg-datetime-input"
                value={expiresInput}
                onChange={(e) => setExpiresInput(e.target.value)}
              />
              <div className="stg-preset-row">
                {EXPIRY_PRESETS.map((preset) => (
                  <button
                    key={preset.seconds}
                    type="button"
                    className="stg-preset-btn"
                    onClick={() => applyPreset(preset.seconds)}
                  >
                    {t(preset.label[0], preset.label[1])}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="stg-field stg-field-full">
          <span className="stg-field-label">{t('보안 속성', 'Security attributes')}</span>
          <div className="stg-cookie-flags-row">
            <label className="stg-inline-check">
              <input
                type="checkbox"
                checked={httpOnly}
                onChange={(e) => setHttpOnly(e.target.checked)}
              />
              <span>HttpOnly</span>
            </label>
            <label className="stg-inline-check">
              <input
                type="checkbox"
                checked={secure}
                onChange={(e) => setSecure(e.target.checked)}
              />
              <span>Secure</span>
            </label>
            <label className="stg-samesite-wrap">
              <span>SameSite</span>
              <select
                className="stg-select"
                value={sameSite}
                onChange={(e) =>
                  handleSameSiteChange(e.target.value as CookieSameSite)
                }
              >
                <option value="unspecified">Default</option>
                <option value="lax">Lax</option>
                <option value="strict">Strict</option>
                <option value="no_restriction">None</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      {localError && (
        <div className="stg-form-error" role="alert">
          {typeof localError === 'string' ? uiMessage(localError) : t(localError.ko, localError.en)}
        </div>
      )}

      <div className="stg-editor-actions">
        <button
          type="button"
          className="stg-btn stg-btn-secondary"
          onClick={onCancel}
          disabled={isMutating}
        >
          {t('취소', 'Cancel')}
        </button>
        <button
          type="submit"
          className="stg-btn stg-btn-primary"
          disabled={isMutating}
        >
          {isMutating
            ? t('반영 중...', 'Saving...')
            : mode === 'create'
              ? t('쿠키 추가', 'Add cookie')
              : t('저장 및 반영', 'Save changes')}
        </button>
      </div>
    </form>
  );
}
