# DevLens AI Assistant 통합 설계서 (완성본 로드맵 & 에이전트 핸드오프)

> **문서 목적**: 이 문서는 DevLens Chrome Extension에 **공통 AI 엔진(BYOK)**과 **5개 전 모듈 AI 기능**을 완성하기 위한 상세 기술 설계서입니다.  
> 새로운 세션이나 다른 AI 에이전트가 이 문서만 읽고 **Phase 2부터 최종 완성본까지 즉시 이어서 구현·검증**할 수 있도록 현재 구현 상태, 정확한 파일 경로, 타입/함수 계약, 주의 사항을 모두 정리했습니다.

---

## 1. 전체 진행 현황 요약

| 단계 | 범위 | 상태 |
| :--- | :--- | :--- |
| **Phase 1** | 공통 AI 엔진(Gemini / OpenAI / Claude BYOK, SSE 스트리밍, 민감 정보 자동 마스킹, 설정 모달, 결과 드로어) + **Network / Performance / Recorder** 3개 탭 AI 기능 | ✅ **완료** (`typecheck`, 검증 스크립트, `dist/` 빌드 통과) |
| **Phase 2** | 남은 2개 탭 AI 기능 완성: **🗄️ Storage 보안 감사** + **📸 Capture Vision UI/접근성 리뷰** | 🔜 **다음 작업** |
| **Phase 3** | UX 완성도 고도화 (마크다운 테이블 렌더링, 결과 파일 다운로드, `Esc` 닫기, 분석 히스토리, 선택형 로컬 Ollama 프로바이더) | 📋 **설계 완료** |
| **Phase 4** | 전체 통합 검증, `README.md` & 스크린샷 업데이트, 최종 빌드 및 커밋·푸시 | 📋 **설계 완료** |

---

## 2. Phase 1 완료 아키텍처 (이미 구현된 재사용 기반)

Phase 2/3 구현 시 아래 모듈을 **그대로 재사용**합니다.

### 2.1 파일 맵

| 영역 | 파일 경로 | 역할 |
| :--- | :--- | :--- |
| 공용 타입 | `src/shared/types/ai.ts` | `AiProvider`, `AiTaskType` (**`'storage-security-audit'`, `'capture-ui-review'` 이미 정의됨**), `AiSettings`, `AiImageAttachment`, `AI_PROVIDER_META`, `DEFAULT_AI_SETTINGS` |
| 메시징 계약 | `src/shared/messaging/protocol.ts` | `AI:GET_SETTINGS`, `AI:SAVE_SETTINGS`, `AI:TEST_CONNECTION`, `AI:RUN_STREAM`, `AI:CANCEL` + 푸시 이벤트 `AI:STREAM_CHUNK`, `AI:STREAM_DONE` |
| 민감 정보 마스킹 | `src/shared/utils/aiRedactor.ts` | `RedactionTracker`, `redactHeaders`, `redactUrl`, `redactQueryParams`, `redactFreeText`, `redactAndTrimBody`, `isSensitiveKeyName` |
| 프롬프트 빌더 | `src/shared/utils/aiPrompts.ts` | Phase 1의 5종 빌더 구현 완료 (`buildNetworkDiagnosePrompt`, `buildNetworkTsTypesPrompt`, `buildPerformanceAuditPrompt`, `buildRecorderEnhanceE2ePrompt`, `buildRecorderBugReportPrompt`) |
| 백엔드 AI 엔진 | `src/background/aiManager.ts` | `chrome.storage.local` 설정 영속화, Gemini/OpenAI/Claude 연결 테스트 & 라이브 모델 조회, SSE 실시간 스트리밍, `AbortController` 중지, **멀티모달 `req.image` 첨부 3사 모두 구현 완료** |
| 라우터 | `src/background/router.ts` | 5개 `AI:*` RPC 핸들러 등록 완료 |
| Side Panel 훅 | `src/sidepanel/hooks/useAiAssistant.ts` | `runBuiltPrompt(built, image?)`, `retryLast()`, `cancelCurrent()`, `saveSettings()`, `testConnection()`, `promptOptions` 제공 |
| AI UI 컴포넌트 | `src/sidepanel/components/ai/` | `AiSettingsModal.tsx`, `AiResultDrawer.tsx`, `AiMarkdownView.tsx` |
| 통합 셸 & 스타일 | `src/sidepanel/App.tsx`, `src/sidepanel/styles/global.css` | 헤더 `✦ AI` 버튼, 결과 재열기 버튼, 드로어/모달 마운트, `.ai-*` 다크 모드 스타일 완비 |

