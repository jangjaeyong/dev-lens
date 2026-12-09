import type {
  MultipartFieldEntry,
  NetworkCookie,
  NetworkHeader,
  NetworkQueryParam,
  NetworkRequestCategory,
  NetworkRequestRecord,
  NetworkResourceCategory,
  ParsedRequestBody,
} from '../types/network';

export interface CdpAssociatedCookie {
  blockedReasons?: string[];
  cookie?: {
    name: string;
    value: string;
    domain?: string;
    path?: string;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: string;
  };
}

export function isHttpUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

export function classifyResourceCategory(
  resourceType?: string,
  mimeType?: string,
): NetworkRequestCategory {
  const normalizedType = (resourceType ?? '').toLowerCase();

  if (normalizedType === 'fetch' || normalizedType === 'xhr') {
    return 'fetch-xhr';
  }
  if (normalizedType === 'document') {
    return 'document';
  }
  if (normalizedType === 'script') {
    return 'js';
  }
  if (normalizedType === 'stylesheet') {
    return 'css';
  }
  if (normalizedType === 'image') {
    return 'img';
  }
  if (normalizedType === 'media') {
    return 'media';
  }
  if (normalizedType === 'font') {
    return 'font';
  }

  // Fallback refinement from MIME type when CDP resourceType is missing or "Other"
  const mime = (mimeType ?? '').toLowerCase();
  if (mime) {
    if (mime.includes('javascript') || mime.includes('ecmascript')) {
      return 'js';
    }
    if (mime.includes('text/css')) {
      return 'css';
    }
    if (mime.startsWith('image/')) {
      return 'img';
    }
    if (mime.startsWith('audio/') || mime.startsWith('video/')) {
      return 'media';
    }
    if (
      mime.startsWith('font/') ||
      mime.includes('woff') ||
      mime.includes('opentype') ||
      mime.includes('truetype')
    ) {
      return 'font';
    }
    if (mime.includes('text/html') && !normalizedType) {
      return 'document';
    }
  }

  return 'other';
}

export function parseQueryParams(url: string): {
  queryString: string;
  queryParams: NetworkQueryParam[];
} {
  try {
    const parsed = new URL(url);
    const queryString = parsed.search.startsWith('?')
      ? parsed.search.slice(1)
      : parsed.search;
    const queryParams: NetworkQueryParam[] = [];
    parsed.searchParams.forEach((value, name) => {
      queryParams.push({ name, value });
    });
    return { queryString, queryParams };
  } catch {
    const qIndex = url.indexOf('?');
    if (qIndex === -1) {
      return { queryString: '', queryParams: [] };
    }
    const hashIndex = url.indexOf('#', qIndex);
    const queryString =
      hashIndex === -1 ? url.slice(qIndex + 1) : url.slice(qIndex + 1, hashIndex);
    const params = new URLSearchParams(queryString);
    const queryParams: NetworkQueryParam[] = [];
    params.forEach((value, name) => {
      queryParams.push({ name, value });
    });
    return { queryString, queryParams };
  }
}

/**
 * Merges a CDP headers map into an existing NetworkHeader[] list (case-insensitively),
 * splitting multi-line values (such as multiple Set-Cookie headers joined by '\n').
 */
export function mergeHeaders(
  existing: NetworkHeader[],
  incoming?: Record<string, string>,
): NetworkHeader[] {
  if (!incoming || Object.keys(incoming).length === 0) {
    return existing;
  }

  // Group existing headers by lowercase name
  const byLower = new Map<string, NetworkHeader[]>();
  for (const h of existing) {
    const key = h.name.toLowerCase();
    const list = byLower.get(key) ?? [];
    list.push(h);
    byLower.set(key, list);
  }

  for (const [rawName, rawValue] of Object.entries(incoming)) {
    const name = rawName.trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    const valueStr = rawValue === undefined || rawValue === null ? '' : String(rawValue);

    // Split multi-line headers (e.g., CDP joins multiple Set-Cookie headers with '\n')
    const lines = valueStr.includes('\n')
      ? valueStr.split(/\r?\n/).filter((line) => line.length > 0)
      : [valueStr];

    const preferredName = byLower.get(lower)?.[0]?.name;
    // Prefer canonical mixed-case name if existing had it and incoming is all lowercase,
    // except pseudo-headers (:authority, :method, etc.)
    const resolvedName =
      preferredName && preferredName !== preferredName.toLowerCase() && name === lower
        ? preferredName
        : name;

    byLower.set(
      lower,
      lines.map((val) => ({ name: resolvedName, value: val })),
    );
  }

  const merged: NetworkHeader[] = [];
  const pseudoHeaders: NetworkHeader[] = [];
  const regularHeaders: NetworkHeader[] = [];

  for (const entries of byLower.values()) {
    for (const entry of entries) {
      if (entry.name.startsWith(':')) {
        pseudoHeaders.push(entry);
      } else {
        regularHeaders.push(entry);
      }
    }
  }

  pseudoHeaders.sort((a, b) => a.name.localeCompare(b.name));
  regularHeaders.sort((a, b) =>
    a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
  );

  merged.push(...regularHeaders, ...pseudoHeaders);
  return merged;
}

