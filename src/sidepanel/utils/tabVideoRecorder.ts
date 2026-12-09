import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type {
  RecordedVideoAsset,
  VideoContainerFormat,
} from '@shared/types/recorder';

interface MediaStreamTrackProcessorLike {
  readonly readable: ReadableStream<VideoFrame>;
}

interface MediaStreamTrackProcessorCtor {
  new (init: { track: MediaStreamTrack }): MediaStreamTrackProcessorLike;
}

const MAX_VIDEO_WIDTH = 1920;
const MAX_VIDEO_HEIGHT = 1080;
const TARGET_FPS = 30;
const MIN_FRAME_INTERVAL_US = 30_000; // ~33fps cap for smooth 30fps capture
const DEFAULT_FRAME_DURATION_US = 33_333;
const KEYFRAME_INTERVAL_US = 2_000_000; // Keyframe every 2s for fast WMP/browser seeking
const STATIC_HEARTBEAT_MS = 500;
const ENCODE_QUEUE_BACKPRESSURE_LIMIT = 8;

const H264_PROBE_CANDIDATES: ReadonlyArray<{
  codec: string;
  hardwareAcceleration: HardwareAcceleration;
}> = [
  // 1. Hardware/default Constrained Baseline & Baseline L4.2/L4.0 (0 B-frames -> universal WMP/QuickTime/Chrome)
  { codec: 'avc1.42e02a', hardwareAcceleration: 'no-preference' },
  { codec: 'avc1.42002a', hardwareAcceleration: 'no-preference' },
  { codec: 'avc1.420028', hardwareAcceleration: 'no-preference' },
  // 2. Hardware/default Main L4.2 (with latencyMode: 'realtime' -> 0 B-frames)
  { codec: 'avc1.4d002a', hardwareAcceleration: 'no-preference' },
  // 3. Chrome built-in OpenH264 Software Baseline L4.2 / L4.0 / L5.1 (immune to Windows GPU driver bugs)
  { codec: 'avc1.42002a', hardwareAcceleration: 'prefer-software' },
  { codec: 'avc1.42e02a', hardwareAcceleration: 'prefer-software' },
  { codec: 'avc1.420028', hardwareAcceleration: 'prefer-software' },
  { codec: 'avc1.420033', hardwareAcceleration: 'prefer-software' },
  // 4. High Profile L4.2 / L5.1 fallback
  { codec: 'avc1.64002a', hardwareAcceleration: 'no-preference' },
  { codec: 'avc1.640033', hardwareAcceleration: 'no-preference' },
];

// Fallback MediaRecorder candidates (Level 4.2+ for 1080p desktop tabs — never Level 3.0 SD-only)
const MP4_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42002a',
  'video/mp4;codecs=avc1.4d002a',
  'video/mp4;codecs=avc1.64002a',
  'video/mp4;codecs=avc1',
  'video/mp4',
] as const;

const WEBM_MIME_CANDIDATES = [
  'video/webm;codecs=vp8',
  'video/webm;codecs=vp9',
  'video/webm',
] as const;

const SUPPORTED_COLR_PRIMARIES = new Set(['bt709', 'bt470bg', 'smpte170m']);
const SUPPORTED_COLR_TRANSFERS = new Set(['bt709', 'smpte170m', 'iec61966-2-1']);
const SUPPORTED_COLR_MATRICES = new Set([
  'rgb',
  'bt709',
  'bt470bg',
  'smpte170m',
]);

export function isWebCodecsMp4Supported(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof VideoEncoder.isConfigSupported === 'function'
  );
}

export function isMp4RecordingSupported(): boolean {
  if (isWebCodecsMp4Supported()) return true;
  if (typeof MediaRecorder === 'undefined') return false;
  return MP4_MIME_CANDIDATES.some((mime) => MediaRecorder.isTypeSupported(mime));
}

