import { t, uiMessage } from '../../../shared/uiLanguage';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  NetworkRequestRecord,
  NetworkResponseBodyResult,
} from '@shared/types/network';
import { formatBytes } from '@shared/utils/networkParser';
import {
  buildStaticDownloadFilename,
  detectStaticPreviewKind,
  formatStaticCode,
  getPreviewKindLabel,
  inferMimeFromUrl,
  isLikelyMinified,
  type StaticPreviewKind,
} from '@shared/utils/staticPreviewUtils';
import { JsonViewer } from './JsonViewer';

interface StaticAssetPreviewProps {
  request: NetworkRequestRecord;
  responseBody?: NetworkResponseBodyResult;
  responseJson: string | null;
  isLoadingBody: boolean;
  onReloadBody: () => void;
}

type ImageBgMode = 'checker' | 'dark' | 'light';
type ImageZoomMode = 'fit' | 'actual' | 'custom';

const MAX_HIGHLIGHT_LINES = 2500;
const MAX_RENDER_LINES = 6000;

const JS_TOKEN_REGEX =
  /(\/\/.*$|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|default|try|catch|finally|throw|new|class|extends|super|import|export|from|as|async|await|typeof|instanceof|in|of|void|delete|this|yield)\b|\b(?:true|false|null|undefined|NaN|Infinity)\b|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)/g;

const CSS_TOKEN_REGEX =
  /(\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|@[a-zA-Z-]+|#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\)|hsla?\([^)]+\)|--[a-zA-Z0-9_-]+|[a-zA-Z-]+(?=\s*:)|!important\b|-?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms|deg|fr)?\b)/g;

const HTML_TOKEN_REGEX =
  /(<!--[\s\S]*?-->|<\/?[a-zA-Z0-9:-]+|\/?>|\s+[a-zA-Z0-9_:-]+(?==)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g;

function highlightCodeLine(
  line: string,
  kind: 'js' | 'css' | 'html' | 'svg' | 'text',
  searchNeedle: string,
): ReactNode {
  if (!line) return ' ';

  // When searching, prioritize crisp search match highlighting
  if (searchNeedle) {
    const lowerLine = line.toLowerCase();
    const parts: ReactNode[] = [];
    let cursor = 0;
    let idx = lowerLine.indexOf(searchNeedle, cursor);
    let hit = 0;
    while (idx !== -1) {
      if (idx > cursor) {
        parts.push(line.slice(cursor, idx));
      }
      parts.push(
        <mark key={`m-${hit++}`} className="net-search-mark">
          {line.slice(idx, idx + searchNeedle.length)}
        </mark>,
      );
      cursor = idx + searchNeedle.length;
      idx = lowerLine.indexOf(searchNeedle, cursor);
    }
    if (cursor < line.length) {
      parts.push(line.slice(cursor));
    }
    return parts;
  }

  if (kind === 'text') return line;

  const regex =
    kind === 'js'
      ? JS_TOKEN_REGEX
      : kind === 'css'
        ? CSS_TOKEN_REGEX
        : HTML_TOKEN_REGEX;

  regex.lastIndex = 0;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = regex.exec(line)) !== null) {
    const start = match.index;
    const token = match[0];
    if (start > lastIndex) {
      nodes.push(line.slice(lastIndex, start));
    }

    if (kind === 'js') {
      let cls = 'tok-num';
      if (token.startsWith('//') || token.startsWith('/*')) {
        cls = 'tok-comment';
      } else if (
        token.startsWith("'") ||
        token.startsWith('"') ||
        token.startsWith('`')
      ) {
        cls = 'tok-str';
      } else if (/^(true|false|null|undefined|NaN|Infinity)$/.test(token)) {
        cls = 'tok-bool';
      } else if (/^[a-zA-Z]/.test(token)) {
        cls = 'tok-kw';
      }
      nodes.push(
        <span key={`j-${keyIdx++}`} className={cls}>
          {token}
        </span>,
      );
    } else if (kind === 'css') {
      if (token.startsWith('/*')) {
        nodes.push(
          <span key={`c-${keyIdx++}`} className="tok-comment">
            {token}
          </span>,
        );
      } else if (token.startsWith("'") || token.startsWith('"')) {
        nodes.push(
          <span key={`c-${keyIdx++}`} className="tok-str">
            {token}
          </span>,
        );
      } else if (token.startsWith('@') || token === '!important') {
        nodes.push(
          <span key={`c-${keyIdx++}`} className="tok-kw">
            {token}
          </span>,
        );
      } else if (
        token.startsWith('#') ||
        token.startsWith('rgb') ||
        token.startsWith('hsl')
      ) {
        nodes.push(
          <span key={`c-${keyIdx++}`} className="tok-color-wrap">
            <span
              className="tok-color-swatch"
              style={{ backgroundColor: token }}
              aria-hidden="true"
            />
            <span className="tok-num">{token}</span>
          </span>,
        );
      } else if (token.startsWith('--') || /^[a-zA-Z-]/.test(token)) {
        nodes.push(
          <span key={`c-${keyIdx++}`} className="tok-prop">
            {token}
          </span>,
        );
      } else {
        nodes.push(
          <span key={`c-${keyIdx++}`} className="tok-num">
            {token}
          </span>,
        );
      }
    } else {
      // HTML / SVG
      let cls = 'tok-tag';
      if (token.startsWith('<!--')) {
        cls = 'tok-comment';
      } else if (token.startsWith('"') || token.startsWith("'")) {
        cls = 'tok-str';
      } else if (token.startsWith(' ') || token.startsWith('\t')) {
        cls = 'tok-attr';
      }
      nodes.push(
        <span key={`h-${keyIdx++}`} className={cls}>
          {token}
        </span>,
      );
    }

    lastIndex = start + token.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }

  return nodes;
}

