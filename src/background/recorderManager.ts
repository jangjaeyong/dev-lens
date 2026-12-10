import {
  fail,
  isInspectableUrl,
  ok,
  type MessageResponse,
} from '@shared/messaging';
import type {
  RawRecorderActionPayload,
  RecorderAssertion,
  RecordedAction,
  RecorderOptions,
  RecorderStateSnapshot,
  RecorderStatus,
} from '@shared/types/recorder';
import { portHub } from './portHub';
import { getTabContext, sendToContent } from './tabBridge';

const SESSION_STORAGE_KEY = 'devlens:recorder_sessions_v2';
const MAX_RECORDED_ACTIONS_PER_TAB = 1000;
const MAX_PERSISTED_TABS = 20;
const FLUSH_GRACE_WINDOW_MS = 350;

interface TabRecorderSession {
  status: RecorderStatus;
  tabId: number;
  windowId?: number;
  tabUrl?: string;
  tabTitle?: string;
  startedAt: number | null;
  pausedAt: number | null;
  accumulatedPausedMs: number;
  options: RecorderOptions;
  actions: RecordedAction[];
  lastNavigationUrl: string | null;
  actionSeq: number;
  flushGraceUntil: number;
}

interface PersistedTabRecorderSession {
  status: RecorderStatus;
  tabId: number;
  windowId?: number;
  tabUrl?: string;
  tabTitle?: string;
  startedAt: number | null;
  pausedAt: number | null;
  accumulatedPausedMs: number;
  options: RecorderOptions;
  actions: RecordedAction[];
  lastNavigationUrl: string | null;
  actionSeq: number;
}

function createEmptySession(
  tabId: number,
  windowId?: number,
): TabRecorderSession {
  return {
    status: 'idle',
    tabId,
    windowId,
    startedAt: null,
    pausedAt: null,
    accumulatedPausedMs: 0,
    options: {
      maskPasswords: true,
      recordScroll: true,
    },
    actions: [],
    lastNavigationUrl: null,
    actionSeq: 0,
    flushGraceUntil: 0,
  };
}

class RecorderManager {
  private initialized = false;
  private hydratePromise: Promise<void> | null = null;
  private readonly sessions = new Map<number, TabRecorderSession>();

