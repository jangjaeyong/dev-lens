import { t, uiMessage } from '../../../shared/uiLanguage';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { WebStorageArea, WebStorageItem } from '@shared/types/storage';
import {
  formatStorageBytes,
  tryPrettyFormatJson,
} from '@shared/utils/storageUtils';
import type { StorageMutationOutcome } from '../../hooks/useStorageInspector';
import { JsonViewer } from '../network/JsonViewer';

interface WebStorageListProps {
  area: WebStorageArea;
  items: WebStorageItem[];
  allKeys: Set<string>;
  totalCount: number;
  isCreating: boolean;
  isMutating: boolean;
  hasActiveFilter: boolean;
  onCancelCreate: () => void;
  onSaveItem: (
    key: string,
    value: string,
    previousKey?: string,
  ) => Promise<StorageMutationOutcome>;
  onDeleteItem: (key: string) => Promise<StorageMutationOutcome>;
  onResetFilter: () => void;
}

interface WebItemEditorProps {
  mode: 'create' | 'edit';
  areaLabel: string;
  initialKey?: string;
  initialValue?: string;
  focusField?: 'key' | 'value';
  existingKeys: Set<string>;
  isMutating: boolean;
  onSubmit: (
    key: string,
    value: string,
  ) => Promise<StorageMutationOutcome>;
  onCancel: () => void;
}

function WebItemEditor({
  mode,
  areaLabel,
  initialKey = '',
  initialValue = '',
  focusField = 'key',
  existingKeys,
  isMutating,
  onSubmit,
  onCancel,
}: WebItemEditorProps) {
  const [keyInput, setKeyInput] = useState(initialKey);
  const [valueInput, setValueInput] = useState(initialValue);
  const [localError, setLocalError] = useState<string | { ko: string; en: string } | null>(null);

  const keyRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (focusField === 'value') {
      valueRef.current?.focus();
      valueRef.current?.select();
    } else {
      keyRef.current?.focus();
      if (mode === 'edit') {
        keyRef.current?.select();
      }
    }
    // Only focus once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const willOverwrite =
    keyInput.length > 0 &&
    existingKeys.has(keyInput) &&
    (mode === 'create' || keyInput !== initialKey);

  const jsonCheck = tryPrettyFormatJson(valueInput);

  const handleFormatJson = () => {
    if (jsonCheck.isJson && jsonCheck.formatted !== undefined) {
      setValueInput(jsonCheck.formatted);
    }
  };

  const handleCompactJson = () => {
    try {
      const parsed: unknown = JSON.parse(valueInput);
      setValueInput(JSON.stringify(parsed));
    } catch {
      // Ignore invalid JSON
    }
  };

  const submit = async () => {
    if (!keyInput) {
      setLocalError({ ko: 'Key를 입력하세요.', en: 'Enter a key.' });
      keyRef.current?.focus();
      return;
    }
    setLocalError(null);
    const res = await onSubmit(keyInput, valueInput);
    if (!res.ok && res.error) {
      setLocalError(res.error);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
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
      void submit();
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
          {mode === 'create'
            ? t(`${areaLabel} 새 항목 추가`, `Add an item to ${areaLabel}`)
            : t(`항목 수정: ${initialKey}`, `Edit item: ${initialKey}`)}
        </span>
        <span className="stg-editor-shortcut">{t('Ctrl+Enter 저장 · Esc 취소', 'Ctrl+Enter to save · Esc to cancel')}</span>
      </div>

      <div className="stg-form-stack">
        <label className="stg-field">
          <div className="stg-field-label-row">
            <span className="stg-field-label">Key *</span>
            {willOverwrite && (
              <span className="warn-chip">{t('기존 Key 덮어쓰기', 'Overwrites existing key')}</span>
            )}
          </div>
          <input
            ref={keyRef}
            type="text"
            className="stg-input"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder={t('예: theme, user_settings', 'e.g. theme, user_settings')}
            spellCheck={false}
          />
        </label>

        <div className="stg-field">
          <div className="stg-field-label-row">
            <span className="stg-field-label">Value</span>
            {jsonCheck.isJson && (
              <div className="stg-json-tools">
                <button
                  type="button"
                  className="stg-preset-btn"
                  onClick={handleFormatJson}
                >
                  {t('JSON 정렬', 'Format JSON')}
                </button>
                <button
                  type="button"
                  className="stg-preset-btn"
                  onClick={handleCompactJson}
                >
                  {t('한 줄 압축', 'Minify')}
                </button>
              </div>
            )}
          </div>
          <textarea
            ref={valueRef}
            className="stg-textarea"
            rows={4}
            value={valueInput}
            onChange={(e) => setValueInput(e.target.value)}
            placeholder={t('문자열 또는 JSON 값 입력', 'Enter a string or JSON value')}
            spellCheck={false}
          />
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
              ? t('항목 추가', 'Add item')
              : t('저장 및 반영', 'Save changes')}
        </button>
      </div>
    </form>
  );
}

