import type { AiLanguage, AiTaskType } from '../types/ai';
import type {
  NetworkRequestRecord,
  NetworkResponseBodyResult,
} from '../types/network';
import type { PerformanceSnapshot } from '../types/performance';
import type { ExportFramework, RecordedAction } from '../types/recorder';
import type { TabContext } from '../types/tab';
import {
  RedactionTracker,
  redactAndTrimBody,
  redactFreeText,
  redactHeaders,
  redactQueryParams,
  redactUrl,
  type RedactionSummary,
} from './aiRedactor';
import { getHeaderValue } from './networkParser';
import { formatDurationMs, formatTransferBytes } from './performanceUtils';
import { formatElapsedTime } from './recorderExporter';

export interface BuiltAiPrompt {
  task: AiTaskType;
  title: string;
  systemPrompt: string;
  userPrompt: string;
  redaction: RedactionSummary;
}

export interface PromptBuildOptions {
  redactSensitiveData: boolean;
  language: AiLanguage;
}

function getLangDirective(language: AiLanguage): string {
  return language === 'en'
    ? 'Respond clearly and concisely in English using Markdown.'
    : '마크다운 형식으로 실무 개발자가 바로 적용할 수 있도록 명확하고 간결한 한국어로 답변하세요.';
}

function formatHeaderLines(
  headers: Array<{ name: string; value: string }>,
): string {
  if (headers.length === 0) return '(없음)';
  return headers
    .slice(0, 35)
    .map((h) => `- ${h.name}: ${h.value}`)
    .join('\n');
}

function getShortUrlName(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] || parsed.hostname;
  } catch {
    return url.slice(0, 48);
  }
}

/**
 * 1. Network: Error / Request Diagnosis
 */
export function buildNetworkDiagnosePrompt(
  request: NetworkRequestRecord,
  responseBody: NetworkResponseBodyResult | undefined,
  options: PromptBuildOptions,
): BuiltAiPrompt {
  const tracker = new RedactionTracker();
  const redact = options.redactSensitiveData;

  const safeUrl = redactUrl(request.url, redact, tracker);
  const safeReqHeaders = redactHeaders(request.requestHeaders, redact, tracker);
  const safeResHeaders = redactHeaders(request.responseHeaders, redact, tracker);
  const safeQuery = redactQueryParams(request.queryParams, redact, tracker);
  const safeReqBody = redactAndTrimBody(request.requestBody, redact, tracker, {
    contentType: getHeaderValue(request.requestHeaders, 'Content-Type'),
    maxChars: 3500,
    maxArrayItems: 3,
  });
  const safeResBody =
    responseBody && !responseBody.base64Encoded
      ? redactAndTrimBody(responseBody.body, redact, tracker, {
          contentType: responseBody.mimeType,
          maxChars: 4500,
          maxArrayItems: 3,
        })
      : responseBody?.base64Encoded
        ? `(binary / base64, ${responseBody.mimeType}, ${responseBody.size} bytes)`
        : '(응답 바디 없음)';

  const isError =
    request.state === 'failed' ||
    (request.status !== undefined && request.status >= 400);

  const systemPrompt = [
    '당신은 시니어 풀스택 웹 개발자이자 HTTP/브라우저 네트워크 디버깅 전문가입니다.',
    getLangDirective(options.language),
    isError
      ? [
          '주어진 실패/오류 HTTP 요청을 분석해 다음 구조로 답변하세요:',
          '1. **핵심 원인 요약** (프론트엔드 / 백엔드 / CORS·인증·네트워크 중 어디가 원인인지 명확히)',
          '2. **근거 분석** (상태 코드, 헤더, 파라미터, 응답 에러 메시지 기반)',
          '3. **즉시 적용할 해결 방법** (구체적인 수정 코드 또는 확인 체크리스트)',
        ].join('\n')
      : [
          '주어진 HTTP 요청/응답을 분석해 다음 구조로 답변하세요:',
          '1. **요청·응답 핵심 요약** (무슨 API이며 어떤 데이터를 주고받는지)',
          '2. **성능·캐싱·보안 점검** (Cache-Control, CORS, 페이로드 크기, 응답 시간 등)',
          '3. **개선 제안** (실무에서 바로 적용할 수 있는 포인트 위주)',
        ].join('\n'),
  ].join('\n\n');

  const lines: string[] = [
    `# HTTP 요청 정보`,
    `- **Method**: ${request.method}`,
    `- **URL**: ${safeUrl}`,
    `- **Status**: ${request.status ?? request.state} ${request.statusText ?? ''}`.trim(),
    `- **Resource Type / MIME**: ${request.resourceType} / ${request.mimeType ?? 'unknown'}`,
    `- **Protocol**: ${request.protocol ?? 'unknown'}`,
    `- **Duration**: ${request.durationMs !== undefined ? `${Math.round(request.durationMs)} ms` : 'N/A'}`,
    `- **Transfer Size**: ${request.transferSize !== undefined ? formatTransferBytes(request.transferSize) : 'N/A'}`,
  ];

  if (request.errorText) {
    lines.push(`- **Browser Error**: ${request.errorText}`);
  }
  if (request.fromCache) {
    lines.push(`- **Cache**: Served from browser cache`);
  }

  if (safeQuery.length > 0) {
    lines.push(
      `\n## Query Parameters\n${safeQuery.map((q) => `- ${q.name} = ${q.value}`).join('\n')}`,
    );
  }

  lines.push(`\n## Request Headers\n${formatHeaderLines(safeReqHeaders)}`);
  lines.push(`\n## Response Headers\n${formatHeaderLines(safeResHeaders)}`);

  if (safeReqBody) {
    lines.push(`\n## Request Body\n\`\`\`\n${safeReqBody}\n\`\`\``);
  }

  lines.push(`\n## Response Body\n\`\`\`\n${safeResBody}\n\`\`\``);

  const label = getShortUrlName(request.url);
  return {
    task: 'network-diagnose',
    title: isError
      ? `에러 진단 · ${request.method} ${label}`
      : `네트워크 분석 · ${request.method} ${label}`,
    systemPrompt,
    userPrompt: lines.join('\n'),
    redaction: tracker.summary(),
  };
}

