import type {
  RecordedVideoAsset,
  VideoContainerFormat,
} from '@shared/types/recorder';

const MP4_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1.4d002a',
  'video/mp4;codecs=avc1.640028',
  'video/mp4;codecs=avc1',
  'video/mp4',
] as const;

const WEBM_MIME_CANDIDATES = [
  'video/webm;codecs=vp8',
  'video/webm;codecs=vp9',
  'video/webm',
] as const;

export function isMp4RecordingSupported(): boolean {
  if (typeof MediaRecorder === 'undefined') return false;
  return MP4_MIME_CANDIDATES.some((mime) => MediaRecorder.isTypeSupported(mime));
}

function getSupportedMimeCandidates(
  preferredFormat: VideoContainerFormat,
): string[] {
  if (typeof MediaRecorder === 'undefined') return [];
  const ordered =
    preferredFormat === 'mp4'
      ? [...MP4_MIME_CANDIDATES, ...WEBM_MIME_CANDIDATES]
      : [...WEBM_MIME_CANDIDATES, ...MP4_MIME_CANDIDATES];
  return ordered.filter((mime) => MediaRecorder.isTypeSupported(mime));
}

function detectFormatFromMime(mimeType: string): VideoContainerFormat {
  return mimeType.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

function readEbmlVint(
  bytes: Uint8Array,
  offset: number,
): { value: number; length: number; isUnknown: boolean } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > bytes.length) return null;

  let value = first & (mask - 1);
  let allOnes = value === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const b = bytes[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }

  return { value, length, isUnknown: allOnes };
}

function encodeEbmlVintSize(value: number, byteLength: number): Uint8Array | null {
  const maxVal = Math.pow(2, 7 * byteLength) - 2;
  if (value < 0 || value > maxVal) return null;

  const out = new Uint8Array(byteLength);
  let remaining = value;
  for (let i = byteLength - 1; i >= 0; i -= 1) {
    out[i] = remaining & 0xff;
    remaining = Math.floor(remaining / 256);
  }
  out[0] |= 1 << (8 - byteLength);
  return out;
}

/**
 * Injects a spec-compliant EBML Duration float64 element into Chrome's MediaRecorder
 * WebM Info header when missing (Chrome leaves WebM duration unset in live streams).
 * Returns the original Blob untouched if the structure differs or already has Duration.
 */
