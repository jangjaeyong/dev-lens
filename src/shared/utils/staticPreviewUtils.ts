import type { NetworkRequestRecord } from '../types/network';

export type StaticPreviewKind =
  | 'image'
  | 'svg'
  | 'js'
  | 'css'
  | 'html'
  | 'json'
  | 'font'
  | 'video'
  | 'audio'
  | 'text'
  | 'binary';

const MAX_FORMAT_CHARS = 220_000;

function extractExtension(url: string): string {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    const lastDot = pathname.lastIndexOf('.');
    if (lastDot === -1) return '';
    return pathname.slice(lastDot + 1);
  } catch {
    return '';
  }
}

export function inferMimeFromUrl(url: string, fallbackMime = ''): string {
  const cleanFallback = fallbackMime.split(';')[0].trim();
  if (cleanFallback && cleanFallback !== 'application/octet-stream') {
    return cleanFallback;
  }

  const ext = extractExtension(url);
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'ico':
      return 'image/x-icon';
    case 'bmp':
      return 'image/bmp';
    case 'svg':
      return 'image/svg+xml';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'application/javascript';
    case 'ts':
    case 'tsx':
    case 'jsx':
      return 'text/javascript';
    case 'css':
      return 'text/css';
    case 'html':
    case 'htm':
      return 'text/html';
    case 'json':
    case 'map':
      return 'application/json';
    case 'xml':
      return 'application/xml';
    case 'woff2':
      return 'font/woff2';
    case 'woff':
      return 'font/woff';
    case 'ttf':
      return 'font/ttf';
    case 'otf':
      return 'font/otf';
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
      return 'audio/ogg';
    default:
      return cleanFallback || 'application/octet-stream';
  }
}

export function detectStaticPreviewKind(
  request: NetworkRequestRecord,
  rawMimeType?: string,
  hasJsonBody = false,
): StaticPreviewKind {
  const mime = (rawMimeType || request.mimeType || '').toLowerCase();
  const ext = extractExtension(request.url);

  if (mime.includes('svg') || ext === 'svg') {
    return 'svg';
  }
  if (
    mime.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp'].includes(ext) ||
    request.category === 'img'
  ) {
    return 'image';
  }
  if (
    mime.includes('javascript') ||
    mime.includes('ecmascript') ||
    ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'].includes(ext) ||
    request.category === 'js'
  ) {
    return 'js';
  }
  if (
    mime.includes('text/css') ||
    ['css', 'scss', 'less'].includes(ext) ||
    request.category === 'css'
  ) {
    return 'css';
  }
  if (
    mime.includes('json') ||
    ext === 'json' ||
    ext === 'map' ||
    hasJsonBody
  ) {
    return 'json';
  }
  if (
    mime.includes('text/html') ||
    mime.includes('xml') ||
    ['html', 'htm', 'xml', 'xhtml'].includes(ext) ||
    request.category === 'document'
  ) {
    return 'html';
  }
  if (
    mime.startsWith('font/') ||
    mime.includes('woff') ||
    mime.includes('opentype') ||
    mime.includes('truetype') ||
    ['woff2', 'woff', 'ttf', 'otf'].includes(ext) ||
    request.category === 'font'
  ) {
    return 'font';
  }
  if (
    mime.startsWith('video/') ||
    ['mp4', 'webm', 'ogv', 'mov'].includes(ext)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('audio/') ||
    ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].includes(ext)
  ) {
    return 'audio';
  }
  if (mime.startsWith('text/') || ext === 'txt' || ext === 'md' || ext === 'csv') {
    return 'text';
  }
  return 'binary';
}

export function isStaticFileCategory(
  category: NetworkRequestRecord['category'],
): boolean {
  return (
    category === 'img' ||
    category === 'js' ||
    category === 'css' ||
    category === 'font' ||
    category === 'media'
  );
}

export function getPreviewKindLabel(kind: StaticPreviewKind): string {
  switch (kind) {
    case 'image':
      return 'Image';
    case 'svg':
      return 'SVG';
    case 'js':
      return 'JavaScript';
    case 'css':
      return 'CSS';
    case 'html':
      return 'HTML / XML';
    case 'json':
      return 'JSON';
    case 'font':
      return 'Font';
    case 'video':
      return 'Video';
    case 'audio':
      return 'Audio';
    case 'text':
      return 'Text';
    case 'binary':
      return 'Binary';
  }
}