/**
 * 1-B. Network: Tab-wide Overview & Error Batch Diagnosis (when no single row is selected)
 */
export function buildNetworkOverviewPrompt(
  requests: NetworkRequestRecord[],
  activeTab: TabContext | null,
  options: PromptBuildOptions,
): BuiltAiPrompt {
  const tracker = new RedactionTracker();
  const redact = options.redactSensitiveData;

  const failed = requests.filter(
    (r) => r.state === 'failed' || (r.status !== undefined && r.status >= 400),
  );
  const slowest = [...requests]
    .filter((r) => typeof r.durationMs === 'number' && r.durationMs > 0)
    .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))
    .slice(0, 8);
  const largest = [...requests]
    .filter((r) => typeof r.transferSize === 'number' && r.transferSize > 0)
    .sort((a, b) => (b.transferSize ?? 0) - (a.transferSize ?? 0))
    .slice(0, 6);

  const systemPrompt = [
    '당신은 시니어 풀스택 웹 개발자이자 브라우저 네트워크 디버깅 전문가입니다.',
    getLangDirective(options.language),
    '현재 탭에서 캡처된 전체 HTTP 요청 요약을 분석해 다음 구조로 답변하세요:',
    '1. **핵심 이상 징후 요약** (실패/4xx/5xx 요청, 중복 호출, 느린 API, 대용량 리소스)',
    '2. **오류·병목 원인 분석** (구체적 엔드포인트 및 상태 코드/응답 시간 근거 제시)',
    '3. **우선순위별 개선 체크리스트** (바로 적용할 수 있는 프론트엔드/백엔드 개선안)',
  ].join('\n\n');

  const lines: string[] = [
    '# 현재 탭 네트워크 캡처 요약',
    `- **Page URL**: ${activeTab ? redactUrl(activeTab.url, redact, tracker) : 'N/A'}`,
    `- **총 캡처 요청**: ${requests.length}건`,
    `- **실패 / 4xx·5xx 오류**: ${failed.length}건`,
  ];

  if (failed.length > 0) {
    lines.push('', `## 오류 / 실패 요청 (${failed.length}건)`);
    failed.slice(0, 20).forEach((req, idx) => {
      const safeUrl = redactUrl(req.url, redact, tracker);
      lines.push(
        `${idx + 1}. **${req.method} ${req.status ?? 'FAILED'} ${req.statusText ?? ''}** — ${safeUrl} (${req.durationMs !== undefined ? `${Math.round(req.durationMs)}ms` : 'n/a'})${req.errorText ? ` · ${req.errorText}` : ''}`,
      );
    });
  }

  if (slowest.length > 0) {
    lines.push('', '## 느린 요청 TOP 8');
    slowest.forEach((req, idx) => {
      const safeUrl = redactUrl(req.url, redact, tracker);
      lines.push(
        `${idx + 1}. [${req.category}] **${req.method} ${req.status ?? req.state}** — **${Math.round(req.durationMs ?? 0)}ms**, ${formatTransferBytes(req.transferSize ?? 0)} · ${safeUrl}`,
      );
    });
  }

  if (largest.length > 0) {
    lines.push('', '## 대용량 전송 TOP 6');
    largest.forEach((req, idx) => {
      const safeUrl = redactUrl(req.url, redact, tracker);
      lines.push(
        `${idx + 1}. [${req.category}] **${formatTransferBytes(req.transferSize ?? 0)}** (${req.fromCache ? 'cached' : 'network'}) · ${safeUrl}`,
      );
    });
  }

  return {
    task: 'network-diagnose',
    title:
      failed.length > 0
        ? `네트워크 에러 진단 (오류 ${failed.length}건 / 총 ${requests.length}건)`
        : `네트워크 전체 분석 (${requests.length}건)`,
    systemPrompt,
    userPrompt: lines.join('\n'),
    redaction: tracker.summary(),
  };
}