export async function patchWebmDuration(
  blob: Blob,
  durationMs: number,
): Promise<Blob> {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return blob;

  try {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 32) return blob;

    // Locate Segment (0x18 0x53 0x80 0x67) in the first 4KB
    const scanLimit = Math.min(bytes.length - 12, 4096);
    let segStart = -1;
    for (let i = 0; i < scanLimit; i += 1) {
      if (
        bytes[i] === 0x18 &&
        bytes[i + 1] === 0x53 &&
        bytes[i + 2] === 0x80 &&
        bytes[i + 3] === 0x67
      ) {
        segStart = i;
        break;
      }
    }
    if (segStart === -1) return blob;

    const segSize = readEbmlVint(bytes, segStart + 4);
    // Only safely splice when Segment uses streaming unknown size (standard Chrome MediaRecorder WebM)
    if (!segSize || !segSize.isUnknown) return blob;

    // Locate Info element (0x15 0x49 0xA9 0x66) right after Segment header
    const infoSearchStart = segStart + 4 + segSize.length;
    const infoSearchEnd = Math.min(bytes.length - 8, infoSearchStart + 2048);
    let infoStart = -1;
    for (let i = infoSearchStart; i < infoSearchEnd; i += 1) {
      if (
        bytes[i] === 0x15 &&
        bytes[i + 1] === 0x49 &&
        bytes[i + 2] === 0xa9 &&
        bytes[i + 3] === 0x66
      ) {
        infoStart = i;
        break;
      }
    }
    if (infoStart === -1) return blob;

    const infoSize = readEbmlVint(bytes, infoStart + 4);
    if (!infoSize || infoSize.isUnknown || infoSize.value <= 0) return blob;

    const infoBodyStart = infoStart + 4 + infoSize.length;
    const infoBodyEnd = infoBodyStart + infoSize.value;
    if (infoBodyEnd > bytes.length) return blob;

    // Parse Info children to check existing Duration (0x44 0x89) & TimecodeScale (0x2A 0xD7 0xB1)
    let timecodeScaleNs = 1_000_000; // Default 1ms per WebM spec
    let cursor = infoBodyStart;
    while (cursor < infoBodyEnd - 2) {
      const idFirst = bytes[cursor];
      let idLen = 1;
      let idMask = 0x80;
      while (idLen <= 4 && (idFirst & idMask) === 0) {
        idMask >>= 1;
        idLen += 1;
      }
      if (idLen > 4 || cursor + idLen >= infoBodyEnd) return blob;

      const childSize = readEbmlVint(bytes, cursor + idLen);
      if (!childSize || childSize.isUnknown) return blob;
      const childBodyStart = cursor + idLen + childSize.length;
      const childBodyEnd = childBodyStart + childSize.value;
      if (childBodyEnd > infoBodyEnd) return blob;

      // Duration element (0x44 0x89) already present? Leave untouched.
      if (idLen === 2 && bytes[cursor] === 0x44 && bytes[cursor + 1] === 0x89) {
        return blob;
      }

      // TimecodeScale (0x2A 0xD7 0xB1)
      if (
        idLen === 3 &&
        bytes[cursor] === 0x2a &&
        bytes[cursor + 1] === 0xd7 &&
        bytes[cursor + 2] === 0xb1 &&
        childSize.value > 0 &&
        childSize.value <= 8
      ) {
        let scale = 0;
        for (let j = childBodyStart; j < childBodyEnd; j += 1) {
          scale = scale * 256 + bytes[j];
        }
        if (scale > 0) timecodeScaleNs = scale;
      }

      cursor = childBodyEnd;
    }

    // Build Duration element: ID 0x44 0x89 + VINT size 8 (0x88) + IEEE-754 float64
    const durationUnits = (durationMs * 1_000_000) / timecodeScaleNs;
    const durationEl = new Uint8Array(11);
    durationEl[0] = 0x44;
    durationEl[1] = 0x89;
    durationEl[2] = 0x88;
    new DataView(durationEl.buffer).setFloat64(3, durationUnits, false);

    const newInfoSizeValue = infoSize.value + durationEl.length;
    let newSizeBytes = encodeEbmlVintSize(newInfoSizeValue, infoSize.length);
    let newSizeLen = infoSize.length;
    if (!newSizeBytes && infoSize.length < 4) {
      newSizeLen = infoSize.length + 1;
      newSizeBytes = encodeEbmlVintSize(newInfoSizeValue, newSizeLen);
    }
    if (!newSizeBytes) return blob;

    const sizeDelta = newSizeLen - infoSize.length;
    const result = new Uint8Array(bytes.length + durationEl.length + sizeDelta);

    // 1. Everything up to Info's size field
    const sizeOffset = infoStart + 4;
    result.set(bytes.subarray(0, sizeOffset), 0);
    // 2. Updated Info VINT size
    result.set(newSizeBytes, sizeOffset);
    // 3. Original Info children
    result.set(
      bytes.subarray(infoBodyStart, infoBodyEnd),
      sizeOffset + newSizeLen,
    );
    // 4. Appended Duration element at end of Info
    const durationOffset = sizeOffset + newSizeLen + infoSize.value;
    result.set(durationEl, durationOffset);
    // 5. Remainder of the WebM stream (Tracks, Clusters, etc.)
    result.set(
      bytes.subarray(infoBodyEnd),
      durationOffset + durationEl.length,
    );

    return new Blob([result], { type: blob.type || 'video/webm' });
  } catch {
    return blob;
  }
}

function getTabCaptureStreamId(targetTabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (
      typeof chrome === 'undefined' ||
      !chrome.tabCapture ||
      typeof chrome.tabCapture.getMediaStreamId !== 'function'
    ) {
      reject(new Error('chrome.tabCapture API is unavailable.'));
      return;
    }

    chrome.tabCapture.getMediaStreamId({ targetTabId }, (streamId) => {
      const runtimeErr = chrome.runtime.lastError;
      if (runtimeErr) {
        reject(new Error(runtimeErr.message || 'tabCapture failed'));
        return;
      }
      if (!streamId) {
        reject(new Error('Empty media stream id returned by tabCapture.'));
        return;
      }
      resolve(streamId);
    });
  });
}