export function getHeaderValue(
  headers: NetworkHeader[],
  targetName: string,
): string | undefined {
  const lower = targetName.toLowerCase();
  const matches = headers.filter((h) => h.name.toLowerCase() === lower);
  if (matches.length === 0) return undefined;
  return matches.map((h) => h.value).join('; ');
}

export function parseCookieHeader(cookieHeader: string): NetworkCookie[] {
  if (!cookieHeader.trim()) return [];

  const cookies: NetworkCookie[] = [];
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) {
      cookies.push({ name: trimmed, value: '' });
    } else {
      const name = trimmed.slice(0, eqIndex).trim();
      const value = trimmed.slice(eqIndex + 1).trim();
      if (name) {
        cookies.push({ name, value });
      }
    }
  }
  return cookies;
}

export function mergeRequestCookies(
  associatedCookies: CdpAssociatedCookie[] | undefined,
  requestHeaders: NetworkHeader[],
): NetworkCookie[] {
  const includedFromCdp: NetworkCookie[] = [];

  if (associatedCookies && associatedCookies.length > 0) {
    for (const item of associatedCookies) {
      const blocked = item.blockedReasons && item.blockedReasons.length > 0;
      if (blocked || !item.cookie) continue;
      includedFromCdp.push({
        name: item.cookie.name,
        value: item.cookie.value,
        domain: item.cookie.domain,
        path: item.cookie.path,
        httpOnly: item.cookie.httpOnly,
        secure: item.cookie.secure,
        sameSite: item.cookie.sameSite,
      });
    }
  }

  const cookieHeaderValue = getHeaderValue(requestHeaders, 'cookie');
  const fromHeader = cookieHeaderValue ? parseCookieHeader(cookieHeaderValue) : [];

  if (includedFromCdp.length === 0) {
    return fromHeader;
  }
  if (fromHeader.length === 0) {
    return includedFromCdp;
  }

  // Enrich header cookies with CDP metadata while keeping exact wire order
  const cdpByKey = new Map<string, NetworkCookie>();
  for (const c of includedFromCdp) {
    cdpByKey.set(`${c.name}=${c.value}`, c);
    if (!cdpByKey.has(c.name)) {
      cdpByKey.set(c.name, c);
    }
  }

  const result: NetworkCookie[] = [];
  const seen = new Set<string>();

  for (const hCookie of fromHeader) {
    const exactKey = `${hCookie.name}=${hCookie.value}`;
    const meta = cdpByKey.get(exactKey) ?? cdpByKey.get(hCookie.name);
    if (meta) {
      result.push({
        ...meta,
        name: hCookie.name,
        value: hCookie.value,
      });
    } else {
      result.push(hCookie);
    }
    seen.add(exactKey);
  }

  for (const c of includedFromCdp) {
    const exactKey = `${c.name}=${c.value}`;
    if (!seen.has(exactKey)) {
      result.push(c);
      seen.add(exactKey);
    }
  }

  return result;
}

export function formatRemoteAddress(ip?: string, port?: number): string {
  if (!ip) return '';
  if (port === undefined || port === null || port <= 0) {
    return ip;
  }
  const isIpv6 = ip.includes(':') && !ip.startsWith('[');
  return isIpv6 ? `[${ip}]:${port}` : `${ip}:${port}`;
}