### 2.2 멀티모달(`AiImageAttachment`) 백엔드 준비 상태
`src/background/aiManager.ts`의 `streamGemini`, `streamOpenAi`, `streamClaude`는 모두 이미 `req.image?: AiImageAttachment` (`{ mimeType: 'image/png' | 'image/jpeg' | 'image/webp', base64Data: string }`)를 각 제공자 공식 멀티모달 포맷으로 직렬화합니다:
- **Gemini**: `inline_data: { mime_type, data }`
- **OpenAI**: `{ type: 'image_url', image_url: { url: 'data:...;base64,...' } }`
- **Claude**: `{ type: 'image', source: { type: 'base64', media_type, data } }`

> 따라서 Phase 2 Capture Vision 구현 시 **백엔드(`aiManager.ts`) 수정 없이** Side Panel에서 이미지만 리사이즈·인코딩해 `ai.runBuiltPrompt(built, image)`로 넘기면 즉시 3개 모델 모두 동작합니다.

---

## 3. Phase 2 상세 설계: 남은 2개 탭 완성 (Storage + Capture)

### 3.1 🗄️ Storage 탭 — `✦ 보안 감사 (Security Audit)`

#### 목표
현재 탭의 `Cookies`, `LocalStorage`, `SessionStorage` 스냅샷을 기반으로 **XSS · CSRF · 세션 하이재킹 · 민감 정보 평문 노출 위험**을 자동 진단하고, 서버(Set-Cookie) 및 프론트엔드 수정 코드를 제안합니다.

#### 🔒 핵심 프라이버시 원칙 (필수 준수)
`Storage`에는 실제 세션 쿠키와 액세스 토큰이 들어 있으므로, `options.redactSensitiveData === true`일 때는 **절대 쿠키/스토리지 실제 원문 값을 LLM에 보내지 않습니다.** 대신 로컬에서 **안전한 구조·메타데이터**만 추출해 전달합니다:
- **쿠키**: `name`, `domain`, `path`, `hostOnly`, `secure`, `httpOnly`, `sameSite`, `session`, 만료까지 남은 일수(`expiresInDays`), `valueLength`, `valueKind` (`'jwt' | 'json' | 'uuid' | 'base64-like' | 'plain'`), JWT인 경우 **서명·민감 클레임을 제외한 헤더(`alg`)와 `exp` 유무/만료 여부만** 추출
- **LocalStorage / SessionStorage**: `key`, `sizeBytes`, `valueKind`, 키 이름 민감도 플래그(`isSensitiveKeyName(key)`), JSON인 경우 최상위 키 목록(최대 10개, 값은 미포함)만 전달

#### 구현할 파일 & 정확한 스펙

1. **`src/shared/utils/aiPrompts.ts`** — 아래 헬퍼 및 빌더 추가
   ```ts
   // 로컬 전용 안전 값 분류기 (원문 값 노출 없이 구조·패턴만 판별)
   function classifyStorageValue(raw: string): {
     kind: 'jwt' | 'json' | 'uuid' | 'opaque-token' | 'plain';
     length: number;
     detail?: string; // 예: "JWT alg=HS256, hasExp=true, expired=false" 또는 "JSON keys=[id, role]"
   }

   export function buildStorageSecurityAuditPrompt(
     snapshot: StorageSnapshot,
     options: PromptBuildOptions,
   ): BuiltAiPrompt
   ```
   - `task`: `'storage-security-audit'`
   - `title`: `` `스토리지 보안 감사 · ${snapshot.hostname || snapshot.origin}` ``
   - 로컬에서 사전 체크할 대표 위험 신호도 프롬프트에 함께 요약:
     - `isHttps` 여부 (`snapshot.origin.startsWith('https:')`)
     - `HttpOnly` 미설정 + 이름에 `session|token|auth|sid|jwt` 포함 쿠키 수
     - `Secure` 미설정 쿠키 수 (HTTPS 환경에서)
     - `SameSite === 'no_restriction'`(`None`) + `Secure === false` 조합
     - `LocalStorage` / `SessionStorage`에 JWT 또는 `token|secret|auth|password` 패턴 키 저장 여부
   - 시스템 프롬프트 출력 요구 구조:
     1. **보안 등급 종합 요약** (🔴 높음 / 🟡 주의 / 🟢 양호 개수)
     2. **발견된 취약점 목록** (항목명, 위험도, XSS/CSRF 공격 시나리오)
     3. **즉시 적용할 수정 코드** (`Set-Cookie` 헤더 예시 및 프론트엔드 저장 전략 개선안)

