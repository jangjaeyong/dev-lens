import type {
  ContentReplayStepPayload,
  ContentReplayStepResult,
} from '@shared/types/recorder';

import { ASSERTION_TIMEOUT_MS, type RecorderAssertion } from '@shared/types/recorder';

const REPLAY_HOST_ATTR = 'data-devlens-replay-host';
const ELEMENT_WAIT_TIMEOUT_MS = 5000;
const ELEMENT_POLL_INTERVAL_MS = 100;

interface ReplayOverlayElements {
  host: HTMLElement;
  badgeText: HTMLSpanElement;
  highlightBox: HTMLDivElement;
  rippleDot: HTMLDivElement;
}

let overlay: ReplayOverlayElements | null = null;
let highlightClearTimer: number | null = null;
let latestReplayId = 0;
let replayController: AbortController | null = null;
const REPLAY_STOPPED = '재생이 중지되었습니다.';

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = window.setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
  signal.throwIfAborted();
}

function ensureOverlay(): ReplayOverlayElements | null {
  if (overlay && overlay.host.isConnected) {
    return overlay;
  }
  if (!document.documentElement) return null;

  try {
    const host = document.createElement('div');
    host.setAttribute(REPLAY_HOST_ATTR, 'true');
    host.style.cssText =
      'position:fixed;inset:0;z-index:2147483646;pointer-events:none;';

    const shadow = host.attachShadow({ mode: 'closed' });
    const cssText = `
      .badge {
        position: fixed;
        top: 10px;
        right: 10px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        background: rgba(11, 17, 32, 0.9);
        border: 1px solid rgba(56, 189, 248, 0.65);
        color: #e0f2fe;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.02em;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
        backdrop-filter: blur(6px);
      }
      .dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #38bdf8;
        box-shadow: 0 0 8px rgba(56, 189, 248, 0.9);
        animation: pulse 1.1s ease-in-out infinite;
      }
      .highlight {
        position: fixed;
        border: 2px solid #38bdf8;
        background: rgba(56, 189, 248, 0.16);
        border-radius: 5px;
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.25);
        transition: all 0.12s ease-out;
        opacity: 0;
      }
      .highlight.visible {
        opacity: 1;
      }
      .ripple {
        position: fixed;
        width: 24px;
        height: 24px;
        margin-left: -12px;
        margin-top: -12px;
        border-radius: 50%;
        border: 2px solid #38bdf8;
        background: rgba(56, 189, 248, 0.35);
        opacity: 0;
        transform: scale(0.3);
      }
      .ripple.animate {
        animation: click-ripple 0.42s ease-out forwards;
      }
      @keyframes pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.4; }
      }
      @keyframes click-ripple {
        0% { opacity: 0.95; transform: scale(0.35); }
        100% { opacity: 0; transform: scale(2.1); }
      }
    `;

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

    const badge = document.createElement('div');
    badge.className = 'badge';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const badgeText = document.createElement('span');
    badgeText.textContent = 'DevLens Replay';
    badge.append(dot, badgeText);

    const highlightBox = document.createElement('div');
    highlightBox.className = 'highlight';

    const rippleDot = document.createElement('div');
    rippleDot.className = 'ripple';

    shadow.append(highlightBox, rippleDot, badge);
    document.documentElement.appendChild(host);
    document.documentElement.setAttribute('data-devlens-replaying', '1');

    overlay = { host, badgeText, highlightBox, rippleDot };
    return overlay;
  } catch {
    return null;
  }
}

function updateBadge(stepNumber: number, totalSteps: number, label: string): void {
  const ui = ensureOverlay();
  if (!ui) return;
  ui.badgeText.textContent = `DevLens Replay ${stepNumber}/${totalSteps} · ${label}`;
}

function highlightElement(el: Element, durationMs = 450): void {
  const ui = ensureOverlay();
  if (!ui) return;

  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return;

  if (highlightClearTimer !== null) {
    window.clearTimeout(highlightClearTimer);
    highlightClearTimer = null;
  }

  ui.highlightBox.style.left = `${Math.max(0, rect.left - 3)}px`;
  ui.highlightBox.style.top = `${Math.max(0, rect.top - 3)}px`;
  ui.highlightBox.style.width = `${rect.width + 6}px`;
  ui.highlightBox.style.height = `${rect.height + 6}px`;
  ui.highlightBox.classList.add('visible');

  highlightClearTimer = window.setTimeout(() => {
    ui.highlightBox.classList.remove('visible');
    highlightClearTimer = null;
  }, durationMs);
}

function triggerClickRipple(clientX: number, clientY: number): void {
  const ui = ensureOverlay();
  if (!ui) return;

  ui.rippleDot.classList.remove('animate');
  ui.rippleDot.style.left = `${clientX}px`;
  ui.rippleDot.style.top = `${clientY}px`;
  // Force reflow to restart animation cleanly
  void ui.rippleDot.offsetWidth;
  ui.rippleDot.classList.add('animate');
}