export function tryFormatJson(
  text: string,
): { ok: true; formatted: string; parsed: unknown } | { ok: false } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false };
  const firstChar = trimmed[0];
  if (
    firstChar !== '{' &&
    firstChar !== '[' &&
    firstChar !== '"' &&
    trimmed !== 'true' &&
    trimmed !== 'false' &&
    trimmed !== 'null' &&
    !/^-?\d/.test(trimmed)
  ) {
    return { ok: false };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    // Only treat objects, arrays, or non-empty valid JSON payloads as JSON objects/arrays
    if (typeof parsed !== 'object' || parsed === null) {
      return { ok: false };
    }
    return {
      ok: true,
      formatted: JSON.stringify(parsed, null, 2),
      parsed,
    };
  } catch {
    return { ok: false };
  }
}

function parseMultipartFormData(
  body: string,
  contentType: string,
): MultipartFieldEntry[] | null {
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundary) return null;

  const delimiter = `--${boundary}`;
  const rawParts = body.split(delimiter).slice(1);
  const entries: MultipartFieldEntry[] = [];

  for (const part of rawParts) {
    if (part.startsWith('--')) break;
    const cleaned = part.startsWith('\r\n')
      ? part.slice(2)
      : part.startsWith('\n')
        ? part.slice(1)
        : part;

    const headerSepCrlf = cleaned.indexOf('\r\n\r\n');
    const headerSepLf = cleaned.indexOf('\n\n');
    const sepIndex =
      headerSepCrlf !== -1
        ? headerSepCrlf
        : headerSepLf !== -1
          ? headerSepLf
          : -1;
    const sepLen = headerSepCrlf !== -1 ? 4 : 2;

    if (sepIndex === -1) continue;

    const headerBlock = cleaned.slice(0, sepIndex);
    let value = cleaned.slice(sepIndex + sepLen);
    if (value.endsWith('\r\n')) {
      value = value.slice(0, -2);
    } else if (value.endsWith('\n')) {
      value = value.slice(0, -1);
    }

    const nameMatch = headerBlock.match(/name="([^"]+)"/i);
    const filenameMatch = headerBlock.match(/filename="([^"]*)"/i);
    const partCtMatch = headerBlock.match(/content-type:\s*([^\r\n]+)/i);

    entries.push({
      name: nameMatch?.[1] ?? '(unnamed)',
      filename: filenameMatch?.[1],
      contentType: partCtMatch?.[1]?.trim(),
      value: filenameMatch
        ? value.length > 200
          ? `[binary/file data, ${value.length} chars]`
          : value
        : value,
    });
  }

  return entries.length > 0 ? entries : null;
}

export function parseRequestBody(
  body?: string,
  contentType?: string,
): ParsedRequestBody {
  if (!body || body.length === 0) {
    return { kind: 'empty' };
  }

  const ct = (contentType ?? '').toLowerCase();

  // 1. JSON (by content-type or structure)
  if (ct.includes('json') || (!ct && (body.trim().startsWith('{') || body.trim().startsWith('[')))) {
    const jsonResult = tryFormatJson(body);
    if (jsonResult.ok) {
      return {
        kind: 'json',
        formatted: jsonResult.formatted,
        raw: body,
      };
    }
  }

  // 2. application/x-www-form-urlencoded
  if (ct.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(body);
    const entries: Array<{ name: string; value: string }> = [];
    params.forEach((value, name) => {
      entries.push({ name, value });
    });
    if (entries.length > 0) {
      return { kind: 'form', entries, raw: body };
    }
  }

  // 3. multipart/form-data
  if (ct.includes('multipart/form-data')) {
    const entries = parseMultipartFormData(body, contentType ?? '');
    if (entries) {
      return { kind: 'multipart', entries, raw: body };
    }
  }

  // 4. Fallback: try JSON even if content-type was text/plain (common in fetch/sendBeacon)
  const fallbackJson = tryFormatJson(body);
  if (fallbackJson.ok) {
    return {
      kind: 'json',
      formatted: fallbackJson.formatted,
      raw: body,
    };
  }

  return { kind: 'text', raw: body, contentType };
}

function matchesStatusToken(req: NetworkRequestRecord, token: string): boolean {
  if (token === 'pending') {
    return req.state === 'pending';
  }
  if (token === 'failed' || token === 'error' || token === 'err') {
    return req.state === 'failed';
  }

  if (req.status !== undefined) {
    const statusStr = String(req.status);
    if (statusStr.includes(token)) {
      return true;
    }
    // Support class shorthands like 2xx, 3xx, 4xx, 5xx
    if (/^[1-5]xx$/.test(token) && statusStr.startsWith(token[0])) {
      return true;
    }
  }

  if (req.errorText && req.errorText.toLowerCase().includes(token)) {
    return true;
  }

  return false;
}

