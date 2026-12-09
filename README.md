<div align="center">

# 🔍 DevLens

**Chrome Side Panel 기반 올인원 프론트엔드 개발자 도구 확장 프로그램**

네트워크 캡처·정적 파일 미리보기 · 스토리지 편집 · 성능 분석 · 전체 화면 캡처 · 브라우저 액션 녹화/재생/MP4 영상 공유를  
Chrome 오른쪽 **Side Panel** 또는 **탭별 독립 새 창**에서 바로 사용하세요.

<p>
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Chrome-116%2B-34A853?style=flat-square" alt="Chrome 116+" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=0b1120" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Video-WebCodecs%20MP4-F97316?style=flat-square" alt="WebCodecs MP4" />
</p>

</div>

---

## ✨ 한눈에 보기

| 모듈 | 핵심 기능 | 주요 기술 |
| :--- | :--- | :--- |
| **🌐 Network** | 실시간 HTTP 요청/응답 캡처, JSON 트리 뷰어, **이미지·JS·CSS·HTML·폰트 정적 파일 미리보기** | `chrome.debugger` (CDP) |
| **🗄️ Storage** | **Cookies · LocalStorage · SessionStorage** 조회, 검색, 추가/수정/삭제 및 전체 초기화 | `chrome.cookies`, Content Script |
| **⚡ Performance** | **TTFB · FCP · LCP · DCL · Load** 핵심 지표, Navigation 구간 워터폴, 느린 리소스 분석 | PerformanceObserver, Navigation/Resource Timing |
| **📸 Capture** | 스크롤 기반 **전체 페이지(Full-page) 고해상도 PNG 병합**, `fixed/sticky` 헤더 중복 방지 | `captureVisibleTab`, Offscreen Canvas |
| **🎬 Recorder** | 클릭·입력·이동·스크롤 녹화, **브라우저 즉시 재생**, **표준 FastStart MP4 영상 녹화**, **Playwright/Puppeteer 코드 생성** | WebCodecs `VideoEncoder`, `mp4-muxer`, `tabCapture` |
| **🪟 Workspace** | **브라우저 창·탭별 완전 독립 세션**, **새 창 분리(`↗`) / 오른쪽 다시 붙이기(`⇥`)**, 탭 전환 시 상태 유지 | `chrome.sidePanel`, `chrome.windows`, Port Hub |

---

## 🚀 기능별 상세 소개

### 1. 🌐 Network — 실시간 네트워크 인스펙터 & 정적 파일 미리보기

> `chrome.debugger`의 Chrome DevTools Protocol(CDP)을 활용해 요청 헤더부터 응답 바디, 정적 에셋 내용까지 실시간으로 검사합니다.

- **실시간 캡처 & 로그 제어**
  - `캡처 시작 / 중지`, `Clear`, 페이지 이동 시 로그를 유지하는 `Preserve` 옵션 지원
- **강력한 검색 & 9종 리소스 필터**
  - URL, HTTP Method(`GET`/`POST`), 상태 코드(`404`, `4xx`, `5xx`), 쿼리 파라미터·바디 텍스트 실시간 검색
  - `All`, `Fetch/XHR`, `Doc`, `JS`, `CSS`, `Img`, `Media`, `Font`, `Other` 카테고리 필터 및 카운트 배지
- **상세 인스펙터 5개 탭 (`General` · `Headers` · `Payload` · `Preview` · `Response`)**
  - 요청/응답 헤더 접기·복사, Query String / Form / JSON 요청 바디 파싱
  - JSON 응답 자동 포맷팅 및 인터랙티브 **JSON 트리 뷰어**
- **🖼️ 정적 파일 미리보기 (`Preview` 탭)**
  - **이미지 / SVG**: 체커보드 배경, 확대/축소, 원본 해상도 확인
  - **JS / CSS / HTML / JSON**: 구문 강조(Syntax Highlighting), **Pretty-print(줄바꿈 정렬)**, 파일 내 텍스트 검색, CSS 인라인 **컬러 스와치**
  - **폰트 / 오디오 / 비디오**: 브라우저 내장 미리보기 및 캐시/URL 폴백 로딩

---

### 2. 🗄️ Storage — 쿠키 & 웹 스토리지 관리

> 현재 탭의 Origin 기준으로 브라우저 저장소 데이터를 한곳에서 조회하고 즉시 편집합니다.

- **3개 저장소 서브 탭**: `Cookies`, `Local Storage`, `Session Storage`
- **통합 검색 & 용량 표시**: 키/값 실시간 필터링, 저장소별 항목 개수 및 바이트 크기 표시
- **즉시 CRUD & 동기화**
  - 항목 추가, 인라인 수정, 개별 삭제, 확인 절차가 포함된 전체 초기화(`Clear All`)
  - **쿠키 세부 속성 관리**: `Domain`, `Path`, `Expires/Max-Age`, `Secure`, `HttpOnly`, `SameSite` 편집 지원

---

### 3. ⚡ Performance — 페이지 성능 및 리소스 분석

> 현재 페이지의 로딩 병목 구간과 Core Web Vitals 지표를 직관적인 카드와 워터폴 차트로 진단합니다.

- **핵심 로딩 지표 (KPI 카드 & 등급 표시)**
  - **TTFB** (Time to First Byte), **FCP** (First Contentful Paint), **LCP** (Largest Contentful Paint + 대상 요소 표시), **DCL** (DOMContentLoaded), **Load Time**
  - 지표별 `양호 / 주의 / 개선 필요` 임계값 기준 컬러 바 시각화
