import {
  fail,
  isOffscreenRequest,
  ok,
  type MessageResponse,
  type OffscreenRequestEnvelope,
  type OffscreenRequestMap,
} from '@shared/messaging';
import { saveCaptureBlob } from '@shared/utils/captureStore';

interface StitchSession {
  captureId: string;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  initialized: boolean;
  scaleX: number;
  scaleY: number;
  outputScale: number;
  maxCanvasHeight: number;
  maxDrawnY: number;
}

const sessions = new Map<string, StitchSession>();

function disposeSession(captureId?: string): void {
  if (captureId !== undefined) {
    const target = sessions.get(captureId);
    if (!target) return;
    target.canvas.width = 1;
    target.canvas.height = 1;
    sessions.delete(captureId);
    return;
  }

  for (const session of sessions.values()) {
    session.canvas.width = 1;
    session.canvas.height = 1;
  }
  sessions.clear();
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Canvas PNG 인코딩에 실패했습니다.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

async function growCanvasHeight(
  session: StitchSession,
  newHeight: number,
): Promise<void> {
  if (newHeight <= session.canvas.height) return;
  const snapshot = await createImageBitmap(session.canvas);
  try {
    session.canvas.height = newHeight;
    session.ctx.imageSmoothingEnabled = true;
    session.ctx.imageSmoothingQuality = 'high';
    session.ctx.drawImage(snapshot, 0, 0);
  } finally {
    snapshot.close();
  }
}

async function cropCanvasToHeight(
  canvas: HTMLCanvasElement,
  targetHeight: number,
): Promise<HTMLCanvasElement> {
  if (targetHeight <= 0 || targetHeight >= canvas.height) {
    return canvas;
  }
  const trimmed = document.createElement('canvas');
  trimmed.width = canvas.width;
  trimmed.height = targetHeight;
  const ctx = trimmed.getContext('2d');
  if (!ctx) return canvas;
  ctx.drawImage(
    canvas,
    0,
    0,
    canvas.width,
    targetHeight,
    0,
    0,
    canvas.width,
    targetHeight,
  );
  return trimmed;
}

async function handleOffscreenRequest(
  message: OffscreenRequestEnvelope,
): Promise<MessageResponse> {
  switch (message.type) {
    case 'OFFSCREEN:PING': {
      return ok({ pong: true });
    }

    case 'OFFSCREEN:INIT_CANVAS': {
      const payload =
        message.payload as OffscreenRequestMap['OFFSCREEN:INIT_CANVAS']['request'];
      disposeSession(payload.captureId);

      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        return fail('SCREENSHOT_ERROR', 'Offscreen Canvas 2D 컨텍스트를 생성할 수 없습니다.');
      }

      sessions.set(payload.captureId, {
        captureId: payload.captureId,
        canvas,
        ctx,
        initialized: false,
        scaleX: payload.devicePixelRatio || 1,
        scaleY: payload.devicePixelRatio || 1,
        outputScale: 1,
        maxCanvasHeight: Math.max(4096, Math.min(32000, payload.maxCanvasHeight)),
        maxDrawnY: 0,
      });

      return ok({ ready: true });
    }

    case 'OFFSCREEN:DRAW_SLICE': {
      const payload =
        message.payload as OffscreenRequestMap['OFFSCREEN:DRAW_SLICE']['request'];
      const session = sessions.get(payload.captureId);
      if (!session) {
        return fail('SCREENSHOT_ERROR', '활성화된 캡처 Canvas 세션이 없습니다.');
      }

      const blob = await dataUrlToBlob(payload.dataUrl);
      const bmp = await createImageBitmap(blob);

      try {
        const safeViewportW = Math.max(1, payload.viewportWidthCss);
        const safeViewportH = Math.max(1, payload.viewportHeightCss);

        if (!session.initialized || payload.isFirst) {
          session.scaleX = bmp.width / safeViewportW;
          session.scaleY = bmp.height / safeViewportH;

          const rawWidth = bmp.width;
          const rawHeight = Math.max(
            bmp.height,
            Math.round(payload.totalHeightCss * session.scaleY),
          );
          session.outputScale =
            rawHeight > session.maxCanvasHeight
              ? session.maxCanvasHeight / rawHeight
              : 1;

          session.canvas.width = Math.max(
            1,
            Math.round(rawWidth * session.outputScale),
          );
          session.canvas.height = Math.max(
            1,
            Math.round(rawHeight * session.outputScale),
          );
          session.ctx.imageSmoothingEnabled = true;
          session.ctx.imageSmoothingQuality = 'high';
          session.ctx.fillStyle = '#ffffff';
          session.ctx.fillRect(0, 0, session.canvas.width, session.canvas.height);
          session.initialized = true;
        }

        const srcY = Math.max(
          0,
          Math.min(bmp.height, Math.round(payload.srcTopCss * session.scaleY)),
        );
        const srcEndY = Math.max(
          srcY,
          Math.min(bmp.height, Math.round(payload.srcBottomCss * session.scaleY)),
        );
        const rawSrcH = srcEndY - srcY;

        if (rawSrcH > 0) {
          const destY = Math.max(
            0,
            Math.round(payload.destTopCss * session.scaleY * session.outputScale),
          );
          const rawDestH = Math.max(1, Math.round(rawSrcH * session.outputScale));

          // Grow canvas dynamically if lazy-loaded content expanded the page height during scroll
          const desiredHeight = Math.min(
            session.maxCanvasHeight,
            Math.max(
              session.canvas.height,
              Math.round(payload.totalHeightCss * session.scaleY * session.outputScale),
              destY + rawDestH,
            ),
          );
          if (desiredHeight > session.canvas.height) {
            await growCanvasHeight(session, desiredHeight);
          }

          if (destY < session.canvas.height) {
            let finalSrcH = rawSrcH;
            let finalDestH = rawDestH;
            if (destY + finalDestH > session.canvas.height) {
              finalDestH = session.canvas.height - destY;
              finalSrcH = Math.max(
                1,
                Math.min(
                  bmp.height - srcY,
                  Math.round(finalDestH / session.outputScale),
                ),
              );
            }

            if (finalDestH > 0 && finalSrcH > 0) {
              session.ctx.drawImage(
                bmp,
                0,
                srcY,
                bmp.width,
                finalSrcH,
                0,
                destY,
                session.canvas.width,
                finalDestH,
              );
              session.maxDrawnY = Math.max(session.maxDrawnY, destY + finalDestH);
            }
          }
        }

        return ok({
          canvasWidth: session.canvas.width,
          canvasHeight: session.canvas.height,
          scaleX: session.scaleX,
          scaleY: session.scaleY,
          outputScale: session.outputScale,
        });
      } finally {
        bmp.close();
      }
    }

    case 'OFFSCREEN:FINALIZE_CANVAS': {
      const payload =
        message.payload as OffscreenRequestMap['OFFSCREEN:FINALIZE_CANVAS']['request'];
      const session = sessions.get(payload.captureId);
      if (!session) {
        return fail('SCREENSHOT_ERROR', '완료할 캡처 Canvas 세션이 없습니다.');
      }

      let exportCanvas = session.canvas;
      const shouldTrim =
        session.maxDrawnY > 0 && session.maxDrawnY < session.canvas.height;
      if (shouldTrim) {
        exportCanvas = await cropCanvasToHeight(session.canvas, session.maxDrawnY);
      }

      const finalWidth = exportCanvas.width;
      const finalHeight = exportCanvas.height;
      const outputScale = session.outputScale;

      try {
        const pngBlob = await canvasToPngBlob(exportCanvas);
        await saveCaptureBlob(payload.captureId, pngBlob);

        return ok({
          captureId: payload.captureId,
          width: finalWidth,
          height: finalHeight,
          byteSize: pngBlob.size,
          outputScale,
        });
      } finally {
        if (exportCanvas !== session.canvas) {
          exportCanvas.width = 1;
          exportCanvas.height = 1;
        }
        disposeSession(payload.captureId);
      }
    }

    case 'OFFSCREEN:ABORT_CANVAS': {
      const payload =
        message.payload as OffscreenRequestMap['OFFSCREEN:ABORT_CANVAS']['request'];
      disposeSession(payload?.captureId);
      return ok({ aborted: true });
    }

    case 'OFFSCREEN:ENCODE_VIEWPORT': {
      const payload =
        message.payload as OffscreenRequestMap['OFFSCREEN:ENCODE_VIEWPORT']['request'];
      const blob = await dataUrlToBlob(payload.dataUrl);
      const bmp = await createImageBitmap(blob);
      const width = bmp.width;
      const height = bmp.height;
      bmp.close();

      await saveCaptureBlob(payload.captureId, blob);

      return ok({
        captureId: payload.captureId,
        width,
        height,
        byteSize: blob.size,
      });
    }

    default: {
      const exhaustiveCheck: never = message.type;
      return fail(
        'INVALID_MESSAGE',
        `Unhandled offscreen request type: ${String(exhaustiveCheck)}`,
      );
    }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isOffscreenRequest(message)) {
    return false;
  }

  void handleOffscreenRequest(message)
    .then((res) => sendResponse(res))
    .catch((err: unknown) => {
      const errorMessage = err instanceof Error ? err.message : String(err);
      sendResponse(fail('SCREENSHOT_ERROR', errorMessage));
    });

  return true;
});