function triggerDownloadFromHref(href: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function triggerTextAssetDownload(
  text: string,
  mimeType: string,
  filename: string,
): void {
  const blob = new Blob([text], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  triggerDownloadFromHref(url, filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openExternalUrl(url: string): void {
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    void chrome.tabs.create({ url });
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export function StaticAssetPreview({
  request,
  responseBody,
  responseJson,
  isLoadingBody,
  onReloadBody,
}: StaticAssetPreviewProps) {
  const resolvedMime = inferMimeFromUrl(
    request.url,
    responseBody?.mimeType || request.mimeType || '',
  );
  const previewKind: StaticPreviewKind = useMemo(
    () =>
      detectStaticPreviewKind(
        request,
        resolvedMime,
        Boolean(responseJson),
      ),
    [request, resolvedMime, responseJson],
  );

  // Image states
  const [imageBg, setImageBg] = useState<ImageBgMode>('checker');
  const [zoomMode, setZoomMode] = useState<ImageZoomMode>('fit');
  const [customZoom, setCustomZoom] = useState(100);
  const [naturalDims, setNaturalDims] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [imgLoadFailed, setImgLoadFailed] = useState(false);
  const [svgViewMode, setSvgViewMode] = useState<'visual' | 'code'>('visual');

  // Code states
  const [prettyPrint, setPrettyPrint] = useState(true);
  const [wordWrap, setWordWrap] = useState(false);
  const [codeSearch, setCodeSearch] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Font states
  const [fontStatus, setFontStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [fontFamilyName, setFontFamilyName] = useState<string | null>(null);
  const [fontSample, setFontSample] = useState(
    '다람쥐 헌 쳇바퀴에 타고파 · The quick brown fox jumps over the lazy dog · 0123456789',
  );

  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const rawTextBody =
    responseBody && !responseBody.base64Encoded ? responseBody.body : '';

  const isMinified = useMemo(
    () =>
      (previewKind === 'js' ||
        previewKind === 'css' ||
        previewKind === 'html' ||
        previewKind === 'svg') &&
      isLikelyMinified(rawTextBody),
    [previewKind, rawTextBody],
  );

  // Reset per-request transient view state when switching selected request
  useEffect(() => {
    setZoomMode('fit');
    setCustomZoom(100);
    setNaturalDims(null);
    setImgLoadFailed(false);
    setSvgViewMode('visual');
    setCodeSearch('');
    setActiveMatchIdx(0);
    setPrettyPrint(true);
  }, [request.id]);

  // Build Data URL when binary/SVG body is available
  const dataUrl = useMemo(() => {
    if (!responseBody?.body) return null;
    if (responseBody.base64Encoded) {
      return `data:${resolvedMime};base64,${responseBody.body}`;
    }
    if (previewKind === 'svg') {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(responseBody.body)}`;
    }
    return null;
  }, [responseBody, resolvedMime, previewKind]);

  // Dynamically load FontFace when previewing web fonts
  useEffect(() => {
    if (previewKind !== 'font') {
      setFontStatus('idle');
      setFontFamilyName(null);
      return;
    }

    const fontSourceUrl = dataUrl || request.url;
    if (!fontSourceUrl || typeof FontFace === 'undefined') {
      setFontStatus('error');
      return;
    }

    let cancelled = false;
    const family = `DevLensPreviewFont_${request.id.replace(/[^a-zA-Z0-9]/g, '_')}`;
    const face = new FontFace(family, `url("${fontSourceUrl}")`);
    setFontStatus('loading');

    void face
      .load()
      .then((loaded) => {
        if (cancelled) return;
        document.fonts.add(loaded);
        setFontFamilyName(family);
        setFontStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setFontStatus('error');
      });

    return () => {
      cancelled = true;
      try {
        document.fonts.delete(face);
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [previewKind, dataUrl, request.url, request.id]);

  // Compute formatted or raw code for JS / CSS / HTML / SVG / Text
  const displayCode = useMemo(() => {
    if (!rawTextBody) return '';
    if (
      prettyPrint &&
      (previewKind === 'js' ||
        previewKind === 'css' ||
        previewKind === 'html' ||
        previewKind === 'svg')
    ) {
      return formatStaticCode(previewKind, rawTextBody);
    }
    return rawTextBody;
  }, [rawTextBody, prettyPrint, previewKind]);

  const codeLines = useMemo(() => {
    if (!displayCode) return [];
    return displayCode.split(/\r?\n/);
  }, [displayCode]);

  const truncatedLineRender = codeLines.length > MAX_RENDER_LINES;
  const visibleLines = useMemo(
    () => (truncatedLineRender ? codeLines.slice(0, MAX_RENDER_LINES) : codeLines),
    [codeLines, truncatedLineRender],
  );

  const normalizedSearch = codeSearch.trim().toLowerCase();
  const matchedLineNumbers = useMemo(() => {
    if (!normalizedSearch) return [];
    const hits: number[] = [];
    for (let i = 0; i < visibleLines.length; i += 1) {
      if (visibleLines[i].toLowerCase().includes(normalizedSearch)) {
        hits.push(i);
      }
    }
    return hits;
  }, [visibleLines, normalizedSearch]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [normalizedSearch, prettyPrint, request.id]);

  useEffect(() => {
    if (matchedLineNumbers.length === 0) return;
    const clampedIdx = Math.min(activeMatchIdx, matchedLineNumbers.length - 1);
    const targetLine = matchedLineNumbers[clampedIdx];
    const el = lineRefs.current.get(targetLine);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeMatchIdx, matchedLineNumbers]);

  const triggerCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1500);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadAsset = () => {
    const filename = buildStaticDownloadFilename(request.url, resolvedMime);
    if (dataUrl) {
      triggerDownloadFromHref(dataUrl, filename);
      return;
    }
    if (rawTextBody) {
      triggerTextAssetDownload(
        prettyPrint ? displayCode : rawTextBody,
        resolvedMime || 'text/plain',
        filename,
      );
      return;
    }
    openExternalUrl(request.url);
  };

  const renderHeaderBar = (extraActions?: ReactNode) => (
    <div className="detail-section-head static-preview-head">
      <div className="section-title-group">
        <span>Static Preview</span>
        <span className={`type-badge static-kind-${previewKind}`}>
          {getPreviewKindLabel(previewKind)}
        </span>
        {responseBody && responseBody.size > 0 && (
          <span className="count-chip">{formatBytes(responseBody.size)}</span>
        )}
        {responseBody?.fetchedFromUrl && (
          <span
            className="count-chip"
            title={t('브라우저 캐시/원본 URL에서 직접 불러온 미리보기', 'Preview loaded directly from the URL or browser cache')}
          >
            {t('URL 로드', 'From URL')}
          </span>
        )}
        {responseBody?.truncated && (
          <span className="warn-chip">Truncated</span>
        )}
      </div>
      <div className="section-actions">
        {extraActions}
        <button
          type="button"
          className="mini-action-btn"
          onClick={handleDownloadAsset}
          disabled={request.state === 'pending'}
          title={t('이 리소스를 로컬 파일로 저장', 'Save this resource to a local file')}
        >
          {t('다운로드', 'Download')}
        </button>
        <button
          type="button"
          className="mini-action-btn"
          onClick={() => openExternalUrl(request.url)}
          title={t('원본 리소스 URL을 새 탭에서 열기', 'Open the original resource URL in a new tab')}
        >
          {t('새 탭', 'New tab')}
        </button>
        <button
          type="button"
          className="mini-action-btn"
          onClick={onReloadBody}
          disabled={isLoadingBody || request.state === 'pending'}
          title={t('응답 본문 다시 불러오기', 'Reload response body')}
        >
          ↻
        </button>
      </div>
    </div>
  );

  if (request.state === 'pending') {
    return (
      <div className="detail-section detail-section-fill">
        {renderHeaderBar()}
        <div className="detail-muted">{t('요청 완료를 기다리는 중...', 'Waiting for the request to complete...')}</div>
      </div>
    );
  }

  if (isLoadingBody) {
    return (
      <div className="detail-section detail-section-fill">
        {renderHeaderBar()}
        <div className="detail-muted">{t('리소스 미리보기를 불러오는 중...', 'Loading resource preview...')}</div>
      </div>
    );
  }

  // 1. IMAGE & SVG VISUAL PREVIEW
  if (
    previewKind === 'image' ||
    (previewKind === 'svg' && svgViewMode === 'visual')
  ) {
    const imgSrc = dataUrl || request.url;
    const imgStyle =
      zoomMode === 'fit'
        ? { maxWidth: '100%', maxHeight: '280px', width: 'auto', height: 'auto' }
        : zoomMode === 'actual'
          ? {
              width: naturalDims ? `${naturalDims.width}px` : 'auto',
              height: 'auto',
            }
          : {
              width: naturalDims
                ? `${Math.max(16, Math.round((naturalDims.width * customZoom) / 100))}px`
                : `${customZoom}%`,
              height: 'auto',
            };

    return (
      <div className="detail-section detail-section-fill static-preview-shell">
        {renderHeaderBar(
          <>
            {previewKind === 'svg' && rawTextBody && (
              <button
                type="button"
                className="mini-action-btn"
                onClick={() => setSvgViewMode('code')}
              >
                {t('SVG 코드', 'SVG source')}
              </button>
            )}
            <button
              type="button"
              className="mini-action-btn"
              onClick={() => void triggerCopy('img-url', request.url)}
            >
              {copiedKey === 'img-url' ? t('복사됨', 'Copied') : t('URL 복사', 'Copy URL')}
            </button>
          </>,
        )}

        <div className="static-toolbar-strip">
          <div className="static-seg-group" role="group" aria-label={t('이미지 배경', 'Image background')}>
            <button
              type="button"
              className={`static-seg-btn ${imageBg === 'checker' ? 'active' : ''}`}
              onClick={() => setImageBg('checker')}
            >
              {t('체크', 'Checkerboard')}
            </button>
            <button
              type="button"
              className={`static-seg-btn ${imageBg === 'dark' ? 'active' : ''}`}
              onClick={() => setImageBg('dark')}
            >
              {t('다크', 'Dark')}
            </button>
            <button
              type="button"
              className={`static-seg-btn ${imageBg === 'light' ? 'active' : ''}`}
              onClick={() => setImageBg('light')}
            >
              {t('라이트', 'Light')}
            </button>
          </div>

          <div className="static-seg-group" role="group" aria-label={t('이미지 확대 및 축소', 'Image zoom')}>
            <button
              type="button"
              className={`static-seg-btn ${zoomMode === 'fit' ? 'active' : ''}`}
              onClick={() => setZoomMode('fit')}
            >
              {t('맞춤', 'Fit')}
            </button>
            <button
              type="button"
              className={`static-seg-btn ${zoomMode === 'actual' ? 'active' : ''}`}
              onClick={() => {
                setZoomMode('actual');
                setCustomZoom(100);
              }}
            >
              100%
            </button>
            <button
              type="button"
              className="static-seg-btn"
              onClick={() => {
                const base = zoomMode === 'fit' ? 100 : customZoom;
                setCustomZoom(Math.max(25, base - 25));
                setZoomMode('custom');
              }}
              aria-label={t('축소', 'Zoom out')}
            >
              −
            </button>
            <button
              type="button"
              className="static-seg-btn"
              onClick={() => {
                const base = zoomMode === 'fit' ? 100 : customZoom;
                setCustomZoom(Math.min(400, base + 25));
                setZoomMode('custom');
              }}
              aria-label={t('확대', 'Zoom in')}
            >
              +
            </button>
          </div>
        </div>

        <div className={`static-image-stage bg-${imageBg}`}>
          {imgLoadFailed ? (
            <div className="detail-muted">
              {t('이미지를 렌더링할 수 없습니다. 상단의 ', 'Unable to render this image. Select ')}<strong>{t('새 탭', 'New tab')}</strong>{' '}
              {t('버튼으로 원본 URL을 확인하세요.', 'to open the original URL.')}
            </div>
          ) : (
            <img
              src={imgSrc}
              alt={request.url}
              className="static-preview-img"
              style={imgStyle}
              onLoad={(e) => {
                const img = e.currentTarget;
                setNaturalDims({
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                });
              }}
              onError={() => setImgLoadFailed(true)}
            />
          )}
        </div>

        <div className="static-meta-footer">
          {naturalDims && (
            <span className="static-meta-item">
              {t('해상도: ', 'Dimensions: ')}{naturalDims.width} × {naturalDims.height} px
            </span>
          )}
          <span className="static-meta-item">MIME: {resolvedMime}</span>
          {request.transferSize !== undefined && (
            <span className="static-meta-item">
              {t('전송: ', 'Transferred: ')}{formatBytes(request.transferSize)}
            </span>
          )}
        </div>
      </div>
    );
  }

  // 2. FONT PREVIEW
  if (previewKind === 'font') {
    return (
      <div className="detail-section detail-section-fill static-preview-shell">
        {renderHeaderBar()}
        <div className="static-font-preview">
          <input
            type="text"
            className="static-font-input"
            value={fontSample}
            onChange={(e) => setFontSample(e.target.value)}
            placeholder={t('미리보기 문구를 입력하세요...', 'Enter sample text...')}
            aria-label={t('폰트 미리보기 문구', 'Font preview sample text')}
          />

          {fontStatus === 'loading' ? (
            <div className="detail-muted">{t('웹 폰트를 불러오는 중...', 'Loading web font...')}</div>
          ) : fontStatus === 'error' ? (
            <div className="detail-muted">
              {t('폰트 미리보기를 로드할 수 없습니다 (', 'Unable to preview the font (')}{resolvedMime}{t('). 다운로드 후 확인해 주세요.', '). Download the file to inspect it.')}
            </div>
          ) : (
            <div
              className="static-font-specimens"
              style={
                fontFamilyName
                  ? { fontFamily: `"${fontFamilyName}", sans-serif` }
                  : undefined
              }
            >
              <div className="static-font-row">
                <span className="static-font-size-tag">13px</span>
                <p style={{ fontSize: '13px' }}>{fontSample}</p>
              </div>
              <div className="static-font-row">
                <span className="static-font-size-tag">18px</span>
                <p style={{ fontSize: '18px' }}>{fontSample}</p>
              </div>
              <div className="static-font-row">
                <span className="static-font-size-tag">26px</span>
                <p style={{ fontSize: '26px' }}>{fontSample}</p>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 3. VIDEO / AUDIO MEDIA PREVIEW
  if (previewKind === 'video' || previewKind === 'audio') {
    const mediaSrc = dataUrl || request.url;
    return (
      <div className="detail-section detail-section-fill static-preview-shell">
        {renderHeaderBar()}
        <div className="static-media-stage">
          {previewKind === 'video' ? (
            <video
              src={mediaSrc}
              controls
              playsInline
              className="static-media-video"
            />
          ) : (
            <audio src={mediaSrc} controls className="static-media-audio" />
          )}
        </div>
        <div className="static-meta-footer">
          <span className="static-meta-item">MIME: {resolvedMime}</span>
          {responseBody && responseBody.size > 0 && (
            <span className="static-meta-item">
              {t('크기: ', 'Size: ')}{formatBytes(responseBody.size)}
            </span>
          )}
        </div>
      </div>
    );
  }

  // 4. JSON PREVIEW
  if (previewKind === 'json' && responseJson) {
    return (
      <div className="detail-section detail-section-fill static-preview-shell">
        {renderHeaderBar(
          <button
            type="button"
            className="mini-action-btn"
            onClick={() => void triggerCopy('json-copy', responseJson)}
          >
            {copiedKey === 'json-copy' ? t('복사됨', 'Copied') : t('복사', 'Copy')}
          </button>,
        )}
        <JsonViewer formattedJson={responseJson} />
      </div>
    );
  }

  // 5. JS / CSS / HTML / SVG CODE / TEXT PREVIEW
  if (
    previewKind === 'js' ||
    previewKind === 'css' ||
    previewKind === 'html' ||
    previewKind === 'svg' ||
    previewKind === 'text'
  ) {
    if (responseBody?.unavailableReason) {
      return (
        <div className="detail-section detail-section-fill">
          {renderHeaderBar()}
          <div className="detail-muted">{uiMessage(responseBody.unavailableReason)}</div>
        </div>
      );
    }

    if (!rawTextBody) {
      return (
        <div className="detail-section detail-section-fill">
          {renderHeaderBar()}
          <div className="detail-muted">{t('미리볼 텍스트 본문이 비어 있습니다.', 'The text body is empty.')}</div>
        </div>
      );
    }

    const canFormat =
      previewKind === 'js' ||
      previewKind === 'css' ||
      previewKind === 'html' ||
      previewKind === 'svg';
    const enableSyntax = visibleLines.length <= MAX_HIGHLIGHT_LINES;
    const activeMatchedLine =
      matchedLineNumbers.length > 0
        ? matchedLineNumbers[
            Math.min(activeMatchIdx, matchedLineNumbers.length - 1)
          ]
        : -1;

    return (
      <div className="detail-section detail-section-fill static-preview-shell">
        {renderHeaderBar(
          <>
            {previewKind === 'svg' && (
              <button
                type="button"
                className="mini-action-btn"
                onClick={() => setSvgViewMode('visual')}
              >
                {t('이미지 보기', 'Show image')}
              </button>
            )}
            <button
              type="button"
              className="mini-action-btn"
              onClick={() => void triggerCopy('code-copy', displayCode)}
            >
              {copiedKey === 'code-copy' ? t('복사됨', 'Copied') : t('복사', 'Copy')}
            </button>
          </>,
        )}

        {/* Code Controls: Pretty Print, Wrap, In-file Search */}
        <div className="static-toolbar-strip static-code-toolbar">
          <div className="static-code-toggles">
            {canFormat && (
              <button
                type="button"
                className={`static-pill-btn ${prettyPrint ? 'active' : ''}`}
                onClick={() => setPrettyPrint((v) => !v)}
                title={t('압축(Minified)된 JS/CSS/HTML 코드를 읽기 쉽게 들여쓰기 정리합니다', 'Format minified JS, CSS, or HTML for easier reading')}
              >
                {'{}'} {prettyPrint ? t('정리됨', 'Formatted') : t('정리', 'Format')}
                {isMinified && !prettyPrint ? t(' (압축)', ' (minified)') : ''}
              </button>
            )}
            <button
              type="button"
              className={`static-pill-btn ${wordWrap ? 'active' : ''}`}
              onClick={() => setWordWrap((v) => !v)}
              title={t('긴 코드 줄바꿈 전환', 'Toggle wrapping for long lines')}
            >
              {t('줄바꿈', 'Wrap lines')}
            </button>
            <span className="static-line-count">
              {codeLines.length.toLocaleString()}{t('줄', ' lines')}
            </span>
          </div>

          <div className="static-inline-search">
            <input
              type="text"
              className="static-search-input"
              value={codeSearch}
              onChange={(e) => setCodeSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setCodeSearch('');
                } else if (e.key === 'Enter' && matchedLineNumbers.length > 0) {
                  e.preventDefault();
                  setActiveMatchIdx((curr) =>
                    e.shiftKey
                      ? (curr - 1 + matchedLineNumbers.length) %
                        matchedLineNumbers.length
                      : (curr + 1) % matchedLineNumbers.length,
                  );
                }
              }}
              placeholder={t('파일 내 검색...', 'Find in file...')}
              aria-label={t('파일 내 검색', 'Search inside static file')}
              spellCheck={false}
            />
            {normalizedSearch && (
              <div className="static-search-nav">
                <span className="static-search-count">
                  {matchedLineNumbers.length > 0
                    ? `${Math.min(activeMatchIdx + 1, matchedLineNumbers.length)}/${matchedLineNumbers.length}`
                    : '0'}
                </span>
                <button
                  type="button"
                  className="static-nav-arrow"
                  disabled={matchedLineNumbers.length === 0}
                  onClick={() =>
                    setActiveMatchIdx(
                      (curr) =>
                        (curr - 1 + matchedLineNumbers.length) %
                        matchedLineNumbers.length,
                    )
                  }
                  aria-label={t('이전 검색 결과', 'Previous match')}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="static-nav-arrow"
                  disabled={matchedLineNumbers.length === 0}
                  onClick={() =>
                    setActiveMatchIdx(
                      (curr) => (curr + 1) % matchedLineNumbers.length,
                    )
                  }
                  aria-label={t('다음 검색 결과', 'Next match')}
                >
                  ↓
                </button>
              </div>
            )}
          </div>
        </div>

        <div
          className={`static-code-viewport ${wordWrap ? 'is-wrapped' : ''}`}
          role="region"
          aria-label={getPreviewKindLabel(previewKind) + t(' 미리보기', ' preview')}
        >
          <pre className="static-code-pre">
            {visibleLines.map((line, idx) => {
              const isActiveMatch = idx === activeMatchedLine;
              return (
                <div
                  key={idx}
                  ref={(node) => {
                    if (node) lineRefs.current.set(idx, node);
                    else lineRefs.current.delete(idx);
                  }}
                  className={`static-code-line ${
                    isActiveMatch ? 'is-search-active' : ''
                  }`}
                >
                  <span className="static-code-ln" aria-hidden="true">
                    {idx + 1}
                  </span>
                  <code className="static-code-text">
                    {enableSyntax || normalizedSearch
                      ? highlightCodeLine(line, previewKind, normalizedSearch)
                      : line || ' '}
                  </code>
                </div>
              );
            })}
          </pre>
          {truncatedLineRender && (
            <div className="static-truncated-foot">
              {t('파일이 매우 커서 처음 ', 'Showing the first ')}{MAX_RENDER_LINES.toLocaleString()}{t('줄만 표시했습니다 (전체 ', ' lines of ')}{codeLines.length.toLocaleString()}{t('줄). 전체 내용은 ', '. To view the full file, select ')}<strong>{t('복사', 'Copy')}</strong>{t(' 또는 ', ' or ')}<strong>{t('다운로드', 'Download')}</strong>{t('를 이용하세요.', '.')}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 6. FALLBACK BINARY
  return (
    <div className="detail-section detail-section-fill">
      {renderHeaderBar()}
      <div className="detail-muted">
        {responseBody?.unavailableReason ? uiMessage(responseBody.unavailableReason) :
          t(`바이너리 리소스 (${resolvedMime}, ${formatBytes(responseBody?.size ?? request.transferSize)}) — 상단의 다운로드 또는 새 탭 버튼으로 파일을 확인하세요.`, `Binary resource (${resolvedMime}, ${formatBytes(responseBody?.size ?? request.transferSize)}). Select Download or New tab to inspect the file.`)}
      </div>
    </div>
  );
}