- **Navigation Timing 구간 워터폴**
  - `Redirect` → `DNS` → `TCP` → `TLS` → `TTFB 대기` → `응답 수신` → `DOM 처리` → `Load 이벤트` 구간별 소요 시간 비율 표시
  - Navigation Type(`Navigate`, `Reload` 등) 및 프로토콜(`h2`, `h3` 등) 뱃지 표시
- **리소스 요약 & 느린 리소스 분석**
  - 리소스 유형별 요청 수·전송 크기 집계 및 로딩이 가장 느린 리소스 목록 확장 검사
- **원클릭 재측정**: `새로고침 후 재측정` 및 **캐시 무시(Hard Reload)** 옵션 지원

---

### 4. 📸 Capture — 전체 페이지(Full-page) 고해상도 캡처

> 스크롤이 긴 웹페이지도 잘림이나 고정 헤더 중복 없이 하나의 선명한 고해상도 PNG로 저장합니다.

- **전체 화면 캡처 & 현재 화면 캡처**
  - 페이지 맨 위부터 끝까지 자동 스크롤하며 영역별 캡처 후 **Offscreen Canvas**에서 고해상도(DPR 유지) 단일 PNG로 병합
  - 현재 뷰포트만 즉시 찍는 `현재 화면만` 모드 지원
- **고정 헤더(`fixed` / `sticky`) 중복 방지**
  - `position: fixed` 헤더는 첫 화면에만 유지하고 이후 영역에서 임시 숨김 처리
  - `position: sticky` 요소는 중복 렌더링되지 않도록 임시 조정 후 캡처 완료·취소 시 페이지 원래 상태로 완벽 복원
- **미리보기 & 다운로드 워크스페이스**
  - 실시간 진행률(준비 → 분할 캡처 → 복원 → 병합) 표시 및 중간 취소 지원
  - `폭 맞춤`, `100%`, `− / +` 줌 컨트롤, 새 탭 크게 보기, 원클릭 PNG 다운로드

---

### 5. 🎬 Recorder — 액션 녹화 · 즉시 재생 · MP4 영상 공유 · 테스트 코드 내보내기

> 사용자 시나리오를 타임라인으로 기록하고, 브라우저에서 바로 재현하거나 팀원 공유용 **MP4 동영상** 및 **E2E 테스트 코드**로 내보냅니다.

- **녹화 제어 & 이벤트 타임라인**
  - `녹화 시작` / `일시정지` / `재개` / `정지` 제어 및 실시간 경과 타이머
  - **클릭(Click)**: 안정적인 CSS Selector 자동 생성, 요소 텍스트, 클릭 좌표 기록
  - **입력/변경(Input / Change)**: 입력 필드 Selector·값 기록 (**비밀번호 필드 자동 마스킹 옵션** 제공)
  - **이동/스크롤(Navigation / Scroll)**: URL 이동, SPA 라우팅, 해시 변경, 스크롤 위치 디바운스 기록
  - 타임라인 검색, 이벤트 타입 필터, 개별 스텝 삭제 지원
- **▶ 브라우저 즉시 재생 (In-browser Replay)**
  - 기록된 액션 시퀀스를 현재 탭에서 `0.5x / 1x / 2x` 배속으로 자동 재실행
  - 재생 진행률 바와 스텝별 성공/경고/실패 상태를 실시간으로 하이라이트
- **🎥 화면 영상 녹화 및 공유 (`.mp4` 권장 / `.webm`)**
  - **표준 FastStart MP4 (H.264)**: WebCodecs `VideoEncoder` + `mp4-muxer`(`ftyp → moov → mdat`)로 비단편화 표준 MP4를 생성하여 DevLens 내부, **Windows 기본 미디어 플레이어**, macOS QuickTime, 모바일, Slack 등 어디서나 바로 재생
  - **짝수 해상도 정규화 & 2프레임 자가 검증**: Side Panel로 인한 홀수 탭 해상도를 자동 짝수화하고, 녹화 전 2프레임 왕복 검증을 거쳐 GPU 호환성 문제 시 Chrome 내장 OpenH264 소프트웨어 인코더로 자동 폴백
  - **WebM 포맷 지원**: EBML `Duration` 메타데이터 자동 보정 포함
  - DevLens 내부 플레이어 즉시 재생, 해상도/길이/크기/코덱 표시, 새 탭 보기 및 파일 다운로드
- **📤 코드 & JSON 내보내기**
  - 기록된 액션 시퀀스 **JSON** 복사 및 다운로드
  - 실행 가능한 **Playwright** / **Puppeteer** 테스트 코드 자동 변환, 클립보드 복사 및 `.spec.js` 다운로드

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
├── public/
│   └── manifest.json              # Chrome Manifest V3 매니페스트 & 권한 설정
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

### 개발 스크립트

| 명령어 | 설명 |
| :--- | :--- |
| `npm run typecheck` | TypeScript 정적 타입 검사 (`src` + Vite 설정) |
| `npm run build` | 타입 검사 후 Side Panel, Background, Offscreen, Content Script 전체 프로덕션 빌드 |
| `npm run build:watch` | 메인 번들 변경 감지 자동 빌드 |

---

## 🔐 Chrome Manifest V3 권한 안내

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
