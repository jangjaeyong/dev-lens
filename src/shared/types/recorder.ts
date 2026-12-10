export type RecorderStatus = 'idle' | 'recording' | 'paused';

export type RecordedActionType =
  | 'assertion'
  | 'click'
  | 'input'
  | 'change'
  | 'navigation'
  | 'scroll';

export type RecorderFilterType =
  | 'assertion'
  | 'all'
  | 'click'
  | 'input'
  | 'navigation'
  | 'scroll';

export type ExportFramework = 'playwright' | 'puppeteer';

export type NavigationActionKind =
  | 'initial'
  | 'spa'
  | 'page-load'
  | 'hash'
  | 'popstate';

export interface RecorderOptions {
  maskPasswords: boolean;
  recordScroll: boolean;
}

export interface RecordedActionBase {
  id: string;
  tabId: number;
  type: RecordedActionType;
  timestamp: number;
  elapsedMs: number;
  url: string;
  pageTitle?: string;
}

export interface ClickRecordedAction extends RecordedActionBase {
  type: 'click';
  selector: string;
  tagName: string;
  text?: string;
  x: number;
  y: number;
  pageX: number;
  pageY: number;
  button: number;
  href?: string;
}

export interface InputRecordedAction extends RecordedActionBase {
  type: 'input';
  selector: string;
  tagName: string;
  inputType: string;
  fieldLabel?: string;
  value: string;
  isPassword: boolean;
  masked: boolean;
  valueLength: number;
}

export interface ChangeRecordedAction extends RecordedActionBase {
  type: 'change';
  selector: string;
  tagName: string;
  inputType: string;
  fieldLabel?: string;
  value: string;
  checked?: boolean;
  selectedLabel?: string;
  isPassword: boolean;
  masked: boolean;
  valueLength: number;
}

export interface NavigationRecordedAction extends RecordedActionBase {
  type: 'navigation';
  fromUrl?: string;
  navigationKind: NavigationActionKind;
}

export interface ScrollRecordedAction extends RecordedActionBase {
  type: 'scroll';
  scrollX: number;
  scrollY: number;
  deltaX: number;
  deltaY: number;
  isWindow: boolean;
  selector?: string;
}

export type RecorderAssertion =
  | { condition: 'visible'; selector: string }
  | { condition: 'text'; selector: string; expectedText: string };

export const ASSERTION_TIMEOUT_MS = 5000;

export type AssertionRecordedAction = RecordedActionBase & RecorderAssertion & { type: 'assertion' };

export type RecordedAction =
  | AssertionRecordedAction
  | ClickRecordedAction
  | InputRecordedAction
  | ChangeRecordedAction
  | NavigationRecordedAction
  | ScrollRecordedAction;

export type RawRecorderActionPayload =
  | Omit<ClickRecordedAction, 'id' | 'tabId' | 'elapsedMs'>
  | Omit<InputRecordedAction, 'id' | 'tabId' | 'elapsedMs'>
  | Omit<ChangeRecordedAction, 'id' | 'tabId' | 'elapsedMs'>
  | Omit<NavigationRecordedAction, 'id' | 'tabId' | 'elapsedMs'>
  | Omit<ScrollRecordedAction, 'id' | 'tabId' | 'elapsedMs'>;

export interface RecorderStateSnapshot {
  status: RecorderStatus;
  tabId: number;
  tabUrl?: string;
  tabTitle?: string;
  startedAt: number | null;
  pausedAt: number | null;
  accumulatedPausedMs: number;
  options: RecorderOptions;
  actions: RecordedAction[];
  notice?: string;
}

export interface ContentRecorderTogglePayload {
  active: boolean;
  maskPasswords: boolean;
  recordScroll: boolean;
}

export interface ContentRecorderToggleResult {
  active: boolean;
  url: string;
  title: string;
}

export type ReplayStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'error'
  | 'stopped';

export type ReplaySpeed = 0.5 | 1 | 2;

export type ReplayStepStatus =
  | 'stopped'
  | 'pending'
  | 'running'
  | 'success'
  | 'warning'
  | 'error';

export interface ReplayStepResult {
  status: ReplayStepStatus;
  message?: string;
}

export interface ReplayStateSnapshot {
  status: ReplayStatus;
  tabId: number;
  currentIndex: number;
  currentActionId: string | null;
  totalSteps: number;
  completedSteps: number;
  warningSteps: number;
  failedSteps: number;
  speed: ReplaySpeed;
  stepResults: Record<string, ReplayStepResult>;
  message?: string;
}

export interface ContentReplayStepPayload {
  replayId: number;
  action: RecordedAction;
  stepNumber: number;
  totalSteps: number;
  speed: ReplaySpeed;
}

export interface ContentReplayStepResult {
  status: 'success' | 'warning' | 'error';
  message?: string;
}

export type VideoContainerFormat = 'mp4' | 'webm';

export interface RecordedVideoAsset {
  id: string;
  tabId: number;
  url: string;
  title: string;
  objectUrl: string;
  mimeType: string;
  fileExtension: VideoContainerFormat;
  byteSize: number;
  durationMs: number;
  width?: number;
  height?: number;
  encoder?: 'webcodecs' | 'mediarecorder';
  createdAt: number;
  source: 'tabCapture' | 'displayMedia';
}