/**
 * 2. Network: TypeScript Interface + Zod Schema + Mock Generator
 */
export function buildNetworkTsTypesPrompt(
  request: NetworkRequestRecord,
  responseBody: NetworkResponseBodyResult | undefined,
  options: PromptBuildOptions,
): BuiltAiPrompt {
  const tracker = new RedactionTracker();
  const redact = options.redactSensitiveData;

  const safeUrl = redactUrl(request.url, redact, tracker);
  const safeReqBody = redactAndTrimBody(request.requestBody, redact, tracker, {
    contentType: getHeaderValue(request.requestHeaders, 'Content-Type'),
    maxChars: 2500,
    maxArrayItems: 2,
  });
  const safeResBody =
    responseBody && !responseBody.base64Encoded
      ? redactAndTrimBody(responseBody.body, redact, tracker, {
          contentType: responseBody.mimeType,
          maxChars: 6500,
          maxArrayItems: 3,
        })
      : '';

  const systemPrompt = [
    '당신은 TypeScript 및 Zod 스키마 설계 전문가입니다.',
    getLangDirective(options.language),
    '제공된 API 요청/응답 JSON을 바탕으로 다음 3가지를 깔끔한 코드 블록으로 생성하세요:',
    '1. **TypeScript 타입 정의** (엔드포인트 이름에 어울리는 의미 있는 `interface`/`type` 네이밍, nullable·optional 정확히 반영)',
    '2. **Zod 런타임 검증 스키마** (`z.object(...)` + `z.infer<typeof ...>`)',
    '3. **단위 테스트용 Mock 데이터** (간결하고 타입 안전한 샘플 1개)',
    '불필요한 장황한 설명은 줄이고 바로 복사해 쓸 수 있는 정확한 코드 위주로 답변하세요.',
  ].join('\n\n');

  const lines: string[] = [
    `# API 엔드포인트`,
    `- **Method**: ${request.method}`,
    `- **URL**: ${safeUrl}`,
    `- **Status**: ${request.status ?? 'N/A'}`,
  ];

  if (safeReqBody) {
    lines.push(`\n## Request Payload\n\`\`\`json\n${safeReqBody}\n\`\`\``);
  }

  lines.push(
    `\n## Response JSON\n\`\`\`json\n${safeResBody || '(JSON 응답 바디 없음)'}\n\`\`\``,
  );

  const label = getShortUrlName(request.url);
  return {
    task: 'network-ts-types',
    title: `TS 타입 · Zod 생성 · ${label}`,
    systemPrompt,
    userPrompt: lines.join('\n'),
    redaction: tracker.summary(),
  };
}

/**
 * 3. Performance: Core Web Vitals & Bottleneck Optimization Audit
 */
