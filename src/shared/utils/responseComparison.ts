import type { NetworkRequestRecord, NetworkResponseBodyResult } from '../types/network';

export interface PinnedResponse {
  request: Pick<NetworkRequestRecord, 'id' | 'tabId' | 'wallTime' | 'method' | 'url' | 'status'>;
  body: NetworkResponseBodyResult;
}

// Java long IDs and exact decimals must survive JSON.parse's conversion to a double.
class JsonNumber {
  readonly normalized: string;
  constructor(readonly source: string) {
    const [mantissa, exponent = '0'] = source.toLowerCase().split('e');
    const [whole, fraction = ''] = mantissa.replace(/^-/, '').split('.');
    const digits = (whole + fraction).replace(/^0+/, '');
    const significant = digits.replace(/0+$/, '');
    const power = BigInt(exponent) + BigInt(digits.length - significant.length - fraction.length);
    this.normalized = significant ? (mantissa.startsWith('-') ? '-' : '') + significant + 'e' + power : '0';
  }
}

type Json = null | string | JsonNumber | boolean | Json[] | { [key: string]: Json };

function parseJsonNumbers(text: string): Json {
  let missingSource = false;
  const value: Json = JSON.parse(text, (_key, item, context?: { source?: string }) => {
    if (typeof item !== 'number') return item;
    if (context?.source) return new JsonNumber(context.source);
    missingSource = true;
    return item;
  });
  if (!missingSource) return value;
  // Chromium versions without reviver.source use a second pass over validated JSON.
  // Tag value tokens so numeric literals, quoted strings and keys stay distinct.
  const tokens = /"(?:[^"\\]|\\.)*"(\s*:)?|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  const tagged = text.replace(tokens, (token, keySuffix) => {
    if (keySuffix) return token;
    return token.startsWith('"') ? '"s' + token.slice(1) : '"n' + token + '"';
  });
  return JSON.parse(tagged, (_key, item) => {
    if (typeof item !== 'string') return item;
    return item[0] === 'n' ? new JsonNumber(item.slice(1)) : item.slice(1);
  });
}
export type ParsedResponse = { value: Json } | { reason: string };

export function parseCapturedJson(body?: NetworkResponseBodyResult): ParsedResponse {
  if (!body) return { reason: '응답 본문을 기다리는 중입니다.' };
  if (body.unavailableReason) return { reason: body.unavailableReason };
  if (body.truncated) return { reason: '본문이 잘려 전체 JSON을 비교할 수 없습니다.' };
  if (body.fetchedFromUrl) return { reason: '원본 캡처 본문이 없어 JSON을 비교할 수 없습니다.' };
  let text = body.body;
  if (body.base64Encoded) {
    if (!/[/+]json(?:\s*;|$)/i.test(body.mimeType)) return { reason: '바이너리 응답입니다.' };
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(text), c => c.charCodeAt(0)));
    } catch {
      return { reason: 'JSON 본문 인코딩을 읽을 수 없습니다.' };
    }
  }
  if (!text.trim()) return { reason: '응답 본문이 비어 있습니다.' };
  try {
    return { value: parseJsonNumbers(text) };
  } catch (err) {
    return { reason: err instanceof RangeError ? '숫자의 정밀도 또는 JSON 깊이 제한으로 정확히 비교할 수 없습니다.' : '유효한 JSON 본문이 아닙니다.' };
  }
}

function kind(value: Json): string {
  if (value === null) return 'null';
  if (value instanceof JsonNumber) return 'number';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function preview(value: Json | undefined): string {
  if (value === undefined) return '(없음)';
  if (value instanceof JsonNumber) return value.source;
  if (Array.isArray(value)) return `배열 [${value.length}]`;
  if (value !== null && typeof value === 'object') return '객체';
  return JSON.stringify(value);
}

export interface ResponseDifference {
  path: string;
  change: '추가' | '삭제' | '타입 변경' | '값 변경';
  before: string;
  after: string;
}

export function compareJson(before: Json, after: Json, ignored: ReadonlySet<string>) {
  const rows: ResponseDifference[] = [];
  let limited = false;
  function visit(left: Json | undefined, right: Json | undefined, path: string, depth: number): void {
    if (limited || left === right) return;
    if (left instanceof JsonNumber && right instanceof JsonNumber && left.normalized === right.normalized) return;
    if (depth > 150) { limited = true; return; }
    let change: ResponseDifference['change'];
    if (left === undefined) change = '추가';
    else if (right === undefined) change = '삭제';
    else if (kind(left) !== kind(right)) change = '타입 변경';
    else if (left instanceof JsonNumber || right instanceof JsonNumber) change = '값 변경';
    else if (Array.isArray(left) && Array.isArray(right)) {
      for (let i = 0; i < Math.max(left.length, right.length) && !limited; i++) {
        visit(left[i], right[i], `${path}[${i}]`, depth + 1);
      }
      return;
    } else if (left !== null && right !== null && typeof left === 'object' && typeof right === 'object' && !Array.isArray(left) && !Array.isArray(right)) {
      const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
      for (const key of keys) {
        if (limited) break;
        if (ignored.has(key)) continue;
        const segment = /^[A-Za-z_$][\w$]*$/.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']';
        visit(Object.hasOwn(left, key) ? left[key] : undefined, Object.hasOwn(right, key) ? right[key] : undefined, path + segment, depth + 1);
      }
      return;
    } else change = '값 변경';
    if (rows.length === 200) { limited = true; return; }
    rows.push({ path, change, before: preview(left), after: preview(right) });
  }
  visit(before, after, '$', 0);
  return { rows, limited };
}
