import { useEffect, useState } from 'react';
import type {
  CookieIdentifier,
  CookieWriteInput,
  StorageCookieItem,
} from '@shared/types/storage';
import {
  formatCookieExpires,
  formatCookieExpiresDetailed,
  formatSameSiteLabel,
} from '@shared/utils/storageUtils';
import type { StorageMutationOutcome } from '../../hooks/useStorageInspector';
import { CookieEditorForm } from './CookieEditorForm';

interface CookieStorageListProps {
  cookies: StorageCookieItem[];
  totalCount: number;
  hostname: string;
  isHttps: boolean;
  isCreating: boolean;
  isMutating: boolean;
  hasActiveFilter: boolean;
  onCancelCreate: () => void;
  onSaveCookie: (
    cookie: CookieWriteInput,
    original?: CookieIdentifier,
  ) => Promise<StorageMutationOutcome>;
  onDeleteCookie: (cookie: StorageCookieItem) => Promise<StorageMutationOutcome>;
  onResetFilter: () => void;
}

type CookieFocusField = 'name' | 'value' | 'path' | 'expires';

export function CookieStorageList({
  cookies,
  totalCount,
  hostname,
  isHttps,
  isCreating,
  isMutating,
  hasActiveFilter,
  onCancelCreate,
  onSaveCookie,
  onDeleteCookie,
  onResetFilter,
}: CookieStorageListProps) {
  const [editing, setEditing] = useState<{
    id: string;
    focusField: CookieFocusField;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  // Close inline editor if the edited cookie disappears (e.g., tab changed or deleted)
  useEffect(() => {
    if (!editing) return;
    if (!cookies.some((c) => c.id === editing.id)) {
      setEditing(null);
    }
  }, [cookies, editing]);

  const handleCopyValue = async (cookie: StorageCookieItem) => {
    try {
      await navigator.clipboard.writeText(cookie.value);
      setCopiedId(cookie.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === cookie.id ? null : curr));
      }, 1200);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const startEdit = (cookie: StorageCookieItem, focusField: CookieFocusField) => {
    onCancelCreate();
    setEditing({ id: cookie.id, focusField });
  };

  const handleCreateSubmit = async (
    input: CookieWriteInput,
  ): Promise<StorageMutationOutcome> => {
    const res = await onSaveCookie(input);
    if (res.ok) {
      onCancelCreate();
    }
    return res;
  };

  const handleEditSubmit = async (
    cookie: StorageCookieItem,
    input: CookieWriteInput,
  ): Promise<StorageMutationOutcome> => {
    const res = await onSaveCookie(input, {
      name: cookie.name,
      domain: cookie.domain,
      path: cookie.path,
      secure: cookie.secure,
      hostOnly: cookie.hostOnly,
      storeId: cookie.storeId,
      partitionKey: cookie.partitionKey,
    });
    if (res.ok) {
      setEditing(null);
    }
    return res;
  };

  return (
    <div className="stg-list-scroll">
      {isCreating && (
        <div className="stg-editor-slot">
          <CookieEditorForm
            mode="create"
            defaultHostname={hostname}
            defaultSecure={isHttps}
            isMutating={isMutating}
            onSubmit={handleCreateSubmit}
            onCancel={onCancelCreate}
          />
        </div>
      )}

      {cookies.length === 0 ? (
        <div className="net-empty-state">
          <div className="net-empty-title">
            {totalCount === 0
              ? '저장된 쿠키가 없습니다'
              : '검색 조건과 일치하는 쿠키가 없습니다'}
          </div>
          <p className="net-empty-desc">
            {totalCount === 0
              ? `현재 도메인(${hostname || 'Origin'})에 설정된 쿠키가 없습니다. 상단의 "+ 추가" 버튼으로 새 쿠키를 생성할 수 있습니다.`
              : '다른 Name, Value, Domain 또는 Path 키워드로 검색해 보세요.'}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              className="net-btn-subtle"
              onClick={onResetFilter}
            >
              검색 초기화
            </button>
          )}
        </div>
      ) : (
        <div className="stg-items-list" role="list" aria-label="Cookies list">
          {cookies.map((cookie) => {
            const isEditingThis = editing?.id === cookie.id;
            const isLongValue = cookie.value.length > 140;
            const isExpanded = expandedIds.has(cookie.id);

            if (isEditingThis) {
              return (
                <div key={cookie.id} className="stg-editor-slot" role="listitem">
                  <CookieEditorForm
                    mode="edit"
                    defaultHostname={hostname}
                    defaultSecure={isHttps}
                    initialCookie={cookie}
                    focusField={editing.focusField}
                    isMutating={isMutating}
                    onSubmit={(input) => handleEditSubmit(cookie, input)}
                    onCancel={() => setEditing(null)}
                  />
                </div>
              );
            }

            return (
              <article
                key={cookie.id}
                className="stg-card"
                role="listitem"
                title="더블클릭하여 쿠키 편집"
              >
                <div className="stg-card-head">
                  <button
                    type="button"
                    className="stg-key-trigger"
                    onDoubleClick={() => startEdit(cookie, 'name')}
                    title={`${cookie.name} (더블클릭하여 Name 수정)`}
                  >
                    <span className="stg-key-text">{cookie.name}</span>
                  </button>

                  <div className="stg-row-actions">
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={() => startEdit(cookie, 'value')}
                      disabled={isMutating}
                      title="쿠키 속성 수정"
                    >
                      수정
                    </button>
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={() => void handleCopyValue(cookie)}
                      title="Value 복사"
                    >
                      {copiedId === cookie.id ? 'Copied' : '복사'}
                    </button>
                    <button
                      type="button"
                      className="mini-action-btn stg-btn-danger-mini"
                      onClick={() => void onDeleteCookie(cookie)}
                      disabled={isMutating}
                      title="쿠키 삭제"
                    >
                      삭제
                    </button>
                  </div>
                </div>

                <div
                  className={`stg-value-box ${isLongValue && !isExpanded ? 'is-clamped' : ''}`}
                  onDoubleClick={() => startEdit(cookie, 'value')}
                  title="더블클릭하여 Value 수정"
                >
                  {cookie.value === '' ? (
                    <span className="stg-empty-val">(empty)</span>
                  ) : (
                    cookie.value
                  )}
                </div>

                {isLongValue && (
                  <button
                    type="button"
                    className="stg-expand-link"
                    onClick={() => toggleExpand(cookie.id)}
                  >
                    {isExpanded
                      ? '접기'
                      : `전체 보기 (${cookie.value.length.toLocaleString()}자)`}
                  </button>
                )}

                <div className="stg-cookie-meta-grid">
                  <div className="stg-meta-cell" title={`Domain: ${cookie.domain}`}>
                    <span className="stg-meta-label">Domain</span>
                    <span className="stg-meta-val kv-mono">
                      {cookie.domain}
                      {cookie.hostOnly && (
                        <span className="stg-meta-sub" title="Host-only cookie">
                          (Host)
                        </span>
                      )}
                    </span>
                  </div>

                  <div
                    className="stg-meta-cell stg-meta-editable"
                    onDoubleClick={() => startEdit(cookie, 'path')}
                    title={`Path: ${cookie.path} (더블클릭하여 수정)`}
                  >
                    <span className="stg-meta-label">Path</span>
                    <span className="stg-meta-val kv-mono">{cookie.path}</span>
                  </div>

                  <div
                    className="stg-meta-cell stg-meta-editable stg-meta-expires"
                    onDoubleClick={() => startEdit(cookie, 'expires')}
                    title={`${formatCookieExpiresDetailed(cookie.expirationDate, cookie.session)} (더블클릭하여 수정)`}
                  >
                    <span className="stg-meta-label">Expires</span>
                    <span className="stg-meta-val kv-mono">
                      {formatCookieExpires(cookie.expirationDate, cookie.session)}
                    </span>
                  </div>
                </div>

                <div className="stg-flag-row">
                  <span
                    className={`stg-flag-pill ${cookie.httpOnly ? 'flag-on-purple' : 'flag-off'}`}
                    title={
                      cookie.httpOnly
                        ? 'HttpOnly: JavaScript(document.cookie)에서 접근 불가'
                        : 'HttpOnly: 비활성'
                    }
                  >
                    HttpOnly {cookie.httpOnly ? '✓' : '—'}
                  </span>
                  <span
                    className={`stg-flag-pill ${cookie.secure ? 'flag-on-green' : 'flag-off'}`}
                    title={
                      cookie.secure
                        ? 'Secure: HTTPS 연결에서만 전송'
                        : 'Secure: 비활성'
                    }
                  >
                    Secure {cookie.secure ? '✓' : '—'}
                  </span>
                  <span
                    className="stg-flag-pill flag-neutral"
                    title={`SameSite: ${cookie.sameSite}`}
                  >
                    SameSite: {formatSameSiteLabel(cookie.sameSite)}
                  </span>
                  {cookie.partitionKey?.topLevelSite && (
                    <span
                      className="stg-flag-pill flag-neutral"
                      title={`Partitioned: ${cookie.partitionKey.topLevelSite}`}
                    >
                      Partitioned
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