export function buildPerformanceAuditPrompt(
  snapshot: PerformanceSnapshot,
  options: PromptBuildOptions,
): BuiltAiPrompt {
  const tracker = new RedactionTracker();
  const redact = options.redactSensitiveData;

  const safeUrl = redactUrl(snapshot.url, redact, tracker);
  const m = snapshot.metrics;
  const nav = snapshot.navigation;
  const res = snapshot.resources;

  const systemPrompt = [
    '당신은 웹 프론트엔드 성능 최적화(Core Web Vitals, 브라우저 렌더링 파이프라인, HTTP/캐싱) 전문가입니다.',
    getLangDirective(options.language),
    '주어진 실제 브라우저 측정 지표를 분석해 다음 구조로 답변하세요:',
    '1. **종합 진단 (핵심 병목 TOP 3)** — 측정 수치 근거와 함께 영향도가 큰 순서대로 정리',
    '2. **지표별 상세 분석** — TTFB / FCP / LCP(대상 요소 포함) / DCL / Load 및 Navigation 구간 병목 해석',
    '3. **우선순위별 실행 처방** — 바로 코드·설정에 적용 가능한 구체적 방법 (`preload`, `fetchpriority`, 이미지 포맷/사이징, JS 번들 분할, 캐시 헤더 등)과 코드 예시 포함',
  ].join('\n\n');

  const lines: string[] = [
    `# 페이지 성능 측정 스냅샷`,
    `- **URL**: ${safeUrl}`,
    `- **Title**: ${snapshot.title || '(제목 없음)'}`,
    `- **Document ReadyState**: ${snapshot.readyState}`,
    '',
    '## 핵심 로딩 지표 (Core Metrics)',
    `- **TTFB**: ${formatDurationMs(m.ttfb)}`,
    `- **FCP**: ${formatDurationMs(m.fcp)}`,
    `- **LCP**: ${formatDurationMs(m.lcp)}${m.lcpElement ? ` (요소: \`${m.lcpElement}\`)` : ''}`,
    `- **DOMContentLoaded (DCL)**: ${formatDurationMs(m.domContentLoaded)}`,
    `- **Load Time**: ${formatDurationMs(m.loadTime)}`,
  ];

  if (nav) {
    lines.push(
      '',
      `## Navigation Timing 구간 (${nav.navigationType}, ${nav.protocol || 'unknown'})`,
      `- Redirect: ${formatDurationMs(nav.redirect)}`,
      `- DNS: ${formatDurationMs(nav.dns)}`,
      `- TCP: ${formatDurationMs(nav.tcp)}`,
      `- TLS: ${formatDurationMs(nav.tls)}`,
      `- TTFB 대기(Request Wait): ${formatDurationMs(nav.requestWait)}`,
      `- 응답 수신(Download): ${formatDurationMs(nav.responseDownload)}`,
      `- DOM 처리(Processing): ${formatDurationMs(nav.domProcessing)}`,
      `- Load 이벤트: ${formatDurationMs(nav.loadEvent)}`,
      `- 문서 전송 크기: ${formatTransferBytes(nav.transferSize)} (디코딩 ${formatTransferBytes(nav.decodedBodySize)})`,
    );
  }

  lines.push(
    '',
    '## 리소스 요약',
    `- 총 요청 수: ${res.totalRequests}건 (캐시 히트 ${res.cachedCount}건, TAO 비공개 ${res.crossOriginRestrictedCount}건)`,
    `- 총 전송 크기: ${formatTransferBytes(res.totalTransferSize)} (디코딩 ${formatTransferBytes(res.totalDecodedSize)})`,
    ...res.byCategory.map(
      (cat) =>
        `  - ${cat.label}: ${cat.count}건 · ${formatTransferBytes(cat.transferSize)}`,
    ),
  );

  if (res.slowestResources.length > 0) {
    lines.push('', '## 느린 리소스 TOP 10');
    res.slowestResources.slice(0, 10).forEach((entry, idx) => {
      const safeName = redactUrl(entry.name, redact, tracker);
      lines.push(
        `${idx + 1}. [${entry.category}] \`${entry.displayName}\` — **${formatDurationMs(entry.duration)}**, 전송 ${formatTransferBytes(entry.transferSize)}, 캐시: ${entry.cacheStatus}, 프로토콜: ${entry.protocol || 'n/a'} (${safeName})`,
      );
    });
  }

  return {
    task: 'performance-audit',
    title: `성능 최적화 분석 · ${getShortUrlName(snapshot.url)}`,
    systemPrompt,
    userPrompt: lines.join('\n'),
    redaction: tracker.summary(),
  };
}

