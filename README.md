<div align="center">

<p><strong>한국어</strong> / <a href="./README.en.md" lang="en">English</a></p>

<img src="public/icons/icon128.png" alt="DevLens Logo" width="88" height="88" />

# DevLens

**Chrome Side Panel 기반 올인원 프론트엔드 개발자 도구 확장 프로그램**

Chrome 오른쪽 **Side Panel** 또는 **탭별 독립 새 창**에서 HTTP 응답을 비교하고, 스토리지를 편집하고, 페이지 성능을 측정하세요. 전체 페이지를 캡처하거나 사용자 동작을 녹화해 화면 검증이 포함된 테스트로 내보낼 수 있습니다.

<p>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-34D399?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/AI-Optional%20BYOK-10B981?style=flat-square" alt="Optional AI with your own API key" />
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Chrome-116%2B-34A853?style=flat-square" alt="Chrome 116+" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=0b1120" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Video-WebCodecs%20MP4-F97316?style=flat-square" alt="WebCodecs MP4" />
</p>

<br />

<img src="docs/screenshots/hero-showcase.png" alt="DevLens 5-Module Showcase" width="100%" />

</div>

---

상단 **AI** 옆의 **한 / EN** 버튼으로 표시 언어를 바꿀 수 있습니다. 선택은 사이드 패널과 독립 창에 함께 적용되고 다음 실행에도 유지됩니다. AI 답변 언어는 AI 설정에서 별도로 선택합니다.

## 🔒 로컬 처리와 선택형 AI

- **응답 비교와 Recorder 검증**은 브라우저 안에서 실행되며 API 키가 필요 없습니다.
- **AI 분석**을 실행하면 확장이 해당 작업의 프롬프트를 선택한 제공사(Gemini, OpenAI 또는 Claude)로 전송합니다. 예를 들어 Network 요청 진단에는 요청·응답 정보가 포함될 수 있습니다. AI 설정에 입력한 키는 브라우저의 `chrome.storage.local`에 저장됩니다.
- **민감정보 마스킹**은 기본으로 켜져 있습니다. AI 요청을 만들 때 비밀번호·토큰 필드를 가리고, 민감한 값의 경계를 구분하기 어려운 일반 텍스트 폼과 파일이 포함될 수 있는 multipart 본문은 생략합니다. Recorder는 비밀번호 입력을 타임라인과 내보낸 테스트 코드에서 기본으로 가립니다.

---

## ✨ 한눈에 보기

| 모듈 | 핵심 기능 | 주요 기술 |
| :--- | :--- | :--- |
| **🌐 Network** | 실시간 HTTP 요청/응답 캡처, **HTTP 상태·JSON 필드 비교**, JSON 트리 뷰어, 정적 파일 미리보기 | `chrome.debugger` (CDP) |
| **🗄️ Storage** | **Cookies · LocalStorage · SessionStorage** 조회, 검색, 추가/수정/삭제 및 전체 초기화 | `chrome.cookies`, Content Script |
| **⚡ Performance** | **TTFB · FCP · LCP · DCL · Load** 핵심 지표, Navigation 구간 워터폴, 느린 리소스 분석 | PerformanceObserver, Navigation/Resource Timing |
| **📸 Capture** | 스크롤 기반 **전체 페이지(Full-page) 고해상도 PNG 병합**, `fixed/sticky` 헤더 중복 방지 | `captureVisibleTab`, Offscreen Canvas |
| **🎬 Recorder** | 클릭·입력·이동·스크롤 녹화 및 재생, **문구·요소 표시 검증**, FastStart MP4 녹화, Playwright/Puppeteer 코드 생성 | WebCodecs `VideoEncoder`, `mp4-muxer`, `tabCapture` |
| **🪟 Workspace** | **브라우저 창·탭별 완전 독립 세션**, **새 창 분리(`↗`) / 오른쪽 다시 붙이기(`⇥`)**, 탭 전환 시 상태 유지 | `chrome.sidePanel`, `chrome.windows`, Port Hub |

---

## 🚀 기능별 상세 소개

### 1. 🌐 Network — 실시간 네트워크 인스펙터 & 정적 파일 미리보기

