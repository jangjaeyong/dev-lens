import { t, uiMessage } from '../../../shared/uiLanguage';
import { useMemo, useState } from 'react';
import type { NetworkRequestRecord, NetworkResponseBodyResult } from '@shared/types/network';
import { compareJson, parseCapturedJson, type PinnedResponse, type ResponseDifference } from '@shared/utils/responseComparison';

interface Props {
  request: NetworkRequestRecord;
  body?: NetworkResponseBodyResult;
  baseline: PinnedResponse | null;
  onPin: () => void;
  onUnpin: () => void;
}

const changeLabels: Record<ResponseDifference['change'], string> = {
  '추가': 'Added',
  '삭제': 'Removed',
  '타입 변경': 'Type changed',
  '값 변경': 'Value changed',
};

// JSON string values include quotes. Only these unquoted summaries come from DevLens.
function formatDifferenceValue(value: string) {
  if (value === '(없음)') return t(value, '(missing)');
  if (value === '객체') return t(value, 'Object');
  if (value.startsWith('배열 [')) return t(value, value.replace('배열', 'Array'));
  return value;
}

export function ResponseComparison({ request, body, baseline, onPin, onUnpin }: Props) {
  const [ignored, setIgnored] = useState('');
  const same = baseline?.request.id === request.id && baseline.request.wallTime === request.wallTime;
  const left = useMemo(() => parseCapturedJson(baseline?.body), [baseline?.body]);
  const right = useMemo(() => parseCapturedJson(body), [body]);
  const result = useMemo(() => {
    if (!baseline || same || !('value' in left) || !('value' in right)) return null;
    return compareJson(left.value, right.value, new Set(ignored.split(',').map(name => name.trim()).filter(Boolean)));
  }, [baseline, same, left, right, ignored]);
  const statusKnown = baseline?.request.status !== undefined && request.status !== undefined;

  return (
    <div className="response-comparison">
      <div className="comparison-actions">
        <button type="button" className="net-tool-btn" disabled={same || !body || request.state === 'pending'} onClick={onPin}>
          {baseline && !same ? t('현재 응답으로 기준 변경', 'Use current response as baseline') : t('기준으로 고정', 'Pin as baseline')}
        </button>
        {baseline && <button type="button" className="net-tool-btn" onClick={onUnpin}>{t('기준 해제', 'Unpin baseline')}</button>}
      </div>
      {!baseline ? <p>{t('첫 응답을 기준으로 고정한 뒤 목록에서 비교할 요청을 선택하세요.', 'Pin a response as the baseline, then select a request from the list to compare.')}</p> : <>
        <p className="comparison-source"><strong>{t('기준', 'Baseline')}</strong> {baseline.request.method} {baseline.request.url}</p>
        {same ? <p>{t('기준이 고정되었습니다. 목록에서 두 번째 요청을 선택하세요.', 'Baseline pinned. Select a second request from the list.')}</p> : <>
          <p className="comparison-source"><strong>{t('선택', 'Selected')}</strong> {request.method} {request.url}</p>
          <p><strong>{t('HTTP 상태', 'HTTP status')}</strong> {baseline.request.status ?? t('미확인', 'Unknown')} → {request.status ?? t('미확인', 'Unknown')} · {statusKnown ? baseline.request.status === request.status ? t('동일', 'Unchanged') : t('변경', 'Changed') : t('확인 대기 또는 응답 없음', 'Pending or no response')}</p>
          <label>{t('비교에서 제외할 JSON 필드명', 'JSON field names to ignore')}
            <input type="text" value={ignored} placeholder="timestamp, requestId" onChange={e => setIgnored(e.target.value)} />
          </label>
          {'reason' in left && <p role="status">{t('기준 본문 · ', 'Baseline body · ')}{uiMessage(left.reason)}</p>}
          {'reason' in right && <p role="status">{t('선택 본문 · ', 'Selected body · ')}{uiMessage(right.reason)}</p>}
          {result && <>
            <p role="status">{result.limited ? t('표시 한도에 도달해 일부 경로만 비교했습니다.', 'Reached the comparison limit. Only some paths were compared.') : result.rows.length ? t(`JSON 차이 ${result.rows.length}개`, `JSON differences: ${result.rows.length}`) : t('비교한 JSON 필드가 모두 일치합니다.', 'All compared JSON fields match.')}</p>
            {result.rows.map(row => <div className="comparison-row" key={row.path}>
              <strong>{t(row.change, changeLabels[row.change])}</strong> <code>{row.path}</code>
              <div><span>{t('기준', 'Baseline')}</span><code>{formatDifferenceValue(row.before)}</code></div>
              <div><span>{t('선택', 'Selected')}</span><code>{formatDifferenceValue(row.after)}</code></div>
            </div>)}
          </>}
        </>}
      </>}
    </div>
  );
}