export function cleanupReplayOverlay(replayId: number): { cleaned: true } {
  if (replayId < latestReplayId) return { cleaned: true };
  latestReplayId = replayId;
  replayController?.abort();
  replayController = null;
  if (highlightClearTimer !== null) {
    window.clearTimeout(highlightClearTimer);
    highlightClearTimer = null;
  }
  if (overlay) {
    try {
      overlay.host.remove();
    } catch {
      // Ignore removal errors
    }
    overlay = null;
  }
  document.documentElement?.removeAttribute('data-devlens-replaying');
  return { cleaned: true };
}

async function waitForSelectorElement(
  selector: string,
  signal: AbortSignal,
  timeoutMs = ELEMENT_WAIT_TIMEOUT_MS,
): Promise<{ ok: true; element: Element } | { ok: false; error: string }> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    try {
      const found = document.querySelector(selector);
      if (found && found.isConnected) {
        return { ok: true, element: found };
      }
    } catch {
      return {
        ok: false,
        error: `유효하지 않은 CSS Selector입니다: ${selector}`,
      };
    }
    await sleep(ELEMENT_POLL_INTERVAL_MS, signal);
  }

  return {
    ok: false,
    error: `요소를 찾지 못했습니다 (${Math.round(timeoutMs / 1000)}초 초과): ${selector}`,
  };
}

async function waitForAssertion(assertion: RecorderAssertion, signal: AbortSignal): Promise<ContentReplayStepResult> {
  const deadline = Date.now() + ASSERTION_TIMEOUT_MS;
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
  while (Date.now() <= deadline) {
    signal.throwIfAborted();
    let element: Element | null;
    try { element = document.querySelector(assertion.selector); }
    catch { return { status: 'error', message: `유효하지 않은 CSS 선택자 · ${assertion.selector}` }; }
    if (element) {
      const rect = element.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === 'visible';
      if (visible && (assertion.condition === 'visible' ||
          normalize(element instanceof HTMLElement ? element.innerText : element.textContent ?? '').includes(normalize(assertion.expectedText)))) {
        return { status: 'success' };
      }
    }
    await sleep(ELEMENT_POLL_INTERVAL_MS, signal);
  }
  const expected = assertion.condition === 'visible' ? '요소 표시' : `문구 “${assertion.expectedText}” 표시`;
  return { status: 'error', message: `${ASSERTION_TIMEOUT_MS / 1000}초 동안 확인되지 않았습니다 · ${assertion.selector} · ${expected}` };
}

function setNativeControlValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;

  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

function dispatchValueEvents(el: Element, value: string): void {
  try {
    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        data: value,
        inputType: 'insertText',
      }),
    );
  } catch {
    el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
  }
  el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
}

async function scrollElementIntoCenter(el: Element, signal: AbortSignal): Promise<void> {
  try {
    el.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
      inline: 'center',
    });
  } catch {
    return;
  }
  await sleep(160, signal);
}

/**
 * Executes a single recorded DOM action on the current page with visual highlight feedback.
 */
export async function replayActionStep(
  payload: ContentReplayStepPayload,
): Promise<ContentReplayStepResult> {
  if (payload.replayId > latestReplayId) {
    cleanupReplayOverlay(payload.replayId);
    replayController = new AbortController();
  }
  if (payload.replayId !== latestReplayId || !replayController) {
    return { status: 'error', message: REPLAY_STOPPED };
  }
  const { signal } = replayController;
  try {
    return await executeReplayAction(payload, signal);
  } catch (err) {
    if (signal.aborted) return { status: 'error', message: REPLAY_STOPPED };
    throw err;
  }
}