<table>
  <tr>
    <td width="56%" valign="top">
      <p><code>chrome.debugger</code>의 Chrome DevTools Protocol(CDP)을 활용해 요청 헤더부터 응답 바디, 정적 에셋 내용까지 실시간으로 검사합니다.</p>
      <ul>
        <li><strong>실시간 캡처 & 로그 제어</strong>: <code>캡처 시작 / 중지</code>, <code>Clear</code>, 페이지 이동 시 로그를 유지하는 <code>Preserve</code> 옵션 지원</li>
        <li><strong>강력한 검색 & 9종 리소스 필터</strong>: URL, HTTP Method(<code>GET</code>/<code>POST</code>), 상태 코드(<code>404</code>, <code>4xx</code>, <code>5xx</code>), 쿼리 파라미터·바디 검색 및 <code>All</code> / <code>Fetch/XHR</code> / <code>Doc</code> / <code>JS</code> / <code>CSS</code> / <code>Img</code> / <code>Media</code> / <code>Font</code> / <code>Other</code> 필터</li>
        <li><strong>상세 인스펙터</strong>의 <code>General</code>, <code>Headers</code>, <code>Payload</code>, <code>Preview</code>, <code>Response</code>, <code>응답 비교</code> 탭에서 요청을 검사합니다.</li>
        <li><strong>🖼️ 정적 파일 미리보기 (<code>Preview</code>)</strong>:
          <ul>
            <li><strong>이미지 / SVG</strong>: 체커보드 배경, 줌, 원본 해상도 확인</li>
            <li><strong>JS / CSS / HTML / JSON</strong>: 구문 강조(Syntax Highlighting), Pretty-print, 파일 내 검색, CSS 인라인 <strong>컬러 스와치</strong></li>
            <li><strong>폰트 / 미디어</strong>: 브라우저 내장 미리보기 및 캐시/URL 폴백 로딩</li>
          </ul>
        </li>
      </ul>
    </td>
    <td width="44%" align="center" valign="middle">
      <img src="docs/screenshots/01-network.png" alt="DevLens Network Tab & Static Asset Preview" width="340" />
    </td>
  </tr>
</table>

#### 두 API 응답 비교하기

1. 같은 브라우저 탭에서 두 요청을 캡처합니다. 첫 요청의 상세 패널에서 **응답 비교 → 기준으로 고정**을 누릅니다.
2. 목록에서 두 번째 요청을 선택합니다. HTTP 상태와 JSON 경로별 추가·삭제·타입·값 변경이 표시됩니다. 예를 들어 `"123"`에서 `123`으로 바뀌면 타입 변경이고, `null`이었던 필드가 사라지면 삭제입니다.
3. 매번 바뀌는 값은 **비교에서 제외할 JSON 필드명**에 `timestamp, requestId`처럼 입력합니다. 모든 깊이에서 해당 이름을 제외하며, 배열은 인덱스 순서로 비교합니다.

`Clear`를 누르거나 다른 브라우저 탭으로 전환하면 고정한 기준이 해제됩니다. 원본 JSON이 잘렸거나 본문을 읽을 수 없으면 HTTP 상태와 본문 비교가 어려운 이유를 표시합니다.

---

### 2. 🗄️ Storage — 쿠키 & 웹 스토리지 관리

<table>
  <tr>
    <td width="56%" valign="top">
      <p>현재 탭의 Origin 기준으로 브라우저 저장소 데이터를 한곳에서 조회하고 즉시 편집합니다.</p>
      <ul>
        <li><strong>3개 저장소 서브 탭</strong>: <code>Cookies</code>, <code>Local Storage</code>, <code>Session Storage</code></li>
        <li><strong>통합 검색 & 용량 표시</strong>: 키/값/도메인/경로 실시간 필터링, 항목 수 및 바이트 크기 표시</li>
        <li><strong>즉시 CRUD & 동기화</strong>: 항목 추가, 인라인 수정, 원클릭 복사, 개별 삭제, 확인 절차가 포함된 전체 초기화(<code>Clear All</code>)</li>
        <li><strong>쿠키 세부 속성 관리</strong>: <code>Domain</code>, <code>Path</code>, 만료 시각(<code>Expires</code> / <code>Session</code>), <code>Secure</code>, <code>HttpOnly</code>, <code>SameSite</code> 편집 지원</li>
      </ul>
    </td>
    <td width="44%" align="center" valign="middle">
      <img src="docs/screenshots/02-storage.png" alt="DevLens Storage Tab" width="340" />
    </td>
  </tr>
