import { emitContentEvent } from '@shared/messaging';
import type {
  ContentRecorderTogglePayload,
  ContentRecorderToggleResult,
  NavigationActionKind,
  RawRecorderActionPayload,
} from '@shared/types/recorder';
import {
  extractElementText,
  extractFieldLabel,
  generateCssSelector,
  resolveClickableTarget,
} from './selectorGenerator';

const INPUT_DEBOUNCE_MS = 450;
const SCROLL_DEBOUNCE_MS = 350;
const SCROLL_MIN_DELTA_PX = 15;
const URL_POLL_INTERVAL_MS = 250;
const MASK_CHAR = '•';
const RECORDER_HOST_ATTR = 'data-devlens-recorder-host';

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'file',
  'button',
  'submit',
  'reset',
  'image',
  'hidden',
]);

interface PendingInputBuffer {
  element: Element;
  selector: string;
  tagName: string;
  inputType: string;
  fieldLabel?: string;
  value: string;
  isPassword: boolean;
  masked: boolean;
  valueLength: number;
  timestamp: number;
  url: string;
  pageTitle: string;
  timerId: number | null;
}

interface PendingScrollBuffer {
  target: Element | 'window';
  isWindow: boolean;
  selector?: string;
  startX: number;
  startY: number;
  latestX: number;
  latestY: number;
  timestamp: number;
  timerId: number | null;
}

interface LastFlushedInputRecord {
  element: Element;
  value: string;
  isPassword: boolean;
  valueLength: number;
  timestamp: number;
}

let isActive = false;
let maskPasswords = true;
let recordScroll = true;
let lastKnownUrl = '';
let urlPollTimerId: number | null = null;
let clickNavCheckTimers: number[] = [];

let pendingInput: PendingInputBuffer | null = null;
let lastFlushedInput: LastFlushedInputRecord | null = null;
let pendingScroll: PendingScrollBuffer | null = null;
let lastCommittedWindowScroll = { x: 0, y: 0 };
let lastCommittedElementScroll = new WeakMap<Element, { x: number; y: number }>();
let badgeHostEl: HTMLElement | null = null;

function isRecorderOwnNode(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(`[${RECORDER_HOST_ATTR}]`));
}

function isSensitiveField(el: Element): boolean {
  if (el instanceof HTMLInputElement) {
    if (el.type.toLowerCase() === 'password') return true;
  }
  const autocomplete = el.getAttribute('autocomplete')?.toLowerCase() ?? '';
  if (autocomplete.includes('password')) return true;
  return false;
}

function formatCapturedValue(
  rawValue: string,
  sensitive: boolean,
): { value: string; masked: boolean; valueLength: number } {
  const valueLength = rawValue.length;
  if (sensitive && maskPasswords) {
    const bulletLen =
      valueLength > 0 ? Math.min(Math.max(valueLength, 6), 12) : 0;
    return {
      value: bulletLen > 0 ? MASK_CHAR.repeat(bulletLen) : '',
      masked: true,
      valueLength,
    };
  }
  return {
    value: rawValue,
    masked: false,
    valueLength,
  };
}

function isExtensionContextAlive(): boolean {
  try {
    return Boolean(typeof chrome !== 'undefined' && chrome.runtime?.id);
  } catch {
    return false;
  }
}

function forceCleanupOnContextInvalidated(): void {
  pendingInput = null;
  clearPendingScroll();
  isActive = false;
  detachListeners();
  unmountRecordingBadge();
}

function emitAction(payload: RawRecorderActionPayload): void {
  if (!isExtensionContextAlive()) {
    forceCleanupOnContextInvalidated();
    return;
  }
  void emitContentEvent({
    kind: 'event',
    channel: 'content->background',
    type: 'RECORDER:ACTION',
    payload,
  });
}

function flushPendingInput(): void {
  if (!pendingInput) return;
  const buf = pendingInput;
  pendingInput = null;
  if (buf.timerId !== null) {
    window.clearTimeout(buf.timerId);
  }

  lastFlushedInput = {
    element: buf.element,
    value: buf.value,
    isPassword: buf.isPassword,
    valueLength: buf.valueLength,
    timestamp: Date.now(),
  };

  emitAction({
    type: 'input',
    timestamp: buf.timestamp,
    url: buf.url,
    pageTitle: buf.pageTitle,
    selector: buf.selector,
    tagName: buf.tagName,
    inputType: buf.inputType,
    fieldLabel: buf.fieldLabel,
    value: buf.value,
    isPassword: buf.isPassword,
    masked: buf.masked,
    valueLength: buf.valueLength,
  });
}