2. **`src/sidepanel/components/storage/StoragePanel.tsx`**
   - Props에 `ai: AiAssistantState` 추가 (`type AiAssistantState = ReturnType<typeof useAiAssistant>;`)
   - `.stg-toolbar-left` 내부 `Clear All` 버튼 옆에 **`✦ 보안 감사`** 버튼 추가:
     ```tsx
     <button
       type="button"
       className="ai-trigger-btn"
       disabled={
         !connected ||
         !isInspectable ||
         isLoading ||
         !snapshot ||
         (counts.cookies + counts.localStorage + counts.sessionStorage === 0)
       }
       onClick={() => {
         if (!snapshot) return;
         const built = buildStorageSecurityAuditPrompt(snapshot, ai.promptOptions);
         void ai.runBuiltPrompt(built);
       }}
       title="쿠키 속성(HttpOnly/Secure/SameSite)과 Web Storage의 토큰·민감 정보 노출 위험을 AI로 감사합니다 (실제 비밀 값은 전송하지 않습니다)"
     >
       <span aria-hidden="true">✦</span>
       <span>보안 감사</span>
     </button>
     ```

3. **`src/sidepanel/App.tsx`**
   - `<StoragePanel activeTab={activeTab} connected={connected} inspector={storageInspector} ai={aiAssistant} />`로 prop 연결

---

### 3.2 📸 Capture 탭 — `✦ UI/접근성 리뷰 (Vision Multimodal)`

#### 목표
캡처된 페이지 스크린샷(`previewUrl` — Full-page 또는 Viewport)을 멀티모달 Vision 모델로 분석하여 **시각적 계층, 레이아웃/정렬 깨짐, WCAG 명암비·가독성, 접근성(a11y), UX 개선 포인트**를 구체적으로 피드백합니다.

#### ⚠️ 이미지 크기 최적화 설계 (필수)
Full-page PNG는 고해상도(예: `2560 × 7000px`, 4~10MB)가 될 수 있어 그대로 base64 전송 시:
- Anthropic Claude 5MB 이미지 제한 초과
- 불필요한 대용량 토큰 비용 및 느린 업로드 발생

따라서 **전용 이미지 전처리 유틸**을 추가합니다:

1. **`src/sidepanel/utils/aiImagePrep.ts` (신규 파일)**
   ```ts
   import type { AiImageAttachment } from '@shared/types/ai';

   export interface PreparedVisionImage {
     attachment: AiImageAttachment;
     width: number;
     height: number;
     byteSize: number;
     wasResized: boolean;
     wasCropped: boolean;
   }

   export async function prepareCaptureImageForVision(
     objectUrl: string,
     options?: {
       maxWidth?: number;   // default: 1280
       maxHeight?: number;  // default: 2400 (초장문 페이지 가독성 유지 상한)
       maxBytes?: number;   // default: 3_200_000 (Claude 5MB base64 여유 확보)
     },
   ): Promise<PreparedVisionImage>
   ```
   - 동작 순서:
     1. `new Image()`로 `objectUrl` 로드 (`img.naturalWidth`, `img.naturalHeight`)
     2. 가로가 `maxWidth(1280)` 초과 시 비율 유지 축소
     3. 축소 후에도 세로가 `maxHeight(2400)` 초과 시 상단 주요 영역(Above-the-fold + 핵심 본문) 기준으로 안전 스케일링/크롭하고 `wasCropped = true` 표시 (안내 문구로 프롬프트에 명시)
     4. `<canvas>`에 `#ffffff` 배경 채움 후 `drawImage` → `toDataURL('image/jpeg', quality)` (`quality`: `0.86` → `0.74` → `0.62` 순으로 `maxBytes` 이내로 자동 압축)
     5. `data:image/jpeg;base64,` 프리픽스 제거 후 `AiImageAttachment` 반환