function getSupportedMediaRecorderCandidates(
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

/**
 * Normalizes arbitrary browser tab dimensions (which are often odd when Chrome's Side Panel
 * is open, or >1080p on HiDPI displays) into clean, H.264 YUV420-compliant even dimensions
 * capped at 1920x1080 while preserving aspect ratio.
 */
export function computeEvenVideoDimensions(
  rawWidth: number,
  rawHeight: number,
): { width: number; height: number } {
  const safeW =
    Number.isFinite(rawWidth) && rawWidth >= 64 ? rawWidth : 1280;
  const safeH =
    Number.isFinite(rawHeight) && rawHeight >= 64 ? rawHeight : 720;

  const scale = Math.min(1, MAX_VIDEO_WIDTH / safeW, MAX_VIDEO_HEIGHT / safeH);
  const scaledW = safeW * scale;
  const scaledH = safeH * scale;

  const width = Math.max(64, Math.floor(scaledW / 2) * 2);
  const height = Math.max(64, Math.floor(scaledH / 2) * 2);
  return { width, height };
}

function computeTargetBitrate(width: number, height: number): number {
  const pixels = width * height;
  // ~2.5 Mbps for 720p, ~4.5 Mbps for 1080p — crisp UI text with compact size
  return Math.round(Math.min(5_500_000, Math.max(2_000_000, pixels * 2.2)));
}

function toStandaloneUint8Array(
  source: AllowSharedBufferSource,
): Uint8Array<ArrayBuffer> {
  if (source instanceof ArrayBuffer) {
    return new Uint8Array(source.slice(0));
  }
  if (ArrayBuffer.isView(source)) {
    const copy = new Uint8Array(source.byteLength);
    copy.set(
      new Uint8Array(source.buffer, source.byteOffset, source.byteLength),
    );
    return copy;
  }
  const copy = new Uint8Array(source.byteLength);
  copy.set(new Uint8Array(source));
  return copy;
}

/**
 * Validates an ISO/IEC 14496-15 AVCDecoderConfigurationRecord (avcC box payload).
 */
export function isValidAvcCDescription(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 7) return false;
  // configurationVersion MUST be 1
  if (bytes[0] !== 0x01) return false;
  const numSps = bytes[5] & 0x1f;
  if (numSps < 1) return false;
  return true;
}

/**
 * Verifies that an encoded H.264 chunk uses length-prefixed AVCC NALU framing
 * (required inside MP4 mdat) rather than Annex-B start codes (00 00 00 01).
 */
export function isValidAvccChunk(
  bytes: Uint8Array,
  nalLengthSize = 4,
): boolean {
  if (
    bytes.byteLength <= nalLengthSize ||
    (nalLengthSize !== 4 && nalLengthSize !== 2 && nalLengthSize !== 1)
  ) {
    return false;
  }

  let offset = 0;
  let naluCount = 0;

  while (offset < bytes.byteLength) {
    if (offset + nalLengthSize > bytes.byteLength) return false;
    let nalLen = 0;
    for (let i = 0; i < nalLengthSize; i += 1) {
      nalLen = nalLen * 256 + bytes[offset + i];
    }
    offset += nalLengthSize;
    if (nalLen <= 0 || offset + nalLen > bytes.byteLength) {
      return false;
    }
    offset += nalLen;
    naluCount += 1;
  }

  return naluCount > 0 && offset === bytes.byteLength;
}

/**
 * Copies & sanitizes WebCodecs VideoDecoderConfig before passing into mp4-muxer so:
 * 1) `description` is a clean standalone Uint8Array (zero byteOffset surprises)
 * 2) `colorSpace` is omitted if any field is unmapped (prevents invalid 0/0/0 colr atom)
 */
export function sanitizeDecoderConfigForMp4(
  config?: VideoDecoderConfig,
): VideoDecoderConfig | undefined {
  if (!config) return undefined;

  const sanitized: VideoDecoderConfig = {
    codec: config.codec,
  };

  if (config.codedWidth) sanitized.codedWidth = config.codedWidth;
  if (config.codedHeight) sanitized.codedHeight = config.codedHeight;
  if (config.displayAspectWidth) {
    sanitized.displayAspectWidth = config.displayAspectWidth;
  }
  if (config.displayAspectHeight) {
    sanitized.displayAspectHeight = config.displayAspectHeight;
  }

  if (config.description) {
    const descCopy = toStandaloneUint8Array(config.description);
    if (isValidAvcCDescription(descCopy)) {
      sanitized.description = descCopy;
    }
  }

  const cs = config.colorSpace;
  if (
    cs &&
    cs.primaries &&
    cs.transfer &&
    cs.matrix &&
    SUPPORTED_COLR_PRIMARIES.has(cs.primaries) &&
    SUPPORTED_COLR_TRANSFERS.has(cs.transfer) &&
    SUPPORTED_COLR_MATRICES.has(cs.matrix)
  ) {
    sanitized.colorSpace = {
      primaries: cs.primaries,
      transfer: cs.transfer,
      matrix: cs.matrix,
      fullRange: Boolean(cs.fullRange),
    };
  }

  return sanitized;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function drawAspectFit(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): void {
  if (srcW <= 0 || srcH <= 0) return;

  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;

  if (Math.abs(srcAspect - dstAspect) < 0.008) {
    ctx.drawImage(source, 0, 0, dstW, dstH);
    return;
  }

  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, dstW, dstH);

  const scale = Math.min(dstW / srcW, dstH / srcH);
  const drawW = Math.round(srcW * scale);
  const drawH = Math.round(srcH * scale);
  const offsetX = Math.floor((dstW - drawW) / 2);
  const offsetY = Math.floor((dstH - drawH) / 2);
  ctx.drawImage(source, offsetX, offsetY, drawW, drawH);
}

