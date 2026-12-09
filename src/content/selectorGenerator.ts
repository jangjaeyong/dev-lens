const TEST_ID_ATTRS = [
  'data-testid',
  'data-test-id',
  'data-cy',
  'data-test',
  'data-qa',
] as const;

const INTERACTIVE_PARENT_SELECTOR =
  'button, a[href], [role="button"], [role="link"], [role="tab"], [role="menuitem"], label, summary';

const INLINE_CHILD_TAGS = new Set([
  'svg',
  'path',
  'circle',
  'rect',
  'line',
  'polyline',
  'polygon',
  'g',
  'use',
  'span',
  'i',
  'b',
  'strong',
  'em',
  'small',
  'img',
  'picture',
  'source',
  'mark',
]);

const VOLATILE_CLASS_PATTERNS = [
  /^(active|selected|focused|focus|hover|hovered|open|closed|expanded|collapsed|disabled|loading|error|valid|invalid|checked|pressed)$/i,
  /^ng-/,
  /^v-/,
  /^css-[a-z0-9]{4,}$/i,
  /^sc-[a-zA-Z0-9]{4,}$/,
  /^emotion-[a-z0-9]+$/i,
  /^jsx-\d+$/,
  /[:[\]/!]/, // Tailwind arbitrary / variant classes like hover:bg-blue-500 or w-[120px]
];

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/([^\w-])/g, '\\$1');
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
}

function isUniqueInDocument(selector: string, target: Element): boolean {
  try {
    const matches = document.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === target;
  } catch {
    return false;
  }
}

function looksUnstableId(id: string): boolean {
  if (!id || id.length > 64) return true;
  if (/^:r[a-z0-9]+:$/i.test(id)) return true; // React useId
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return true; // UUID
  if (/^(mui|radix|headlessui|ember|react-select|downshift|el-id)-/i.test(id)) {
    return true;
  }
  // Mostly random digits/hex suffix like item-9482736451
  if (/\d{6,}/.test(id)) return true;
  return false;
}

function getStableClasses(el: Element): string[] {
  if (!el.classList || el.classList.length === 0) return [];
  const result: string[] = [];
  for (let i = 0; i < el.classList.length; i += 1) {
    const cls = el.classList[i];
    if (!cls || cls.length > 36) continue;
    if (VOLATILE_CLASS_PATTERNS.some((re) => re.test(cls))) continue;
    result.push(cls);
    if (result.length >= 2) break;
  }
  return result;
}

function trySingleElementSelectors(el: Element): string | null {
  const tag = el.tagName.toLowerCase();

  // 1. Explicit test attributes
  for (const attr of TEST_ID_ATTRS) {
    const val = el.getAttribute(attr)?.trim();
    if (!val || val.length > 80) continue;
    const sel = `[${attr}="${escapeAttrValue(val)}"]`;
    if (isUniqueInDocument(sel, el)) return sel;
  }

  // 2. Stable #id
  const rawId = el.getAttribute('id')?.trim();
  if (rawId && !looksUnstableId(rawId)) {
    const sel = `#${cssEscape(rawId)}`;
    if (isUniqueInDocument(sel, el)) return sel;
  }

  // 3. Semantic attributes (name, aria-label, placeholder, href)
  const nameAttr = el.getAttribute('name')?.trim();
  if (nameAttr && nameAttr.length <= 64) {
    const byName = `${tag}[name="${escapeAttrValue(nameAttr)}"]`;
    if (isUniqueInDocument(byName, el)) return byName;

    const inputType = el.getAttribute('type')?.trim();
    if (tag === 'input' && inputType) {
      const byTypeName = `input[type="${escapeAttrValue(inputType)}"][name="${escapeAttrValue(nameAttr)}"]`;
      if (isUniqueInDocument(byTypeName, el)) return byTypeName;
    }
  }

  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel && ariaLabel.length <= 60) {
    const byAria = `${tag}[aria-label="${escapeAttrValue(ariaLabel)}"]`;
    if (isUniqueInDocument(byAria, el)) return byAria;
  }

  const placeholder = el.getAttribute('placeholder')?.trim();
  if (placeholder && placeholder.length <= 60) {
    const byPlaceholder = `${tag}[placeholder="${escapeAttrValue(placeholder)}"]`;
    if (isUniqueInDocument(byPlaceholder, el)) return byPlaceholder;
  }

  if (tag === 'a') {
    const href = el.getAttribute('href')?.trim();
    if (href && href.length > 0 && href.length <= 80 && !href.startsWith('javascript:')) {
      const byHref = `a[href="${escapeAttrValue(href)}"]`;
      if (isUniqueInDocument(byHref, el)) return byHref;
    }
  }

  if (tag === 'input') {
    const inputType = el.getAttribute('type')?.trim();
    if (inputType && ['email', 'password', 'search', 'submit'].includes(inputType)) {
      const byType = `input[type="${escapeAttrValue(inputType)}"]`;
      if (isUniqueInDocument(byType, el)) return byType;
    }
  }

  // 4. Fallback to any unique #id (even framework-generated) before building long paths
  if (rawId) {
    const sel = `#${cssEscape(rawId)}`;
    if (isUniqueInDocument(sel, el)) return sel;
  }

  // 5. Tag + stable classes
  const classes = getStableClasses(el);
  if (classes.length > 0) {
    const byClasses = `${tag}.${classes.map(cssEscape).join('.')}`;
    if (isUniqueInDocument(byClasses, el)) return byClasses;
  }

  // 6. Bare tag if globally unique (e.g. main, h1, form)
  if (isUniqueInDocument(tag, el)) return tag;

  return null;
}

