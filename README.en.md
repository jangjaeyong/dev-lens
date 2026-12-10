<div align="center">

<p><a href="./README.md" lang="ko">한국어</a> / <strong>English</strong></p>

<img src="public/icons/icon128.png" alt="DevLens Logo" width="88" height="88" />

# DevLens

**Front-end developer tools for the Chrome side panel**

Compare HTTP responses, edit browser storage, and measure page performance in the **side panel** or a **separate window pinned to a tab**. Capture a full-page screenshot or record a user flow and export it as a test that checks what appears on screen.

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

Use **한 / EN** next to **AI** to switch the interface language. The preference applies to the side panel and detached windows and is remembered the next time you open DevLens. Choose the AI response language separately in AI settings.

## 🔒 Local processing and optional AI

- **Response comparison and Recorder assertions** run in the browser. Both work without an API key.
- When you run an **AI analysis**, DevLens sends the prompt for that task to the provider you selected (Gemini, OpenAI, or Claude). A Network diagnosis, for example, may include request and response data. Keys entered in AI settings are stored in `chrome.storage.local`.
- **Sensitive data masking** is on by default. DevLens masks password and token fields when building AI requests. It omits multipart bodies that may contain files and plain-text forms whose sensitive values cannot be separated reliably. Recorder also masks password inputs in the timeline and exported tests by default.

## ✨ At a glance

| Module | What you can do | Main APIs |
| --- | --- | --- |
| Network | Capture HTTP traffic, compare status codes and JSON fields, explore JSON trees, and preview static assets. | `chrome.debugger` (CDP) |
| Storage | Search, create, edit, delete, or clear cookies, local storage, and session storage. | `chrome.cookies`, content script |
| Performance | Inspect TTFB, FCP, LCP, DOMContentLoaded, and load time. Find slow resources in the navigation waterfall. | PerformanceObserver, Navigation Timing, Resource Timing |
| Capture | Save a full-page PNG and avoid repeating fixed or sticky headers. | `captureVisibleTab`, offscreen canvas |
| Recorder | Record and replay actions, assert that text or an element appears, record FastStart MP4, and export Playwright or Puppeteer tests. | WebCodecs `VideoEncoder`, `mp4-muxer`, `tabCapture` |
| Workspace | Detach the side panel into a window pinned to a tab, then dock it again. Each inspected tab has its own session. | `chrome.sidePanel`, `chrome.windows`, Port Hub |

## 🚀 Features

### 1. 🌐 Network

Start or stop capture, clear the log, or enable **Preserve** to keep requests during navigation. Search by URL, HTTP method, status, query parameter, or body. Switch between All, Fetch/XHR, Doc, JS, CSS, Img, Media, Font, and Other.

Open a request to inspect its General, Headers, Payload, Preview, Response, and response comparison tabs. Preview images and SVGs with zoom and a transparency grid. JS, CSS, HTML, and JSON previews support highlighting, pretty-printing, and search. CSS previews include color swatches. Font and media previews use the browser, cached data, or the asset URL.

<img src="docs/screenshots/01-network.png" alt="Network request inspector and static asset preview" width="340" />

#### Compare two API responses

1. Capture two requests in the same browser tab. In the first request, open **Compare** and select **Pin as baseline**.
2. Select the second request from the list. DevLens compares HTTP status codes and lists additions, removals, type changes, and value changes by JSON path. A change from `"123"` to `123` is a type change. A field that held `null` and is now missing is a removal.
3. To skip values that change each time, enter field names such as `timestamp, requestId` in the exclusion field. Names apply at every depth. Arrays are compared by index.

Clearing the log or switching browser tabs releases the baseline. If the captured JSON is truncated or unavailable, DevLens shows the HTTP status and explains why it cannot compare the bodies.

### 2. 🗄️ Storage

Inspect **Cookies**, **Local Storage**, or **Session Storage** for the current tab's origin. Filter keys and values, inspect entry counts and sizes, copy individual values, or edit them inline. Clearing an entire storage area asks for confirmation.

The cookie editor supports domain, path, session or expiry time, Secure, HttpOnly, and SameSite attributes.

<img src="docs/screenshots/02-storage.png" alt="Storage inspector with an editable cookie list" width="340" />

### 3. ⚡ Performance

View TTFB, FCP, LCP (including its target element), DOMContentLoaded, and load time with ratings. The navigation waterfall breaks down redirects, DNS, TCP, TLS, time to first byte, response download, DOM processing, and load events. It also shows the protocol in use.

The resource summary groups request counts and transfer sizes by type and lists the ten slowest resources. Remeasure after a reload, or select **Hard Reload** to bypass the cache.

<img src="docs/screenshots/03-performance.png" alt="Performance metrics and navigation waterfall" width="340" />

### 4. 📸 Capture

Capture the viewport or the full page. DevLens scrolls through the page and stitches the slices into a PNG at the original device pixel ratio (DPR). It hides repeated fixed elements after the first slice and adjusts sticky elements during capture.

Follow progress or cancel while capturing. DevLens restores the scroll position and adjusted elements during cleanup. The preview shows resolution, DPR, and slice count. Fit the image to the panel, view it at 100%, zoom, open it in a new tab, or download it.

<img src="docs/screenshots/04-capture.png" alt="Full-page screenshot preview with zoom and download controls" width="340" />

### 5. 🎬 Recorder

Record, pause, resume, and stop a user flow. The searchable timeline captures clicks (selector, text, and coordinates), input and change events, page and SPA navigation, and scrolls. Replay at 0.5×, 1×, or 2× speed and inspect each step's result.