interface VerifiedEncoderProbeResult {
  config: VideoEncoderConfig;
  decoderConfig: VideoDecoderConfig;
}

/**
 * End-to-end 2-frame (keyframe + delta frame) smoke test:
 * 1) Checks VideoEncoder.isConfigSupported
 * 2) Encodes 2 real frames (t=0 keyframe + t=33ms delta) from the even-dimension canvas
 * 3) Verifies monotonic timestamps (no B-frame reordering), AVCC length-prefixed framing,
 *    and a valid ISO 14496-15 avcC (0x01) decoder configuration record
 * 4) Round-trip decodes both frames with VideoDecoder to prove actual playability
 *
 * Automatically skips buggy Windows GPU drivers and drops cleanly to OpenH264 software.
 */
async function probeVerifiedH264Encoder(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): Promise<VerifiedEncoderProbeResult | null> {
  if (!isWebCodecsMp4Supported()) return null;

  const bitrate = computeTargetBitrate(width, height);

  for (const candidate of H264_PROBE_CANDIDATES) {
    const requestedConfig: VideoEncoderConfig = {
      codec: candidate.codec,
      width,
      height,
      bitrate,
      framerate: TARGET_FPS,
      latencyMode: 'realtime',
      hardwareAcceleration: candidate.hardwareAcceleration,
      avc: { format: 'avc' },
    };

    let support: VideoEncoderSupport;
    try {
      support = await VideoEncoder.isConfigSupported(requestedConfig);
    } catch {
      continue;
    }
    if (!support.supported) continue;

    const effectiveConfig: VideoEncoderConfig = {
      ...(support.config ?? requestedConfig),
      avc: { format: 'avc' },
    };

    let encoder: VideoEncoder | null = null;
    let decoder: VideoDecoder | null = null;
    let probeFrame0: VideoFrame | null = null;
    let probeFrame1: VideoFrame | null = null;

    try {
      let encodeFailed = false;
      const probeChunks: Array<{
        bytes: Uint8Array<ArrayBuffer>;
        type: EncodedVideoChunkType;
        timestamp: number;
      }> = [];
      let firstDecoderConfig: VideoDecoderConfig | undefined;

      encoder = new VideoEncoder({
        output: (chunk, meta) => {
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          probeChunks.push({
            bytes,
            type: chunk.type,
            timestamp: chunk.timestamp,
          });
          if (!firstDecoderConfig && meta?.decoderConfig) {
            firstDecoderConfig = sanitizeDecoderConfigForMp4(
              meta.decoderConfig,
            );
          }
        },
        error: () => {
          encodeFailed = true;
        },
      });

      encoder.configure(effectiveConfig);
      probeFrame0 = new VideoFrame(canvas, {
        timestamp: 0,
        duration: DEFAULT_FRAME_DURATION_US,
      });
      encoder.encode(probeFrame0, { keyFrame: true });
      probeFrame0.close();
      probeFrame0 = null;

      probeFrame1 = new VideoFrame(canvas, {
        timestamp: DEFAULT_FRAME_DURATION_US,
        duration: DEFAULT_FRAME_DURATION_US,
      });
      encoder.encode(probeFrame1, { keyFrame: false });
      probeFrame1.close();
      probeFrame1 = null;

      await withTimeout(encoder.flush(), 2500, 'VideoEncoder probe flush timeout');
      encoder.close();
      encoder = null;

      if (
        encodeFailed ||
        probeChunks.length < 2 ||
        probeChunks[0].type !== 'key' ||
        probeChunks[1].timestamp <= probeChunks[0].timestamp
      ) {
        continue;
      }

      if (!firstDecoderConfig?.description) {
        continue;
      }

      const descBytes = toStandaloneUint8Array(firstDecoderConfig.description);
      if (!isValidAvcCDescription(descBytes)) {
        continue;
      }

      const nalLengthSize = (descBytes[4] & 0x03) + 1;
      if (
        !probeChunks.every((c) => isValidAvccChunk(c.bytes, nalLengthSize))
      ) {
        continue;
      }

      // Verify round-trip decoding of both key & delta frames with Chrome's VideoDecoder
      if (typeof VideoDecoder !== 'undefined') {
        let decodeFailed = false;
        let decodedFramesCount = 0;

        const decoderSupport =
          await VideoDecoder.isConfigSupported(firstDecoderConfig);
        if (!decoderSupport.supported) {
          continue;
        }

        decoder = new VideoDecoder({
          output: (decodedFrame) => {
            if (decodedFrame.codedWidth > 0 && decodedFrame.codedHeight > 0) {
              decodedFramesCount += 1;
            }
            decodedFrame.close();
          },
          error: () => {
            decodeFailed = true;
          },
        });

        decoder.configure(firstDecoderConfig);
        for (const c of probeChunks) {
          decoder.decode(
            new EncodedVideoChunk({
              type: c.type,
              timestamp: c.timestamp,
              duration: DEFAULT_FRAME_DURATION_US,
              data: c.bytes,
            }),
          );
        }

        await withTimeout(
          decoder.flush(),
          2500,
          'VideoDecoder probe flush timeout',
        );
        decoder.close();
        decoder = null;

        if (decodeFailed || decodedFramesCount < 2) {
          continue;
        }
      }

      return {
        config: effectiveConfig,
        decoderConfig: firstDecoderConfig,
      };
    } catch {
      // Probe candidate failed — safely move on to next candidate (e.g. OpenH264 software)
    } finally {
      if (probeFrame0) {
        try {
          probeFrame0.close();
        } catch {
          // Ignore
        }
      }
      if (probeFrame1) {
        try {
          probeFrame1.close();
        } catch {
          // Ignore
        }
      }
      if (encoder && encoder.state !== 'closed') {
        try {
          encoder.close();
        } catch {
          // Ignore
        }
      }
      if (decoder && decoder.state !== 'closed') {
        try {
          decoder.close();
        } catch {
          // Ignore
        }
      }
    }
  }

  return null;
}