function buildPathSegment(el: Element): string {
  const tag = el.tagName.toLowerCase();

  for (const attr of TEST_ID_ATTRS) {
    const val = el.getAttribute(attr)?.trim();
    if (val && val.length <= 80) {
      return `[${attr}="${escapeAttrValue(val)}"]`;
    }
  }

  const rawId = el.getAttribute('id')?.trim();
  if (rawId && !looksUnstableId(rawId)) {
    return `#${cssEscape(rawId)}`;
  }

  const nameAttr = el.getAttribute('name')?.trim();
  if (nameAttr && nameAttr.length <= 50) {
    return `${tag}[name="${escapeAttrValue(nameAttr)}"]`;
  }

  const classes = getStableClasses(el);
  let segment =
    classes.length > 0 ? `${tag}.${classes.map(cssEscape).join('.')}` : tag;

  const parent = el.parentElement;
  if (parent) {
    const sameTagSiblings = Array.from(parent.children).filter(
      (child) => child.tagName === el.tagName,
    );
    if (sameTagSiblings.length > 1) {
      const sameSegmentSiblings = Array.from(parent.children).filter((child) => {
        if (child.tagName !== el.tagName) return false;
        if (classes.length === 0) return true;
        return classes.every((c) => child.classList.contains(c));
      });
      if (sameSegmentSiblings.length > 1) {
        const index = sameTagSiblings.indexOf(el) + 1;
        segment = `${segment}:nth-of-type(${index})`;
      }
    }
  }

  return segment;
}

/**
 * Generates a concise, valid, unique CSS selector for a DOM element.
 */
export function generateCssSelector(element: Element): string {
  if (element === document.documentElement) return 'html';
  if (element === document.body) return 'body';

  const direct = trySingleElementSelectors(element);
  if (direct) return direct;

  const segments: string[] = [];
  let current: Element | null = element;
  let depth = 0;

  while (
    current &&
    current.nodeType === Node.ELEMENT_NODE &&
    current !== document.documentElement &&
    depth < 6
  ) {
    const segment = buildPathSegment(current);
    segments.unshift(segment);

    const candidate = segments.join(' > ');
    if (isUniqueInDocument(candidate, element)) {
      return candidate;
    }

    // Also try anchor-based descendant selector if current ancestor has a strong unique selector
    if (depth > 0) {
      const ancestorAnchor = trySingleElementSelectors(current);
      if (ancestorAnchor) {
        const tail = segments.slice(1).join(' > ');
        const anchoredDirect = `${ancestorAnchor} > ${tail}`;
        if (isUniqueInDocument(anchoredDirect, element)) {
          return anchoredDirect;
        }
        const anchoredDesc = `${ancestorAnchor} ${segments[segments.length - 1]}`;
        if (isUniqueInDocument(anchoredDesc, element)) {
          return anchoredDesc;
        }
      }
    }

    current = current.parentElement;
    depth += 1;
  }

  // Guaranteed unique full nth-of-type fallback
  const fallbackParts: string[] = [];
  let node: Element | null = element;
  while (node && node !== document.documentElement) {
    const tag = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    if (!parent) {
      fallbackParts.unshift(tag);
      break;
    }
    const siblings = Array.from(parent.children).filter(
      (child) => child.tagName === node!.tagName,
    );
    if (siblings.length > 1) {
      const idx = siblings.indexOf(node) + 1;
      fallbackParts.unshift(`${tag}:nth-of-type(${idx})`);
    } else {
      fallbackParts.unshift(tag);
    }
    const joined = fallbackParts.join(' > ');
    if (isUniqueInDocument(joined, element)) {
      return joined;
    }
    node = parent;
  }

  return fallbackParts.join(' > ') || element.tagName.toLowerCase();
}

