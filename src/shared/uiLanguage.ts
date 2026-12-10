import { englishUiMessage } from './uiMessages';

export type UiLanguage = 'ko' | 'en';

const storageKey = 'devlens.uiLanguage';
const listeners = new Set<() => void>();
let language: UiLanguage = 'ko';
let revision = 0;
let initialized: Promise<void> | undefined;
let panelStorage: Storage | undefined;

export function getUiLanguage(): UiLanguage {
  return language;
}

export function subscribeUiLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function applyLanguage(value: unknown) {
  revision++;
  const next = value === 'en' ? 'en' : 'ko';
  if (next === language) return;
  language = next;
  for (const listener of listeners) listener();
}

async function restoreLanguage() {
  // Panel and detached windows share the extension origin. Read before first paint,
  // including when the background worker is still starting.
  if (typeof window !== 'undefined') {
    try {
      const storage = window.localStorage;
      const saved = storage.getItem(storageKey);
      window.addEventListener('storage', (event) => {
        if (event.storageArea === storage && (event.key === null || event.key === storageKey)) {
          applyLanguage(storage.getItem(storageKey));
        }
      });
      panelStorage = storage;
      applyLanguage(saved);
      return;
    } catch {
      // Use extension storage if browser policy blocks Web Storage.
    }
  }
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const priorRevision = revision;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && Object.hasOwn(changes, storageKey)) {
        applyLanguage(changes[storageKey].newValue);
      }
    });
    const stored = await chrome.storage.local.get(storageKey);
    // A click or another open panel can change the setting while the read is pending.
    if (revision === priorRevision) applyLanguage(stored[storageKey]);
  }
}

// Called only by the panel entry point. Importing formatting helpers in a worker
// or content script must never access the inspected site's storage.
export function initializeUiLanguage(): Promise<void> {
  return initialized ??= restoreLanguage().catch(() => {});
}

export async function setUiLanguage(next: UiLanguage): Promise<void> {
  applyLanguage(next);
  if (panelStorage) {
    panelStorage.setItem(storageKey, next);
  } else if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [storageKey]: next });
  }
}

export function t(ko: string, en: string): string {
  return language === 'en' ? en : ko;
}

// For messages produced by the extension. Captured data is rendered directly.
export function uiMessage(message: string): string {
  return language === 'en' ? englishUiMessage(message) : message;
}