function flushPendingScroll(): void {
  if (!pendingScroll) return;
  const buf = pendingScroll;
  pendingScroll = null;
  if (buf.timerId !== null) {
    window.clearTimeout(buf.timerId);
  }

  const deltaX = Math.round(buf.latestX - buf.startX);
  const deltaY = Math.round(buf.latestY - buf.startY);
  const returnedToOrigin =
    buf.latestX === 0 &&
    buf.latestY === 0 &&
    (buf.startX > 0 || buf.startY > 0);

  if (
    !returnedToOrigin &&
    Math.abs(deltaX) < SCROLL_MIN_DELTA_PX &&
    Math.abs(deltaY) < SCROLL_MIN_DELTA_PX
  ) {
    return;
  }

  if (buf.target === 'window') {
    lastCommittedWindowScroll = { x: buf.latestX, y: buf.latestY };
  } else {
    lastCommittedElementScroll.set(buf.target, {
      x: buf.latestX,
      y: buf.latestY,
    });
  }

  emitAction({
    type: 'scroll',
    timestamp: buf.timestamp,
    url: window.location.href,
    pageTitle: document.title || undefined,
    scrollX: Math.round(buf.latestX),
    scrollY: Math.round(buf.latestY),
    deltaX,
    deltaY,
    isWindow: buf.isWindow,
    selector: buf.selector,
  });
}

function clearPendingScroll(): void {
  if (!pendingScroll) return;
  if (pendingScroll.timerId !== null) {
    window.clearTimeout(pendingScroll.timerId);
  }
  pendingScroll = null;
}

function checkUrlChange(preferredKind: NavigationActionKind): void {
  if (!isActive) return;
  const currentUrl = window.location.href;
  if (!currentUrl || currentUrl === lastKnownUrl) return;

  const prevUrl = lastKnownUrl;
  lastKnownUrl = currentUrl;
  lastCommittedWindowScroll = {
    x: window.scrollX || document.documentElement.scrollLeft || 0,
    y: window.scrollY || document.documentElement.scrollTop || 0,
  };

  let kind: NavigationActionKind = preferredKind;
  if (preferredKind === 'spa' && prevUrl) {
    try {
      const prevParsed = new URL(prevUrl);
      const currParsed = new URL(currentUrl);
      if (
        prevParsed.origin === currParsed.origin &&
        prevParsed.pathname === currParsed.pathname &&
        prevParsed.search === currParsed.search &&
        prevParsed.hash !== currParsed.hash
      ) {
        kind = 'hash';
      }
    } catch {
      // Keep preferredKind
    }
  }

  emitAction({
    type: 'navigation',
    timestamp: Date.now(),
    url: currentUrl,
    fromUrl: prevUrl || undefined,
    pageTitle: document.title || undefined,
    navigationKind: kind,
  });
}

function scheduleClickNavChecks(): void {
  for (const id of clickNavCheckTimers) {
    window.clearTimeout(id);
  }
  clickNavCheckTimers = [
    window.setTimeout(() => checkUrlChange('spa'), 60),
    window.setTimeout(() => checkUrlChange('spa'), 280),
  ];
}

function handleClick(event: MouseEvent): void {
  if (!isActive || !event.isTrusted) return;
  if (isRecorderOwnNode(event.target)) return;

  // Ensure any in-progress typed text is recorded before the click
  if (pendingInput && pendingInput.element !== event.target) {
    flushPendingInput();
  }

  const target = resolveClickableTarget(event.target);
  if (!target) return;

  const tag = target.tagName.toLowerCase();
  // Native <option> clicks are captured cleanly via change event on <select>
  if (tag === 'option') return;

  const selector = generateCssSelector(target);
  const text = extractElementText(target);
  const anchorEl =
    target instanceof HTMLAnchorElement ? target : target.closest('a[href]');
  const href = anchorEl?.getAttribute('href')?.trim() || undefined;

  emitAction({
    type: 'click',
    timestamp: Date.now(),
    url: window.location.href,
    pageTitle: document.title || undefined,
    selector,
    tagName: tag,
    text,
    x: Math.round(event.clientX),
    y: Math.round(event.clientY),
    pageX: Math.round(event.pageX),
    pageY: Math.round(event.pageY),
    button: event.button,
    href,
  });

  scheduleClickNavChecks();
}

