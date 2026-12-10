import { getUiLanguage, t, uiMessage } from '@shared/uiLanguage';
import { useEffect, useRef, useState } from 'react';
import type { NetworkRequestRecord } from '@shared/types/network';
import type { RecorderFilterType, ReplaySpeed } from '@shared/types/recorder';
import type { TabContext } from '@shared/types/tab';
import {
  buildRecorderBugReportPrompt,
  buildRecorderEnhanceE2ePrompt,
} from '@shared/utils/aiPrompts';
import { formatClockTimer } from '@shared/utils/recorderExporter';
import type { useActionRecorder } from '../../hooks/useActionRecorder';
import type { useAiAssistant } from '../../hooks/useAiAssistant';
import { RecorderExportView } from './RecorderExportView';
import { RecorderAssertionForm } from './RecorderAssertionForm';
import { RecorderTimelineItem } from './RecorderTimelineItem';
import { RecorderVideoView } from './RecorderVideoView';

type ActionRecorderState = ReturnType<typeof useActionRecorder>;
type AiAssistantState = ReturnType<typeof useAiAssistant>;

interface RecorderPanelProps {
  activeTab: TabContext | null;
  connected: boolean;
  recorder: ActionRecorderState;
  networkRequests: NetworkRequestRecord[];
  ai: AiAssistantState;
}

type RecorderSubTab = 'timeline' | 'video' | 'export';

const ACTION_TYPE_FILTERS: Array<{
  id: RecorderFilterType;
  label: string;
  koreanLabel?: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'click', label: 'Click' },
  { id: 'input', label: 'Input' },
  { id: 'navigation', label: 'Nav' },
  { id: 'scroll', label: 'Scroll' },
  { id: 'assertion', label: 'Assertion', koreanLabel: '검증' },
];

const REPLAY_SPEEDS: ReplaySpeed[] = [0.5, 1, 2];