export function WebStorageList({
  area,
  items,
  allKeys,
  totalCount,
  isCreating,
  isMutating,
  hasActiveFilter,
  onCancelCreate,
  onSaveItem,
  onDeleteItem,
  onResetFilter,
}: WebStorageListProps) {
  const [editing, setEditing] = useState<{
    key: string;
    focusField: 'key' | 'value';
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());

  const areaLabel =
    area === 'localStorage' ? 'Local Storage' : 'Session Storage';

  // Reset inline editing when switching area or when the edited key disappears
  useEffect(() => {
    setEditing(null);
    setExpandedKeys(new Set());
  }, [area]);

  useEffect(() => {
    if (!editing) return;
    if (!items.some((item) => item.key === editing.key)) {
      setEditing(null);
    }
  }, [items, editing]);

  const handleCopy = async (item: WebStorageItem) => {
    try {
      await navigator.clipboard.writeText(item.value);
      setCopiedKey(item.key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === item.key ? null : curr));
      }, 1200);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const startEdit = (key: string, focusField: 'key' | 'value') => {
    onCancelCreate();
    setEditing({ key, focusField });
  };

  const handleCreateSubmit = async (
    key: string,
    value: string,
  ): Promise<StorageMutationOutcome> => {
    const res = await onSaveItem(key, value);
    if (res.ok) {
      onCancelCreate();
    }
    return res;
  };

  const handleEditSubmit = async (
    originalKey: string,
    nextKey: string,
    nextValue: string,
  ): Promise<StorageMutationOutcome> => {
    const res = await onSaveItem(
      nextKey,
      nextValue,
      nextKey !== originalKey ? originalKey : undefined,
    );
    if (res.ok) {
      setEditing(null);
    }
    return res;
  };

  return (
    <div className="stg-list-scroll">
      {isCreating && (
        <div className="stg-editor-slot">
          <WebItemEditor
            mode="create"
            areaLabel={areaLabel}
            existingKeys={allKeys}
            isMutating={isMutating}
            onSubmit={handleCreateSubmit}
            onCancel={onCancelCreate}
          />
        </div>
      )}

      {items.length === 0 ? (
        <div className="net-empty-state">
          <div className="net-empty-title">
            {totalCount === 0
              ? t(`${areaLabel}가 비어 있습니다`, `${areaLabel} is empty`)
              : t('검색 조건과 일치하는 항목이 없습니다', 'No matching items')}
          </div>
          <p className="net-empty-desc">
            {totalCount === 0
              ? t(`현재 페이지의 ${areaLabel}에 저장된 Key-Value 항목이 없습니다. 상단의 "+ 추가" 버튼으로 새 항목을 추가할 수 있습니다.`, `This page has no key-value pairs in ${areaLabel}. Select “+ Add” to create one.`)
              : t('다른 Key 또는 Value 키워드로 검색해 보세요.', 'Try a different key or value.')}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              className="net-btn-subtle"
              onClick={onResetFilter}
            >
              {t('검색 초기화', 'Reset search')}
            </button>
          )}
        </div>
      ) : (
        <div className="stg-items-list" role="list" aria-label={areaLabel + t(' 목록', ' list')}>
          {items.map((item) => {
            const isEditingThis = editing?.key === item.key;
            const jsonInfo = tryPrettyFormatJson(item.value);
            const isLongValue = item.value.length > 140 || item.value.includes('\n');
            const isExpanded = expandedKeys.has(item.key);

            if (isEditingThis) {
              return (
                <div key={item.key} className="stg-editor-slot" role="listitem">
                  <WebItemEditor
                    mode="edit"
                    areaLabel={areaLabel}
                    initialKey={item.key}
                    initialValue={item.value}
                    focusField={editing.focusField}
                    existingKeys={allKeys}
                    isMutating={isMutating}
                    onSubmit={(nextKey, nextValue) =>
                      handleEditSubmit(item.key, nextKey, nextValue)
                    }
                    onCancel={() => setEditing(null)}
                  />
                </div>
              );
            }

            return (
              <article
                key={item.key}
                className="stg-card"
                role="listitem"
                title={t('더블클릭하여 Key/Value 편집', 'Double-click to edit the key or value')}
              >
                <div className="stg-card-head">
                  <button
                    type="button"
                    className="stg-key-trigger"
                    onDoubleClick={() => startEdit(item.key, 'key')}
                    title={t(`${item.key} (더블클릭하여 Key 수정)`, `${item.key} (double-click to edit the key)`)}
                  >
                    <span className="stg-key-text">{item.key}</span>
                    {jsonInfo.isJson && (
                      <span className="stg-json-badge">JSON</span>
                    )}
                    <span className="stg-size-badge">
                      {formatStorageBytes(item.sizeBytes)}
                    </span>
                  </button>

                  <div className="stg-row-actions">
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={() => startEdit(item.key, 'value')}
                      disabled={isMutating}
                      title={t('항목 수정', 'Edit item')}
                    >
                      {t('수정', 'Edit')}
                    </button>
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={() => void handleCopy(item)}
                      title={t('Value 복사', 'Copy value')}
                    >
                      {copiedKey === item.key ? 'Copied' : t('복사', 'Copy')}
                    </button>
                    <button
                      type="button"
                      className="mini-action-btn stg-btn-danger-mini"
                      onClick={() => void onDeleteItem(item.key)}
                      disabled={isMutating}
                      title={t('항목 삭제', 'Delete item')}
                    >
                      {t('삭제', 'Delete')}
                    </button>
                  </div>
                </div>

                {isExpanded && jsonInfo.isJson && jsonInfo.formatted ? (
                  <div
                    className="stg-json-preview-wrap"
                    onDoubleClick={() => startEdit(item.key, 'value')}
                    title={t('더블클릭하여 Value 수정', 'Double-click to edit the value')}
                  >
                    <JsonViewer formattedJson={jsonInfo.formatted} />
                  </div>
                ) : (
                  <div
                    className={`stg-value-box ${isLongValue && !isExpanded ? 'is-clamped' : ''}`}
                    onDoubleClick={() => startEdit(item.key, 'value')}
                    title={t('더블클릭하여 Value 수정', 'Double-click to edit the value')}
                  >
                    {item.value === '' ? (
                      <span className="stg-empty-val">(empty string)</span>
                    ) : (
                      item.value
                    )}
                  </div>
                )}

                {(isLongValue || jsonInfo.isJson) && (
                  <button
                    type="button"
                    className="stg-expand-link"
                    onClick={() => toggleExpand(item.key)}
                  >
                    {isExpanded
                      ? t('접기', 'Collapse')
                      : jsonInfo.isJson
                        ? t('JSON 포맷 보기', 'Show formatted JSON')
                        : t(`전체 보기 (${item.value.length.toLocaleString()}자)`, `Show all (${item.value.length.toLocaleString()} characters)`)}
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