  init(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.hydratePromise = this.hydrateFromSession();

    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      void this.handleTabUpdated(tabId, changeInfo, tab);
    });

    chrome.tabs.onAttached.addListener((tabId, attachInfo) => {
      const session = this.sessions.get(tabId);
      if (session) {
        session.windowId = attachInfo.newWindowId;
      }
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      void this.handleTabRemoved(tabId);
    });
  }

  private async ensureHydrated(): Promise<void> {
    if (!this.hydratePromise) {
      this.hydratePromise = this.hydrateFromSession();
    }
    await this.hydratePromise;
  }

  private async hydrateFromSession(): Promise<void> {
    try {
      if (!chrome.storage?.session) return;
      const stored = await chrome.storage.session.get(SESSION_STORAGE_KEY);
      const rawMap = stored[SESSION_STORAGE_KEY] as
        | Record<string, PersistedTabRecorderSession>
        | undefined;
      if (!rawMap || typeof rawMap !== 'object') return;

      const entries = Object.values(rawMap);
      for (const data of entries) {
        if (!data || typeof data.tabId !== 'number') continue;
        const ctx = await getTabContext(data.tabId);
        if (!ctx) continue; // Prune sessions for tabs that no longer exist

        const status: RecorderStatus =
          data.status !== 'idle' && !ctx.isInspectable ? 'idle' : data.status ?? 'idle';

        this.sessions.set(data.tabId, {
          status,
          tabId: data.tabId,
          windowId: ctx.windowId,
          tabUrl: data.tabUrl ?? ctx.url,
          tabTitle: data.tabTitle ?? ctx.title,
          startedAt: typeof data.startedAt === 'number' ? data.startedAt : null,
          pausedAt: status === 'paused' && typeof data.pausedAt === 'number' ? data.pausedAt : null,
          accumulatedPausedMs:
            typeof data.accumulatedPausedMs === 'number'
              ? data.accumulatedPausedMs
              : 0,
          options: {
            maskPasswords: data.options?.maskPasswords ?? true,
            recordScroll: data.options?.recordScroll ?? true,
          },
          actions: Array.isArray(data.actions) ? data.actions : [],
          lastNavigationUrl: data.lastNavigationUrl ?? null,
          actionSeq:
            typeof data.actionSeq === 'number'
              ? data.actionSeq
              : Array.isArray(data.actions)
                ? data.actions.length
                : 0,
          flushGraceUntil: 0,
        });
      }
    } catch {
      // Ignore storage hydration errors
    }
  }

  private persistToSession(): void {
    try {
      if (!chrome.storage?.session) return;

      // Persist active or non-empty tab sessions, bounded to MAX_PERSISTED_TABS
      const relevant = Array.from(this.sessions.values())
        .filter((s) => s.status !== 'idle' || s.actions.length > 0)
        .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
        .slice(0, MAX_PERSISTED_TABS);

      const serialized: Record<string, PersistedTabRecorderSession> = {};
      for (const session of relevant) {
        serialized[String(session.tabId)] = {
          status: session.status,
          tabId: session.tabId,
          windowId: session.windowId,
          tabUrl: session.tabUrl,
          tabTitle: session.tabTitle,
          startedAt: session.startedAt,
          pausedAt: session.pausedAt,
          accumulatedPausedMs: session.accumulatedPausedMs,
          options: { ...session.options },
          actions: session.actions,
          lastNavigationUrl: session.lastNavigationUrl,
          actionSeq: session.actionSeq,
        };
      }

      void chrome.storage.session
        .set({ [SESSION_STORAGE_KEY]: serialized })
        .catch(() => {
          // Ignore quota or transient session storage errors
        });
    } catch {
      // Ignore
    }
  }

  private getOrCreateSession(
    tabId: number,
    windowId?: number,
  ): TabRecorderSession {
    let session = this.sessions.get(tabId);
    if (!session) {
      session = createEmptySession(tabId, windowId);
      this.sessions.set(tabId, session);
    } else if (windowId !== undefined) {
      session.windowId = windowId;
    }
    return session;
  }

  private buildSnapshot(
    session: TabRecorderSession,
    notice?: string,
  ): RecorderStateSnapshot {
    return {
      status: session.status,
      tabId: session.tabId,
      tabUrl: session.tabUrl,
      tabTitle: session.tabTitle,
      startedAt: session.startedAt,
      pausedAt: session.pausedAt,
      accumulatedPausedMs: session.accumulatedPausedMs,
      options: { ...session.options },
      actions: [...session.actions],
      ...(notice ? { notice } : {}),
    };
  }

  private emitToSessionWindow(
    session: TabRecorderSession,
    event: Parameters<typeof portHub.broadcast>[0],
  ): void {
    portHub.sendToTarget(
      { tabId: session.tabId, windowId: session.windowId },
      event,
    );
  }

  private broadcastState(session: TabRecorderSession, notice?: string): void {
    this.emitToSessionWindow(session, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'RECORDER:STATE_CHANGED',
      payload: this.buildSnapshot(session, notice),
    });
  }

  private computeElapsedMs(
    session: TabRecorderSession,
    timestamp: number,
  ): number {
    if (session.startedAt === null) return 0;
    return Math.max(
      0,
      timestamp - session.startedAt - session.accumulatedPausedMs,
    );
  }

  private appendAction(
    session: TabRecorderSession,
    raw: RawRecorderActionPayload,
  ): RecordedAction | null {
    if (raw.type === 'navigation') {
      if (
        raw.navigationKind !== 'initial' &&
        raw.url === session.lastNavigationUrl
      ) {
        return null;
      }
      session.lastNavigationUrl = raw.url;
      session.tabUrl = raw.url;
      if (raw.pageTitle) {
        session.tabTitle = raw.pageTitle;
      }
    }

    session.actionSeq += 1;
    const action: RecordedAction = {
      ...raw,
      id: `rec-${session.tabId}-${session.actionSeq}-${raw.timestamp}`,
      tabId: session.tabId,
      elapsedMs: this.computeElapsedMs(session, raw.timestamp),
    } as RecordedAction;

    session.actions.push(action);
    if (session.actions.length > MAX_RECORDED_ACTIONS_PER_TAB) {
      session.actions = session.actions.slice(
        session.actions.length - MAX_RECORDED_ACTIONS_PER_TAB,
      );
    }

    this.persistToSession();

    this.emitToSessionWindow(session, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'RECORDER:ACTION',
      payload: {
        tabId: session.tabId,
        action,
      },
    });

    return action;
  }

  private async syncContentRecorder(
    session: TabRecorderSession,
    active: boolean,
  ): Promise<MessageResponse<{ active: boolean; url: string; title: string }>> {
    return sendToContent(session.tabId, 'CONTENT:RECORDER_TOGGLE', {
      active,
      maskPasswords: session.options.maskPasswords,
      recordScroll: session.options.recordScroll,
    });
  }

  async getState(tabId: number): Promise<RecorderStateSnapshot> {
    await this.ensureHydrated();
    const existing = this.sessions.get(tabId);
    if (existing) {
      return this.buildSnapshot(existing);
    }
    return this.buildSnapshot(createEmptySession(tabId));
  }

  async start(
    tabId: number,
    options?: Partial<RecorderOptions>,
  ): Promise<MessageResponse<RecorderStateSnapshot>> {
    await this.ensureHydrated();

    const tab = await getTabContext(tabId);
    if (!tab) {
      return fail('UNSUPPORTED_TAB', `탭 #${tabId}를 찾을 수 없습니다.`);
    }
    if (!tab.isInspectable) {
      return fail(
        'UNSUPPORTED_TAB',
        `보안 제한 페이지에서는 액션을 녹화할 수 없습니다: ${tab.url || '(empty)'}`,
      );
    }
    if (tab.discarded) {
      return fail(
        'RECORDER_ERROR',
        '메모리 절약 모드로 일시 중단된 탭입니다. 탭을 활성화하거나 새로고침한 뒤 다시 시도하세요.',
      );
    }

    const session = this.getOrCreateSession(tabId, tab.windowId);
    if (options) {
      session.options = {
        maskPasswords: options.maskPasswords ?? session.options.maskPasswords,
        recordScroll: options.recordScroll ?? session.options.recordScroll,
      };
    }

    const contentRes = await this.syncContentRecorder(session, true);
    if (!contentRes.ok) {
      return fail(
        'RECORDER_ERROR',
        `페이지 녹화 스크립트 연결에 실패했습니다: ${contentRes.error.message}`,
      );
    }

    const now = Date.now();
    session.status = 'recording';
    session.windowId = tab.windowId;
    session.tabUrl = contentRes.data.url || tab.url;
    session.tabTitle = contentRes.data.title || tab.title;
    session.startedAt = now;
    session.pausedAt = null;
    session.accumulatedPausedMs = 0;
    session.actions = [];
    session.actionSeq = 0;
    session.lastNavigationUrl = null;
    session.flushGraceUntil = 0;

    // Record initial page navigation so exported Playwright/Puppeteer tests start with page.goto()
    const initialAction: RecordedAction = {
      id: `rec-${tabId}-${++session.actionSeq}-${now}`,
      tabId,
      type: 'navigation',
      timestamp: now,
      elapsedMs: 0,
      url: session.tabUrl,
      pageTitle: session.tabTitle,
      navigationKind: 'initial',
    };
    session.actions.push(initialAction);
    session.lastNavigationUrl = session.tabUrl;

    this.persistToSession();
    const snapshot = this.buildSnapshot(session, '녹화가 시작되었습니다.');
    this.broadcastState(session, '녹화가 시작되었습니다.');
    return ok(snapshot);
  }

  async pause(tabId: number): Promise<MessageResponse<RecorderStateSnapshot>> {
    await this.ensureHydrated();

    const session = this.sessions.get(tabId);
    if (!session || session.status !== 'recording') {
      return ok(this.buildSnapshot(session ?? createEmptySession(tabId)));
    }

    session.flushGraceUntil = Date.now() + FLUSH_GRACE_WINDOW_MS;
    session.status = 'paused';
    session.pausedAt = Date.now();
    this.persistToSession();

    await this.syncContentRecorder(session, false).catch(() => {});

    const snapshot = this.buildSnapshot(session, '녹화가 일시정지되었습니다.');
    this.broadcastState(session, '녹화가 일시정지되었습니다.');
    return ok(snapshot);
  }

  async resume(
    tabId: number,
    options?: Partial<RecorderOptions>,
  ): Promise<MessageResponse<RecorderStateSnapshot>> {
    await this.ensureHydrated();

    const session = this.sessions.get(tabId);
    if (!session || session.status !== 'paused') {
      return ok(this.buildSnapshot(session ?? createEmptySession(tabId)));
    }

    const tab = await getTabContext(tabId);
    if (!tab || !tab.isInspectable) {
      session.status = 'idle';
      session.pausedAt = null;
      this.persistToSession();
      this.broadcastState(
        session,
        '대상 탭을 더 이상 녹화할 수 없어 녹화가 종료되었습니다.',
      );
      return fail(
        'UNSUPPORTED_TAB',
        '녹화 대상 탭이 닫혔거나 제한된 페이지로 이동했습니다.',
      );
    }

    session.windowId = tab.windowId;
    if (options) {
      session.options = {
        maskPasswords: options.maskPasswords ?? session.options.maskPasswords,
        recordScroll: options.recordScroll ?? session.options.recordScroll,
      };
    }

    const contentRes = await this.syncContentRecorder(session, true);
    if (!contentRes.ok) {
      return fail(
        'RECORDER_ERROR',
        `녹화 재개 중 페이지 연결에 실패했습니다: ${contentRes.error.message}`,
      );
    }

    const now = Date.now();
    if (session.pausedAt !== null) {
      session.accumulatedPausedMs += Math.max(0, now - session.pausedAt);
      session.pausedAt = null;
    }

    session.status = 'recording';
    const resumedUrl = contentRes.data.url || tab.url;
    const resumedTitle = contentRes.data.title || tab.title;

    if (resumedUrl && resumedUrl !== session.lastNavigationUrl) {
      const prevUrl = session.lastNavigationUrl ?? undefined;
      this.appendAction(session, {
        type: 'navigation',
        timestamp: now,
        url: resumedUrl,
        fromUrl: prevUrl,
        pageTitle: resumedTitle,
        navigationKind: 'page-load',
      });
    } else {
      session.tabUrl = resumedUrl;
      session.tabTitle = resumedTitle;
    }

    this.persistToSession();
    const snapshot = this.buildSnapshot(session, '녹화를 재개했습니다.');
    this.broadcastState(session, '녹화를 재개했습니다.');
    return ok(snapshot);
  }

  async stop(tabId: number): Promise<MessageResponse<RecorderStateSnapshot>> {
    await this.ensureHydrated();

    const session = this.sessions.get(tabId);
    if (!session) {
      // Best-effort badge/listener cleanup even if background session was already cleared
      await sendToContent(tabId, 'CONTENT:RECORDER_TOGGLE', {
        active: false,
        maskPasswords: true,
        recordScroll: true,
      }).catch(() => {});
      return ok(this.buildSnapshot(createEmptySession(tabId)));
    }

    const wasActive = session.status !== 'idle';
    if (session.status === 'recording') {
      session.flushGraceUntil = Date.now() + FLUSH_GRACE_WINDOW_MS;
    }

    if (session.pausedAt !== null) {
      session.accumulatedPausedMs += Math.max(0, Date.now() - session.pausedAt);
      session.pausedAt = null;
    }

    // Mark idle BEFORE async content IPC so concurrent tab-update/ready events can never re-enable recording
    session.status = 'idle';
    this.persistToSession();

    await this.syncContentRecorder(session, false).catch(() => {});

    const notice = wasActive
      ? `녹화가 종료되었습니다. 총 ${session.actions.length}개 액션 기록됨.`
      : undefined;
    const snapshot = this.buildSnapshot(session, notice);
    this.broadcastState(session, notice);
    return ok(snapshot);
  }

  async updateOptions(
    tabId: number,
    partial: Partial<RecorderOptions>,
  ): Promise<MessageResponse<RecorderStateSnapshot>> {
    await this.ensureHydrated();

    const tab = await getTabContext(tabId);
    const session = this.getOrCreateSession(tabId, tab?.windowId);

    session.options = {
      maskPasswords: partial.maskPasswords ?? session.options.maskPasswords,
      recordScroll: partial.recordScroll ?? session.options.recordScroll,
    };

    if (session.status === 'recording') {
      await this.syncContentRecorder(session, true).catch(() => {});
    }

    this.persistToSession();
    const snapshot = this.buildSnapshot(session);
    this.broadcastState(session);
    return ok(snapshot);
  }

  async clear(tabId: number): Promise<MessageResponse<RecorderStateSnapshot>> {
    await this.ensureHydrated();

    const session = this.sessions.get(tabId);
    if (!session) {
      return ok(this.buildSnapshot(createEmptySession(tabId)));
    }

    session.actions = [];
    session.actionSeq = 0;
    if (session.status === 'recording') {
      session.startedAt = Date.now();
      session.accumulatedPausedMs = 0;
    } else if (session.status === 'idle') {
      session.startedAt = null;
      session.pausedAt = null;
      session.accumulatedPausedMs = 0;
    }

    this.persistToSession();
    const snapshot = this.buildSnapshot(session, '기록된 액션을 초기화했습니다.');
    this.broadcastState(session, '기록된 액션을 초기화했습니다.');
    return ok(snapshot);
  }

  async insertAssertion(
    tabId: number,
    afterActionId: string,
    assertion: RecorderAssertion,
  ): Promise<MessageResponse<RecorderStateSnapshot>> {
    await this.ensureHydrated();
    const session = this.sessions.get(tabId);
    if (!session || session.status === 'recording') {
      return fail('RECORDER_ERROR', '녹화를 정지하거나 일시정지한 뒤 검증을 추가하세요.');
    }
    const index = session.actions.findIndex(action => action.id === afterActionId);
    if (index < 0) return fail('RECORDER_ERROR', '검증을 추가할 단계를 다시 선택하세요.');
    if (session.actions.length >= MAX_RECORDED_ACTIONS_PER_TAB) {
      return fail('RECORDER_ERROR', '단계 수 한도에 도달했습니다. 기존 단계를 정리한 뒤 추가하세요.');
    }
    const anchor = session.actions[index];
    session.actionSeq += 1;
    session.actions.splice(index + 1, 0, {
      ...assertion,
      type: 'assertion',
      id: `rec-${tabId}-${session.actionSeq}-${Date.now()}`,
      tabId,
      url: anchor.url,
      pageTitle: anchor.pageTitle,
      timestamp: anchor.timestamp,
      elapsedMs: anchor.elapsedMs,
    });
    this.persistToSession();
    this.broadcastState(session);
    return ok(this.buildSnapshot(session));
  }

  async deleteAction(
    tabId: number,
    actionId: string,
  ): Promise<MessageResponse<RecorderStateSnapshot>> {
    await this.ensureHydrated();

    const session = this.sessions.get(tabId);
    if (!session) {
      return ok(this.buildSnapshot(createEmptySession(tabId)));
    }

    const next = session.actions.filter((a) => a.id !== actionId);
    if (next.length !== session.actions.length) {
      session.actions = next;
      this.persistToSession();
      this.broadcastState(session);
    }
    return ok(this.buildSnapshot(session));
  }

  async handleContentAction(
    tabId: number,
    raw: RawRecorderActionPayload,
  ): Promise<void> {
    await this.ensureHydrated();

    const session = this.sessions.get(tabId);
    if (!session) return;

    const withinGrace = Date.now() <= session.flushGraceUntil;
    if (session.status === 'recording') {
      this.appendAction(session, raw);
      return;
    }

    if (withinGrace && (raw.type === 'input' || raw.type === 'change')) {
      this.appendAction(session, raw);
    }
  }

  async handleContentReady(
    tabId: number,
    url: string,
    title: string,
  ): Promise<void> {
    await this.ensureHydrated();
    const session = this.sessions.get(tabId);
    if (!session || session.status !== 'recording') return;

    if (url && isInspectableUrl(url)) {
      if (url !== session.lastNavigationUrl) {
        const prevUrl = session.lastNavigationUrl ?? undefined;
        this.appendAction(session, {
          type: 'navigation',
          timestamp: Date.now(),
          url,
          fromUrl: prevUrl,
          pageTitle: title || undefined,
          navigationKind: 'page-load',
        });
      }
      await this.syncContentRecorder(session, true).catch(() => {});
      // Guard against stop/pause occurring while syncContentRecorder(true) was in flight
      if ((session.status as RecorderStatus) !== 'recording') {
        await this.syncContentRecorder(session, false).catch(() => {});
      }
    }
  }

  private async handleTabUpdated(
    tabId: number,
    changeInfo: chrome.tabs.TabChangeInfo,
    tab: chrome.tabs.Tab,
  ): Promise<void> {
    await this.ensureHydrated();
    const session = this.sessions.get(tabId);
    if (!session || session.status !== 'recording') return;

    if (tab.windowId !== undefined) {
      session.windowId = tab.windowId;
    }

    if (changeInfo.url) {
      if (!isInspectableUrl(changeInfo.url)) {
        session.status = 'paused';
        session.pausedAt = Date.now();
        this.persistToSession();
        this.broadcastState(
          session,
          '제한된 페이지로 이동하여 녹화가 자동 일시정지되었습니다.',
        );
        return;
      }

      if (changeInfo.url !== session.lastNavigationUrl) {
        const prevUrl = session.lastNavigationUrl ?? undefined;
        this.appendAction(session, {
          type: 'navigation',
          timestamp: Date.now(),
          url: changeInfo.url,
          fromUrl: prevUrl,
          pageTitle: tab.title || undefined,
          navigationKind: 'page-load',
        });
      }
    }

    if (changeInfo.status === 'complete' && tab.url && isInspectableUrl(tab.url)) {
      session.tabUrl = tab.url;
      session.tabTitle = tab.title || session.tabTitle;
      await this.syncContentRecorder(session, true).catch(() => {});
      if ((session.status as RecorderStatus) !== 'recording') {
        await this.syncContentRecorder(session, false).catch(() => {});
      }
    }
  }

  private async handleTabRemoved(tabId: number): Promise<void> {
    await this.ensureHydrated();
    if (!this.sessions.has(tabId)) return;
    this.sessions.delete(tabId);
    this.persistToSession();
  }

  async stopForWindow(windowId: number): Promise<void> {
    await this.ensureHydrated();
    let changed = false;

    for (const session of this.sessions.values()) {
      if (session.status === 'idle') continue;
      if (portHub.hasConnectionsForTab(session.tabId)) continue;
      let sessionWindowId = session.windowId;
      if (sessionWindowId === undefined) {
        const ctx = await getTabContext(session.tabId);
        sessionWindowId = ctx?.windowId;
      }
      if (sessionWindowId !== windowId) continue;

      if (session.status === 'recording') {
        await this.syncContentRecorder(session, false).catch(() => {});
      }
      session.status = 'idle';
      session.pausedAt = null;
      changed = true;
    }

    if (changed) {
      this.persistToSession();
    }
  }

  async stopTabIfUnobserved(tabId: number): Promise<void> {
    await this.ensureHydrated();
    const session = this.sessions.get(tabId);
    if (!session || session.status === 'idle') return;

    const winId = session.windowId ?? (await getTabContext(tabId))?.windowId;
    if (portHub.isTabObserved(tabId, winId)) return;

    if (session.status === 'recording') {
      await this.syncContentRecorder(session, false).catch(() => {});
    }
    session.status = 'idle';
    session.pausedAt = null;
    this.persistToSession();
  }

  async stopOnDisconnect(): Promise<void> {
    await this.ensureHydrated();
    let changed = false;

    for (const session of this.sessions.values()) {
      if (session.status === 'idle') continue;
      if (session.status === 'recording') {
        await this.syncContentRecorder(session, false).catch(() => {});
      }
      session.status = 'idle';
      session.pausedAt = null;
      changed = true;
    }

    if (changed) {
      this.persistToSession();
    }
  }
}

export const recorderManager = new RecorderManager();
