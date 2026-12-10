import {
  createContentRequest,
  fail,
  isInspectableUrl,
  ok,
  type MessageResponse,
} from '@shared/messaging';
import type {
  RecordedAction,
  ReplaySpeed,
  ReplayStateSnapshot,
  ReplayStepResult,
} from '@shared/types/recorder';
import { portHub } from './portHub';
import { recorderManager } from './recorderManager';
import { isLikelyTriggeredNavigation } from '@shared/utils/recorderExporter';
import { formatChromeError, getTabContext, sendToContent } from './tabBridge';

const DEFAULT_REPLAY_SPEED: ReplaySpeed = 1;
const MIN_STEP_GAP_MS = 260;
const MAX_STEP_GAP_MS = 1200;
const NAV_LOAD_TIMEOUT_MS = 15000;
const TRIGGERED_NAV_WAIT_MS = 2200;

interface ActiveReplayJob {
  replayId: number;
  tabId: number;
  windowId: number;
  controller: AbortController;
  snapshot: ReplayStateSnapshot;
}

async function cleanupReplay(job: ActiveReplayJob): Promise<void> {
  // Deliver Stop immediately to the current document. If its script has gone
  // away, there is no running DOM step there to cancel.
  const message = createContentRequest('CONTENT:RECORDER_REPLAY_CLEANUP', {
    replayId: job.replayId,
  });
  await chrome.tabs.sendMessage(job.tabId, message).catch(() => {});
}

function createIdleSnapshot(
  tabId: number,
  speed: ReplaySpeed = DEFAULT_REPLAY_SPEED,
): ReplayStateSnapshot {
  return {
    status: 'idle',
    tabId,
    currentIndex: -1,
    currentActionId: null,
    totalSteps: 0,
    completedSteps: 0,
    warningSteps: 0,
    failedSteps: 0,
    speed,
    stepResults: {},
  };
}

function normalizeUrlForCompare(raw: string): string {
  try {
    const parsed = new URL(raw);
    const normalizedPath =
      parsed.pathname.length > 1 && parsed.pathname.endsWith('/')
        ? parsed.pathname.slice(0, -1)
        : parsed.pathname;
    return `${parsed.origin}${normalizedPath}${parsed.search}${parsed.hash}`;
  } catch {
    return raw.trim();
  }
}