async function acquireTabVideoStream(targetTabId: number): Promise<{
  stream: MediaStream;
  source: 'tabCapture' | 'displayMedia';
}> {
  // 1. Fast path: zero-prompt chrome.tabCapture when activeTab is granted on this tab
  try {
    const streamId = await getTabCaptureStreamId(targetTabId);
    const constraints = {
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
          maxFrameRate: 30,
        },
      },
    } as unknown as MediaStreamConstraints;

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    return { stream, source: 'tabCapture' };
  } catch {
    // Expected when user switched tabs inside the Side Panel without re-clicking toolbar icon
  }

  // 2. Seamless fallback: native Chrome tab/window picker via getDisplayMedia
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error(
      '이 브라우저 환경에서는 화면 녹화(getDisplayMedia)를 지원하지 않습니다.',
    );
  }

  const displayConstraints = {
    audio: false,
    video: {
      frameRate: { ideal: 30, max: 30 },
    },
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
  } as DisplayMediaStreamOptions;

  const stream =
    await navigator.mediaDevices.getDisplayMedia(displayConstraints);
  return { stream, source: 'displayMedia' };
}

export interface TabVideoSessionHandle {
  tabId: number;
  source: 'tabCapture' | 'displayMedia';
  format: VideoContainerFormat;
  pause: () => void;
  resume: () => void;
  stop: () => Promise<RecordedVideoAsset | null>;
  abort: () => void;
}

export type StartVideoCaptureResult =
  | { ok: true; session: TabVideoSessionHandle }
  | { ok: false; cancelled: boolean; error: string };

