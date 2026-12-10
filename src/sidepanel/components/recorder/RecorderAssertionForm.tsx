import { useState, type FormEvent } from 'react';
import type { RecordedAction, RecorderAssertion } from '@shared/types/recorder';

interface Props {
  actions: RecordedAction[];
  initialStepId: string;
  onSave: (afterActionId: string, assertion: RecorderAssertion) => Promise<string | null>;
  onClose: () => void;
}

export function RecorderAssertionForm({ actions, initialStepId, onSave, onClose }: Props) {
  const [stepId, setStepId] = useState(initialStepId);
  const [condition, setCondition] = useState<RecorderAssertion['condition']>('text');
  const [selector, setSelector] = useState('');
  const [expectedText, setExpectedText] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const target = selector.trim() || 'body';
    try { document.createDocumentFragment().querySelector(target); }
    catch { setError('유효한 CSS 선택자를 입력하세요.'); return; }
    setSaving(true);
    try {
      const assertion: RecorderAssertion = condition === 'text'
        ? { condition, selector: target, expectedText: expectedText.trim() }
        : { condition, selector: target };
      const message = await onSave(stepId, assertion);
      if (message) setError(message);
      else onClose();
    } finally { setSaving(false); }
  }

  return <form className="rec-assertion-form" onSubmit={submit}>
    <label>이 단계 다음에 검증
      <select value={stepId} onChange={e => setStepId(e.target.value)}>
        {actions.map((action, index) => <option key={action.id} value={action.id}>
          #{index + 1} {action.type} · {('selector' in action && action.selector) || action.url}
        </option>)}
      </select>
    </label>
    <label>기대 조건
      <select value={condition} onChange={e => setCondition(e.target.value as RecorderAssertion['condition'])}>
        <option value="text">화면에 문구 표시</option>
        <option value="visible">요소 표시</option>
      </select>
    </label>
    <label>CSS 선택자{condition === 'text' ? ' (생략하면 페이지 전체)' : ''}
      <input value={selector} onChange={e => setSelector(e.target.value)} placeholder={condition === 'text' ? 'body' : '[role="status"]'} required={condition === 'visible'} />
    </label>
    {condition === 'text' && <label>기대 문구
      <input value={expectedText} onChange={e => setExpectedText(e.target.value)} placeholder="저장 완료" required />
    </label>}
    {error && <p role="alert">{error}</p>}
    <div className="comparison-actions">
      <button type="submit" className="net-tool-btn" disabled={saving || !actions.some(action => action.id === stepId) || !(condition === 'text' ? expectedText.trim() : selector.trim())}>검증 단계 저장</button>
      <button type="button" className="net-tool-btn" onClick={onClose} disabled={saving}>취소</button>
    </div>
  </form>;
}
