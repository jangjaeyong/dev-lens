import type {
  CookiePartitionKeyInfo,
  CookieSameSite,
  StorageCookieItem,
  WebStorageItem,
} from '../types/storage';

const textEncoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).length;
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildCookieId(parts: {
  storeId?: string;
  domain: string;
  path: string;
  name: string;
  hostOnly?: boolean;
  partitionKey?: CookiePartitionKeyInfo;
}): string {
  return [
    parts.storeId ?? '0',
    parts.hostOnly ? 'H' : 'D',
    parts.domain.toLowerCase(),
    parts.path,
    parts.name,
    parts.partitionKey?.topLevelSite ?? '',
    parts.partitionKey?.hasCrossSiteAncestor ? '1' : '0',
  ].join('::');
}

/**
 * RFC 6265 domain matching: checks whether a browser cookie belongs to the given page hostname.
 */
export function cookieDomainMatchesHost(
  cookieDomain: string,
  hostOnly: boolean,
  pageHostname: string,
): boolean {
  const host = pageHostname.trim().toLowerCase();
  const rawDomain = cookieDomain.trim().toLowerCase();
  if (!host || !rawDomain) return false;

  if (hostOnly) {
    return rawDomain === host;
  }

  const normalizedDomain = rawDomain.replace(/^\./, '');
  if (!normalizedDomain) return false;
  return host === normalizedDomain || host.endsWith(`.${normalizedDomain}`);
}

/**
 * Constructs a valid URL for chrome.cookies.set / chrome.cookies.remove calls.
 */
export function buildCookieUrl(
  domain: string,
  path: string,
  secure: boolean,
  fallbackProtocol: 'http:' | 'https:' = 'http:',
): string {
  const cleanHost = domain.trim().replace(/^\./, '');
  const formattedHost =
    cleanHost.includes(':') && !cleanHost.startsWith('[')
      ? `[${cleanHost}]`
      : cleanHost;
  const cleanPath = path.trim()
    ? path.trim().startsWith('/')
      ? path.trim()
      : `/${path.trim()}`
    : '/';
  const protocol = secure ? 'https:' : fallbackProtocol;
  return `${protocol}//${formattedHost}${cleanPath}`;
}

export function formatCookieExpires(
  expirationDate?: number,
  session?: boolean,
): string {
  if (session || expirationDate === undefined || !Number.isFinite(expirationDate)) {
    return 'Session';
  }

  const date = new Date(expirationDate * 1000);
  if (Number.isNaN(date.getTime())) {
    return 'Session';
  }

  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function formatCookieExpiresDetailed(
  expirationDate?: number,
  session?: boolean,
  language: 'ko' | 'en' = 'ko',
): string {
  if (session || expirationDate === undefined || !Number.isFinite(expirationDate)) {
    return language === 'en' ? 'Session (expires when the browser closes)' : 'Session (브라우저 종료 시 만료)';
  }
  const date = new Date(expirationDate * 1000);
  if (Number.isNaN(date.getTime())) {
    return 'Session';
  }
  return `${date.toLocaleString(language)} (UTC: ${date.toISOString()})`;
}

/**
 * Converts UNIX epoch seconds to an HTML <input type="datetime-local"> string in local time.
 */
export function toDatetimeLocalValue(epochSeconds: number): string {
  const date = new Date(epochSeconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

/**
 * Parses an HTML <input type="datetime-local"> string into UNIX epoch seconds.
 */
export function fromDatetimeLocalValue(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return undefined;
  return Math.floor(ms / 1000);
}

export function formatSameSiteLabel(sameSite: CookieSameSite): string {
  switch (sameSite) {
    case 'strict':
      return 'Strict';
    case 'lax':
      return 'Lax';
    case 'no_restriction':
      return 'None';
    case 'unspecified':
    default:
      return 'Default';
  }
}

export function tryPrettyFormatJson(value: string): {
  isJson: boolean;
  formatted?: string;
} {
  const trimmed = value.trim();
  if (
    !trimmed ||
    ((trimmed[0] !== '{' || trimmed[trimmed.length - 1] !== '}') &&
      (trimmed[0] !== '[' || trimmed[trimmed.length - 1] !== ']'))
  ) {
    return { isJson: false };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === 'object') {
      return {
        isJson: true,
        formatted: JSON.stringify(parsed, null, 2),
      };
    }
  } catch {
    // Not valid JSON
  }
  return { isJson: false };
}

export function matchesWebStorageFilter(
  item: WebStorageItem,
  query: string,
): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return (
    item.key.toLowerCase().includes(normalized) ||
    item.value.toLowerCase().includes(normalized)
  );
}

export function matchesCookieFilter(
  cookie: StorageCookieItem,
  query: string,
): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return (
    cookie.name.toLowerCase().includes(normalized) ||
    cookie.value.toLowerCase().includes(normalized) ||
    cookie.domain.toLowerCase().includes(normalized) ||
    cookie.path.toLowerCase().includes(normalized)
  );
}
