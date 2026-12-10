import type { NetworkHeader, NetworkQueryParam } from '../types/network';

const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-access-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-session-id',
  'x-secret-key',
]);

const SENSITIVE_KEY_PATTERN =
  /(pass(word|wd)?|secret|token|api[_-]?key|auth(orization)?|cookie|session[_-]?id|csrf|xsrf|credit[_-]?card|card[_-]?num(ber)?|cvv|cvc|ssn|private[_-]?key|client[_-]?secret|access[_-]?key)/i;

const JWT_REGEX =
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER_REGEX = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const API_KEY_REGEX =
  /\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g;

export interface RedactionSummary {
  count: number;
  fields: string[];
}

export class RedactionTracker {
  private count = 0;
  private readonly fieldsSet = new Set<string>();

  record(label: string, times = 1): void {
    if (times <= 0) return;
    this.count += times;
    this.fieldsSet.add(label);
  }

  summary(): RedactionSummary {
    return {
      count: this.count,
      fields: Array.from(this.fieldsSet),
    };
  }
}

export function isSensitiveKeyName(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

export function isSensitiveHeaderName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return SENSITIVE_HEADER_NAMES.has(lower) || SENSITIVE_KEY_PATTERN.test(lower);
}

export function redactFreeText(
  input: string,
  enabled: boolean,
  tracker: RedactionTracker,
): string {
  if (!enabled || !input) return input;
  let out = input;

  out = out.replace(JWT_REGEX, () => {
    tracker.record('JWT');
    return '<REDACTED_JWT>';
  });

  out = out.replace(BEARER_REGEX, (_match, scheme: string) => {
    tracker.record('Auth Token');
    return `${scheme} <REDACTED>`;
  });

  out = out.replace(API_KEY_REGEX, () => {
    tracker.record('API Key');
    return '<REDACTED_API_KEY>';
  });

  return out;
}

export function redactUrl(
  rawUrl: string,
  enabled: boolean,
  tracker: RedactionTracker,
): string {
  if (!enabled || !rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) {
      parsed.password = 'REDACTED';
      tracker.record('URL Password');
    }
    let mutated = false;
    for (const [key, val] of Array.from(parsed.searchParams.entries())) {
      if (isSensitiveKeyName(key) && val.length > 0) {
        parsed.searchParams.set(key, '<REDACTED>');
        tracker.record(`query:${key}`);
        mutated = true;
      } else {
        const cleanedVal = redactFreeText(val, true, tracker);
        if (cleanedVal !== val) {
          parsed.searchParams.set(key, cleanedVal);
          mutated = true;
        }
      }
    }
    return mutated || parsed.password ? parsed.toString() : rawUrl;
  } catch {
    return redactFreeText(rawUrl, enabled, tracker);
  }
}

export function redactHeaders(
  headers: NetworkHeader[],
  enabled: boolean,
  tracker: RedactionTracker,
): NetworkHeader[] {
  return headers.map((h) => {
    if (enabled && isSensitiveHeaderName(h.name) && h.value.trim().length > 0) {
      tracker.record(`header:${h.name}`);
      return { name: h.name, value: '<REDACTED>' };
    }
    return {
      name: h.name,
      value: redactFreeText(h.value, enabled, tracker),
    };
  });
}

export function redactQueryParams(
  params: NetworkQueryParam[],
  enabled: boolean,
  tracker: RedactionTracker,
): NetworkQueryParam[] {
  return params.map((p) => {
    if (enabled && isSensitiveKeyName(p.name) && p.value.length > 0) {
      tracker.record(`query:${p.name}`);
      return { name: p.name, value: '<REDACTED>' };
    }
    return {
      name: p.name,
      value: redactFreeText(p.value, enabled, tracker),
    };
  });
}