</table>

---

### 3. ⚡ Performance — 페이지 성능 및 리소스 분석

<table>
  <tr>
    <td width="56%" valign="top">
      <p>현재 페이지의 로딩 병목 구간과 Core Web Vitals 지표를 직관적인 카드와 워터폴 차트로 진단합니다.</p>
      <ul>
        <li><strong>핵심 로딩 지표 (KPI 카드 & 등급 표시)</strong>: <strong>TTFB</strong>, <strong>FCP</strong>, <strong>LCP</strong>(대상 요소 표시), <strong>DCL</strong>(DOMContentLoaded), <strong>Load Time</strong>의 <code>양호 / 주의 / 개선 필요</code> 시각화</li>
        <li><strong>Navigation Timing 구간 워터폴</strong>: <code>Redirect</code> → <code>DNS</code> → <code>TCP</code> → <code>TLS</code> → <code>TTFB 대기</code> → <code>응답 수신</code> → <code>DOM 처리</code> → <code>Load 이벤트</code> 구간별 소요 시간 및 프로토콜(<code>h2</code>/<code>h3</code>) 표시</li>
        <li><strong>리소스 요약 & 느린 리소스 TOP 10</strong>: 리소스 유형별 요청 수·전송 크기 집계 및 가장 느린 리소스 상세 확인</li>
        <li><strong>원클릭 재측정</strong>: <code>새로고침 후 재측정</code> 및 <strong>캐시 무시(Hard Reload)</strong> 옵션 지원</li>
      </ul>
    </td>
    <td width="44%" align="center" valign="middle">
      <img src="docs/screenshots/03-performance.png" alt="DevLens Performance Tab" width="340" />
    </td>
  </tr>
</table>

---

### 4. 📸 Capture — 전체 페이지(Full-page) 고해상도 캡처

<table>
  <tr>
    <td width="56%" valign="top">
      <p>스크롤이 긴 웹페이지도 잘림이나 고정 헤더 중복 없이 하나의 선명한 고해상도 PNG로 저장합니다.</p>
      <ul>
        <li><strong>전체 화면 & 현재 화면 캡처</strong>: 맨 위부터 끝까지 자동 스크롤 분할 캡처 후 <strong>Offscreen Canvas</strong>에서 고해상도(DPR 유지) 단일 PNG로 병합</li>
        <li><strong>고정 헤더(<code>fixed</code> / <code>sticky</code>) 중복 방지</strong>: <code>position: fixed</code> 헤더는 첫 화면에만 유지하고 이후 영역에서 임시 숨김 처리하며, <code>sticky</code> 요소도 자동 조정 후 캡처 완료·취소 시 페이지 원상 복원</li>
        <li><strong>실시간 진행률 & 취소</strong>: 준비 → 분할 캡처 → 복원 → 병합 단계별 진행률 표시 및 중간 취소 지원</li>
        <li><strong>미리보기 워크스페이스</strong>: <code>폭 맞춤</code>, <code>100%</code>, <code>− / +</code> 줌 컨트롤, 해상도·DPR·병합 영역 수 배지, 새 탭 열기 및 PNG 다운로드</li>
      </ul>
    </td>
    <td width="44%" align="center" valign="middle">
      <img src="docs/screenshots/04-capture.png" alt="DevLens Full-Page Capture Tab" width="340" />
    </td>
  </tr>
</table>

---

### 5. 🎬 Recorder — 액션 녹화 · 즉시 재생 · MP4 영상 공유 · 테스트 코드 생성

