export type NetworkResourceCategory =
  | 'all'
  | 'fetch-xhr'
  | 'document'
  | 'js'
  | 'css'
  | 'img'
  | 'media'
  | 'font'
  | 'other';

export type NetworkRequestCategory = Exclude<NetworkResourceCategory, 'all'>;

export interface NetworkHeader {
  name: string;
  value: string;
}

export interface NetworkQueryParam {
  name: string;
  value: string;
}

export interface NetworkCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
}

export type NetworkRequestState = 'pending' | 'finished' | 'failed';

export interface NetworkRequestRecord {
  /** Unique identifier per captured request (distinct even across redirects) */
  id: string;
  /** Chrome Debugger Protocol requestId */
  requestId: string;
  tabId: number;

  // General
  url: string;
  method: string;
  protocol?: string;
  status?: number;
  statusText?: string;
  state: NetworkRequestState;
  resourceType: string;
  category: NetworkRequestCategory;
  mimeType?: string;
  remoteAddress?: string;

  // Timing & Size
  startTime: number;
  wallTime: number;
  endTime?: number;
  durationMs?: number;
  transferSize?: number;
  fromCache?: boolean;
  fromServiceWorker?: boolean;
  isRedirect?: boolean;

  // Failure info
  errorText?: string;
  canceled?: boolean;

  // Initiator
  initiatorType?: string;
  initiatorUrl?: string;

  // Headers
  requestHeaders: NetworkHeader[];
  responseHeaders: NetworkHeader[];

  // Payload & Cookies
  queryString: string;
  queryParams: NetworkQueryParam[];
  requestBody?: string;
  requestBodyTruncated?: boolean;
  requestCookies: NetworkCookie[];

  // Response metadata
  hasResponseBody: boolean;
}

export interface NetworkResponseBodyResult {
  body: string;
  base64Encoded: boolean;
  mimeType: string;
  size: number;
  truncated?: boolean;
  fetchedFromUrl?: boolean;
  unavailableReason?: string;
}

export interface MultipartFieldEntry {
  name: string;
  value: string;
  filename?: string;
  contentType?: string;
}

export type ParsedRequestBody =
  | { kind: 'empty' }
  | { kind: 'json'; formatted: string; raw: string }
  | {
      kind: 'form';
      entries: Array<{ name: string; value: string }>;
      raw: string;
    }
  | {
      kind: 'multipart';
      entries: MultipartFieldEntry[];
      raw: string;
    }
  | { kind: 'text'; raw: string; contentType?: string };