export function isLikelyMinified(source: string): boolean {
  if (!source || source.length < 180) return false;
  const sample = source.slice(0, 8000);
  const lines = sample.split(/\r?\n/);
  const maxLineLen = lines.reduce((max, l) => Math.max(max, l.length), 0);
  if (maxLineLen >= 420) return true;
  const avgLen = sample.length / Math.max(1, lines.length);
  return avgLen >= 160;
}

/**
 * Lightweight, string & comment-aware CSS pretty-printer for minified stylesheets.
 */
export function formatCssCode(source: string): string {
  if (!source || source.length > MAX_FORMAT_CHARS) return source;

  const out: string[] = [];
  let indent = 0;
  let i = 0;
  let parenDepth = 0;
  let inString: '"' | "'" | null = null;
  let inComment = false;
  let lineStart = true;

  const pushIndent = () => {
    out.push('  '.repeat(Math.max(0, indent)));
    lineStart = false;
  };

  const pushNewline = () => {
    while (out.length > 0 && out[out.length - 1] === ' ') {
      out.pop();
    }
    if (out.length > 0 && out[out.length - 1] !== '\n') {
      out.push('\n');
    }
    lineStart = true;
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inComment) {
      if (ch === '*' && next === '/') {
        out.push('*/');
        inComment = false;
        i += 2;
        pushNewline();
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    if (inString) {
      if (ch === '\\' && next !== undefined) {
        out.push(ch, next);
        i += 2;
        continue;
      }
      if (ch === inString) {
        inString = null;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      if (!lineStart) pushNewline();
      pushIndent();
      out.push('/*');
      inComment = true;
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (lineStart) pushIndent();
      inString = ch;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === '(') {
      if (lineStart) pushIndent();
      parenDepth += 1;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      out.push(ch);
      i += 1;
      continue;
    }

    if (/\s/.test(ch)) {
      if (!lineStart && out.length > 0 && out[out.length - 1] !== ' ') {
        out.push(' ');
      }
      i += 1;
      continue;
    }

    if (ch === '{') {
      if (!lineStart && out[out.length - 1] !== ' ') {
        out.push(' ');
      }
      out.push('{');
      indent += 1;
      pushNewline();
      i += 1;
      continue;
    }

    if (ch === '}') {
      indent = Math.max(0, indent - 1);
      if (!lineStart) pushNewline();
      pushIndent();
      out.push('}');
      pushNewline();
      if (indent === 0) {
        out.push('\n');
      }
      i += 1;
      continue;
    }

    if (ch === ';' && parenDepth === 0) {
      out.push(';');
      pushNewline();
      i += 1;
      continue;
    }

    if (ch === ':' && parenDepth === 0 && indent > 0) {
      if (lineStart) pushIndent();
      // Only add space after ':' for property declarations, not selectors (e.g. .btn:hover inside @media)
      const prevChar = source[i - 1] ?? '';
      let isSelectorPseudo = prevChar === ':' || next === ':';
      if (!isSelectorPseudo) {
        for (let k = i + 1; k < source.length; k += 1) {
          const look = source[k];
          if (look === '{') {
            isSelectorPseudo = true;
            break;
          }
          if (look === ';' || look === '}') {
            break;
          }
        }
      }
      out.push(isSelectorPseudo ? ':' : ': ');
      i += 1;
      continue;
    }

    if (ch === ',' && parenDepth === 0 && indent === 0) {
      out.push(',');
      pushNewline();
      i += 1;
      continue;
    }

    if (lineStart) pushIndent();
    out.push(ch);
    i += 1;
  }

  return out.join('').trim();
}

/**
 * Lightweight, string/template/comment-aware JavaScript pretty-printer for minified bundles.
 */
export function formatJsCode(source: string): string {
  if (!source || source.length > MAX_FORMAT_CHARS) return source;

  const out: string[] = [];
  let indent = 0;
  let i = 0;
  let parenDepth = 0;
  let inString: '"' | "'" | '`' | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  let lineStart = true;

  const pushIndent = () => {
    out.push('  '.repeat(Math.max(0, indent)));
    lineStart = false;
  };

  const pushNewline = () => {
    while (out.length > 0 && out[out.length - 1] === ' ') {
      out.pop();
    }
    if (out.length > 0 && out[out.length - 1] !== '\n') {
      out.push('\n');
    }
    lineStart = true;
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
        pushNewline();
      } else {
        out.push(ch);
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        out.push('*/');
        inBlockComment = false;
        i += 2;
        pushNewline();
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    if (inString) {
      if (ch === '\\' && next !== undefined) {
        out.push(ch, next);
        i += 2;
        continue;
      }
      if (ch === inString) {
        inString = null;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      if (lineStart) pushIndent();
      out.push('//');
      inLineComment = true;
      i += 2;
      continue;
    }

    if (ch === '/' && next === '*') {
      if (lineStart) pushIndent();
      out.push('/*');
      inBlockComment = true;
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      if (lineStart) pushIndent();
      inString = ch;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === '(') {
      if (lineStart) pushIndent();
      parenDepth += 1;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      if (!lineStart) pushNewline();
      i += 1;
      continue;
    }

    if (ch === ' ' || ch === '\t') {
      if (!lineStart && out.length > 0 && out[out.length - 1] !== ' ') {
        out.push(' ');
      }
      i += 1;
      continue;
    }

    if (ch === '{') {
      if (lineStart) {
        pushIndent();
      } else if (out[out.length - 1] !== ' ' && out[out.length - 1] !== '(') {
        out.push(' ');
      }
      out.push('{');
      // Keep empty object/block `{}` inline
      if (next === '}') {
        out.push('}');
        i += 2;
        continue;
      }
      indent += 1;
      pushNewline();
      i += 1;
      continue;
    }

    if (ch === '}') {
      indent = Math.max(0, indent - 1);
      if (!lineStart) pushNewline();
      pushIndent();
      out.push('}');
      if (
        next !== ';' &&
        next !== ',' &&
        next !== ')' &&
        next !== ']' &&
        next !== '.'
      ) {
        pushNewline();
      }
      i += 1;
      continue;
    }

    if (ch === ';' && parenDepth === 0) {
      out.push(';');
      pushNewline();
      i += 1;
      continue;
    }

    if (lineStart) pushIndent();
    out.push(ch);
    i += 1;
  }

  return out.join('').trim();
}

/**
 * Lightweight HTML / XML / SVG tag indentation formatter.
 */
export function formatHtmlCode(source: string): string {
  if (!source || source.length > MAX_FORMAT_CHARS) return source;
  const voidTags = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr',
  ]);

  const tokens = source
    .replace(/>\s+</g, '><')
    .split(/(<[^>]+>)/g)
    .filter((t) => t.length > 0);

  const lines: string[] = [];
  let indent = 0;

  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('</')) {
      indent = Math.max(0, indent - 1);
      lines.push(`${'  '.repeat(indent)}${trimmed}`);
      continue;
    }

    if (
      trimmed.startsWith('<!') ||
      trimmed.startsWith('<?') ||
      trimmed.endsWith('/>')
    ) {
      lines.push(`${'  '.repeat(indent)}${trimmed}`);
      continue;
    }

    if (trimmed.startsWith('<')) {
      const tagMatch = trimmed.match(/^<([a-zA-Z0-9:-]+)/);
      const tagName = tagMatch?.[1]?.toLowerCase() ?? '';
      lines.push(`${'  '.repeat(indent)}${trimmed}`);
      if (tagName && !voidTags.has(tagName)) {
        indent += 1;
      }
      continue;
    }

    lines.push(`${'  '.repeat(indent)}${trimmed}`);
  }

  return lines.join('\n');
}

export function formatStaticCode(
  kind: StaticPreviewKind,
  source: string,
): string {
  switch (kind) {
    case 'css':
      return formatCssCode(source);
    case 'js':
      return formatJsCode(source);
    case 'html':
    case 'svg':
      return formatHtmlCode(source);
    default:
      return source;
  }
}

export function buildStaticDownloadFilename(
  url: string,
  mimeType?: string,
): string {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split('/').filter(Boolean).pop();
    if (segment) {
      const cleaned = segment.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
      if (cleaned) return cleaned;
    }
  } catch {
    // Fallback below
  }

  const mime = (mimeType ?? '').toLowerCase();
  if (mime.includes('png')) return 'asset.png';
  if (mime.includes('jpeg')) return 'asset.jpg';
  if (mime.includes('webp')) return 'asset.webp';
  if (mime.includes('svg')) return 'asset.svg';
  if (mime.includes('javascript')) return 'script.js';
  if (mime.includes('css')) return 'style.css';
  if (mime.includes('json')) return 'data.json';
  if (mime.includes('html')) return 'document.html';
  return 'resource.bin';
}