<table>
  <tr>
    <td width="56%" valign="top">
      <p>사용자 시나리오를 타임라인으로 기록하고, 브라우저에서 바로 재현하거나 팀원 공유용 <strong>MP4 동영상</strong> 및 <strong>E2E 테스트 코드</strong>로 내보냅니다.</p>
      <ul>
        <li><strong>녹화 제어 & DOM 타임라인</strong>: 시작 / 일시정지 / 재개 / 정지 제어, 클릭(CSS Selector·텍스트·좌표), 입력/변경(<strong>비밀번호 자동 마스킹</strong>), URL/SPA 이동, 스크롤 기록 및 필터 검색</li>
        <li><strong>▶ 브라우저 즉시 재생</strong>: 기록된 액션을 현재 탭에서 <code>0.5x / 1x / 2x</code> 배속으로 자동 재현하며 스텝별 성공·경고·실패 하이라이트</li>
        <li><strong>🎥 화면 영상 녹화 (<code>.mp4</code> 권장 / <code>.webm</code>)</strong>:
          <ul>
            <li><strong>표준 FastStart MP4 (H.264)</strong>: WebCodecs <code>VideoEncoder</code> + <code>mp4-muxer</code>(<code>ftyp → moov → mdat</code>)로 <strong>Windows 기본 미디어 플레이어</strong>·Chrome·Mac·모바일·Slack 호환</li>
            <li><strong>짝수 해상도 정규화 & 2프레임 자가 검증</strong>: 홀수 탭 해상도를 자동 짝수화하고, GPU 이슈 시 Chrome 내장 OpenH264 소프트웨어 인코더로 자동 폴백</li>
            <li><strong>WebM</strong>: EBML <code>Duration</code> 메타데이터 자동 보정 포함</li>
          </ul>
        </li>
        <li><strong>📤 코드 & JSON 내보내기</strong>: <strong>Playwright</strong> / <strong>Puppeteer</strong> 테스트 코드 및 JSON 복사·<code>.spec.js</code> 다운로드</li>
      </ul>
    </td>
    <td width="44%" align="center" valign="middle">
      <img src="docs/screenshots/05-recorder.png" alt="DevLens Action & Video Recorder Tab" width="340" />
    </td>
  </tr>
</table>

#### 저장 버튼을 누른 뒤 완료 문구 검증하기

1. 저장 버튼을 클릭하는 동작을 녹화하고 **정지** 또는 **일시정지**를 누릅니다.
2. **검증 추가**를 눌러 저장 버튼을 클릭한 단계를 선택합니다. **화면에 문구 표시**를 고르고 기대 문구에 `저장 완료`를 입력한 뒤 **검증 단계 저장**을 누릅니다.
3. 녹화를 정지한 상태에서 **재생**을 누릅니다. DevLens는 저장 버튼을 클릭한 뒤 최대 5초 동안 문구를 기다립니다. 성공하면 다음 단계로 넘어가고, 실패하면 그 자리에서 멈춥니다.

문구 검색 범위를 좁히려면 CSS 선택자에 `[role="status"]`처럼 입력하세요. 첫 번째 일치 요소에서 문구를 찾으며, 선택자를 비우면 페이지 본문 전체를 확인합니다. **요소 표시** 조건은 지정한 요소가 화면에 표시되는지 검사합니다. 두 조건 모두 JSON과 Playwright·Puppeteer 테스트 코드에 포함됩니다.

---

### 6. 🪟 멀티 윈도우 & 탭별 독립 워크스페이스

- **창·탭별 완전 독립 격리**: 여러 Chrome 창이나 탭에서 DevLens를 동시에 열어도 각 탭의 네트워크·스토리지·성능·캡처·녹화 데이터가 서로 섞이지 않습니다.
- **새 창 분리 (`↗ 새 창`) & 다시 붙이기 (`⇥ 오른쪽 붙이기`)**:
  - 상단 헤더의 `↗ 새 창` 버튼으로 현재 탭에 고정(`Tab #ID 고정`)된 독립 팝업 창을 탭마다 여러 개 띄울 수 있습니다.
  - 분리된 창에서 `⇥ 오른쪽 붙이기`를 누르면 원래 브라우저 창의 오른쪽 Side Panel로 현재 보던 기능 탭 그대로 복귀합니다.
- **상태 유지 다크 모드 UI**: 5개 기능 탭을 오가도 필터, 검색어, 스크롤 위치, 줌, 입력 폼 상태가 초기화되지 않습니다.

---

## 🏗️ 아키텍처 & 프로젝트 구조