- **Video**. Record a FastStart H.264 MP4 with WebCodecs and `mp4-muxer`. DevLens writes `ftyp → moov → mdat`, rounds frame dimensions to even numbers, and checks two encoded frames. If hardware encoding fails, it can fall back to software H.264. WebM recording includes an EBML duration correction.
- **Test exports**. Preview or copy the recorded sequence as JSON or generate a Playwright or Puppeteer `.spec.js` file.

<img src="docs/screenshots/05-recorder.png" alt="Recorder timeline, video, and test export controls" width="340" />

#### Check that a confirmation appears after saving

1. Record the click on your application's Save button, then stop or pause recording.
2. Select **Add assertion**, select the Save click as the preceding step, and choose the condition for visible text. Enter the confirmation text exactly as your application displays it (for example, `Saved`), then save the assertion.
3. Stop recording before replaying the flow. After clicking Save, DevLens waits up to five seconds for the text. Replay continues on success and stops at the failed assertion on timeout.

To narrow the search, enter a CSS selector such as `[role="status"]`. DevLens checks the first matching element. Leaving the selector empty for a text assertion searches the page body. Choose element visibility to check whether a specific element appears. Both conditions are included in JSON, Playwright, and Puppeteer exports.

### 6. 🪟 Working across windows and tabs

Each inspected tab has its own network, storage, performance, capture, and recording data. Use the header's **New window** button to detach DevLens into a window pinned to the current tab. You can open multiple pinned windows. Use **Dock** in a detached window to return to the original browser window and feature tab. Switching between the five feature tabs preserves their UI state, including filters, scroll positions, zoom, and forms.

## 🏗️ Architecture and project layout

```mermaid
flowchart TD
    UI["React side panel or detached window"] <-->|"Port and messages"| BG["MV3 service worker and message router"]
    BG <-->|"Tab and window sessions"| Managers["Feature managers"]
    Managers <-->|"Page inspection and replay"| CS["Content script"]
    Managers <-->|"Screenshot stitching"| Canvas["Offscreen canvas"]
```

| Path | Purpose |
| --- | --- |
| `public/manifest.json`, `public/icons/` | MV3 manifest and extension icons at 16, 32, 48, and 128 px |
| `sidepanel.html`, `offscreen.html` | Entry pages for the panel or detached window and for offscreen rendering |
| `vite.config.ts`, `vite.content.config.ts` | Extension build and standalone classic content script bundle |
| `src/background/` | Service worker initialization, window and tab ports, request routing, and feature managers for network capture, storage, performance, screenshots, recording, replay, and docking |
| `src/content/` | Action recording and replay, CSS selector generation, performance monitoring, scroll control, and fixed/sticky element handling |
| `src/offscreen/main.ts` | Canvas-based image stitching |
| `src/shared/` | Shared types, the messaging protocol, parsers, export utilities, and capture storage |
| `src/sidepanel/` | React UI in `App.tsx`, feature components and hooks, styles, and the video recorder in `utils/tabVideoRecorder.ts` |
| `docs/screenshots/` | Screenshots used in both READMEs |

## 🛠️ Installation and development

### Requirements

- Node.js 18 or later
- Google Chrome 116 or later

### 1. Clone and build

```bash
git clone https://github.com/jangjaeyong/dev-lens.git
cd dev-lens
npm install
npm run build
```

The build creates a loadable extension in the project's `dist/` directory.

### 2. Load the unpacked extension

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode**.
3. Select **Load unpacked** and choose the **`dist/` directory**.
4. Click the DevLens toolbar icon to open the side panel.

If you have already loaded `dist/`, rebuild and click **Reload** on the DevLens card at `chrome://extensions`. Reload any open test page to pick up the latest content script.

### Development commands

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Type-check the source and Vite configuration. |
| `npm test` | Test language switching and persistence, response comparison, Recorder assertions and cancellation, AI masking, storage, capture, and builds. |
| `npm run build` | Type-check and build the side panel, background worker, offscreen document, and content script for production. |
| `npm run build:watch` | Rebuild the extension, including the content script, when source files change. |

## 🔐 Manifest V3 permissions

| Permission | Use |
| --- | --- |
| `sidePanel` | Open or dock the panel with `chrome.sidePanel.open`. |
| `tabs` / `activeTab` | Track the inspected tab, isolate sessions, and capture its viewport. |
| `<all_urls>` | Access ordinary HTTP(S) pages for screenshots, storage, cookies, and asset previews. |
| `scripting` | Run page-side measurements, screenshot controls, and recording or replay actions. |
| `debugger` | Capture HTTP requests, responses, and response bodies through CDP. |
| `cookies` | Read and edit cookies for the inspected site. |
| `storage` | Keep extension settings and session state, including the feature tab to restore when docking. |
| `offscreen` | Create an offscreen canvas to stitch screenshot slices into a PNG. |
| `tabCapture` | Record the current tab as MP4 or WebM. |

## 📌 Browser behavior

- Chrome restricts script injection on protected pages, including `chrome://`, `edge://`, the new tab page, and the Chrome Web Store. DevLens shows **Restricted** there. Use a regular HTTP(S) page for inspection.
- Chrome displays a debugging banner during network capture. Stopping capture detaches the debugger and dismisses the banner.
- Opening DevLens from its toolbar icon lets Recorder use `tabCapture` for that tab. After switching tabs, Chrome may show its screen or tab picker.

## 📄 License

DevLens is distributed under the [MIT License](./LICENSE).
