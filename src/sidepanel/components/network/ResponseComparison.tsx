import { useMemo, useState } from 'react';
import type { NetworkRequestRecord, NetworkResponseBodyResult } from '@shared/types/network';
import { compareJson, parseCapturedJson, type PinnedResponse } from '@shared/utils/responseComparison';

interface Props {
  request: NetworkRequestRecord;
  body?: NetworkResponseBodyResult;
  baseline: PinnedResponse | null;
  onPin: () => void;
  onUnpin: () => void;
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
          {baseline && !same ? '현재 응답으로 기준 변경' : '기준으로 고정'}
        </button>
        {baseline && <button type="button" className="net-tool-btn" onClick={onUnpin}>기준 해제</button>}
      </div>
      {!baseline ? <p>첫 응답을 기준으로 고정한 뒤 목록에서 비교할 요청을 선택하세요.</p> : <>
        <p className="comparison-source"><strong>기준</strong> {baseline.request.method} {baseline.request.url}</p>
        {same ? <p>기준이 고정되었습니다. 목록에서 두 번째 요청을 선택하세요.</p> : <>
          <p className="comparison-source"><strong>선택</strong> {request.method} {request.url}</p>
          <p><strong>HTTP 상태</strong> {baseline.request.status ?? '미확인'} → {request.status ?? '미확인'} · {statusKnown ? baseline.request.status === request.status ? '동일' : '변경' : '확인 대기 또는 응답 없음'}</p>
          <label>비교에서 제외할 JSON 필드명
            <input type="text" value={ignored} placeholder="timestamp, requestId" onChange={e => setIgnored(e.target.value)} />
          </label>
          {'reason' in left && <p role="status">기준 본문 · {left.reason}</p>}
          {'reason' in right && <p role="status">선택 본문 · {right.reason}</p>}
          {result && <>
            <p role="status">{result.limited ? '표시 한도에 도달해 일부 경로만 비교했습니다.' : result.rows.length ? `JSON 차이 ${result.rows.length}개` : '비교한 JSON 필드가 모두 일치합니다.'}</p>
            {result.rows.map(row => <div className="comparison-row" key={row.path}>
              <strong>{row.change}</strong> <code>{row.path}</code>
              <div><span>기준</span><code>{row.before}</code></div>
              <div><span>선택</span><code>{row.after}</code></div>
            </div>)}
          </>}
        </>}
      </>}
    </div>
  );
}
