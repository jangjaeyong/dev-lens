export type StorageAreaTab = 'cookies' | 'localStorage' | 'sessionStorage';
export type WebStorageArea = 'localStorage' | 'sessionStorage';

export interface StorageTarget {
  tabId: number;
  expectedOrigin: string;
}

export type CookieSameSite = chrome.cookies.SameSiteStatus;

export interface CookiePartitionKeyInfo {
  topLevelSite?: string;
  hasCrossSiteAncestor?: boolean;
}

export interface StorageCookieItem {
  id: string;
  name: string;
  value: string;
  domain: string;
  path: string;
  /** Seconds since UNIX epoch. Undefined for session cookies. */
  expirationDate?: number;
  session: boolean;
  httpOnly: boolean;
  secure: boolean;
  hostOnly: boolean;
  sameSite: CookieSameSite;
  storeId: string;
  partitionKey?: CookiePartitionKeyInfo;
}

export interface CookieIdentifier {
  name: string;
  domain: string;
  path: string;
  secure: boolean;
  hostOnly: boolean;
  storeId?: string;
  partitionKey?: CookiePartitionKeyInfo;
}

export interface CookieWriteInput {
  name: string;
  value: string;
  domain: string;
  path: string;
  session: boolean;
  /** Seconds since UNIX epoch when session is false. */
  expirationDate?: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: CookieSameSite;
  storeId?: string;
  partitionKey?: CookiePartitionKeyInfo;
}

export interface WebStorageItem {
  key: string;
  value: string;
  sizeBytes: number;
}

export interface StorageAreaErrors {
  cookies?: string;
  localStorage?: string;
  sessionStorage?: string;
}

export interface StorageSnapshot {
  tabId: number;
  url: string;
  origin: string;
  hostname: string;
  cookieStoreId?: string;
  cookies: StorageCookieItem[];
  localStorage: WebStorageItem[];
  sessionStorage: WebStorageItem[];
  errors: StorageAreaErrors;
  timestamp: number;
}

export interface WebStorageMutationResult {
  tabId: number;
  area: WebStorageArea;
  entries: WebStorageItem[];
  verified: boolean;
  dispatchedEvent: boolean;
  timestamp: number;
  detail: string;
}

export type CookieMutationResult = {
  tabId: number;
  verified: boolean;
  expiredImmediately?: boolean;
  removedCount?: number;
  timestamp: number;
  detail: string;
} & (
  | { cookies: StorageCookieItem[]; refreshRequired?: false }
  | { refreshRequired: true }
);