function handleInput(event: Event): void {
  if (!isActive || !event.isTrusted) return;
  const target = event.target;
  if (!(target instanceof Element) || isRecorderOwnNode(target)) return;

  let rawValue = '';
  let inputType = 'text';

  if (target instanceof HTMLInputElement) {
    inputType = (target.type || 'text').toLowerCase();
    if (NON_TEXT_INPUT_TYPES.has(inputType)) return;
    rawValue = target.value;
  } else if (target instanceof HTMLTextAreaElement) {
    inputType = 'textarea';
    rawValue = target.value;
  } else if ((target as HTMLElement).isContentEditable) {
    inputType = 'contenteditable';
    rawValue = (target as HTMLElement).innerText ?? target.textContent ?? '';
  } else {
    return;
  }

  // Switching to a new field? Flush previous field first
  if (pendingInput && pendingInput.element !== target) {
    flushPendingInput();
  }

  const sensitive = isSensitiveField(target);
  const formatted = formatCapturedValue(rawValue, sensitive);

  if (pendingInput && pendingInput.element === target) {
    if (pendingInput.timerId !== null) {
      window.clearTimeout(pendingInput.timerId);
    }
    pendingInput.value = formatted.value;
    pendingInput.masked = formatted.masked;
    pendingInput.valueLength = formatted.valueLength;
    pendingInput.timestamp = Date.now();
    pendingInput.url = window.location.href;
    pendingInput.pageTitle = document.title || '';
    pendingInput.timerId = window.setTimeout(
      flushPendingInput,
      INPUT_DEBOUNCE_MS,
    );
    return;
  }

  const selector = generateCssSelector(target);
  const fieldLabel = extractFieldLabel(target);

  pendingInput = {
    element: target,
    selector,
    tagName: target.tagName.toLowerCase(),
    inputType,
    fieldLabel,
    value: formatted.value,
    isPassword: sensitive,
    masked: formatted.masked,
    valueLength: formatted.valueLength,
    timestamp: Date.now(),
    url: window.location.href,
    pageTitle: document.title || '',
    timerId: window.setTimeout(flushPendingInput, INPUT_DEBOUNCE_MS),
  };
}

function handleChange(event: Event): void {
  if (!isActive || !event.isTrusted) return;
  const target = event.target;
  if (!(target instanceof Element) || isRecorderOwnNode(target)) return;

  // Flush pending debounced input on the same element first
  if (pendingInput && pendingInput.element === target) {
    flushPendingInput();
  }

  const tag = target.tagName.toLowerCase();
  const selector = generateCssSelector(target);
  const fieldLabel = extractFieldLabel(target);

  if (target instanceof HTMLSelectElement) {
    const selectedOption = target.selectedOptions?.[0];
    const selectedLabel = selectedOption?.textContent?.trim() || undefined;
    emitAction({
      type: 'change',
      timestamp: Date.now(),
      url: window.location.href,
      pageTitle: document.title || undefined,
      selector,
      tagName: tag,
      inputType: target.multiple ? 'select-multiple' : 'select-one',
      fieldLabel,
      value: target.value,
      selectedLabel,
      isPassword: false,
      masked: false,
      valueLength: target.value.length,
    });
    return;
  }

  if (target instanceof HTMLInputElement) {
    const inputType = (target.type || 'text').toLowerCase();
    if (inputType === 'checkbox' || inputType === 'radio') {
      emitAction({
        type: 'change',
        timestamp: Date.now(),
        url: window.location.href,
        pageTitle: document.title || undefined,
        selector,
        tagName: tag,
        inputType,
        fieldLabel,
        value: target.value,
        checked: target.checked,
        isPassword: false,
        masked: false,
        valueLength: target.value.length,
      });
      return;
    }

    if (inputType === 'file') {
      const names = target.files
        ? Array.from(target.files)
            .map((f) => f.name)
            .join(', ')
        : '';
      emitAction({
        type: 'change',
        timestamp: Date.now(),
        url: window.location.href,
        pageTitle: document.title || undefined,
        selector,
        tagName: tag,
        inputType: 'file',
        fieldLabel,
        value: names,
        isPassword: false,
        masked: false,
        valueLength: names.length,
      });
      return;
    }

    // Avoid duplicate change right after flushed input with identical value
    const sensitive = isSensitiveField(target);
    const formatted = formatCapturedValue(target.value, sensitive);
    if (
      lastFlushedInput &&
      lastFlushedInput.element === target &&
      lastFlushedInput.valueLength === formatted.valueLength &&
      lastFlushedInput.value === formatted.value &&
      Date.now() - lastFlushedInput.timestamp < 1500
    ) {
      return;
    }

    emitAction({
      type: 'change',
      timestamp: Date.now(),
      url: window.location.href,
      pageTitle: document.title || undefined,
      selector,
      tagName: tag,
      inputType,
      fieldLabel,
      value: formatted.value,
      isPassword: sensitive,
      masked: formatted.masked,
      valueLength: formatted.valueLength,
    });
    return;
  }

  if (target instanceof HTMLTextAreaElement) {
    const sensitive = isSensitiveField(target);
    const formatted = formatCapturedValue(target.value, sensitive);
    if (
      lastFlushedInput &&
      lastFlushedInput.element === target &&
      lastFlushedInput.valueLength === formatted.valueLength &&
      lastFlushedInput.value === formatted.value &&
      Date.now() - lastFlushedInput.timestamp < 1500
    ) {
      return;
    }

    emitAction({
      type: 'change',
      timestamp: Date.now(),
      url: window.location.href,
      pageTitle: document.title || undefined,
      selector,
      tagName: tag,
      inputType: 'textarea',
      fieldLabel,
      value: formatted.value,
      isPassword: sensitive,
      masked: formatted.masked,
      valueLength: formatted.valueLength,
    });
  }
}