```mermaid
flowchart LR
    subgraph UI["Side Panel / Detached Window (React 19)"]
        NP["Network"]
        SP["Storage"]
        PP["Performance"]
        CP["Capture"]
        RP["Recorder + WebCodecs MP4"]
    end

    subgraph BG["Background Service Worker (MV3)"]
        HUB["PortHub (Window / Tab Isolation)"]
        RTR["Message Router"]
        MGR["Managers: Network(CDP) · Storage · Perf · Capture · Recorder · Replay · DetachedWindow"]
    end

    subgraph PAGE["Target Web Page"]
        CS["Content Script (DOM Recorder · Replayer · Perf · Scroll)"]
    end

    subgraph OFF["Offscreen Document"]
        OC["Offscreen Canvas PNG Stitcher"]
    end

    UI <-->|"chrome.runtime.Port / Message"| HUB
    HUB <--> RTR
    RTR <--> MGR
    MGR <-->|"chrome.tabs / scripting / debugger"| CS
    MGR <-->|"chrome.offscreen"| OC
```

```text
dev-lens/
├── LICENSE                        # MIT License
├── README.md                      # 프로젝트 문서
├── docs/screenshots/              # README 기능별 실제 UI 스크린샷
├── public/
│   ├── manifest.json              # Chrome Manifest V3 매니페스트 & 권한 설정
│   └── icons/                     # 확장 프로그램 아이콘 (16 / 32 / 48 / 128px)
├── sidepanel.html                 # Side Panel 및 분리 창 엔트리 HTML
├── offscreen.html                 # 전체 화면 캡처 병합용 Offscreen Document HTML
├── vite.config.ts                 # Side Panel / Background / Offscreen 빌드 설정
├── vite.content.config.ts         # Content Script IIFE 단일 번들 빌드 설정
└── src/
    ├── background/                # MV3 Service Worker
    │   ├── index.ts               # 확장 초기화 및 사이드패널 동작 등록
    │   ├── portHub.ts             # 창·탭별 연결 포트 격리 관리
    │   ├── router.ts              # 기능별 메시지 라우팅
    │   ├── networkCapture.ts      # chrome.debugger (CDP) 네트워크 캡처
    │   ├── storageManager.ts      # 쿠키 & 웹 스토리지 관리
    │   ├── performanceManager.ts  # 성능 수집 및 Hard Reload 재측정
    │   ├── screenshotManager.ts   # 전체 화면 분할 캡처 오케스트레이션
    │   ├── recorderManager.ts     # 탭별 액션 녹화 세션 관리
    │   ├── replayManager.ts       # 기록된 액션 순차 재생 오케스트레이션
    │   └── detachedWindowManager.ts # 탭 고정 독립 새 창 관리
    ├── content/                   # 웹페이지 주입 Content Script
    │   ├── actionRecorder.ts      # 클릭·입력·네비게이션·스크롤 감지
    │   ├── actionReplayer.ts      # DOM 액션 자동 재현 엔진
    │   ├── selectorGenerator.ts   # 안정적 CSS Selector 생성기
    │   ├── performanceMonitor.ts  # Navigation / Paint / LCP / Resource 수집
    │   └── screenshotController.ts # 스크롤 제어 및 fixed/sticky 요소 임시 처리
    ├── offscreen/
    │   └── main.ts                # 분할 캡처 이미지 고해상도 Canvas 병합
    ├── shared/                    # 공용 타입 · 메시징 프로토콜 · 유틸리티
    │   ├── messaging/
    │   ├── types/
    │   └── utils/                 # 파서, 정적 프리뷰, 코드 생성기, 캡처 스토어
    └── sidepanel/                 # React 19 다크 모드 UI
        ├── App.tsx                # 5개 모듈 통합 셸 & 새 창/도킹 제어
        ├── components/            # network / storage / performance / screenshot / recorder
        ├── hooks/                 # 모듈별 상태 관리 커스텀 훅
        ├── utils/
        │   └── tabVideoRecorder.ts # WebCodecs H.264 + mp4-muxer & WebM 녹화 엔진
        └── styles/global.css      # 다크 모드 DevTools 스타일시트
```

---

## 🛠️ 설치 및 실행 방법

### 사전 요구 사항
- **Node.js** 18 이상
- **Google Chrome** 116 이상 (Manifest V3 Side Panel · WebCodecs 지원)

### 1. 저장소 클론 및 빌드