interface FrameFeedHandle {
  initialWidth: number;
  initialHeight: number;
  drawInitialToCanvas: (
    ctx: CanvasRenderingContext2D,
    dstW: number,
    dstH: number,
  ) => void;
  startLoop: (
    onFrame: (source: CanvasImageSource, srcW: number, srcH: number) => void,
    onEnded: () => void,
  ) => void;
  stop: () => void;
}

async function createFrameFeed(
  stream: MediaStream,
): Promise<FrameFeedHandle | null> {
  const track = stream.getVideoTracks()[0];
  if (!track) return null;

  // Path 1: Chromium MediaStreamTrackProcessor (event-driven, never rAF-throttled when occluded)
  const ProcessorCtor = (
    globalThis as unknown as {
      MediaStreamTrackProcessor?: MediaStreamTrackProcessorCtor;
    }
  ).MediaStreamTrackProcessor;

  if (typeof ProcessorCtor === 'function') {
    let reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
    try {
      const processor = new ProcessorCtor({ track });
      reader = processor.readable.getReader();
      const firstRead = await withTimeout(
        reader.read(),
        2500,
        'Initial VideoFrame read timed out',
      );

      if (!firstRead.done && firstRead.value) {
        let initialFrame: VideoFrame | null = firstRead.value;
        const initialWidth =
          initialFrame.displayWidth || initialFrame.codedWidth || 1280;
        const initialHeight =
          initialFrame.displayHeight || initialFrame.codedHeight || 720;
        let stopped = false;

        return {
          initialWidth,
          initialHeight,
          drawInitialToCanvas: (ctx, dstW, dstH) => {
            if (!initialFrame) return;
            try {
              drawAspectFit(
                ctx,
                initialFrame,
                initialWidth,
                initialHeight,
                dstW,
                dstH,
              );
            } finally {
              initialFrame.close();
              initialFrame = null;
            }
          },
          startLoop: (onFrame, onEnded) => {
            const activeReader = reader;
            if (!activeReader) return;
            void (async () => {
              try {
                while (!stopped) {
                  const res = await activeReader.read();
                  if (res.done || !res.value) {
                    if (!stopped) onEnded();
                    break;
                  }
                  const frame = res.value;
                  try {
                    if (!stopped) {
                      const fw = frame.displayWidth || frame.codedWidth;
                      const fh = frame.displayHeight || frame.codedHeight;
                      onFrame(frame, fw, fh);
                    }
                  } finally {
                    frame.close();
                  }
                }
              } catch {
                if (!stopped) onEnded();
              }
            })();
          },
          stop: () => {
            stopped = true;
            if (initialFrame) {
              try {
                initialFrame.close();
              } catch {
                // Ignore
              }
              initialFrame = null;
            }
            if (reader) {
              void reader.cancel().catch(() => {});
              reader = null;
            }
          },
        };
      }

      if (reader) {
        void reader.cancel().catch(() => {});
        reader = null;
      }
    } catch {
      if (reader) {
        void reader.cancel().catch(() => {});
        reader = null;
      }
    }
  }

  // Path 2: Hidden <video> element fallback
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = stream;

  const waitReady = new Promise<void>((resolve, reject) => {
    const check = () => {
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        cleanup();
        resolve();
      }
    };
    const onError = () => {
      cleanup();
      reject(new Error('Hidden video element failed to load captured stream'));
    };
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', check);
      video.removeEventListener('loadeddata', check);
      video.removeEventListener('canplay', check);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('loadedmetadata', check);
    video.addEventListener('loadeddata', check);
    video.addEventListener('canplay', check);
    video.addEventListener('error', onError);
    check();
  });

  try {
    await video.play().catch(() => {});
    await withTimeout(waitReady, 3000, 'Hidden video ready timed out');
  } catch {
    video.pause();
    video.srcObject = null;
    return null;
  }

  const initialWidth = video.videoWidth || track.getSettings().width || 1280;
  const initialHeight = video.videoHeight || track.getSettings().height || 720;
  let pollTimer: number | null = null;
  let stopped = false;

  return {
    initialWidth,
    initialHeight,
    drawInitialToCanvas: (ctx, dstW, dstH) => {
      drawAspectFit(
        ctx,
        video,
        video.videoWidth || initialWidth,
        video.videoHeight || initialHeight,
        dstW,
        dstH,
      );
    },
    startLoop: (onFrame, onEnded) => {
      pollTimer = window.setInterval(() => {
        if (stopped) return;
        if (track.readyState === 'ended') {
          onEnded();
          return;
        }
        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          onFrame(video, video.videoWidth, video.videoHeight);
        }
      }, Math.round(1000 / TARGET_FPS));
    },
    stop: () => {
      stopped = true;
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      video.pause();
      video.srcObject = null;
    },
  };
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
          maxFrameRate: TARGET_FPS,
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
      frameRate: { ideal: TARGET_FPS, max: TARGET_FPS },
    },
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
  } as DisplayMediaStreamOptions;

  const stream =
    await navigator.mediaDevices.getDisplayMedia(displayConstraints);
  return { stream, source: 'displayMedia' };
}

function stopMediaStreamTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped tracks
    }
  }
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

/**
 * Primary MP4 Recorder: WebCodecs VideoEncoder (H.264 AVCC) + mp4-muxer (fastStart: 'in-memory').
 * Produces a 100% standard, non-fragmented ISO-BMFF MP4 (ftyp -> moov -> mdat) with even
 * dimensions, exact duration metadata, and verified decodable frames — compatible with
 * Chrome <video>, Windows 11 Media Player, Legacy Windows Media Player, QuickTime, and mobile.
 */
async function startWebCodecsMp4Session(params: {
  tabId: number;
  url: string;
  title: string;
  stream: MediaStream;
  source: 'tabCapture' | 'displayMedia';
  onEndedExternally?: (asset: RecordedVideoAsset | null) => void;
}): Promise<TabVideoSessionHandle | null> {
  if (!isWebCodecsMp4Supported()) return null;

  const feed = await createFrameFeed(params.stream);
  if (!feed) return null;

  const { width, height } = computeEvenVideoDimensions(
    feed.initialWidth,
    feed.initialHeight,
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  if (!ctx) {
    feed.stop();
    return null;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, width, height);
  feed.drawInitialToCanvas(ctx, width, height);

  const verified = await probeVerifiedH264Encoder(canvas, width, height);
  if (!verified) {
    feed.stop();
    canvas.width = 0;
    canvas.height = 0;
    return null;
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  const startedPerfMs = performance.now();
  let paused = false;
  let pausedAtPerfMs: number | null = null;
  let accumulatedPausedMs = 0;
  let stopping = false;
  let finalized = false;
  let stopRequestedByCaller = false;
  let finalizePromise: Promise<RecordedVideoAsset | null> | null = null;

  let hasDrawnFrame = true;
  let lastSubmittedTsUs = -1;
  let lastKeyFrameTsUs = -1;
  let forceKeyFrameNext = false;
  let lastMuxedTsUs = -1;
  let muxedChunkCount = 0;
  let hasDecoderConfig = false;
  let encoderError: string | null = null;

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (finalized) return;
      try {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);

        const sanitizedConfig = sanitizeDecoderConfigForMp4(
          meta?.decoderConfig,
        );
        let effectiveMeta: EncodedVideoChunkMetadata | undefined;

        if (sanitizedConfig?.description) {
          hasDecoderConfig = true;
          effectiveMeta = { decoderConfig: sanitizedConfig };
        } else if (muxedChunkCount === 0 && !hasDecoderConfig) {
          // Ensure avcC decoderConfig from our verified probe is always present on sample #1
          hasDecoderConfig = true;
          effectiveMeta = { decoderConfig: verified.decoderConfig };
        }

        const tsUs =
          muxedChunkCount === 0
            ? 0
            : Math.max(
                lastMuxedTsUs + 1_000,
                Math.max(0, Math.round(chunk.timestamp)),
              );
        lastMuxedTsUs = tsUs;

        const durUs =
          chunk.duration !== null &&
          Number.isFinite(chunk.duration) &&
          chunk.duration > 0
            ? Math.round(chunk.duration)
            : DEFAULT_FRAME_DURATION_US;

        muxer.addVideoChunkRaw(data, chunk.type, tsUs, durUs, effectiveMeta);
        muxedChunkCount += 1;
      } catch (err) {
        encoderError = err instanceof Error ? err.message : String(err);
      }
    },
    error: (err) => {
      encoderError = err instanceof Error ? err.message : String(err);
    },
  });

  try {
    encoder.configure(verified.config);
  } catch {
    feed.stop();
    canvas.width = 0;
    canvas.height = 0;
    try {
      encoder.close();
    } catch {
      // Ignore
    }
    return null;
  }

  const getElapsedUs = (): number => {
    const nowPerf = pausedAtPerfMs ?? performance.now();
    const elapsedMs = Math.max(0, nowPerf - startedPerfMs - accumulatedPausedMs);
    return Math.round(elapsedMs * 1000);
  };

  const encodeCurrentCanvas = (options?: {
    force?: boolean;
    forceKeyFrame?: boolean;
    allowWhenStopping?: boolean;
    explicitTsUs?: number;
  }): void => {
    if (!hasDrawnFrame || encoderError || encoder.state !== 'configured') {
      return;
    }
    if (paused && !options?.allowWhenStopping) return;
    if (stopping && !options?.allowWhenStopping) return;

    const force = Boolean(options?.force);
    if (!force && encoder.encodeQueueSize > ENCODE_QUEUE_BACKPRESSURE_LIMIT) {
      return;
    }

    const rawElapsedUs = options?.explicitTsUs ?? getElapsedUs();
    if (
      !force &&
      lastSubmittedTsUs >= 0 &&
      rawElapsedUs - lastSubmittedTsUs < MIN_FRAME_INTERVAL_US
    ) {
      return;
    }

    const nextTsUs =
      lastSubmittedTsUs < 0
        ? 0
        : Math.max(lastSubmittedTsUs + 16_667, rawElapsedUs);

    const isKeyFrame =
      Boolean(options?.forceKeyFrame) ||
      forceKeyFrameNext ||
      lastSubmittedTsUs < 0 ||
      nextTsUs - lastKeyFrameTsUs >= KEYFRAME_INTERVAL_US;

    let frame: VideoFrame | null = null;
    try {
      frame = new VideoFrame(canvas, {
        timestamp: nextTsUs,
        duration: DEFAULT_FRAME_DURATION_US,
      });
      encoder.encode(frame, { keyFrame: isKeyFrame });
      lastSubmittedTsUs = nextTsUs;
      if (isKeyFrame) {
        lastKeyFrameTsUs = nextTsUs;
        forceKeyFrameNext = false;
      }
    } catch (err) {
      encoderError = err instanceof Error ? err.message : String(err);
    } finally {
      if (frame) {
        try {
          frame.close();
        } catch {
          // Ignore
        }
      }
    }
  };

  // Encode Frame #0 immediately at t = 0 as an IDR keyframe
  encodeCurrentCanvas({ force: true, forceKeyFrame: true, explicitTsUs: 0 });

  // Heartbeat keeps static pages alive with accurate duration & clean seeking
  const heartbeatId = window.setInterval(() => {
    if (paused || stopping || encoderError || !hasDrawnFrame) return;
    if (encoder.encodeQueueSize >= 4) return;
    const elapsedUs = getElapsedUs();
    if (elapsedUs - lastSubmittedTsUs >= STATIC_HEARTBEAT_MS * 1000 - 20_000) {
      encodeCurrentCanvas({ force: true, explicitTsUs: elapsedUs });
    }
  }, STATIC_HEARTBEAT_MS);

  const releaseCanvas = () => {
    canvas.width = 0;
    canvas.height = 0;
  };

  const finalize = (): Promise<RecordedVideoAsset | null> => {
    if (finalizePromise) return finalizePromise;

    finalizePromise = (async (): Promise<RecordedVideoAsset | null> => {
      stopping = true;
      window.clearInterval(heartbeatId);

      if (pausedAtPerfMs !== null) {
        accumulatedPausedMs += Math.max(0, performance.now() - pausedAtPerfMs);
        pausedAtPerfMs = null;
      }
      paused = false;

      feed.stop();
      stopMediaStreamTracks(params.stream);

      const finalElapsedUs = getElapsedUs();

      // Emit a closing frame so the last static screen holds for the exact wall-clock duration
      if (
        hasDrawnFrame &&
        !encoderError &&
        encoder.state === 'configured' &&
        finalElapsedUs > lastSubmittedTsUs
      ) {
        encodeCurrentCanvas({
          force: true,
          allowWhenStopping: true,
          explicitTsUs: Math.max(lastSubmittedTsUs + DEFAULT_FRAME_DURATION_US, finalElapsedUs),
        });
      }

      if (encoder.state === 'configured') {
        try {
          await withTimeout(
            encoder.flush(),
            4000,
            'VideoEncoder final flush timed out',
          );
        } catch {
          // Proceed with whatever frames were already flushed
        }
      }

      if (encoder.state !== 'closed') {
        try {
          encoder.close();
        } catch {
          // Ignore
        }
      }

      finalized = true;
      releaseCanvas();

      if (muxedChunkCount === 0 || !hasDecoderConfig) {
        return null;
      }

      try {
        muxer.finalize();
      } catch {
        return null;
      }

      const buffer = target.buffer;
      if (!buffer || buffer.byteLength === 0) {
        return null;
      }

      const now = Date.now();
      const durationMs = Math.max(
        Math.round(DEFAULT_FRAME_DURATION_US / 1000),
        Math.round((lastMuxedTsUs + DEFAULT_FRAME_DURATION_US) / 1000),
      );
      const blob = new Blob([buffer], { type: 'video/mp4' });
      const objectUrl = URL.createObjectURL(blob);

      return {
        id: `vid-${params.tabId}-${now}`,
        tabId: params.tabId,
        url: params.url,
        title: params.title,
        objectUrl,
        mimeType: `video/mp4;codecs=${verified.config.codec}`,
        fileExtension: 'mp4',
        byteSize: blob.size,
        durationMs,
        width,
        height,
        encoder: 'webcodecs',
        createdAt: now,
        source: params.source,
      };
    })();

    return finalizePromise;
  };

  // Start capturing incoming frames from tabCapture / getDisplayMedia
  feed.startLoop(
    (source, srcW, srcH) => {
      if (paused || stopping || encoderError) return;
      drawAspectFit(ctx, source, srcW, srcH, width, height);
      hasDrawnFrame = true;
      encodeCurrentCanvas();
    },
    () => {
      if (stopRequestedByCaller || stopping || finalized) return;
      void finalize().then((asset) => {
        params.onEndedExternally?.(asset);
      });
    },
  );

  // Also listen for track ended directly (Chrome native "Stop sharing" floating bar)
  const videoTrack = params.stream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.addEventListener('ended', () => {
      if (stopRequestedByCaller || stopping || finalized) return;
      void finalize().then((asset) => {
        params.onEndedExternally?.(asset);
      });
    });
  }

  return {
    tabId: params.tabId,
    source: params.source,
    format: 'mp4',
    pause: () => {
      if (paused || stopping) return;
      paused = true;
      pausedAtPerfMs = performance.now();
    },
    resume: () => {
      if (!paused || stopping) return;
      if (pausedAtPerfMs !== null) {
        accumulatedPausedMs += Math.max(0, performance.now() - pausedAtPerfMs);
        pausedAtPerfMs = null;
      }
      paused = false;
      forceKeyFrameNext = true;
    },
    stop: async () => {
      stopRequestedByCaller = true;
      return finalize();
    },
    abort: () => {
      stopRequestedByCaller = true;
      stopping = true;
      finalized = true;
      window.clearInterval(heartbeatId);
      feed.stop();
      if (encoder.state !== 'closed') {
        try {
          encoder.close();
        } catch {
          // Ignore
        }
      }
      stopMediaStreamTracks(params.stream);
      releaseCanvas();
    },
  };
}

