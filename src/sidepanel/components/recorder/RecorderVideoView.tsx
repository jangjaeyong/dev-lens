import { useEffect, useState } from 'react';
import type {
  RecordedVideoAsset,
  VideoContainerFormat,
} from '@shared/types/recorder';
import { formatTransferBytes } from '@shared/utils/performanceUtils';
import { formatClockTimer } from '@shared/utils/recorderExporter';

interface RecorderVideoViewProps {
  video: RecordedVideoAsset | null;
  videoRecordingState: 'recording' | 'paused' | null;
  elapsedMs: number;
  recordVideoEnabled: boolean;
  mp4Supported: boolean;
  preferredFormat: VideoContainerFormat;
  onChangeFormat: (format: VideoContainerFormat) => void;
  onEnableRecordVideo: () => void;
  onDownload: () => void;
  onOpenNewTab: () => void;
  onClear: () => void;
}

function formatCodecLabel(
  mimeType: string,
  ext: VideoContainerFormat,
): string {
  const lower = mimeType.toLowerCase();
  if (ext === 'mp4' || lower.includes('mp4')) {
    if (lower.includes('avc1') || lower.includes('h264')) {
      return 'MP4 (H.264)';
    }
    return 'MP4';
  }
  if (lower.includes('vp9')) return 'WebM (VP9)';
  if (lower.includes('vp8')) return 'WebM (VP8)';
  return 'WebM';
}