2. **`src/shared/utils/aiPrompts.ts`** — `buildCaptureUiReviewPrompt` 추가
   ```ts
   export function buildCaptureUiReviewPrompt(
     capture: ScreenshotResult,
     options: PromptBuildOptions,
     imageMeta?: { width: number; height: number; wasCropped?: boolean },
   ): BuiltAiPrompt
   ```
   - `task`: `'capture-ui-review'`
   - `title`: `` `UI · 접근성 리뷰 · ${getShortUrlName(capture.url)}` ``
   - 시스템 프롬프트 출력 요구 구조:
     1. **첫인상 & 시각적 계층 요약** (장점 2가지 + 최우선 개선점 3가지)
     2. **레이아웃 · 정렬 · 여백 점검** (클리핑, 텍스트 잘림, 요소 겹침, 일관성)
     3. **접근성(a11y) & 가독성 점검** (WCAG 명암비, 폰트 크기, 버튼/터치 영역, 시각적 구분)
     4. **바로 적용 가능한 CSS/UI 개선 제안** (구체적 수치·스타일 예시 포함)

3. **`src/sidepanel/components/screenshot/ScreenshotPanel.tsx`**
   - Props에 `ai: AiAssistantState` 추가
   - 로컬 상태 `isPreparingAiImage` (`boolean`) 추가
   - `.cap-preview-actions` (다운로드 버튼 왼쪽)에 **`✦ UI/접근성 리뷰`** 버튼 추가:
     ```tsx
     <button
       type="button"
       className="ai-trigger-btn"
       disabled={isCapturing || isPreparingAiImage}
       onClick={() => void handleAiUiReview()}
       title="캡처된 화면을 멀티모달 AI로 분석해 레이아웃, 가독성, 접근성(a11y) 개선점을 제안합니다"
     >
       <span aria-hidden="true">✦</span>
       <span>{isPreparingAiImage ? '이미지 준비 중...' : 'UI 리뷰'}</span>
     </button>
     ```
   - `handleAiUiReview()`: `prepareCaptureImageForVision(previewUrl)` → `buildCaptureUiReviewPrompt(captureResult, ai.promptOptions, prepared)` → `ai.runBuiltPrompt(built, prepared.attachment)`

4. **`src/sidepanel/components/ai/AiResultDrawer.tsx`**
   - `session.image`가 있을 때 메타 배지 영역(`.ai-drawer-pills`)에 `🖼 이미지 첨부됨` 칩 표시
   - `프롬프트` 보기 탭에서 첨부된 이미지의 소형 썸네일(`max-height: 160px`)도 함께 표시해 사용자가 **어떤 이미지가 전송되었는지 투명하게 확인**할 수 있도록 개선

5. **`src/sidepanel/App.tsx`**
   - `<ScreenshotPanel activeTab={activeTab} connected={connected} capture={screenshotCapture} ai={aiAssistant} />`로 prop 연결

---

## 4. Phase 3 상세 설계: UX 완성도 고도화 (Polish & Power Features)

Phase 2 완료 후 아래 개선을 순차 적용해 완성본으로 마무리합니다.

### 4.1 `AiMarkdownView.tsx` 마크다운 테이블 렌더링 + 코드 블록 다운로드
- 현재 `AiMarkdownView.tsx`는 헤딩, 리스트, 인용구, 인라인 코드, 코드 블록을 지원합니다.
- **추가 항목**:
  - GFM 파이프 테이블 (`| 항목 | 상태 |` + `| --- | --- |`) 파싱 및 다크 모드 `.ai-md-table` 스타일
  - `CodeBlockCard`에 언어별 1클릭 **파일 다운로드** 버튼 추가 (`ts`/`tsx` → `.ts`, `js` → `.spec.js`, `md` → `.md`, `json` → `.json`) → Network `TS/Zod` 생성 코드나 Recorder `E2E 고도화` 코드를 바로 파일로 저장 가능

### 4.2 키보드 UX & 탭별 AI 분석 히스토리
- `AiSettingsModal` / `AiResultDrawer`: `Escape` 키로 닫기 지원
- `useAiAssistant.ts`: 최근 AI 분석 결과 최대 10건(메모리 내 세션 목록) 보관 → `AiResultDrawer` 상단에서 이전 분석 결과 전환(`◀ / ▶` 또는 드롭다운) 가능