/**
 * When clicking an icon/span inside a button or link, resolves up to the
 * enclosing semantic interactive element so selectors & labels stay clean.
 */
export function resolveClickableTarget(rawTarget: EventTarget | null): Element | null {
  if (!(rawTarget instanceof Element)) return null;

  const tag = rawTarget.tagName.toLowerCase();
  if (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    tag === 'button' ||
    tag === 'a'
  ) {
    return rawTarget;
  }

  if (INLINE_CHILD_TAGS.has(tag)) {
    const interactiveAncestor = rawTarget.closest(INTERACTIVE_PARENT_SELECTOR);
    if (interactiveAncestor) {
      // Ensure it is reasonably close (within 4 levels)
      let cursor: Element | null = rawTarget;
      let steps = 0;
      while (cursor && steps <= 4) {
        if (cursor === interactiveAncestor) {
          return interactiveAncestor;
        }
        cursor = cursor.parentElement;
        steps += 1;
      }
    }
  }

  return rawTarget;
}

function normalizeText(raw: string | null | undefined, maxLen: number): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

/**
 * Extracts concise human-readable text for a clicked element.
 */
export function extractElementText(el: Element): string | undefined {
  if (el instanceof HTMLInputElement) {
    const t = el.type.toLowerCase();
    if (t === 'submit' || t === 'button' || t === 'reset') {
      return normalizeText(el.value || el.getAttribute('aria-label'), 80);
    }
    return normalizeText(
      el.getAttribute('aria-label') || el.placeholder || el.name,
      80,
    );
  }

  if (el instanceof HTMLImageElement) {
    return normalizeText(el.alt || el.title || el.getAttribute('aria-label'), 80);
  }

  const htmlEl = el as HTMLElement;
  const text = normalizeText(htmlEl.innerText || el.textContent, 80);
  if (text) return text;

  return normalizeText(
    el.getAttribute('aria-label') || el.getAttribute('title'),
    80,
  );
}

/**
 * Extracts a descriptive label for a form field (for timeline display & code comments).
 */
export function extractFieldLabel(el: Element): string | undefined {
  const id = el.getAttribute('id');
  if (id) {
    try {
      const linkedLabel = document.querySelector(
        `label[for="${escapeAttrValue(id)}"]`,
      );
      const linkedText = normalizeText(linkedLabel?.textContent, 50);
      if (linkedText) return linkedText;
    } catch {
      // ignore selector errors
    }
  }

  const parentLabel = el.closest('label');
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
    const labelText = normalizeText(clone.textContent, 50);
    if (labelText) return labelText;
  }

  const ariaLabel = normalizeText(el.getAttribute('aria-label'), 50);
  if (ariaLabel) return ariaLabel;

  const labelledBy = el.getAttribute('aria-labelledby')?.trim();
  if (labelledBy) {
    const labelEl = document.getElementById(labelledBy.split(/\s+/)[0]);
    const text = normalizeText(labelEl?.textContent, 50);
    if (text) return text;
  }

  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement
  ) {
    const ph = normalizeText(el.placeholder, 50);
    if (ph) return ph;
  }

  return normalizeText(el.getAttribute('name') || id, 50);
}