export async function startTabVideoCapture(params: {
  tabId: number;
  url: string;
  title: string;
  preferredFormat?: VideoContainerFormat;
  onEndedExternally?: (asset: RecordedVideoAsset | null) => void;
}): Promise<StartVideoCaptureResult> {
  if (typeof MediaRecorder === 'undefined') {
    return {
      ok: false,
      cancelled: false,
      error: '이 브라우저에서는 MediaRecorder 영상 녹화를 지원하지 않습니다.',
    };
  }

  let acquired: { stream: MediaStream; source: 'tabCapture' | 'displayMedia' };
  try {
    acquired = await acquireTabVideoStream(params.tabId);
  } catch (err) {
    const errName = err instanceof DOMException ? err.name : '';
    const msg = err instanceof Error ? err.message : String(err);
    const cancelled =
      errName === 'NotAllowedError' ||
      errName === 'AbortError' ||
      msg.toLowerCase().includes('permission denied') ||
      msg.toLowerCase().includes('cancelled') ||
      msg.toLowerCase().includes('canceled');

    return {
      ok: false,
      cancelled,
      error: cancelled
        ? '화면 영상 공유 선택이 취소되었습니다.'
        : `화면 영상 녹화 시작 실패: ${msg}`,
    };
  }

  const { stream, source } = acquired;
  const preferredFormat = params.preferredFormat ?? 'mp4';
  const candidates = getSupportedMimeCandidates(preferredFormat);
  const chunks: Blob[] = [];
  const startedAt = Date.now();
  let pausedAt: number | null = null;
  let accumulatedPausedMs = 0;
  let finalized = false;
  let stopRequestedByCaller = false;
  let finalizePromise: Promise<RecordedVideoAsset | null> | null = null;

  // Try preferred MIME candidates (MP4 H.264 first for native Windows Media Player compatibility),
  // falling back automatically if a codec fails to start on the current GPU/driver.
  let mediaRecorder: MediaRecorder | null = null;
  let resolvedMime = '';

  for (const candidate of candidates) {
    try {
      const rec = new MediaRecorder(stream, {
        mimeType: candidate,
        videoBitsPerSecond: 3_000_000,
      });
      rec.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      const isMp4 = detectFormatFromMime(candidate) === 'mp4';
      // IMPORTANT: For MP4, omit timeslice so Chrome writes a standard non-fragmented MP4
      // with full moov duration & seek index (required for Windows Media Player playback!).
      if (isMp4) {
        rec.start();
      } else {
        rec.start(1000);
      }

      mediaRecorder = rec;
      resolvedMime = rec.mimeType || candidate;
      break;
    } catch {
      // Try next supported MIME candidate
    }
  }

  if (!mediaRecorder) {
    try {
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };
      rec.start();
      mediaRecorder = rec;
      resolvedMime = rec.mimeType || 'video/webm';
    } catch (recErr) {
      stream.getTracks().forEach((t) => t.stop());
      const msg = recErr instanceof Error ? recErr.message : String(recErr);
      return {
        ok: false,
        cancelled: false,
        error: `MediaRecorder 초기화 실패: ${msg}`,
      };
    }
  }

  const recorder = mediaRecorder;
  const fileExtension = detectFormatFromMime(resolvedMime);

  const stopTracks = () => {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore already-stopped tracks
      }
    }
  };

  const finalize = (): Promise<RecordedVideoAsset | null> => {
    if (finalizePromise) return finalizePromise;

    finalizePromise = new Promise<RecordedVideoAsset | null>((resolve) => {
      const buildAsset = async (): Promise<RecordedVideoAsset | null> => {
        if (finalized) return null;
        finalized = true;
        stopTracks();

        const now = Date.now();
        if (pausedAt !== null) {
          accumulatedPausedMs += Math.max(0, now - pausedAt);
          pausedAt = null;
        }

        if (chunks.length === 0) {
          return null;
        }

        const durationMs = Math.max(0, now - startedAt - accumulatedPausedMs);
        let blob = new Blob(chunks, { type: resolvedMime });
        if (blob.size === 0) {
          return null;
        }

        if (fileExtension === 'webm') {
          blob = await patchWebmDuration(blob, durationMs);
        }

        const objectUrl = URL.createObjectURL(blob);
        return {
          id: `vid-${params.tabId}-${now}`,
          tabId: params.tabId,
          url: params.url,
          title: params.title,
          objectUrl,
          mimeType: resolvedMime,
          fileExtension,
          byteSize: blob.size,
          durationMs,
          createdAt: now,
          source,
        };
      };

      if (recorder.state === 'inactive') {
        void buildAsset().then(resolve);
        return;
      }

      recorder.onstop = () => {
        void buildAsset().then(resolve);
      };

      recorder.onerror = () => {
        void buildAsset().then(resolve);
      };

      try {
        // Note: Avoid calling requestData() on MP4 before stop() to keep non-fragmented moov intact
        if (fileExtension === 'webm' && recorder.state === 'recording') {
          recorder.requestData();
        }
        recorder.stop();
      } catch {
        void buildAsset().then(resolve);
      }
    });

    return finalizePromise;
  };

  // Handle user stopping screen sharing via Chrome's native floating bar
  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.addEventListener('ended', () => {
      if (stopRequestedByCaller || finalized) return;
      void finalize().then((asset) => {
        params.onEndedExternally?.(asset);
      });
    });
  }

  const session: TabVideoSessionHandle = {
    tabId: params.tabId,
    source,
    format: fileExtension,
    pause: () => {
      if (recorder.state === 'recording') {
        try {
          recorder.pause();
          pausedAt = Date.now();
        } catch {
          // Ignore unsupported pause
        }
      }
    },
    resume: () => {
      if (recorder.state === 'paused') {
        try {
          recorder.resume();
          if (pausedAt !== null) {
            accumulatedPausedMs += Math.max(0, Date.now() - pausedAt);
            pausedAt = null;
          }
        } catch {
          // Ignore unsupported resume
        }
      }
    },
    stop: async () => {
      stopRequestedByCaller = true;
      return finalize();
    },
    abort: () => {
      stopRequestedByCaller = true;
      finalized = true;
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // Ignore
      }
      stopTracks();
    },
  };

  return { ok: true, session };
}