```bash
git clone https://github.com/jangjaeyong/dev-lens.git
cd dev-lens
npm install
npm run build
```

> 빌드가 완료되면 프로젝트 루트의 `dist/` 폴더에 로드 가능한 확장 프로그램 번들이 생성됩니다.

### 2. Chrome에 확장 프로그램 로드

1. Chrome 주소창에 `chrome://extensions` 입력 후 이동
2. 우측 상단의 **개발자 모드(Developer mode)** 활성화
3. 좌측 상단의 **압축해제된 확장 프로그램을 로드합니다(Load unpacked)** 클릭
4. 빌드된 **`dist/` 폴더** 선택
5. Chrome 툴바에서 **DevLens 아이콘**을 클릭하면 오른쪽 Side Panel이 열립니다.

이미 `dist/`를 로드했다면 새로 빌드한 뒤 `chrome://extensions`에서 DevLens 카드의 **새로고침**을 누르세요. 열어 둔 테스트 페이지도 새로고침하면 최신 Content Script가 적용됩니다.

### 개발 스크립트

| 명령어 | 설명 |
| :--- | :--- |
| `npm run typecheck` | TypeScript 정적 타입 검사 (`src` + Vite 설정) |
| `npm test` | 언어 전환과 설정 유지, 응답 비교, Recorder 검증·중지, AI 마스킹, Storage, 캡처, 빌드 회귀 테스트 |
| `npm run build` | 타입 검사 후 Side Panel, Background, Offscreen, Content Script 전체 프로덕션 빌드 |
| `npm run build:watch` | 소스 변경 시 Content Script를 포함한 확장 프로그램 전체 자동 빌드 |

---

## 🔐 Chrome Manifest V3 권한 안내

확장이 요청하는 권한과 각 권한을 사용하는 기능은 다음과 같습니다.

| 권한 | 사용 목적 |
| :--- | :--- |
| `sidePanel` | 브라우저 오른쪽 Side Panel UI 표시 및 재도킹(`chrome.sidePanel.open`) |
| `tabs` / `activeTab` | 활성 탭 컨텍스트 추적, 탭별 세션 격리, 뷰포트 캡처 |
| `<all_urls>` | 일반 `http://` · `https://` 페이지 전체 화면 캡처, 스토리지/쿠키 접근 및 정적 에셋 미리보기 |
| `scripting` | 성능 측정, 전체 화면 스크롤 제어, 액션 녹화/재생용 Content Script 연동 |
| `debugger` | Network 탭의 실시간 HTTP 요청/응답 및 응답 바디 캡처(CDP) |
| `cookies` | Storage 탭에서 현재 Origin 쿠키 조회·추가·수정·삭제 |
| `storage` | 재도킹 시 현재 기능 탭 복원 등 확장 프로그램 세션 상태 저장 |
| `offscreen` | 전체 화면 캡처 분할 이미지를 고해상도 단일 PNG로 병합하는 Offscreen Canvas 실행 |
| `tabCapture` | Recorder 탭에서 현재 브라우저 탭 화면을 바로 MP4/WebM 동영상으로 녹화 |

---

## 📌 참고 사항

- **브라우저 보호 페이지 제한**: `chrome://`, `edge://`, 새 탭(`chrome://newtab`), Chrome Web Store 등 Chrome 보안 정책상 스크립트 주입이 차단된 페이지에서는 `Restricted` 상태로 표시되며 일반 `http://` 또는 `https://` 웹페이지에서 모든 기능을 사용할 수 있습니다.
- **Network 캡처 안내**: Network 캡처를 활성화하면 Chrome 보안 정책에 따라 탭 상단에 *"DevLens이(가) 이 브라우저를 디버깅하기 시작했습니다"* 알림 배너가 표시되며, 캡처를 중지하면 즉시 해제됩니다.
- **화면 녹화 팁**: 툴바 아이콘으로 DevLens를 연 탭에서는 `tabCapture`로 별도 팝업 없이 즉시 녹화가 시작되며, 다른 탭으로 이동한 경우 Chrome 기본 화면/탭 선택 창으로 자연스럽게 전환됩니다.

---

## 📄 라이선스

이 프로젝트는 **[MIT License](./LICENSE)**에 따라 자유롭게 사용·수정·배포할 수 있습니다.