export function RecorderVideoView({
  video,
  videoRecordingState,
  elapsedMs,
  recordVideoEnabled,
  mp4Supported,
  preferredFormat,
  onChangeFormat,
  onEnableRecordVideo,
  onDownload,
  onOpenNewTab,
  onClear,
}: RecorderVideoViewProps) {
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  useEffect(() => {
    setPlaybackError(null);
  }, [video?.id]);

  const formatSelector = (
    <div className="rec-video-format-bar">
      <span className="rec-export-meta-text">
        {preferredFormat === 'mp4'
          ? 'MP4 (H.264) · Windows 미디어 플레이어 / Mac / 모바일 기본 재생 호환'
          : 'WebM · Chrome·브라우저·슬랙/노션 최적화 (길이 메타데이터 자동 보정)'}
      </span>
      <div
        className="rec-format-group rec-format-compact"
        role="group"
        aria-label="Video recording container format"
      >
        <button
          type="button"
          className={`rec-format-btn ${preferredFormat === 'mp4' ? 'active' : ''}`}
          disabled={!mp4Supported || Boolean(videoRecordingState)}
          onClick={() => onChangeFormat('mp4')}
          title={
            mp4Supported
              ? 'Windows 미디어 플레이어와 모든 기기에서 바로 재생되는 MP4(H.264)로 녹화합니다'
              : '현재 크롬 버전에서는 네이티브 MP4 녹화를 지원하지 않아 WebM으로 녹화됩니다'
          }
        >
          MP4 (권장)
        </button>
        <button
          type="button"
          className={`rec-format-btn ${preferredFormat === 'webm' ? 'active' : ''}`}
          disabled={Boolean(videoRecordingState)}
          onClick={() => onChangeFormat('webm')}
          title="웹 표준 WebM 포맷으로 녹화합니다"
        >
          WebM
        </button>
      </div>
    </div>
  );

  if (videoRecordingState) {
    const isPaused = videoRecordingState === 'paused';
    const ext = `.${preferredFormat}`;
    return (
      <div className="rec-video-workspace">
        {formatSelector}
        <div className="net-empty-state">
          <div
            className={`rec-video-live-badge ${isPaused ? 'is-paused' : ''}`}
            role="status"
          >
            <span className={`rec-dot ${isPaused ? 'paused' : 'live'}`} />
            <span>
              {isPaused ? '화면 영상 일시정지 중' : '화면 영상 녹화 중'} (
              {formatClockTimer(elapsedMs)})
            </span>
          </div>
          <div className="net-empty-title">
            브라우저 화면을 실시간으로 녹화하고 있습니다
          </div>
          <p className="net-empty-desc">
            상단의 <strong>정지(■)</strong> 버튼을 누르면 녹화가 종료되고 여기서
            바로 영상을 재생하거나 <code>{ext}</code> 파일로 다운로드해 공유할 수
            있습니다.
          </p>
        </div>
      </div>
    );
  }

  if (!video) {
    const ext = `.${preferredFormat}`;
    return (
      <div className="rec-video-workspace">
        {formatSelector}
        <div className="net-empty-state">
          <div className="rec-video-empty-icon" aria-hidden="true">
            🎬
          </div>
          <div className="net-empty-title">공유용 화면 녹화 영상 ({ext})</div>
          <p className="net-empty-desc">
            상단 옵션에서 <strong>화면 영상 ({ext})</strong>을 켠 상태로{' '}
            <strong>녹화 시작</strong>을 누르면, DOM 액션 타임라인과 함께 실제
            브라우저 화면이 동영상 파일로 자동 녹화됩니다.
            <br />
            {preferredFormat === 'mp4'
              ? '표준 MP4(H.264) 형식으로 저장되어 Windows 미디어 플레이어·Mac·모바일 어디서나 바로 재생됩니다.'
              : '녹화가 끝나면 바로 재생해 보고 파일로 다운로드해 팀원에게 공유할 수 있습니다.'}
          </p>
          {!recordVideoEnabled && (
            <button
              type="button"
              className="cap-primary-btn rec-empty-cta"
              onClick={onEnableRecordVideo}
            >
              화면 영상 녹화 옵션 켜기
            </button>
          )}
        </div>
      </div>
    );
  }

  const extLabel = `.${video.fileExtension}`;

  return (
    <div className="rec-video-workspace">
      {formatSelector}

      {/* Video Metadata Strip */}
      <div className="cap-meta-strip">
        <div className="cap-meta-chips">
          <span className="cap-meta-pill" title="녹화 영상 길이">
            길이 {formatClockTimer(video.durationMs)}
          </span>
          <span className="cap-meta-pill" title="영상 파일 크기">
            {formatTransferBytes(video.byteSize)}
          </span>
          {video.width && video.height && (
            <span className="cap-meta-pill" title="영상 해상도">
              {video.width}×{video.height}
            </span>
          )}
          <span className="cap-meta-pill" title="비디오 포맷 및 코덱">
            {formatCodecLabel(video.mimeType, video.fileExtension)}
          </span>
          <span
            className="cap-meta-pill cap-pill-accent"
            title="영상 캡처 방식"
          >
            {video.source === 'tabCapture' ? '탭 직접 녹화' : '화면 공유 녹화'}
          </span>
        </div>
      </div>

      {/* Playback Error Diagnostic Banner (if decoding ever fails) */}
      {playbackError && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{playbackError}</span>
          {preferredFormat === 'mp4' && (
            <button
              type="button"
              className="net-banner-retry"
              onClick={() => onChangeFormat('webm')}
            >
              WebM으로 전환
            </button>
          )}
        </div>
      )}

      {/* Video Action Bar */}
      <div className="rec-video-action-bar">
        <span className="rec-export-meta-text">
          {video.fileExtension === 'mp4'
            ? '표준 MP4(H.264 FastStart) · Windows 미디어 플레이어 바로 재생 가능'
            : 'WebM 영상 · 브라우저/슬랙/VLC 재생 가능'}
        </span>
        <div className="cap-preview-actions">
          <button
            type="button"
            className="net-tool-btn"
            onClick={onOpenNewTab}
            title="녹화된 영상을 새 탭에서 크게 보기"
          >
            새 탭
          </button>
          <button
            type="button"
            className="net-tool-btn"
            onClick={onClear}
            title="녹화된 영상 미리보기 삭제"
          >
            지우기
          </button>
          <button
            type="button"
            className="cap-download-btn"
            onClick={onDownload}
            title={`녹화된 화면을 ${extLabel} 동영상 파일로 저장합니다`}
          >
            ⬇ {extLabel} 다운로드
          </button>
        </div>
      </div>

      {/* Video Player Viewport */}
      <div className="rec-video-viewport">
        <video
          key={video.id}
          src={video.objectUrl}
          controls
          playsInline
          preload="metadata"
          className="rec-video-player"
          onLoadedMetadata={() => setPlaybackError(null)}
          onError={(e) => {
            const mediaErr = e.currentTarget.error;
            const code = mediaErr ? ` (MediaError #${mediaErr.code})` : '';
            setPlaybackError(
              `영상을 재생할 수 없습니다${code}. 포맷을 변경하거나 다시 녹화해 주세요.`,
            );
          }}
        />
      </div>

      {/* Footnote */}
      <div className="cap-source-foot" title={video.url}>
        <span className="cap-source-title">{video.title || video.url}</span>
        <span className="cap-source-time">
          {new Date(video.createdAt).toLocaleTimeString()}
        </span>
      </div>
    </div>
  );
}