export function RecorderPanel({
  activeTab,
  connected,
  recorder,
  networkRequests,
  ai,
}: RecorderPanelProps) {
  const [subTab, setSubTab] = useState<RecorderSubTab>('timeline');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [assertionAnchor, setAssertionAnchor] = useState<string | null>(null);
  const timelineEndRef = useRef<HTMLDivElement | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const prevActionCountRef = useRef(0);

  const {
    status,
    elapsedMs,
    options,
    actions,
    filteredActions,
    typeCounts,
    searchQuery,
    setSearchQuery,
    typeFilter,
    setTypeFilter,
    exportFramework,
    setExportFramework,
    generatedJson,
    generatedCode,
    copiedTarget,
    hasPasswordActions,
    recordVideo,
    setRecordVideo,
    mp4Supported,
    preferredVideoFormat,
    setPreferredVideoFormat,
    currentVideo,
    currentVideoRecordingState,
    replayState,
    replaySpeed,
    setReplaySpeed,
    isReplaying,
    isBusy,
    error,
    statusNotice,
    clearError,
    clearNotice,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    startReplay,
    stopReplay,
    setMaskPasswords,
    setRecordScroll,
    clearActions,
    deleteAction,
    copyGeneratedCode,
    downloadJson,
    downloadSpecFile,
    downloadVideo,
    openVideoInNewTab,
    clearVideo,
  } = recorder;

  const frameworkName = exportFramework === 'playwright' ? 'Playwright' : 'Puppeteer';
  const isInspectable = Boolean(activeTab?.isInspectable);
  const isRecording = status === 'recording';
  const isPaused = status === 'paused';
  const isActiveSession = isRecording || isPaused;
  const hasActiveFilter =
    searchQuery.trim().length > 0 || typeFilter !== 'all';

  // Reset expanded timeline item when switching active browser tabs
  useEffect(() => {
    setExpandedId(null);
    setAssertionAnchor(null);
  }, [activeTab?.tabId]);

  // Map action IDs to their true 1-based sequence index even when filtered
  const stepIndexMap = new Map<string, number>();
  actions.forEach((item, idx) => {
    stepIndexMap.set(item.id, idx + 1);
  });

  // Auto-scroll timeline to newest event while actively recording
  useEffect(() => {
    const prevCount = prevActionCountRef.current;
    prevActionCountRef.current = actions.length;

    if (
      isRecording &&
      subTab === 'timeline' &&
      actions.length > prevCount &&
      !hasActiveFilter
    ) {
      const container = listScrollRef.current;
      if (container) {
        const distanceFromBottom =
          container.scrollHeight - container.scrollTop - container.clientHeight;
        if (distanceFromBottom < 140) {
          timelineEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }
      }
    }
  }, [actions.length, isRecording, subTab, hasActiveFilter]);

  const handleRecordClick = () => {
    if (isPaused) {
      void resumeRecording();
    } else {
      setSubTab('timeline');
      void startRecording();
    }
  };

  const handleReplayClick = () => {
    if (isReplaying) {
      void stopReplay();
      return;
    }
    setSubTab('timeline');
    void startReplay();
  };

  const handleAiEnhanceE2e = () => {
    if (actions.length === 0) return;
    const built = buildRecorderEnhanceE2ePrompt(
      actions,
      exportFramework,
      generatedCode,
      ai.promptOptions,
    );
    void ai.runBuiltPrompt(built);
  };

  const handleAiBugReport = () => {
    if (actions.length === 0) return;
    const built = buildRecorderBugReportPrompt(
      actions,
      networkRequests,
      activeTab,
      ai.promptOptions,
    );
    void ai.runBuiltPrompt(built);
  };

  const replayProgressPct =
    replayState && replayState.totalSteps > 0
      ? Math.round(
          ((replayState.completedSteps + replayState.failedSteps) /
            replayState.totalSteps) *
            100,
        )
      : 0;

  return (
    <div className="rec-panel">
      {/* Control Toolbar: Record / Pause / Stop / Replay / Clear + Timer */}
      <div className="rec-toolbar">
        <div className="rec-toolbar-left">
          <button
            type="button"
            className={`rec-ctrl-btn rec-btn-record ${
              isRecording ? 'is-recording' : isPaused ? 'is-resume' : ''
            }`}
            disabled={
              !connected ||
              isBusy ||
              isRecording ||
              isReplaying ||
              (!isPaused && !isInspectable)
            }
            onClick={handleRecordClick}
            title={
              isPaused
                ? t('일시정지된 녹화를 이어서 재개합니다 (Resume)', 'Resume the paused recording')
                : t('현재 탭에서 사용자 액션(및 화면 영상) 녹화를 시작합니다 (Record)', 'Start recording actions in this tab, with optional video')
            }
          >
            <span
              className={`rec-dot ${isRecording ? 'live' : isPaused ? 'paused' : ''}`}
            />
            <span>
              {isRecording ? t('녹화 중', 'Recording') : isPaused ? t('재개', 'Resume') : t('녹화 시작', 'Start recording')}
            </span>
          </button>

          <button
            type="button"
            className={`rec-ctrl-btn rec-btn-pause ${isPaused ? 'is-active-pause' : ''}`}
            disabled={!connected || isBusy || !isRecording}
            onClick={() => void pauseRecording()}
            title={t('녹화를 잠시 일시정지합니다 (Pause)', 'Pause recording')}
          >
            <span aria-hidden="true">⏸</span>
            <span>{t('일시정지', 'Pause')}</span>
          </button>

          <button
            type="button"
            className="rec-ctrl-btn rec-btn-stop"
            disabled={!connected || isBusy || !isActiveSession}
            onClick={() => void stopRecording()}
            title={t('녹화를 정지하고 타임라인 및 영상을 확정합니다 (Stop)', 'Stop recording and finalize the timeline and video')}
          >
            <span aria-hidden="true">■</span>
            <span>{t('정지', 'Stop')}</span>
          </button>

          <button
            type="button"
            className={`rec-ctrl-btn rec-btn-replay ${
              isReplaying ? 'is-replaying' : ''
            }`}
            disabled={
              !connected ||
              isBusy ||
              isActiveSession ||
              (!isReplaying && (!isInspectable || actions.length === 0))
            }
            onClick={handleReplayClick}
            title={
              isReplaying
                ? t('진행 중인 브라우저 자동 재생을 중지합니다', 'Stop the current replay')
                : t('기록된 액션을 현재 탭에서 그대로 자동 재실행합니다 (In-browser Replay)', 'Replay the recorded actions in this tab')
            }
          >
            <span aria-hidden="true">{isReplaying ? '■' : '▶'}</span>
            <span>{isReplaying ? t('재생 중지', 'Stop replay') : t('재생', 'Replay')}</span>
          </button>

          <button type="button" className="net-tool-btn"
            disabled={!connected || isBusy || isRecording || isReplaying || !actions.length}
            onClick={() => {
              const anchor = actions.find(action => action.id === expandedId) ?? actions[actions.length - 1];
              setSubTab('timeline');
              setAssertionAnchor(anchor.id);
            }}>
            {t('검증 추가', 'Add assertion')}
          </button>

          <button
            type="button"
            className="net-tool-btn"
            disabled={isBusy || isReplaying || actions.length === 0}
            onClick={() => {
              setExpandedId(null);
              void clearActions();
            }}
            title={t('기록된 타임라인 액션 목록을 모두 비웁니다', 'Clear all recorded actions from the timeline')}
          >
            Clear
          </button>

          <button
            type="button"
            className="ai-trigger-btn"
            disabled={isBusy || isActiveSession || actions.length === 0}
            onClick={handleAiEnhanceE2e}
            title={
              actions.length === 0
                ? t('먼저 액션을 녹화하면 Playwright/Puppeteer 테스트 코드를 AI로 고도화할 수 있습니다', 'Record actions first to improve a Playwright or Puppeteer test with AI')
                : t('AI로 셀렉터를 안정화하고 expect() 검증 구문을 추가한 실무형 E2E 코드로 고도화합니다', 'Use AI to improve selectors and add expect() assertions to the E2E test')
            }
          >
            <span aria-hidden="true">✦</span>
            <span>{t('E2E 고도화', 'Improve E2E test')}</span>
          </button>

          <button
            type="button"
            className="ai-trigger-btn"
            disabled={isBusy || isActiveSession || actions.length === 0}
            onClick={handleAiBugReport}
            title={
              actions.length === 0
                ? t('먼저 액션을 녹화하면 재현 절차와 네트워크 오류를 묶어 QA 버그 리포트를 생성할 수 있습니다', 'Record actions first to create a QA report with steps to reproduce and network errors')
                : t('녹화된 액션과 같은 탭의 네트워크 오류 로그를 결합해 Jira/GitHub용 버그 리포트를 생성합니다', 'Create a Jira or GitHub bug report from recorded actions and this tab’s network errors')
            }
          >
            <span aria-hidden="true">✦</span>
            <span>{t('버그 리포트', 'Bug report')}</span>
          </button>
        </div>

        <div className="rec-status-meta">
          <span
            className={`rec-timer-pill ${
              isRecording
                ? 'state-recording'
                : isPaused
                  ? 'state-paused'
                  : isReplaying
                    ? 'state-replaying'
                    : 'state-idle'
            }`}
            title={isReplaying ? t('브라우저 자동 재생 진행 상황', 'Replay progress') : t('녹화 경과 시간', 'Recording time')}
          >
            {isReplaying && replayState
              ? `PLAY ${Math.min(replayState.totalSteps, replayState.currentIndex + 1)}/${replayState.totalSteps}`
              : `${isRecording ? 'REC ' : isPaused ? 'PAUSE ' : ''}${formatClockTimer(elapsedMs)}`}
          </span>
        </div>
      </div>

      {/* Options Bar: Screen Video, Password Masking, Scroll Capture & Replay Speed */}
      <div className="rec-options-bar">
        <div className="rec-options-group">
          <label
            className="cap-option-check"
            title={t(`체크 시 액션 녹화와 동시에 브라우저 화면을 공유용 .${preferredVideoFormat} 동영상 파일로 함께 녹화합니다`, `Record this tab as a shareable .${preferredVideoFormat} video alongside its actions`)}
          >
            <input
              type="checkbox"
              checked={recordVideo}
              disabled={isActiveSession}
              onChange={(e) => setRecordVideo(e.target.checked)}
            />
            <span>{t('화면 영상 (.', 'Screen video (.')}{preferredVideoFormat})</span>
          </label>

          <label
            className="cap-option-check"
            title={t('비밀번호(input[type=password]) 입력 값을 타임라인·JSON·테스트 코드에서 자동 마스킹합니다', 'Mask password values in the timeline, JSON, and test code')}
          >
            <input
              type="checkbox"
              checked={options.maskPasswords}
              onChange={(e) => setMaskPasswords(e.target.checked)}
            />
            <span>{t('PW 마스킹', 'Mask passwords')}</span>
          </label>

          <label
            className="cap-option-check"
            title={t('페이지 및 스크롤 컨테이너의 스크롤 이벤트를 디바운스하여 타임라인에 기록합니다', 'Record page and container scroll events in the timeline')}
          >
            <input
              type="checkbox"
              checked={options.recordScroll}
              onChange={(e) => setRecordScroll(e.target.checked)}
            />
            <span>{t('스크롤', 'Scroll')}</span>
          </label>
        </div>

        <div className="rec-options-right">
          {actions.length > 0 && (
            <div
              className="rec-speed-group"
              role="group"
              aria-label={t('재생 속도', 'Replay speed')}
              title={t('브라우저 즉시 재생 배속', 'Replay speed')}
            >
              {REPLAY_SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  className={`rec-speed-btn ${replaySpeed === spd ? 'active' : ''}`}
                  disabled={isReplaying}
                  onClick={() => setReplaySpeed(spd)}
                >
                  {spd}x
                </button>
              ))}
            </div>
          )}
          {activeTab && (
            <span
              className="cap-option-hint"
              title={t(`현재 탭(Tab #${activeTab.tabId}) 전용 독립 녹화·재생 세션`, `Recording and replay session for tab #${activeTab.tabId}`)}
            >
              Tab #{activeTab.tabId}
            </span>
          )}
        </div>
      </div>

      {/* Sub-tabs: Timeline / Video (.webm) / Code & Export */}
      <div
        className="stg-subtabs rec-subtabs-3"
        role="tablist"
        aria-label={t('Recorder 보기', 'Recorder views')}
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'timeline'}
          className={`stg-subtab-btn ${subTab === 'timeline' ? 'active' : ''}`}
          onClick={() => setSubTab('timeline')}
        >
          <span>{t('타임라인', 'Timeline')}</span>
          <span className="tab-dot-count">{actions.length}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'video'}
          className={`stg-subtab-btn ${subTab === 'video' ? 'active' : ''}`}
          onClick={() => setSubTab('video')}
        >
          <span>{t('영상', 'Video')}</span>
          {currentVideoRecordingState ? (
            <span className="tab-dot-count rec-video-tab-live">REC</span>
          ) : currentVideo ? (
            <span className="tab-dot-count rec-video-tab-ready">
              {currentVideo.fileExtension.toUpperCase()}
            </span>
          ) : (
            <span className="tab-dot-count">
              {preferredVideoFormat.toUpperCase()}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'export'}
          className={`stg-subtab-btn ${subTab === 'export' ? 'active' : ''}`}
          onClick={() => setSubTab('export')}
        >
          <span>{t('코드 · 내보내기', 'Code & export')}</span>
          <span className="tab-dot-count">
            {exportFramework === 'playwright' ? 'PW' : 'PP'}
          </span>
        </button>
      </div>

      {/* Live Replay Progress Strip */}
      {replayState && replayState.status !== 'idle' && (
        <div
          className={`rec-replay-banner replay-state-${replayState.status}`}
          role="status"
          aria-live="polite"
        >
          <div className="rec-replay-banner-top">
            <span className="rec-replay-banner-msg">
              {isReplaying && (
                <span className="perf-spinner" aria-hidden="true" />
              )}
              <span>{replayState.message && uiMessage(replayState.message)}</span>
            </span>
            <span className="rec-replay-pct">{replayProgressPct}%</span>
          </div>
          {isReplaying && (
            <div className="cap-progress-track" aria-hidden="true">
              <div
                className="cap-progress-fill"
                style={{ width: `${replayProgressPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Error / Status Banners */}
      {error && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{uiMessage(error)}</span>
          <button
            type="button"
            className="stg-banner-close"
            onClick={clearError}
            aria-label={t('오류 닫기', 'Dismiss error')}
          >
            ✕
          </button>
        </div>
      )}

      {!error && statusNotice && (
        <div
          className="net-banner banner-verified"
          role="status"
          aria-live="polite"
        >
          <span className="net-banner-text">{uiMessage(statusNotice)}</span>
          <div className="stg-banner-actions">
            {currentVideo && subTab !== 'video' && (
              <button
                type="button"
                className="net-banner-retry"
                onClick={() => setSubTab('video')}
              >
                {t('영상 보기', 'View video')}
              </button>
            )}
            <button
              type="button"
              className="stg-banner-close"
              onClick={clearNotice}
              aria-label={t('알림 닫기', 'Dismiss notice')}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {subTab === 'timeline' ? (
        <div className="rec-timeline-workspace">
          {/* Search & Type Filter Bar */}
          {actions.length > 0 && (
            <div className="net-filter-bar">
              <div className="net-search-wrap">
                <span className="net-search-icon" aria-hidden="true">
                  ⌕
                </span>
                <input
                  type="text"
                  className="net-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && searchQuery) {
                      e.stopPropagation();
                      setSearchQuery('');
                    }
                  }}
                  placeholder={t('Selector, 텍스트, 입력 값, URL 검색...', 'Search selectors, text, input values, or URLs…')}
                  aria-label={t('기록된 액션 검색', 'Filter recorded actions')}
                  spellCheck={false}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="net-search-clear"
                    onClick={() => setSearchQuery('')}
                    aria-label={t('검색어 지우기', 'Clear search query')}
                  >
                    ✕
                  </button>
                )}
              </div>

              <div
                className="net-type-pills"
                role="group"
                aria-label={t('액션 유형 필터', 'Action type filter')}
              >
                {ACTION_TYPE_FILTERS.map((filter) => {
                  const count = typeCounts[filter.id];
                  const active = typeFilter === filter.id;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      className={`type-pill ${active ? 'active' : ''}`}
                      onClick={() => setTypeFilter(filter.id)}
                    >
                      <span>{t(filter.koreanLabel ?? filter.label, filter.label)}</span>
                      {count > 0 && filter.id !== 'all' && (
                        <span className="type-pill-count">{count}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {assertionAnchor && connected && !isRecording && !isReplaying && actions.some(action => action.id === assertionAnchor) && (
            <RecorderAssertionForm key={assertionAnchor} actions={actions} initialStepId={assertionAnchor}
              onSave={recorder.insertAssertion} onClose={() => setAssertionAnchor(null)} />
          )}
          {/* Action Timeline Scroll List */}
          <div className="rec-list-scroll" ref={listScrollRef}>
            {!connected ? (
              <div className="net-empty-state">
                <div className="net-empty-title">{t('확장 프로그램 연결 대기 중', 'Waiting for the extension to connect')}</div>
                <p className="net-empty-desc">
                  {t('Background Service Worker와 연결되면 현재 탭의 사용자 액션과 화면을 실시간으로 녹화할 수 있습니다.', 'Once the background service worker connects, you can record actions and video in this tab.')}
                </p>
              </div>
            ) : !isInspectable && actions.length === 0 && !isActiveSession ? (
              <div className="net-empty-state">
                <div className="net-empty-title">
                  {t('이 페이지에서는 액션을 녹화할 수 없습니다', 'Recording is unavailable on this page')}
                </div>
                <p className="net-empty-desc">
                  {getUiLanguage() === 'en' ? (
                    <>
                      Chrome protects <code>chrome://</code> pages, the New Tab page, and the Chrome Web Store.
                      Open an <code>http://</code> or <code>https://</code> page to record actions.
                    </>
                  ) : (
                    <>
                      <code>chrome://</code>, 새 탭, Chrome Web Store 등 브라우저
                      보호 페이지에서는 Content Script 이벤트 감지가 차단됩니다. 일반{' '}
                      <code>http://</code> 또는 <code>https://</code> 페이지로
                      이동하세요.
                    </>
                  )}
                </p>
              </div>
            ) : actions.length === 0 ? (
              <div className="net-empty-state">
                <div className="rec-empty-icon" aria-hidden="true">
                  ⏺
                </div>
                <div className="net-empty-title">
                  {t('액션 녹화 · 즉시 재생 · 영상 공유', 'Record actions, replay them, and share video')}
                </div>
                <p className="net-empty-desc">
                  {getUiLanguage() === 'en' ? (
                    <>
                      Choose <strong>Start recording</strong> to capture clicks, input, navigation, and scrolling.
                      Enable screen video to include a <code>.{preferredVideoFormat}</code> recording.
                      Choose <strong>▶ Replay</strong> to run the steps again, or share your video, <code>JSON</code>, or <code>.spec.js</code> file.
                    </>
                  ) : (
                    <>
                      <strong>녹화 시작</strong>을 누르면 클릭·입력·URL 이동·스크롤
                      타임라인과 공유용 <code>.{preferredVideoFormat}</code> 화면 영상을
                      함께 기록합니다. 녹화 후 <strong>▶ 재생</strong>으로 브라우저에서
                      바로 재현하거나 <code>.{preferredVideoFormat}</code> /{' '}
                      <code>JSON</code> / <code>.spec.js</code>로 공유할 수 있습니다.
                    </>
                  )}
                </p>
                <button
                  type="button"
                  className="rec-ctrl-btn rec-btn-record rec-empty-cta"
                  disabled={!connected || !isInspectable || isBusy}
                  onClick={handleRecordClick}
                >
                  <span className="rec-dot live" />
                  <span>{t('지금 녹화 시작', 'Start recording now')}</span>
                </button>
              </div>
            ) : filteredActions.length === 0 ? (
              <div className="net-empty-state">
                <div className="net-empty-title">
                  {t('검색 조건에 맞는 액션이 없습니다', 'No actions match your filters')}
                </div>
                <p className="net-empty-desc">
                  {t(`필터 조건을 초기화하여 전체 ${actions.length}개의 녹화된 액션을 확인하세요.`,
                    `Clear the filters to see all ${actions.length} recorded actions.`)}
                </p>
                <button
                  type="button"
                  className="net-tool-btn rec-reset-btn"
                  onClick={() => {
                    setSearchQuery('');
                    setTypeFilter('all');
                  }}
                >
                  {t('필터 초기화', 'Reset filters')}
                </button>
              </div>
            ) : (
              <div className="rec-timeline-list" role="list">
                {filteredActions.map((action) => (
                  <RecorderTimelineItem
                    key={action.id}
                    action={action}
                    stepNumber={stepIndexMap.get(action.id) ?? 0}
                    maskPasswords={options.maskPasswords}
                    expanded={expandedId === action.id}
                    replayResult={replayState?.stepResults[action.id]}
                    onToggleExpand={() =>
                      setExpandedId((curr) =>
                        curr === action.id ? null : action.id,
                      )
                    }
                    onDelete={() => {
                      if (expandedId === action.id) {
                        setExpandedId(null);
                      }
                      void deleteAction(action.id);
                    }}
                  />
                ))}
                <div ref={timelineEndRef} />
              </div>
            )}
          </div>

          {/* Sticky Quick Export Bar */}
          {(actions.length > 0 || currentVideo) && (
            <div className="rec-quick-export-bar">
              <div className="rec-quick-export-left">
                <div
                  className="rec-format-group rec-format-compact"
                  role="group"
                  aria-label={t('테스트 프레임워크', 'Test code framework')}
                >
                  <button
                    type="button"
                    className={`rec-format-btn ${
                      exportFramework === 'playwright' ? 'active' : ''
                    }`}
                    onClick={() => setExportFramework('playwright')}
                  >
                    Playwright
                  </button>
                  <button
                    type="button"
                    className={`rec-format-btn ${
                      exportFramework === 'puppeteer' ? 'active' : ''
                    }`}
                    onClick={() => setExportFramework('puppeteer')}
                  >
                    Puppeteer
                  </button>
                </div>
                <button
                  type="button"
                  className="rec-link-btn"
                  onClick={() => setSubTab('export')}
                  title={t('생성된 테스트 코드와 JSON 전문 미리보기', 'Preview the generated test and full JSON')}
                >
                  {t('코드 보기', 'View code')}
                </button>
              </div>

              <div className="rec-quick-export-actions">
                {currentVideo && (
                  <button
                    type="button"
                    className="rec-video-quick-btn"
                    onClick={downloadVideo}
                    title={t(`공유용 화면 녹화 영상(.${currentVideo.fileExtension})을 다운로드합니다`, `Download the recorded video (.${currentVideo.fileExtension})`)}
                  >
                    ⬇ .{currentVideo.fileExtension}
                  </button>
                )}
                {actions.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="ai-trigger-btn"
                      onClick={handleAiEnhanceE2e}
                      title={t('AI로 셀렉터를 안정화하고 검증(expect) 구문을 추가한 실무형 테스트 코드로 고도화합니다', 'Use AI to improve selectors and add expect() assertions to the test')}
                    >
                      <span aria-hidden="true">✦</span>
                      <span>E2E</span>
                    </button>
                    <button
                      type="button"
                      className="ai-trigger-btn"
                      onClick={handleAiBugReport}
                      title={t('녹화된 액션과 같은 탭의 네트워크 오류를 종합해 QA 버그 리포트를 자동 생성합니다', 'Create a QA bug report from recorded actions and this tab’s network errors')}
                    >
                      <span aria-hidden="true">✦</span>
                      <span>{t('버그 리포트', 'Bug report')}</span>
                    </button>
                    <button
                      type="button"
                      className="net-tool-btn"
                      onClick={downloadJson}
                      title={t('기록된 액션 시퀀스를 JSON 파일로 다운로드합니다', 'Download the recorded action sequence as JSON')}
                    >
                      ⬇ JSON
                    </button>
                    <button
                      type="button"
                      className={`net-tool-btn ${
                        copiedTarget === exportFramework ? 'rec-btn-copied' : ''
                      }`}
                      onClick={() => void copyGeneratedCode(exportFramework)}
                      title={t(`${frameworkName} 테스트 코드를 클립보드에 복사합니다`, `Copy the ${frameworkName} test to the clipboard`)}
                    >
                      {copiedTarget === exportFramework ? t('✓ 복사됨', '✓ Copied') : t('코드 복사', 'Copy code')}
                    </button>
                    <button
                      type="button"
                      className="cap-download-btn"
                      onClick={() => downloadSpecFile(exportFramework)}
                      title={t(`${frameworkName} 테스트 코드를 .spec.js 파일로 다운로드합니다`, `Download the ${frameworkName} test as a .spec.js file`)}
                    >
                      ⬇ .spec.js
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      ) : subTab === 'video' ? (
        <RecorderVideoView
          video={currentVideo}
          videoRecordingState={currentVideoRecordingState}
          elapsedMs={elapsedMs}
          recordVideoEnabled={recordVideo}
          mp4Supported={mp4Supported}
          preferredFormat={preferredVideoFormat}
          onChangeFormat={setPreferredVideoFormat}
          onEnableRecordVideo={() => setRecordVideo(true)}
          onDownload={downloadVideo}
          onOpenNewTab={openVideoInNewTab}
          onClear={clearVideo}
        />
      ) : (
        <RecorderExportView
          actionCount={actions.length}
          exportFramework={exportFramework}
          onChangeFramework={setExportFramework}
          generatedCode={generatedCode}
          generatedJson={generatedJson}
          maskPasswords={options.maskPasswords}
          hasPasswordActions={hasPasswordActions}
          copiedTarget={copiedTarget}
          onCopy={(mode) => void copyGeneratedCode(mode)}
          onDownloadSpec={downloadSpecFile}
          onDownloadJson={downloadJson}
          onAiEnhanceE2e={handleAiEnhanceE2e}
          onAiBugReport={handleAiBugReport}
        />
      )}
    </div>
  );
}