function handleFocusOut(event: FocusEvent): void {
  if (!isActive) return;
  if (pendingInput && pendingInput.element === event.target) {
    flushPendingInput();
  }
}

function handleKeyDown(event: KeyboardEvent): void {
  if (!isActive || !event.isTrusted) return;
  if (
    pendingInput &&
    (event.key === 'Enter' || event.key === 'Tab')
  ) {
    flushPendingInput();
    if (event.key === 'Enter') {
      scheduleClickNavChecks();
    }
  }
}

function handleScroll(event: Event): void {
  if (!isActive || !recordScroll) return;
  if (document.documentElement?.hasAttribute('data-devlens-capturing')) return;

  const rawTarget = event.target;
  const isDocScroll =
    rawTarget === document ||
    rawTarget === document.documentElement ||
    rawTarget === document.body ||
    rawTarget === window;

  let scrollTarget: Element | 'window';
  let currentX: number;
  let currentY: number;

  if (isDocScroll) {
    scrollTarget = 'window';
    currentX = window.scrollX || document.documentElement.scrollLeft || 0;
    currentY = window.scrollY || document.documentElement.scrollTop || 0;
  } else if (rawTarget instanceof Element && !isRecorderOwnNode(rawTarget)) {
    scrollTarget = rawTarget;
    currentX = rawTarget.scrollLeft;
    currentY = rawTarget.scrollTop;
  } else {
    return;
  }

  // Different scroll container? Flush previous container first
  if (pendingScroll && pendingScroll.target !== scrollTarget) {
    flushPendingScroll();
  }

  if (pendingScroll && pendingScroll.target === scrollTarget) {
    if (pendingScroll.timerId !== null) {
      window.clearTimeout(pendingScroll.timerId);
    }
    pendingScroll.latestX = currentX;
    pendingScroll.latestY = currentY;
    pendingScroll.timestamp = Date.now();
    pendingScroll.timerId = window.setTimeout(
      flushPendingScroll,
      SCROLL_DEBOUNCE_MS,
    );
    return;
  }

  const prevPos =
    scrollTarget === 'window'
      ? lastCommittedWindowScroll
      : lastCommittedElementScroll.get(scrollTarget) ?? { x: 0, y: 0 };

  pendingScroll = {
    target: scrollTarget,
    isWindow: isDocScroll,
    selector:
      scrollTarget === 'window'
        ? undefined
        : generateCssSelector(scrollTarget),
    startX: prevPos.x,
    startY: prevPos.y,
    latestX: currentX,
    latestY: currentY,
    timestamp: Date.now(),
    timerId: window.setTimeout(flushPendingScroll, SCROLL_DEBOUNCE_MS),
  };
}

function handlePopState(): void {
  checkUrlChange('popstate');
}

function handleHashChange(): void {
  checkUrlChange('hash');
}

function handlePageHide(): void {
  if (!isActive) return;
  flushPendingInput();
  flushPendingScroll();
}

export function purgeOrphanedRecordingBadges(): void {
  try {
    document
      .querySelectorAll(`[${RECORDER_HOST_ATTR}]`)
      .forEach((el) => el.remove());
  } catch {
    // ignore
  }
}