function cancellableSleep(job: ActiveReplayJob, ms: number): Promise<void> {
  const { signal } = job.controller;
  if (signal.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

function waitForTabComplete(
  job: ActiveReplayJob,
  timeoutMs = NAV_LOAD_TIMEOUT_MS,
): Promise<boolean> {
  return new Promise((resolve) => {
    const { signal } = job.controller;
    if (signal.aborted) {
      resolve(false);
      return;
    }

    let settled = false;
    const finish = (okVal: boolean) => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
      signal.removeEventListener('abort', onCancel);
      resolve(okVal);
    };

    const onCancel = () => finish(false);
    const onRemoved = (removedId: number) => {
      if (removedId === job.tabId) finish(false);
    };
    const onUpdated = (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
    ) => {
      if (updatedTabId !== job.tabId) return;
      if (changeInfo.status === 'complete') {
        finish(true);
      }
    };

    const timer = setTimeout(() => finish(true), timeoutMs);
    signal.addEventListener('abort', onCancel, { once: true });
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    void chrome.tabs
      .get(job.tabId)
      .then((tab) => {
        if (tab.status === 'complete') {
          finish(true);
        }
      })
      .catch(() => finish(false));
  });
}

async function waitForExpectedUrlOrNavigate(
  job: ActiveReplayJob,
  targetUrl: string,
  wasClickTriggered: boolean,
): Promise<{ status: 'success' | 'error'; message?: string }> {
  if (!isInspectableUrl(targetUrl)) {
    return {
      status: 'error',
      message: `이동할 수 없는 URL입니다: ${targetUrl}`,
    };
  }

  const normalizedTarget = normalizeUrlForCompare(targetUrl);

  // If previous click/input may already be navigating, watch briefly before forcing tabs.update
  if (wasClickTriggered) {
    const deadline = Date.now() + TRIGGERED_NAV_WAIT_MS;
    while (!job.controller.signal.aborted && Date.now() < deadline) {
      const currentTab = await getTabContext(job.tabId);
      if (!currentTab) {
        return { status: 'error', message: '재생 대상 탭이 닫혔습니다.' };
      }
      if (normalizeUrlForCompare(currentTab.url) === normalizedTarget) {
        if (currentTab.status === 'loading') {
          await waitForTabComplete(job);
        }
        await cancellableSleep(job, 220);
        return { status: 'success' };
      }
      await cancellableSleep(job, 160);
    }
  } else {
    const currentTab = await getTabContext(job.tabId);
    if (!currentTab) {
      return { status: 'error', message: '재생 대상 탭이 닫혔습니다.' };
    }
    if (normalizeUrlForCompare(currentTab.url) === normalizedTarget) {
      if (currentTab.status === 'loading') {
        await waitForTabComplete(job);
      }
      return { status: 'success' };
    }
  }

  if (job.controller.signal.aborted) {
    return { status: 'error', message: '재생이 중지되었습니다.' };
  }

  try {
    await chrome.tabs.update(job.tabId, { url: targetUrl });
    await cancellableSleep(job, 120);
    await waitForTabComplete(job);
    await cancellableSleep(job, 260);
    return { status: 'success' };
  } catch (err) {
    return { status: 'error', message: formatChromeError(err) };
  }
}

class ReplayManager {
  private initialized = false;
  private lastReplayId = 0;
  private readonly activeJobs = new Map<number, ActiveReplayJob>();
  private readonly lastSnapshots = new Map<number, ReplayStateSnapshot>();

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    chrome.tabs.onRemoved.addListener((tabId) => {
      const job = this.activeJobs.get(tabId);
      if (job) {
        job.controller.abort();
        this.activeJobs.delete(tabId);
      }
      this.lastSnapshots.delete(tabId);
    });

    chrome.tabs.onAttached.addListener((tabId, attachInfo) => {
      const job = this.activeJobs.get(tabId);
      if (job) {
        job.windowId = attachInfo.newWindowId;
      }
    });
  }

  private emitState(windowId: number, snapshot: ReplayStateSnapshot): void {
    const copy: ReplayStateSnapshot = {
      ...snapshot,
      stepResults: { ...snapshot.stepResults },
    };
    this.lastSnapshots.set(snapshot.tabId, copy);
    portHub.sendToTarget(
      { tabId: snapshot.tabId, windowId },
      {
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'RECORDER:REPLAY_STATE',
        payload: copy,
      },
    );
  }

  getState(tabId: number): ReplayStateSnapshot {
    const running = this.activeJobs.get(tabId);
    if (running) {
      return {
        ...running.snapshot,
        stepResults: { ...running.snapshot.stepResults },
      };
    }
    const last = this.lastSnapshots.get(tabId);
    if (last) {
      return {
        ...last,
        stepResults: { ...last.stepResults },
      };
    }
    return createIdleSnapshot(tabId);
  }

  async start(
    tabId: number,
    speed: ReplaySpeed = DEFAULT_REPLAY_SPEED,
  ): Promise<MessageResponse<ReplayStateSnapshot>> {
    const recorderState = await recorderManager.getState(tabId);
    if (recorderState.status !== 'idle') {
      return fail(
        'RECORDER_ERROR',
        '녹화를 먼저 정지(Stop)한 뒤 재생할 수 있습니다.',
      );
    }
    if (recorderState.actions.length === 0) {
      return fail('RECORDER_ERROR', '재생할 녹화된 액션이 없습니다.');
    }

    const tab = await getTabContext(tabId);
    if (!tab) {
      return fail('UNSUPPORTED_TAB', `탭(#${tabId})을 찾을 수 없습니다.`);
    }
    if (!tab.isInspectable) {
      return fail(
        'UNSUPPORTED_TAB',
        `보안 제한 페이지에서는 액션을 재생할 수 없습니다: ${tab.url || '(empty)'}`,
      );
    }
    if (tab.discarded) {
      return fail(
        'RECORDER_ERROR',
        '메모리 절약 모드로 일시 중단된 탭입니다. 페이지를 활성화하거나 새로고침한 뒤 다시 시도하세요.',
      );
    }

    // Ensure the target tab is visible when starting replay from a detached DevLens popup
    try {
      const rawTab = await chrome.tabs.get(tabId);
      if (!rawTab.active) {
        await chrome.tabs.update(tabId, { active: true });
      }
    } catch {
      // Non-fatal
    }

    if (this.activeJobs.has(tabId)) {
      return fail('RECORDER_ERROR', '이 탭에서 이미 액션 재생이 진행 중입니다.');
    }
    const actions = [...recorderState.actions];
    const stepResults: Record<string, ReplayStepResult> = {};
    for (const action of actions) {
      stepResults[action.id] = { status: 'pending' };
    }

    const snapshot: ReplayStateSnapshot = {
      status: 'running',
      tabId,
      currentIndex: 0,
      currentActionId: actions[0]?.id ?? null,
      totalSteps: actions.length,
      completedSteps: 0,
      warningSteps: 0,
      failedSteps: 0,
      speed,
      stepResults,
      message: `총 ${actions.length}개 액션 재생을 시작합니다 (${speed}x)...`,
    };

    // A page may outlive its worker. Use the shared monotonic clock so it can
    // discard stale commands even after a worker restart.
    this.lastReplayId = Math.max(
      performance.timeOrigin + performance.now(),
      this.lastReplayId + 1,
    );
    const job: ActiveReplayJob = {
      replayId: this.lastReplayId,
      tabId,
      windowId: tab.windowId,
      controller: new AbortController(),
      snapshot,
    };

    this.activeJobs.set(tabId, job);
    this.emitState(tab.windowId, snapshot);

    // Execute replay asynchronously while returning immediate running state
    void this.runJob(job, actions);

    return ok({
      ...snapshot,
      stepResults: { ...snapshot.stepResults },
    });
  }

  async stop(tabId: number): Promise<MessageResponse<ReplayStateSnapshot>> {
    const job = this.activeJobs.get(tabId);
    if (!job) {
      return ok(this.getState(tabId));
    }

    job.controller.abort();
    await cleanupReplay(job);
    if (this.activeJobs.get(tabId) !== job) return ok(this.getState(tabId));
    this.activeJobs.delete(tabId);
    job.snapshot.status = 'stopped';
    const activeStep = job.snapshot.currentActionId;
    if (activeStep && job.snapshot.stepResults[activeStep]?.status === 'running') {
      job.snapshot.stepResults[activeStep] = { status: 'stopped' };
    }
    job.snapshot.currentActionId = null;
    job.snapshot.message = '사용자가 재생을 중지했습니다.';
    this.emitState(job.windowId, job.snapshot);

    return ok(this.getState(tabId));
  }

  async stopForWindow(windowId: number): Promise<void> {
    const matching: ActiveReplayJob[] = [];
    for (const job of this.activeJobs.values()) {
      if (job.windowId === windowId && !portHub.hasConnectionsForTab(job.tabId)) {
        matching.push(job);
      }
    }
    for (const job of matching) {
      await this.stop(job.tabId);
    }
  }

  async stopTabIfUnobserved(tabId: number): Promise<void> {
    const job = this.activeJobs.get(tabId);
    if (!job) return;
    if (portHub.isTabObserved(tabId, job.windowId)) return;
    await this.stop(tabId);
  }

  async stopAll(): Promise<void> {
    const jobs = Array.from(this.activeJobs.values());
    for (const job of jobs) {
      await this.stop(job.tabId);
    }
  }

  private async runJob(
    job: ActiveReplayJob,
    actions: RecordedAction[],
  ): Promise<void> {
    const { tabId, snapshot } = job;
    const { signal } = job.controller;

    try {
      for (let i = 0; i < actions.length; i += 1) {
        if (signal.aborted) break;

        const action = actions[i];
        snapshot.currentIndex = i;
        snapshot.currentActionId = action.id;
        snapshot.stepResults[action.id] = { status: 'running' };
        snapshot.message = `단계 ${i + 1} / ${actions.length} 실행 중 (${action.type.toUpperCase()})`;
        this.emitState(job.windowId, snapshot);

        let outcome: {
          status: 'success' | 'warning' | 'error';
          message?: string;
        };

        if (action.type === 'navigation') {
          const wasClickTriggered = isLikelyTriggeredNavigation(actions, i);
          outcome = await waitForExpectedUrlOrNavigate(
            job,
            action.url,
            wasClickTriggered,
          );
        } else {
          // Wait briefly if tab is currently loading before executing DOM step
          const currentTab = await getTabContext(tabId);
          if (!currentTab) {
            outcome = { status: 'error', message: '대상 탭이 닫혔습니다.' };
          } else {
            if (currentTab.status === 'loading') {
              await waitForTabComplete(job);
              await cancellableSleep(job, 220);
            }
            if (signal.aborted) break;

            const stepRes = await sendToContent(
              tabId,
              'CONTENT:RECORDER_REPLAY_STEP',
              {
                replayId: job.replayId,
                action,
                stepNumber: i + 1,
                totalSteps: actions.length,
                speed: snapshot.speed,
              },
              signal,
            );

            if (!stepRes.ok) {
              outcome = { status: 'error', message: stepRes.error.message };
            } else {
              outcome = stepRes.data;
            }
          }
        }

        if (signal.aborted) break;

        snapshot.stepResults[action.id] = outcome;
        if (outcome.status === 'success') {
          snapshot.completedSteps += 1;
        } else if (outcome.status === 'warning') {
          snapshot.completedSteps += 1;
          snapshot.warningSteps += 1;
        } else {
          snapshot.failedSteps += 1;
        }
        this.emitState(job.windowId, snapshot);

        if (action.type === 'assertion' && outcome.status === 'error') break;

        // Natural clamped pacing before the next step
        if (i < actions.length - 1 && !signal.aborted) {
          const nextAction = actions[i + 1];
          const rawDelta = Math.max(0, nextAction.elapsedMs - action.elapsedMs);
          const clampedDelta = Math.min(
            MAX_STEP_GAP_MS,
            Math.max(MIN_STEP_GAP_MS, rawDelta),
          );
          const scaledDelay = Math.max(
            120,
            Math.round(clampedDelta / snapshot.speed),
          );
          await cancellableSleep(job, scaledDelay);
        }
      }

      if (!signal.aborted) {
        snapshot.currentActionId = null;
        if (snapshot.failedSteps > 0) {
          snapshot.status = 'error';
          const last = actions[snapshot.currentIndex];
          snapshot.message = last?.type === 'assertion' && snapshot.stepResults[last.id]?.status === 'error'
            ? `단계 ${snapshot.currentIndex + 1} 검증에 실패해 재생을 멈췄습니다.`
            : `재생 완료 (성공 ${snapshot.completedSteps - snapshot.warningSteps} · 경고 ${snapshot.warningSteps} · 실패 ${snapshot.failedSteps})`;
        } else if (snapshot.warningSteps > 0) {
          snapshot.status = 'completed';
          snapshot.message = `재생 완료 (성공 ${snapshot.completedSteps - snapshot.warningSteps} · 경고 ${snapshot.warningSteps})`;
        } else {
          snapshot.status = 'completed';
          snapshot.message = `총 ${snapshot.totalSteps}개 액션 재생이 완료되었습니다.`;
        }
        this.emitState(job.windowId, snapshot);
      }
    } catch (err) {
      if (!signal.aborted) {
        snapshot.status = 'error';
        snapshot.currentActionId = null;
        snapshot.message = `재생 중 오류 발생: ${formatChromeError(err)}`;
        this.emitState(job.windowId, snapshot);
      }
    } finally {
      // Keep final highlight visible briefly before cleaning overlay
      if (!signal.aborted) {
        this.activeJobs.delete(tabId);
        await new Promise((r) => setTimeout(r, 450));
        await cleanupReplay(job);
      }
    }
  }
}

export const replayManager = new ReplayManager();