### 4.3 (선택 확장) 로컬 LLM 프로바이더 (`Ollama` / `LM Studio`)
완전 오프라인·사내망 환경에서도 AI를 쓰고 싶은 사용자를 위해 `AiProvider`를 `'gemini' | 'openai' | 'claude' | 'ollama'`로 확장:
- `AiProviderConfig`에 `baseUrl?: string` 추가 (기본값 `http://localhost:11434`)
- `testConnection`: `GET ${baseUrl}/api/tags`로 로컬 설치 모델 목록 자동 조회 (API 키 불필요)
- `streamOllama`: OpenAI 호환 엔드포인트 `${baseUrl}/v1/chat/completions` 스트리밍 로직 재사용
- `public/manifest.json`의 `host_permissions`가 이미 `["<all_urls>"]`이므로 추가 권한 불필요 (단, Ollama 실행 시 `OLLAMA_ORIGINS="chrome-extension://*"` 안내 툴팁 제공)

---

## 5. Phase 4: 최종 검증 · 문서화 · 릴리스 체크리스트

### 5.1 자동화 테스트 & 빌드 검증
1. `npm run typecheck` — TypeScript 오류 0건 확인
2. AI 검증 스크립트 확장 실행:
   - `buildStorageSecurityAuditPrompt`: 실제 쿠키/토큰 원문 값이 `userPrompt`에 절대 포함되지 않는지(`!prompt.includes(secretValue)`) 단언 검증
   - `buildCaptureUiReviewPrompt`: 크롭 여부·메타데이터 포함 확인
   - 기존 Phase 1 테스트(`aiRedactor`, Network/Performance/Recorder 5종 프롬프트) 회귀 통과
3. 프로덕션 빌드 (Windows 환경 참고: Vite 빌드 시 `--configLoader runner` 사용):
   ```bash
   npx vite build --configLoader runner
   npx vite build --config vite.content.config.ts --configLoader runner
   ```

### 5.2 `README.md` 및 시각 자료 업데이트
- `README.md`에 **✨ AI Assistant (BYOK · 5개 전 모듈 통합)** 전용 섹션 추가:
  - 지원 제공자: Gemini / OpenAI / Claude (+ 선택적 Ollama)
  - 5개 모듈별 AI 기능 요약표:
    | 탭 | AI 기능 |
    | :--- | :--- |
    | **🌐 Network** | `✦ 에러 진단` / `✦ AI 분석`, `✦ TS/Zod` 타입·스키마·Mock 생성 |
    | **🗄️ Storage** | `✦ 보안 감사` (원문 값 미전송, 쿠키 속성·토큰 노출 진단) |
    | **⚡ Performance** | `✦ AI 최적화` (Core Web Vitals · 워터폴 · 느린 리소스 처방) |
    | **📸 Capture** | `✦ UI/접근성 리뷰` (멀티모달 Vision 레이아웃·대비율·a11y 분석) |
    | **🎬 Recorder** | `✦ E2E 고도화` (Locator·Assertion 리팩토링), `✦ 버그 리포트` (액션+네트워크 오류 결합) |
  - 프라이버시 보장 문구 갱신: *"AI 기능은 옵트인(BYOK)이며 API 키는 로컬에만 저장되고, 전송 전 민감 정보는 자동 마스킹됩니다. API 키 없이도 마스킹된 프롬프트 복사 기능을 사용할 수 있습니다."*
- `docs/screenshots/`에 AI 드로어/설정 화면 스크린샷 추가 (예: `06-ai-assistant.png`)

### 5.3 Git 규칙 (필수 확인)
- 이 저장소의 로컬 Git 작성자 이메일은 **`jang8584@gmail.com`**으로 설정되어 있습니다 (`git config --local user.email` 유지).
- `dist/`, `node_modules/`는 `.gitignore`에 의해 제외됩니다.

---

## 6. 다음 세션 / 다른 에이전트용 즉시 실행 프롬프트

다른 세션이나 새 에이전트에서 이어서 작업할 때 아래 문구를 그대로 전달하면 됩니다:

```text
docs/AI_INTEGRATION_PLAN.md를 읽고 현재 상태를 파악한 뒤, Phase 2(Storage 보안 감사 + Capture Vision UI/접근성 리뷰)와 Phase 3(마크다운 테이블·코드 다운로드·Esc 닫기·히스토리)을 구현하고, Phase 4(검증 스크립트·dist 빌드·README 업데이트)까지 마무리해 줘.
```