function mountRecordingBadge(): void {
  if (!document.documentElement) return;
  if (badgeHostEl && badgeHostEl.isConnected) return;
  // Remove any stale/duplicate badges before mounting a fresh one
  purgeOrphanedRecordingBadges();
  badgeHostEl = null;
  try {
    const host = document.createElement('div');
    host.setAttribute(RECORDER_HOST_ATTR, 'true');
    host.style.cssText =
      'position:fixed;top:10px;right:10px;z-index:2147483647;pointer-events:none;';

    const shadow = host.attachShadow({ mode: 'closed' });
    const cssText = `
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 9px;
        border-radius: 999px;
        background: rgba(11, 17, 32, 0.88);
        border: 1px solid rgba(239, 68, 68, 0.55);
        color: #f8fafc;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.02em;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
        backdrop-filter: blur(6px);
      }
      .dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #ef4444;
        box-shadow: 0 0 8px rgba(239, 68, 68, 0.9);
        animation: pulse 1.3s ease-in-out infinite;
      }
      @keyframes pulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.45; transform: scale(0.88); }
      }
    `;

    // Prefer Constructable Stylesheets to avoid triggering strict page style-src CSP rules
    if (
      typeof CSSStyleSheet !== 'undefined' &&
      'adoptedStyleSheets' in shadow
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(cssText);
      shadow.adoptedStyleSheets = [sheet];
    } else {
      const style = document.createElement('style');
      style.textContent = cssText;
      shadow.append(style);
    }

    const pill = document.createElement('div');
    pill.className = 'pill';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const label = document.createElement('span');
    label.textContent = 'DevLens REC';
    pill.append(dot, label);

    shadow.append(pill);
    document.documentElement.appendChild(host);
    badgeHostEl = host;
  } catch {
    // Non-fatal if host page restricts Shadow DOM / DOM insertion
  }
}

function unmountRecordingBadge(): void {
  if (badgeHostEl) {
    try {
      badgeHostEl.remove();
    } catch {
      // ignore
    }
    badgeHostEl = null;
  }
  // Always sweep any orphaned badges left in the DOM (e.g. from an extension reload)
  purgeOrphanedRecordingBadges();
}

function attachListeners(): void {
  document.addEventListener('click', handleClick, true);
  document.addEventListener('input', handleInput, true);
  document.addEventListener('change', handleChange, true);
  document.addEventListener('focusout', handleFocusOut, true);
  document.addEventListener('keydown', handleKeyDown, true);
  document.addEventListener('scroll', handleScroll, true);
  window.addEventListener('popstate', handlePopState, true);
  window.addEventListener('hashchange', handleHashChange, true);
  window.addEventListener('pagehide', handlePageHide, true);

  if (urlPollTimerId === null) {
    urlPollTimerId = window.setInterval(() => {
      if (!isExtensionContextAlive()) {
        forceCleanupOnContextInvalidated();
        return;
      }
      checkUrlChange('spa');
    }, URL_POLL_INTERVAL_MS);
  }
}

function detachListeners(): void {
  document.removeEventListener('click', handleClick, true);
  document.removeEventListener('input', handleInput, true);
  document.removeEventListener('change', handleChange, true);
  document.removeEventListener('focusout', handleFocusOut, true);
  document.removeEventListener('keydown', handleKeyDown, true);
  document.removeEventListener('scroll', handleScroll, true);
  window.removeEventListener('popstate', handlePopState, true);
  window.removeEventListener('hashchange', handleHashChange, true);
  window.removeEventListener('pagehide', handlePageHide, true);

  if (urlPollTimerId !== null) {
    window.clearInterval(urlPollTimerId);
    urlPollTimerId = null;
  }
  for (const id of clickNavCheckTimers) {
    window.clearTimeout(id);
  }
  clickNavCheckTimers = [];
}

/**
 * Starts, stops, or updates options for DOM user action recording in this page.
 */
export function setRecorderState(
  payload: ContentRecorderTogglePayload,
): ContentRecorderToggleResult {
  maskPasswords = payload.maskPasswords;
  recordScroll = payload.recordScroll;

  if (!recordScroll) {
    clearPendingScroll();
  }

  if (payload.active && !isActive) {
    isActive = true;
    lastKnownUrl = window.location.href;
    lastFlushedInput = null;
    lastCommittedWindowScroll = {
      x: window.scrollX || document.documentElement.scrollLeft || 0,
      y: window.scrollY || document.documentElement.scrollTop || 0,
    };
    lastCommittedElementScroll = new WeakMap<Element, { x: number; y: number }>();
    attachListeners();
    mountRecordingBadge();
  } else if (!payload.active) {
    // Always flush, detach listeners & remove any badge even if isActive was already false
    if (isActive) {
      flushPendingInput();
      clearPendingScroll();
      isActive = false;
    }
    detachListeners();
    unmountRecordingBadge();
  }

  return {
    active: isActive,
    url: window.location.href,
    title: document.title,
  };
}
