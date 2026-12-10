import type {
  AssertionRecordedAction,
  ChangeRecordedAction,
  ExportFramework,
  InputRecordedAction,
  NavigationActionKind,
  RecordedAction,
  RecorderFilterType,
} from '../types/recorder';

export interface ExportGeneratorOptions {
  maskPasswords: boolean;
}

import { ASSERTION_TIMEOUT_MS } from '../types/recorder';

const MASK_CHAR = '•';
const CODE_PASSWORD_FALLBACK = '********';

export function formatElapsedTime(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safeMs % 1000) / 100);
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return `${mm}:${ss}.${tenths}`;
}

export function formatClockTimer(ms: number): string {
  const safeMs = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function getNavigationKindLabel(kind: NavigationActionKind, language: 'ko' | 'en' = 'ko'): string {
  switch (kind) {
    case 'initial':
      return language === 'ko' ? '초기 페이지' : 'Initial page';
    case 'spa':
      return language === 'ko' ? 'SPA 이동' : 'SPA navigation';
    case 'page-load':
      return language === 'ko' ? '페이지 이동' : 'Page navigation';
    case 'hash':
      return language === 'ko' ? 'Hash 변경' : 'Hash change';
    case 'popstate':
      return language === 'ko' ? '히스토리 이동' : 'History navigation';
  }
}

export function getMaskedValueInfo(
  action: InputRecordedAction | ChangeRecordedAction,
  maskPasswords: boolean,
): { displayValue: string; exportValue: string; isMasked: boolean } {
  const shouldMask = action.isPassword && (action.masked || maskPasswords);
  if (shouldMask) {
    const bulletLen =
      action.valueLength > 0
        ? Math.min(Math.max(action.valueLength, 6), 12)
        : 0;
    return {
      displayValue: bulletLen > 0 ? MASK_CHAR.repeat(bulletLen) : '(empty)',
      exportValue: bulletLen > 0 ? CODE_PASSWORD_FALLBACK : '',
      isMasked: true,
    };
  }
  return {
    displayValue: action.value,
    exportValue: action.value,
    isMasked: false,
  };
}

export function matchesRecorderFilter(
  action: RecordedAction,
  searchQuery: string,
  filterType: RecorderFilterType,
  maskPasswords: boolean,
): boolean {
  if (filterType !== 'all') {
    if (filterType === 'input') {
      if (action.type !== 'input' && action.type !== 'change') return false;
    } else if (action.type !== filterType) {
      return false;
    }
  }

  const trimmed = searchQuery.trim().toLowerCase();
  if (!trimmed) return true;

  const haystack: string[] = [
    action.type,
    action.url,
    action.pageTitle ?? '',
  ];

  switch (action.type) {
    case 'assertion':
      haystack.push(
        '검증', action.selector, action.condition,
        action.condition === 'text' ? action.expectedText : '요소 표시',
      );
      break;
    case 'click':
      haystack.push(
        action.selector,
        action.tagName,
        action.text ?? '',
        action.href ?? '',
        `${action.x},${action.y}`,
      );
      break;
    case 'input':
    case 'change': {
      const { displayValue, isMasked } = getMaskedValueInfo(
        action,
        maskPasswords,
      );
      haystack.push(
        action.selector,
        action.tagName,
        action.inputType,
        action.fieldLabel ?? '',
        isMasked ? 'password masked' : displayValue,
      );
      if (action.type === 'change' && action.selectedLabel) {
        haystack.push(action.selectedLabel);
      }
      break;
    }
    case 'navigation':
      haystack.push(action.fromUrl ?? '', action.navigationKind);
      break;
    case 'scroll':
      haystack.push(
        action.selector ?? 'window',
        `${action.scrollX},${action.scrollY}`,
      );
      break;
  }

  return haystack.some((item) => item.toLowerCase().includes(trimmed));
}

function escapeSingleQuoted(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function escapeComment(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 72);
}

// Evaluate both visibility and rendered text in one poll, just as replay does.
function assertionCode(action: AssertionRecordedAction, framework: ExportFramework): string[] {
  const expected = action.condition === 'text' ? action.expectedText : null;
  const args = JSON.stringify([action.selector, expected]);
  const playwright = framework === 'playwright';
  const indent = playwright ? '  ' : '    ';
  const lines = [
    playwright
      ? 'await expect.poll(() => page.evaluate(([selector, expected]) => {'
      : 'await page.waitForFunction(([selector, expected]) => {',
    '  const el = document.querySelector(selector);',
    '  if (!el) return false;',
    '  const rect = el.getBoundingClientRect();',
    "  if (!rect.width || !rect.height || getComputedStyle(el).visibility !== 'visible') return false;",
    "  const normalize = text => text.replace(/\\s+/g, ' ').trim();",
    "  const text = el instanceof HTMLElement ? el.innerText : el.textContent ?? '';",
    '  return expected === null || normalize(text).includes(normalize(expected));',
    playwright
      ? `}, ${args}), { timeout: ${ASSERTION_TIMEOUT_MS} }).toBe(true);`
      : `}, { timeout: ${ASSERTION_TIMEOUT_MS} }, ${args});`,
  ];
  return lines.map(line => indent + line);
}

function extractHostLabel(actions: RecordedAction[]): string {
  const firstUrl = actions[0]?.url;
  if (!firstUrl) return 'session';
  try {
    return new URL(firstUrl).hostname.replace(/^www\./i, '') || 'session';
  } catch {
    return 'session';
  }
}

export function isLikelyTriggeredNavigation(
  actions: RecordedAction[],
  index: number,
): boolean {
  const current = actions[index];
  if (!current || current.type !== 'navigation') return false;
  if (current.navigationKind === 'initial') return false;
  if (index === 0) return false;

  // An inserted assertion observes the result of the preceding user action.
  let previousIndex = index - 1;
  while (previousIndex >= 0 && actions[previousIndex].type === 'assertion') previousIndex--;
  const prev = actions[previousIndex];
  if (!prev) return false;
  const delta = current.timestamp - prev.timestamp;
  return (
    (prev.type === 'click' ||
      prev.type === 'input' ||
      prev.type === 'change') &&
    delta >= 0 &&
    delta <= 5000
  );
}

/**
 * Serializes the recorded action sequence into a structured, portable JSON document.
 */
export function exportActionsAsJson(
  actions: RecordedAction[],
  options: ExportGeneratorOptions,
): string {
  const first = actions[0];
  const last = actions[actions.length - 1];
  const durationMs =
    first && last ? Math.max(0, last.elapsedMs - first.elapsedMs) : 0;

  const normalizedActions = actions.map((action, index) => {
    const base = {
      step: index + 1,
      type: action.type,
      timestamp: action.timestamp,
      isoTime: new Date(action.timestamp).toISOString(),
      elapsedMs: action.elapsedMs,
      url: action.url,
      ...(action.pageTitle ? { pageTitle: action.pageTitle } : {}),
    };

    switch (action.type) {
      case 'assertion':
        return {
          ...base, selector: action.selector, condition: action.condition,
          ...(action.condition === 'text' ? { expectedText: action.expectedText } : {}),
        };
      case 'click':
        return {
          ...base,
          selector: action.selector,
          tagName: action.tagName,
          ...(action.text ? { text: action.text } : {}),
          coordinates: {
            clientX: action.x,
            clientY: action.y,
            pageX: action.pageX,
            pageY: action.pageY,
          },
          button: action.button,
          ...(action.href ? { href: action.href } : {}),
        };

      case 'input': {
        const { exportValue, isMasked } = getMaskedValueInfo(
          action,
          options.maskPasswords,
        );
        return {
          ...base,
          selector: action.selector,
          tagName: action.tagName,
          inputType: action.inputType,
          ...(action.fieldLabel ? { fieldLabel: action.fieldLabel } : {}),
          value: exportValue,
          isPassword: action.isPassword,
          masked: isMasked,
        };
      }

      case 'change': {
        const { exportValue, isMasked } = getMaskedValueInfo(
          action,
          options.maskPasswords,
        );
        return {
          ...base,
          selector: action.selector,
          tagName: action.tagName,
          inputType: action.inputType,
          ...(action.fieldLabel ? { fieldLabel: action.fieldLabel } : {}),
          value: exportValue,
          ...(typeof action.checked === 'boolean'
            ? { checked: action.checked }
            : {}),
          ...(action.selectedLabel
            ? { selectedLabel: action.selectedLabel }
            : {}),
          isPassword: action.isPassword,
          masked: isMasked,
        };
      }

      case 'navigation':
        return {
          ...base,
          navigationKind: action.navigationKind,
          ...(action.fromUrl ? { fromUrl: action.fromUrl } : {}),
        };

      case 'scroll':
        return {
          ...base,
          target: action.isWindow ? 'window' : action.selector ?? 'element',
          scrollX: action.scrollX,
          scrollY: action.scrollY,
          deltaX: action.deltaX,
          deltaY: action.deltaY,
        };
    }
  });

  const payload = {
    schema: 'devlens-action-recording/v1',
    exportedAt: new Date().toISOString(),
    metadata: {
      startUrl: first?.url ?? '',
      actionCount: actions.length,
      durationMs,
      maskPasswords: options.maskPasswords,
    },
    actions: normalizedActions,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Generates reproducible Playwright (@playwright/test) test code (.spec.js).
 */
export function generatePlaywrightCode(
  actions: RecordedAction[],
  options: ExportGeneratorOptions,
): string {
  const host = extractHostLabel(actions);
  const lines: string[] = [
    "import { test, expect } from '@playwright/test';",
    '',
    `test('DevLens recorded flow - ${escapeSingleQuoted(host)}', async ({ page }) => {`,
  ];

  if (actions.length === 0) {
    lines.push('  // No actions recorded yet.');
    lines.push('});');
    return lines.join('\n');
  }

  // Ensure the test opens the initial URL even if the user deleted the initial navigation step
  if (actions[0].type !== 'navigation' && actions[0].url) {
    lines.push(
      `  await page.goto('${escapeSingleQuoted(actions[0].url)}', { waitUntil: 'domcontentloaded' });`,
    );
    lines.push('');
  }

  let hasMaskedPassword = false;

  actions.forEach((action, index) => {
    const stamp = formatElapsedTime(action.elapsedMs);

    switch (action.type) {
      case 'assertion':
        lines.push(...assertionCode(action, 'playwright'));
        break;
      case 'navigation': {
        const triggered = isLikelyTriggeredNavigation(actions, index);
        if (triggered) {
          lines.push(
            `  // [${stamp}] Navigation (${action.navigationKind}) -> ${escapeComment(action.url)}`,
          );
          lines.push(
            `  await expect(page).toHaveURL('${escapeSingleQuoted(action.url)}');`,
          );
        } else {
          lines.push(
            `  // [${stamp}] Navigate to ${escapeComment(action.url)}`,
          );
          lines.push(
            `  await page.goto('${escapeSingleQuoted(action.url)}', { waitUntil: 'domcontentloaded' });`,
          );
        }
        break;
      }

      case 'click': {
        const label = action.text
          ? `"${escapeComment(action.text)}" `
          : `<${action.tagName}> `;
        lines.push(
          `  // [${stamp}] Click ${label}(${action.x}, ${action.y})`,
        );
        const sel = escapeSingleQuoted(action.selector);
        if (action.button === 2) {
          lines.push(
            `  await page.locator('${sel}').click({ button: 'right' });`,
          );
        } else if (action.button === 1) {
          lines.push(
            `  await page.locator('${sel}').click({ button: 'middle' });`,
          );
        } else {
          lines.push(`  await page.locator('${sel}').click();`);
        }
        break;
      }

      case 'input': {
        const { exportValue, isMasked } = getMaskedValueInfo(
          action,
          options.maskPasswords,
        );
        const fieldDesc = action.fieldLabel
          ? escapeComment(action.fieldLabel)
          : action.inputType;
        const sel = escapeSingleQuoted(action.selector);
        if (isMasked) {
          hasMaskedPassword = true;
          lines.push(`  // [${stamp}] Input password (${fieldDesc}) [masked]`);
          lines.push(
            `  await page.locator('${sel}').fill(process.env.DEVLENS_PASSWORD ?? '${CODE_PASSWORD_FALLBACK}');`,
          );
        } else {
          lines.push(`  // [${stamp}] Input into ${fieldDesc}`);
          lines.push(
            `  await page.locator('${sel}').fill('${escapeSingleQuoted(exportValue)}');`,
          );
        }
        break;
      }

      case 'change': {
        const { exportValue, isMasked } = getMaskedValueInfo(
          action,
          options.maskPasswords,
        );
        const sel = escapeSingleQuoted(action.selector);
        const fieldDesc = action.fieldLabel
          ? escapeComment(action.fieldLabel)
          : action.inputType;

        if (action.inputType === 'checkbox') {
          lines.push(
            `  // [${stamp}] ${action.checked ? 'Check' : 'Uncheck'} ${fieldDesc}`,
          );
          lines.push(
            action.checked
              ? `  await page.locator('${sel}').check();`
              : `  await page.locator('${sel}').uncheck();`,
          );
        } else if (action.inputType === 'radio') {
          lines.push(`  // [${stamp}] Select radio ${fieldDesc}`);
          lines.push(`  await page.locator('${sel}').check();`);
        } else if (action.tagName === 'select') {
          const optNote = action.selectedLabel
            ? ` (${escapeComment(action.selectedLabel)})`
            : '';
          lines.push(`  // [${stamp}] Select option${optNote}`);
          lines.push(
            `  await page.locator('${sel}').selectOption('${escapeSingleQuoted(exportValue)}');`,
          );
        } else if (action.inputType === 'file') {
          lines.push(
            `  // [${stamp}] File input (${escapeComment(exportValue || 'file')}) - replace with local file path`,
          );
          lines.push(
            `  // await page.locator('${sel}').setInputFiles('./path/to/file');`,
          );
        } else if (isMasked) {
          hasMaskedPassword = true;
          lines.push(`  // [${stamp}] Change password (${fieldDesc}) [masked]`);
          lines.push(
            `  await page.locator('${sel}').fill(process.env.DEVLENS_PASSWORD ?? '${CODE_PASSWORD_FALLBACK}');`,
          );
        } else {
          lines.push(`  // [${stamp}] Change ${fieldDesc}`);
          lines.push(
            `  await page.locator('${sel}').fill('${escapeSingleQuoted(exportValue)}');`,
          );
        }
        break;
      }

      case 'scroll': {
        if (action.isWindow || !action.selector) {
          lines.push(
            `  // [${stamp}] Scroll window to (${action.scrollX}, ${action.scrollY})`,
          );
          lines.push(
            `  await page.evaluate(() => { window.scrollTo({ left: ${action.scrollX}, top: ${action.scrollY}, behavior: 'instant' }); });`,
          );
        } else {
          const sel = escapeSingleQuoted(action.selector);
          lines.push(
            `  // [${stamp}] Scroll ${escapeComment(action.selector)} to (${action.scrollX}, ${action.scrollY})`,
          );
          lines.push(
            `  await page.locator('${sel}').evaluate((el) => { el.scrollTo({ left: ${action.scrollX}, top: ${action.scrollY}, behavior: 'instant' }); });`,
          );
        }
        break;
      }
    }

    if (index < actions.length - 1) {
      lines.push('');
    }
  });

  lines.push('});');

  if (hasMaskedPassword) {
    lines.unshift(
      '// Note: Password values were masked. Set DEVLENS_PASSWORD env var before running.',
    );
  }

  return lines.join('\n');
}

/**
 * Generates reproducible Puppeteer test code (.spec.js).
 */
export function generatePuppeteerCode(
  actions: RecordedAction[],
  options: ExportGeneratorOptions,
): string {
  const host = extractHostLabel(actions);
  const lines: string[] = [
    "import puppeteer from 'puppeteer';",
    '',
    `// DevLens recorded flow - ${escapeComment(host)}`,
    '(async () => {',
    '  const browser = await puppeteer.launch({ headless: false });',
    '  const page = await browser.newPage();',
    '  await page.setViewport({ width: 1280, height: 800 });',
    '',
    '  try {',
  ];

  if (actions.length === 0) {
    lines.push('    // No actions recorded yet.');
  } else {
    if (actions[0].type !== 'navigation' && actions[0].url) {
      lines.push(
        `    await page.goto('${escapeSingleQuoted(actions[0].url)}', { waitUntil: 'domcontentloaded' });`,
      );
      lines.push('');
    }

    let hasMaskedPassword = false;

    actions.forEach((action, index) => {
      const stamp = formatElapsedTime(action.elapsedMs);

      switch (action.type) {
        case 'assertion':
          lines.push(...assertionCode(action, 'puppeteer'));
          break;
        case 'navigation': {
          const triggered = isLikelyTriggeredNavigation(actions, index);
          if (triggered) {
            lines.push(
              `    // [${stamp}] Wait for navigation (${action.navigationKind}) -> ${escapeComment(action.url)}`,
            );
            lines.push(
              `    await page.waitForFunction((targetUrl) => window.location.href === targetUrl, {}, '${escapeSingleQuoted(action.url)}');`,
            );
          } else {
            lines.push(
              `    // [${stamp}] Navigate to ${escapeComment(action.url)}`,
            );
            lines.push(
              `    await page.goto('${escapeSingleQuoted(action.url)}', { waitUntil: 'domcontentloaded' });`,
            );
          }
          break;
        }

        case 'click': {
          const label = action.text
            ? `"${escapeComment(action.text)}" `
            : `<${action.tagName}> `;
          const sel = escapeSingleQuoted(action.selector);
          lines.push(
            `    // [${stamp}] Click ${label}(${action.x}, ${action.y})`,
          );
          lines.push(
            `    await page.waitForSelector('${sel}', { visible: true });`,
          );
          if (action.button === 2) {
            lines.push(`    await page.click('${sel}', { button: 'right' });`);
          } else if (action.button === 1) {
            lines.push(
              `    await page.click('${sel}', { button: 'middle' });`,
            );
          } else {
            lines.push(`    await page.click('${sel}');`);
          }
          break;
        }

        case 'input': {
          const { exportValue, isMasked } = getMaskedValueInfo(
            action,
            options.maskPasswords,
          );
          const sel = escapeSingleQuoted(action.selector);
          const fieldDesc = action.fieldLabel
            ? escapeComment(action.fieldLabel)
            : action.inputType;
          lines.push(
            isMasked
              ? `    // [${stamp}] Input password (${fieldDesc}) [masked]`
              : `    // [${stamp}] Input into ${fieldDesc}`,
          );
          lines.push(
            `    await page.waitForSelector('${sel}', { visible: true });`,
          );
          lines.push(`    await page.click('${sel}', { clickCount: 3 });`);
          if (isMasked) {
            hasMaskedPassword = true;
            lines.push(
              `    await page.type('${sel}', process.env.DEVLENS_PASSWORD ?? '${CODE_PASSWORD_FALLBACK}');`,
            );
          } else {
            lines.push(
              `    await page.type('${sel}', '${escapeSingleQuoted(exportValue)}');`,
            );
          }
          break;
        }

        case 'change': {
          const { exportValue, isMasked } = getMaskedValueInfo(
            action,
            options.maskPasswords,
          );
          const sel = escapeSingleQuoted(action.selector);
          const fieldDesc = action.fieldLabel
            ? escapeComment(action.fieldLabel)
            : action.inputType;

          if (action.inputType === 'checkbox' || action.inputType === 'radio') {
            const desired = Boolean(action.checked ?? true);
            lines.push(
              `    // [${stamp}] Set ${action.inputType} ${fieldDesc} = ${String(desired)}`,
            );
            lines.push(
              `    await page.waitForSelector('${sel}', { visible: true });`,
            );
            lines.push(
              `    await page.$eval('${sel}', (el, desired) => { if (el instanceof HTMLInputElement && el.checked !== desired) el.click(); }, ${String(desired)});`,
            );
          } else if (action.tagName === 'select') {
            lines.push(`    // [${stamp}] Select option in ${fieldDesc}`);
            lines.push(
              `    await page.waitForSelector('${sel}', { visible: true });`,
            );
            lines.push(
              `    await page.select('${sel}', '${escapeSingleQuoted(exportValue)}');`,
            );
          } else if (action.inputType === 'file') {
            lines.push(
              `    // [${stamp}] File input (${escapeComment(exportValue || 'file')}) - replace with local file path`,
            );
            lines.push(
              `    // const fileInput = await page.$('${sel}'); await fileInput?.uploadFile('./path/to/file');`,
            );
          } else {
            lines.push(
              isMasked
                ? `    // [${stamp}] Change password (${fieldDesc}) [masked]`
                : `    // [${stamp}] Change ${fieldDesc}`,
            );
            lines.push(
              `    await page.waitForSelector('${sel}', { visible: true });`,
            );
            lines.push(`    await page.click('${sel}', { clickCount: 3 });`);
            if (isMasked) {
              hasMaskedPassword = true;
              lines.push(
                `    await page.type('${sel}', process.env.DEVLENS_PASSWORD ?? '${CODE_PASSWORD_FALLBACK}');`,
              );
            } else {
              lines.push(
                `    await page.type('${sel}', '${escapeSingleQuoted(exportValue)}');`,
              );
            }
          }
          break;
        }

        case 'scroll': {
          if (action.isWindow || !action.selector) {
            lines.push(
              `    // [${stamp}] Scroll window to (${action.scrollX}, ${action.scrollY})`,
            );
            lines.push(
              `    await page.evaluate(() => { window.scrollTo({ left: ${action.scrollX}, top: ${action.scrollY}, behavior: 'instant' }); });`,
            );
          } else {
            const sel = escapeSingleQuoted(action.selector);
            lines.push(
              `    // [${stamp}] Scroll ${escapeComment(action.selector)} to (${action.scrollX}, ${action.scrollY})`,
            );
            lines.push(
              `    await page.waitForSelector('${sel}', { visible: true });`,
            );
            lines.push(
              `    await page.$eval('${sel}', (el) => { el.scrollTo({ left: ${action.scrollX}, top: ${action.scrollY}, behavior: 'instant' }); });`,
            );
          }
          break;
        }
      }

      if (index < actions.length - 1) {
        lines.push('');
      }
    });

    if (hasMaskedPassword) {
      lines.unshift(
        '// Note: Password values were masked. Set DEVLENS_PASSWORD env var before running.',
      );
    }
  }

  lines.push('  } finally {');
  lines.push('    await browser.close();');
  lines.push('  }');
  lines.push('})();');

  return lines.join('\n');
}

export function generateExportCode(
  actions: RecordedAction[],
  framework: ExportFramework,
  options: ExportGeneratorOptions,
): string {
  return framework === 'playwright'
    ? generatePlaywrightCode(actions, options)
    : generatePuppeteerCode(actions, options);
}

export function buildRecorderFilename(
  actions: RecordedAction[],
  kind: 'json' | 'mp4' | 'webm' | ExportFramework,
  exportedAt = Date.now(),
  fallbackUrl?: string,
): string {
  let hostRaw = extractHostLabel(actions);
  if (hostRaw === 'session' && fallbackUrl) {
    try {
      hostRaw = new URL(fallbackUrl).hostname.replace(/^www\./i, '') || 'session';
    } catch {
      hostRaw = 'session';
    }
  }

  const hostPart =
    hostRaw
      .replace(/[^a-zA-Z0-9.-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'session';

  const date = new Date(exportedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');

  if (kind === 'json') {
    return `devlens-actions-${hostPart}-${stamp}.json`;
  }
  if (kind === 'mp4' || kind === 'webm') {
    return `devlens-video-${hostPart}-${stamp}.${kind}`;
  }
  return `devlens-${kind}-${hostPart}-${stamp}.spec.js`;
}