function summarizeRecordedActions(
  actions: RecordedAction[],
  redact: boolean,
  tracker: RedactionTracker,
): string {
  return actions
    .slice(0, 120)
    .map((action, idx) => {
      const step = `#${idx + 1} [${formatElapsedTime(action.elapsedMs)}]`;
      const safeUrl = redactUrl(action.url, redact, tracker);
      switch (action.type) {
        case 'assertion':
          return `${step} ASSERT ${action.condition} selector=\`${redactFreeText(action.selector, redact, tracker)}\``;
        case 'navigation':
          return `${step} NAV (${action.navigationKind}) -> ${safeUrl}`;
        case 'click': {
          const textPart = action.text
            ? ` text="${redactFreeText(action.text, redact, tracker)}"`
            : '';
          return `${step} CLICK <${action.tagName}> selector=\`${action.selector}\`${textPart} (${action.x}, ${action.y})`;
        }
        case 'input': {
          const val = action.isPassword
            ? '<REDACTED_PASSWORD>'
            : redactFreeText(action.value, redact, tracker);
          if (action.isPassword) tracker.record('password');
          const labelPart = action.fieldLabel ? ` label="${action.fieldLabel}"` : '';
          return `${step} INPUT (${action.inputType}) selector=\`${action.selector}\`${labelPart} value="${val}"`;
        }
        case 'change': {
          const val = action.isPassword
            ? '<REDACTED_PASSWORD>'
            : redactFreeText(action.value, redact, tracker);
          if (action.isPassword) tracker.record('password');
          const extra =
            action.checked !== undefined
              ? ` checked=${action.checked}`
              : action.selectedLabel
                ? ` option="${action.selectedLabel}"`
                : '';
          return `${step} CHANGE (${action.inputType}) selector=\`${action.selector}\` value="${val}"${extra}`;
        }
        case 'scroll':
          return `${step} SCROLL ${action.isWindow ? 'window' : `\`${action.selector ?? 'element'}\``} -> (${action.scrollX}, ${action.scrollY})`;
      }
    })
    .join('\n');
}

/**
 * 4. Recorder: Production-Grade Playwright / Puppeteer E2E Code Refactoring
 */
export function buildRecorderEnhanceE2ePrompt(
  actions: RecordedAction[],
  framework: ExportFramework,
  baselineCode: string,
  options: PromptBuildOptions,
): BuiltAiPrompt {
  const tracker = new RedactionTracker();
  const redact = options.redactSensitiveData;

  const fwLabel = framework === 'playwright' ? 'Playwright' : 'Puppeteer';
  const timelineSummary = summarizeRecordedActions(actions, redact, tracker);
  const safeCode = redactFreeText(baselineCode, redact, tracker);

  const systemPrompt = [
    `당신은 ${fwLabel} E2E 테스트 자동화 아키텍트입니다.`,
    getLangDirective(options.language),
    `녹화된 브라우저 액션과 기본 생성 코드를 실무 프로덕션 수준의 ${fwLabel} 테스트 코드로 리팩토링하세요:`,
    framework === 'playwright'
      ? '- 취약한 CSS Selector 대신 가능한 곳은 `getByRole`, `getByLabel`, `getByPlaceholder`, `getByTestId` 등 Playwright 권장 Locator로 개선(확실치 않은 경우 원본 Selector를 주석/폴백으로 보존)'
      : '- `waitForSelector` / `waitForNavigation` 등 안정적인 대기 패턴과 명확한 헬퍼 구조 적용',
    '- 불필요한 중복 스크롤·노이즈 액션 정리',
    '- 페이지 이동·로그인·버튼 클릭 결과 등을 검증하는 핵심 **Assertion (`expect(...)`)** 추가',
    '- 비밀번호나 민감 값은 `process.env.TEST_PASSWORD` 등 환경변수로 안전하게 분리',
    '- 먼저 2~3줄로 주요 개선 포인트를 요약하고, 바로 복사해 실행할 수 있는 완성된 테스트 코드 블록을 출력하세요.',
  ].join('\n\n');

  const userPrompt = [
    `# 녹화된 사용자 액션 타임라인 (${actions.length}개)`,
    timelineSummary,
    '',
    `# DevLens 기본 생성 ${fwLabel} 코드`,
    '```js',
    safeCode.slice(0, 7000),
    '```',
  ].join('\n');

  return {
    task: 'recorder-enhance-e2e',
    title: `${fwLabel} E2E 코드 고도화 (${actions.length} 스텝)`,
    systemPrompt,
    userPrompt,
    redaction: tracker.summary(),
  };
}

/**
 * 5. Recorder + Network: Automated QA Bug Report Generator
 */
export function buildRecorderBugReportPrompt(
  actions: RecordedAction[],
  networkRequests: NetworkRequestRecord[],
  activeTab: TabContext | null,
  options: PromptBuildOptions,
): BuiltAiPrompt {
  const tracker = new RedactionTracker();
  const redact = options.redactSensitiveData;

  const timelineSummary = summarizeRecordedActions(actions, redact, tracker);
  const failedRequests = networkRequests.filter(
    (req) =>
      req.state === 'failed' ||
      (req.status !== undefined && req.status >= 400),
  );

  const systemPrompt = [
    '당신은 QA 엔지니어 및 시니어 프론트엔드 개발자입니다.',
    getLangDirective(options.language),
    '브라우저에서 녹화된 사용자 액션 타임라인과 같은 탭에서 포착된 네트워크 오류 로그를 종합하여 Jira / GitHub Issue에 바로 등록할 수 있는 버그 리포트를 작성하세요.',
    '다음 마크다운 섹션을 포함하세요:',
    '1. **추천 이슈 제목** (한 줄, 명확하게)',
    '2. **발생 환경 & 요약** (URL, 핵심 증상)',
    '3. **재현 절차 (Steps to Reproduce)** (번호 매긴 명확한 단계)',
    '4. **기대 동작 vs 실제 동작** (추정되는 부분은 명시)',
    '5. **연관 네트워크 오류 로그** (포착된 4xx/5xx/실패 요청이 있는 경우 정리, 없으면 "포착된 네트워크 오류 없음"으로 기재)',
    '6. **개발자 확인 체크리스트 / 추정 원인**',
  ].join('\n\n');

  const lines: string[] = [
    '# 대상 페이지 정보',
    `- **URL**: ${activeTab ? redactUrl(activeTab.url, redact, tracker) : 'N/A'}`,
    `- **Title**: ${activeTab?.title ?? 'N/A'}`,
    `- **시각**: ${new Date().toISOString()}`,
    '',
    `# 녹화된 사용자 액션 타임라인 (${actions.length}개)`,
    timelineSummary || '(기록된 액션 없음)',
  ];

  if (failedRequests.length > 0) {
    lines.push(
      '',
      `# 같은 탭에서 포착된 네트워크 오류 (${failedRequests.length}건)`,
    );
    failedRequests.slice(0, 15).forEach((req, idx) => {
      const safeUrl = redactUrl(req.url, redact, tracker);
      const safeReqBody = redactAndTrimBody(req.requestBody, redact, tracker, {
        contentType: getHeaderValue(req.requestHeaders, 'Content-Type'),
        maxChars: 500,
        maxArrayItems: 2,
      });
      lines.push(
        `${idx + 1}. **${req.method} ${req.status ?? 'FAILED'} ${req.statusText ?? ''}** — ${safeUrl} (${req.durationMs !== undefined ? `${Math.round(req.durationMs)}ms` : 'n/a'})${req.errorText ? ` · Error: ${req.errorText}` : ''}`,
      );
      if (safeReqBody) {
        lines.push(`   - Request Body: \`${safeReqBody.replace(/\s+/g, ' ').slice(0, 260)}\``);
      }
    });
  } else {
    lines.push(
      '',
      `# 같은 탭에서 포착된 네트워크 오류`,
      `(없음 — 전체 캡처 요청 ${networkRequests.length}건)`,
    );
  }

  return {
    task: 'recorder-bug-report',
    title: `버그 리포트 생성 (${actions.length} 스텝${failedRequests.length > 0 ? ` · 에러 ${failedRequests.length}건` : ''})`,
    systemPrompt,
    userPrompt: lines.join('\n'),
    redaction: tracker.summary(),
  };
}