/**
 * MediaRecorder session: used for WebM recordings (with EBML Duration header patching)
 * and as a safe fallback if WebCodecs H.264 is unavailable.
 */
async function startMediaRecorderSession(params: {
  tabId: number;
  url: string;
  title: string;
  stream: MediaStream;
  source: 'tabCapture' | 'displayMedia';
  preferredFormat: VideoContainerFormat;
  onEndedExternally?: (asset: RecordedVideoAsset | null) => void;
}): Promise<StartVideoCaptureResult> {
  if (typeof MediaRecorder === 'undefined') {
    stopMediaStreamTracks(params.stream);
    return {
      ok: false,
      cancelled: false,
      error: '이 브라우저에서는 MediaRecorder 영상 녹화를 지원하지 않습니다.',
    };
  }

  const candidates = getSupportedMediaRecorderCandidates(params.preferredFormat);
  const chunks: Blob[] = [];
  const startedAt = Date.now();
  let pausedAt: number | null = null;
  let accumulatedPausedMs = 0;
  let finalized = false;
  let stopRequestedByCaller = false;
  let recorderFailed = false;
  let finalizePromise: Promise<RecordedVideoAsset | null> | null = null;

  // For MP4 fallback, normalize odd tab dimensions through an even-sized canvas stream
  let recordStream: MediaStream = params.stream;
  let cleanupCanvasPipe: (() => void) | null = null;
  let knownWidth: number | undefined;
  let knownHeight: number | undefined;

  const trackSettings = params.stream.getVideoTracks()[0]?.getSettings();
  if (trackSettings?.width && trackSettings?.height) {
    knownWidth = trackSettings.width;
    knownHeight = trackSettings.height;
  }

  if (params.preferredFormat === 'mp4') {
    const feed = await createFrameFeed(params.stream);
    if (feed) {
      const evenDims = computeEvenVideoDimensions(
        feed.initialWidth,
        feed.initialHeight,
      );
      knownWidth = evenDims.width;
      knownHeight = evenDims.height;

      const canvas = document.createElement('canvas');
      canvas.width = evenDims.width;
      canvas.height = evenDims.height;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx) {
        ctx.fillStyle = '#0b1120';
        ctx.fillRect(0, 0, evenDims.width, evenDims.height);
        feed.drawInitialToCanvas(ctx, evenDims.width, evenDims.height);
        feed.startLoop(
          (src, sw, sh) => {
            drawAspectFit(ctx, src, sw, sh, evenDims.width, evenDims.height);
          },
          () => {
            // Track ended listener below handles external stop
          },
        );
        const canvasStream = canvas.captureStream(TARGET_FPS);
        recordStream = canvasStream;
        cleanupCanvasPipe = () => {
          feed.stop();
          stopMediaStreamTracks(canvasStream);
          canvas.width = 0;
          canvas.height = 0;
        };
      } else {
        feed.stop();
      }
    }
  }

  let mediaRecorder: MediaRecorder | null = null;
  let resolvedMime = '';

  for (const candidate of candidates) {
    try {
      const rec = new MediaRecorder(recordStream, {
        mimeType: candidate,
        videoBitsPerSecond: 3_500_000,
      });
      rec.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };
      rec.onerror = () => {
        recorderFailed = true;
      };

      const isMp4 = detectFormatFromMime(candidate) === 'mp4';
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
      const rec = new MediaRecorder(recordStream);
      rec.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };
      rec.onerror = () => {
        recorderFailed = true;
      };
      rec.start(1000);
      mediaRecorder = rec;
      resolvedMime = rec.mimeType || 'video/webm';
    } catch (recErr) {
      cleanupCanvasPipe?.();
      stopMediaStreamTracks(params.stream);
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

  const cleanupAllStreams = () => {
    cleanupCanvasPipe?.();
    cleanupCanvasPipe = null;
    stopMediaStreamTracks(params.stream);
  };

  const finalize = (): Promise<RecordedVideoAsset | null> => {
    if (finalizePromise) return finalizePromise;

    finalizePromise = new Promise<RecordedVideoAsset | null>((resolve) => {
      const buildAsset = async (): Promise<RecordedVideoAsset | null> => {
        if (finalized) return null;
        finalized = true;
        cleanupAllStreams();

        const now = Date.now();
        if (pausedAt !== null) {
          accumulatedPausedMs += Math.max(0, now - pausedAt);
          pausedAt = null;
        }

        if (recorderFailed || chunks.length === 0) {
          return null;
        }

        const durationMs = Math.max(0, now - startedAt - accumulatedPausedMs);
        const cleanBlobType =
          fileExtension === 'mp4' ? 'video/mp4' : resolvedMime || 'video/webm';
        let blob = new Blob(chunks, { type: cleanBlobType });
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
          width: knownWidth,
          height: knownHeight,
          encoder: 'mediarecorder',
          createdAt: now,
          source: params.source,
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
        recorderFailed = true;
        void buildAsset().then(resolve);
      };

      try {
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

  const videoTrack = params.stream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.addEventListener('ended', () => {
      if (stopRequestedByCaller || finalized) return;
      void finalize().then((asset) => {
        params.onEndedExternally?.(asset);
      });
    });
  }

  return {
    ok: true,
    session: {
      tabId: params.tabId,
      source: params.source,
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
        cleanupAllStreams();
      },
    },
  };
}

export async function startTabVideoCapture(params: {
  tabId: number;
  url: string;
  title: string;
  preferredFormat?: VideoContainerFormat;
  onEndedExternally?: (asset: RecordedVideoAsset | null) => void;
}): Promise<StartVideoCaptureResult> {
  if (!isWebCodecsMp4Supported() && typeof MediaRecorder === 'undefined') {
    return {
      ok: false,
      cancelled: false,
      error: '이 브라우저에서는 화면 영상 녹화를 지원하지 않습니다.',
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

  // Primary MP4 path: WebCodecs H.264 + mp4-muxer (standard non-fragmented fastStart MP4)
  if (preferredFormat === 'mp4') {
    const webCodecsSession = await startWebCodecsMp4Session({
      tabId: params.tabId,
      url: params.url,
      title: params.title,
      stream,
      source,
      onEndedExternally: params.onEndedExternally,
    });
    if (webCodecsSession) {
      return { ok: true, session: webCodecsSession };
    }
  }

  // WebM path (or fallback when WebCodecs H.264 probing fails)
  return startMediaRecorderSession({
    tabId: params.tabId,
    url: params.url,
    title: params.title,
    stream,
    source,
    preferredFormat,
    onEndedExternally: params.onEndedExternally,
  });
}