export function matchesNetworkFilter(
  req: NetworkRequestRecord,
  searchQuery: string,
  category: NetworkResourceCategory,
): boolean {
  if (category !== 'all' && req.category !== category) {
    return false;
  }

  const trimmed = searchQuery.trim().toLowerCase();
  if (!trimmed) {
    return true;
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return true;
  }

  // Precompute searchable text lazily
  const urlLower = req.url.toLowerCase();
  const methodLower = req.method.toLowerCase();
  const queryLower = req.queryString.toLowerCase();
  const bodyLower = (req.requestBody ?? '').toLowerCase();

  let decodedFormLower: string | null = null;
  const getDecodedBody = (): string => {
    if (decodedFormLower !== null) return decodedFormLower;
    if (!req.requestBody) {
      decodedFormLower = '';
      return '';
    }
    try {
      decodedFormLower = decodeURIComponent(req.requestBody.replace(/\+/g, ' ')).toLowerCase();
    } catch {
      decodedFormLower = bodyLower;
    }
    return decodedFormLower;
  };

  let queryParamsText: string | null = null;
  const getQueryParamsText = (): string => {
    if (queryParamsText !== null) return queryParamsText;
    queryParamsText = req.queryParams
      .map((p) => `${p.name}=${p.value}`)
      .join(' ')
      .toLowerCase();
    return queryParamsText;
  };

  for (const token of tokens) {
    // Optional explicit prefix filters: method:, status:, domain:, cookie:
    if (token.startsWith('method:') || token.startsWith('m:')) {
      const value = token.slice(token.indexOf(':') + 1);
      if (value && !methodLower.includes(value)) return false;
      continue;
    }

    if (token.startsWith('status:') || token.startsWith('s:')) {
      const value = token.slice(token.indexOf(':') + 1);
      if (value && !matchesStatusToken(req, value)) return false;
      continue;
    }

    if (token.startsWith('domain:') || token.startsWith('host:')) {
      const value = token.slice(token.indexOf(':') + 1);
      if (value) {
        try {
          const host = new URL(req.url).hostname.toLowerCase();
          if (!host.includes(value)) return false;
        } catch {
          if (!urlLower.includes(value)) return false;
        }
      }
      continue;
    }

    if (token.startsWith('cookie:')) {
      const value = token.slice(token.indexOf(':') + 1);
      if (value) {
        const cookieMatched = req.requestCookies.some(
          (c) =>
            c.name.toLowerCase().includes(value) ||
            c.value.toLowerCase().includes(value),
        );
        if (!cookieMatched) return false;
      }
      continue;
    }

    // Standard multi-field real-time search:
    // URL, Method, Status Code, Query Parameters, Request Body
    const matched =
      urlLower.includes(token) ||
      methodLower.includes(token) ||
      matchesStatusToken(req, token) ||
      queryLower.includes(token) ||
      getQueryParamsText().includes(token) ||
      bodyLower.includes(token) ||
      getDecodedBody().includes(token);

    if (!matched) {
      return false;
    }
  }

  return true;
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(ms?: number): string {
  if (ms === undefined || ms === null || Number.isNaN(ms) || ms < 0) {
    return '—';
  }
  if (ms < 1) return '<1 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function getUrlDisplayParts(url: string): {
  name: string;
  host: string;
  pathname: string;
} {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const lastSegment = segments[segments.length - 1];
    const name = lastSegment
      ? `${lastSegment}${parsed.search}`
      : `${parsed.pathname || '/'}${parsed.search}`;
    return {
      name,
      host: parsed.host,
      pathname: `${parsed.pathname}${parsed.search}`,
    };
  } catch {
    return {
      name: url,
      host: '',
      pathname: url,
    };
  }
}

export function isImageMime(mimeType?: string): boolean {
  return (mimeType ?? '').toLowerCase().startsWith('image/');
}

export function isTextLikeMime(mimeType?: string): boolean {
  const mime = (mimeType ?? '').toLowerCase();
  if (!mime) return true;
  return (
    mime.startsWith('text/') ||
    mime.includes('json') ||
    mime.includes('javascript') ||
    mime.includes('ecmascript') ||
    mime.includes('xml') ||
    mime.includes('html') ||
    mime.includes('svg') ||
    mime.includes('x-www-form-urlencoded') ||
    mime.includes('graphql')
  );
}