function walkJsonValue(
  value: unknown,
  enabled: boolean,
  tracker: RedactionTracker,
  maxArrayItems: number,
  depth = 0,
): unknown {
  if (depth > 10) return '<TRUNCATED_DEPTH>';

  if (typeof value === 'string') {
    const trimmed =
      value.length > 400 ? `${value.slice(0, 400)}...(${value.length} chars)` : value;
    return redactFreeText(trimmed, enabled, tracker);
  }

  if (Array.isArray(value)) {
    const slice = value
      .slice(0, maxArrayItems)
      .map((item) =>
        walkJsonValue(item, enabled, tracker, maxArrayItems, depth + 1),
      );
    if (value.length > maxArrayItems) {
      slice.push(`... (${value.length - maxArrayItems} more items omitted)`);
    }
    return slice;
  }

  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    const capped = entries.slice(0, 80);
    for (const [k, v] of capped) {
      if (enabled && isSensitiveKeyName(k)) {
        if (typeof v === 'string' && v.length > 0) {
          tracker.record(`json:${k}`);
          out[k] = '<REDACTED>';
          continue;
        }
        if (typeof v === 'number') {
          tracker.record(`json:${k}`);
          out[k] = 0;
          continue;
        }
      }
      out[k] = walkJsonValue(v, enabled, tracker, maxArrayItems, depth + 1);
    }
    if (entries.length > 80) {
      out.__omittedKeys = `${entries.length - 80} more keys`;
    }
    return out;
  }

  return value;
}

function redactFormBody(body: string, tracker: RedactionTracker): string {
  const fields = new URLSearchParams();
  let changed = false;
  for (const [name, value] of new URLSearchParams(body)) {
    let cleaned: string;
    if (value && isSensitiveKeyName(name)) {
      tracker.record(`form:${name}`);
      cleaned = '<REDACTED>';
    } else {
      cleaned = redactFreeText(value, true, tracker);
    }
    fields.append(name, cleaned);
    changed ||= cleaned !== value;
  }
  return changed ? fields.toString() : body;
}

export function redactAndTrimBody(
  rawBody: string | undefined,
  enabled: boolean,
  tracker: RedactionTracker,
  options?: { maxChars?: number; maxArrayItems?: number; contentType?: string },
): string {
  if (!rawBody) return '';
  const maxChars = options?.maxChars ?? 6000;
  const maxArrayItems = options?.maxArrayItems ?? 4;

  const trimmed = rawBody.trim();
  const mime = options?.contentType?.split(';', 1)[0].trim().toLowerCase();
  if (enabled && mime === 'multipart/form-data') {
    // Multipart captures can contain files and partial MIME sections.
    tracker.record('multipart/form-data');
    return '<REDACTED_MULTIPART_BODY>';
  }
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const cleaned = walkJsonValue(parsed, enabled, tracker, maxArrayItems);
      const formatted = JSON.stringify(cleaned, null, 2);
      if (formatted.length > maxChars) {
        return `${formatted.slice(0, maxChars)}\n... (truncated, original ${rawBody.length} chars)`;
      }
      return formatted;
    } catch {
      // Fall through to plain text redaction
    }
  }

  const mayBePlainForm = !mime || mime === 'text/plain';
  if (enabled && mayBePlainForm && (mime === 'text/plain' || /[\r\n]/.test(rawBody))) {
    const hasSensitiveField = rawBody.split(/\r\n|[\r\n]/).some(line => {
      const separator = line.indexOf('=');
      if (separator < 0) return false;
      if (isSensitiveKeyName(line.slice(0, separator).trim())) return true;
      return Array.from(new URLSearchParams(line).keys()).some(name => isSensitiveKeyName(name.trim()));
    });
    if (hasSensitiveField) {
      // Native text/plain forms allow embedded newlines in values; field boundaries are ambiguous.
      tracker.record('text/plain form');
      return '<REDACTED_FORM_BODY>';
    }
  }
  const isForm =
    mime === 'application/x-www-form-urlencoded' ||
    (mayBePlainForm && /^[^\s&=]+=[^\r\n]*$/.test(trimmed));
  const cleaned =
    enabled && isForm
      ? redactFormBody(rawBody, tracker)
      : redactFreeText(rawBody, enabled, tracker);
  if (cleaned.length > maxChars) {
    return `${cleaned.slice(0, maxChars)}\n... (truncated, original ${rawBody.length} chars)`;
  }
  return cleaned;
}