async function executeReplayAction(
  payload: ContentReplayStepPayload,
  signal: AbortSignal,
): Promise<ContentReplayStepResult> {
  const { action, stepNumber, totalSteps, speed } = payload;
  const visualPause = Math.max(80, Math.round(180 / speed));

  if (action.type === 'assertion') {
    updateBadge(stepNumber, totalSteps, 'ASSERT');
    return waitForAssertion(action, signal);
  }

  if (action.type === 'scroll') {
    updateBadge(stepNumber, totalSteps, 'SCROLL');
    if (action.isWindow || !action.selector) {
      window.scrollTo({
        left: action.scrollX,
        top: action.scrollY,
        behavior: 'smooth',
      });
      await sleep(visualPause, signal);
      return { status: 'success' };
    }

    const found = await waitForSelectorElement(action.selector, signal);
    signal.throwIfAborted();
    if (!found.ok) {
      return { status: 'error', message: found.error };
    }
    highlightElement(found.element, Math.max(260, visualPause * 2));
    found.element.scrollTo({
      left: action.scrollX,
      top: action.scrollY,
      behavior: 'smooth',
    });
    await sleep(visualPause, signal);
    return { status: 'success' };
  }

  if (action.type === 'navigation') {
    updateBadge(stepNumber, totalSteps, 'NAV');
    return { status: 'success' };
  }

  // Click / Input / Change require a target DOM element
  updateBadge(stepNumber, totalSteps, action.type.toUpperCase());
  const lookup = await waitForSelectorElement(action.selector, signal);
  signal.throwIfAborted();
  if (!lookup.ok) {
    return { status: 'error', message: lookup.error };
  }

  const el = lookup.element;
  await scrollElementIntoCenter(el, signal);
  signal.throwIfAborted();
  highlightElement(el, Math.max(320, Math.round(480 / speed)));
  await sleep(Math.max(60, Math.round(120 / speed)), signal);
  signal.throwIfAborted();

  if (action.type === 'click') {
    const rect = el.getBoundingClientRect();
    const clickX =
      rect.width > 0 ? Math.round(rect.left + rect.width / 2) : action.x;
    const clickY =
      rect.height > 0 ? Math.round(rect.top + rect.height / 2) : action.y;

    triggerClickRipple(clickX, clickY);

    if (el instanceof HTMLElement) {
      try {
        el.focus({ preventScroll: true });
      } catch {
        // Ignore unfocusable elements
      }
    }

    const commonMouseInit: MouseEventInit = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: clickX,
      clientY: clickY,
      button: action.button,
      buttons: action.button === 2 ? 2 : action.button === 1 ? 4 : 1,
    };

    try {
      el.dispatchEvent(new PointerEvent('pointerdown', commonMouseInit));
    } catch {
      // Fallback if PointerEvent constructor fails
    }
    el.dispatchEvent(new MouseEvent('mousedown', commonMouseInit));
    try {
      el.dispatchEvent(new PointerEvent('pointerup', commonMouseInit));
    } catch {
      // ignore
    }
    el.dispatchEvent(new MouseEvent('mouseup', commonMouseInit));

    if (action.button === 2) {
      el.dispatchEvent(new MouseEvent('contextmenu', commonMouseInit));
    } else if (action.button === 1) {
      el.dispatchEvent(new MouseEvent('auxclick', commonMouseInit));
    } else if (el instanceof HTMLElement) {
      el.click();
    } else {
      el.dispatchEvent(new MouseEvent('click', commonMouseInit));
    }

    return { status: 'success' };
  }

  if (action.type === 'input') {
    if (action.isPassword && action.masked) {
      return {
        status: 'warning',
        message:
          '비밀번호가 마스킹 상태로 녹화되어 입력을 건너뛰었습니다. (원본 재생 시 마스킹 해제 후 녹화)',
      };
    }

    if (el instanceof HTMLElement) {
      try {
        el.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }

    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement
    ) {
      setNativeControlValue(el, action.value);
      dispatchValueEvents(el, action.value);
      return { status: 'success' };
    }

    if (el instanceof HTMLElement && el.isContentEditable) {
      el.textContent = action.value;
      dispatchValueEvents(el, action.value);
      return { status: 'success' };
    }

    return {
      status: 'error',
      message: `입력할 수 없는 요소입니다: <${el.tagName.toLowerCase()}>`,
    };
  }

  // action.type === 'change'
  if (action.isPassword && action.masked) {
    return {
      status: 'warning',
      message: '비밀번호가 마스킹 상태로 녹화되어 입력을 건너뛰었습니다.',
    };
  }

  if (el instanceof HTMLInputElement) {
    const inputType = (el.type || 'text').toLowerCase();
    if (inputType === 'file') {
      return {
        status: 'warning',
        message: '브라우저 보안 정책상 파일 업로드는 자동 재생에서 건너뜁니다.',
      };
    }

    if (inputType === 'checkbox' || inputType === 'radio') {
      const desired = Boolean(action.checked ?? true);
      if (el.checked !== desired) {
        el.click();
        if (el.checked !== desired) {
          el.checked = desired;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      return { status: 'success' };
    }

    el.focus({ preventScroll: true });
    setNativeControlValue(el, action.value);
    dispatchValueEvents(el, action.value);
    return { status: 'success' };
  }

  if (el instanceof HTMLSelectElement) {
    el.focus({ preventScroll: true });
    setNativeControlValue(el, action.value);
    dispatchValueEvents(el, action.value);
    return { status: 'success' };
  }

  if (el instanceof HTMLTextAreaElement) {
    el.focus({ preventScroll: true });
    setNativeControlValue(el, action.value);
    dispatchValueEvents(el, action.value);
    return { status: 'success' };
  }

  return {
    status: 'error',
    message: `변경 이벤트를 적용할 수 없는 요소입니다: <${el.tagName.toLowerCase()}>`,
  };
}
