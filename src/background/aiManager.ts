import { fail, ok, type MessageResponse } from '@shared/messaging';
import {
  AI_PROVIDER_META,
  DEFAULT_AI_SETTINGS,
  type AiProvider,
  type AiRunRequest,
  type AiSettings,
  type AiTestConnectionRequest,
  type AiTestConnectionResult,
} from '@shared/types/ai';
import { portHub } from './portHub';
import { getWindowIdForTab } from './tabBridge';

const AI_SETTINGS_STORAGE_KEY = 'devlens:ai_settings_v1';
const REQUEST_TIMEOUT_MS = 120_000;
const TEST_TIMEOUT_MS = 15_000;

function normalizeSettings(raw: unknown): AiSettings {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_AI_SETTINGS);
  }
  const obj = raw as Partial<AiSettings>;
  const provider: AiProvider =
    obj.provider === 'gemini' ||
    obj.provider === 'openai' ||
    obj.provider === 'claude'
      ? obj.provider
      : DEFAULT_AI_SETTINGS.provider;

  const rawProviders =
    obj.providers && typeof obj.providers === 'object'
      ? (obj.providers as Partial<AiSettings['providers']>)
      : {};

  const buildProviderCfg = (id: AiProvider) => {
    const incoming = rawProviders[id];
    return {
      apiKey:
        typeof incoming?.apiKey === 'string' ? incoming.apiKey.trim() : '',
      model:
        typeof incoming?.model === 'string' && incoming.model.trim().length > 0
          ? incoming.model.trim()
          : AI_PROVIDER_META[id].defaultModel,
    };
  };

  return {
    provider,
    redactSensitiveData:
      typeof obj.redactSensitiveData === 'boolean'
        ? obj.redactSensitiveData
        : true,
    language: obj.language === 'en' ? 'en' : 'ko',
    providers: {
      gemini: buildProviderCfg('gemini'),
      openai: buildProviderCfg('openai'),
      claude: buildProviderCfg('claude'),
    },
  };
}

async function extractHttpErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status} ${res.statusText}`;
    try {
      const parsed = JSON.parse(text) as {
        error?: { message?: string; status?: string; type?: string } | string;
        message?: string;
      };
      if (typeof parsed.error === 'string') return parsed.error;
      if (parsed.error?.message) return parsed.error.message;
      if (parsed.message) return parsed.message;
    } catch {
      // Plain text error
    }
    return text.slice(0, 300);
  } catch {
    return `HTTP ${res.status} ${res.statusText}`;
  }
}

function formatProviderError(
  provider: AiProvider,
  status: number,
  detail: string,
): string {
  const name = AI_PROVIDER_META[provider].shortLabel;
  if (status === 401 || status === 403) {
    return `${name} API 키 인증에 실패했습니다 (${status}). 설정에서 API 키와 권한을 확인해 주세요. (${detail})`;
  }
  if (status === 404) {
    return `${name} 모델을 찾을 수 없습니다 (${status}). AI 설정에서 '모델 불러오기'로 사용 가능한 모델 ID를 선택해 주세요. (${detail})`;
  }
  if (status === 429) {
    return `${name} API 요청 한도 또는 잔여 크레딧을 초과했습니다 (${status}). 잠시 후 다시 시도하거나 요금제를 확인하세요. (${detail})`;
  }
  if (status >= 500) {
    return `${name} 서버 일시 오류 (${status}): ${detail}`;
  }
  return `${name} API 오류 (${status}): ${detail}`;
}

function dedupeAndSortModels(
  fetched: string[],
  presets: string[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const m of fetched) {
    const clean = m.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }

  for (const preset of presets) {
    if (!seen.has(preset)) {
      seen.add(preset);
      out.push(preset);
    }
  }
  return out;
}

async function readSseStream(
  response: Response,
  onDataLine: (data: string) => void,
): Promise<void> {
  if (!response.body) {
    throw new Error('응답 스트림 본문이 비어 있습니다.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const rawLine = buffer.slice(0, newlineIdx).replace(/\r$/, '');
        buffer = buffer.slice(newlineIdx + 1);
        if (rawLine.startsWith('data:')) {
          const data = rawLine.slice(5).trim();
          if (data) {
            onDataLine(data);
          }
        }
        newlineIdx = buffer.indexOf('\n');
      }
    }

    buffer += decoder.decode();
    for (const rawLine of buffer.split(/\r?\n/)) {
      if (rawLine.startsWith('data:')) {
        const data = rawLine.slice(5).trim();
        if (data) {
          onDataLine(data);
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore
    }
  }
}

class AiManager {
  private readonly activeControllers = new Map<string, AbortController>();

  async getSettings(): Promise<AiSettings> {
    try {
      const stored = await chrome.storage.local.get(AI_SETTINGS_STORAGE_KEY);
      return normalizeSettings(stored[AI_SETTINGS_STORAGE_KEY]);
    } catch {
      return structuredClone(DEFAULT_AI_SETTINGS);
    }
  }

  async saveSettings(input: AiSettings): Promise<AiSettings> {
    const normalized = normalizeSettings(input);
    await chrome.storage.local.set({ [AI_SETTINGS_STORAGE_KEY]: normalized });
    return normalized;
  }

  async testConnection(
    req: AiTestConnectionRequest,
  ): Promise<MessageResponse<AiTestConnectionResult>> {
    const apiKey = req.apiKey.trim();
    if (!apiKey) {
      return fail('AI_ERROR', 'API 키를 입력해 주세요.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
    const startMs = Date.now();

    try {
      let models: string[] = [];

      if (req.provider === 'gemini') {
        const res = await fetch(
          'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
          {
            method: 'GET',
            headers: {
              'x-goog-api-key': apiKey,
            },
            signal: controller.signal,
          },
        );
        if (!res.ok) {
          const detail = await extractHttpErrorDetail(res);
          return fail(
            'AI_ERROR',
            formatProviderError('gemini', res.status, detail),
          );
        }
        const json = (await res.json()) as {
          models?: Array<{
            name?: string;
            supportedGenerationMethods?: string[];
          }>;
        };
        const rawModels = (json.models ?? [])
          .filter(
            (m) =>
              m.name &&
              m.supportedGenerationMethods?.includes('generateContent') &&
              m.name.includes('gemini'),
          )
          .map((m) => (m.name as string).replace(/^models\//, ''))
          .filter(
            (id) =>
              !id.includes('embedding') &&
              !id.includes('aqa') &&
              !id.includes('imagen') &&
              !id.includes('tts'),
          )
          .sort((a, b) => b.localeCompare(a));

        models = dedupeAndSortModels(
          rawModels,
          AI_PROVIDER_META.gemini.presetModels,
        );
      } else if (req.provider === 'openai') {
        const res = await fetch('https://api.openai.com/v1/models', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          signal: controller.signal,
        });
        if (!res.ok) {
          const detail = await extractHttpErrorDetail(res);
          return fail(
            'AI_ERROR',
            formatProviderError('openai', res.status, detail),
          );
        }
        const json = (await res.json()) as {
          data?: Array<{ id?: string; created?: number }>;
        };
        const rawModels = (json.data ?? [])
          .filter((m) => {
            const id = m.id ?? '';
            if (!id) return false;
            const isChatFamily =
              id.startsWith('gpt-') ||
              id.startsWith('o1') ||
              id.startsWith('o3') ||
              id.startsWith('o4') ||
              id.startsWith('chatgpt-');
            const isNonText =
              id.includes('audio') ||
              id.includes('realtime') ||
              id.includes('tts') ||
              id.includes('whisper') ||
              id.includes('transcribe') ||
              id.includes('image') ||
              id.includes('search') ||
              id.includes('instruct');
            return isChatFamily && !isNonText;
          })
          .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
          .map((m) => m.id as string);

        models = dedupeAndSortModels(
          rawModels,
          AI_PROVIDER_META.openai.presetModels,
        );
      } else {
        const res = await fetch(
          'https://api.anthropic.com/v1/models?limit=50',
          {
            method: 'GET',
            headers: {
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
              'anthropic-dangerous-direct-browser-access': 'true',
            },
            signal: controller.signal,
          },
        );
        if (!res.ok) {
          const detail = await extractHttpErrorDetail(res);
          return fail(
            'AI_ERROR',
            formatProviderError('claude', res.status, detail),
          );
        }
        const json = (await res.json()) as {
          data?: Array<{ id?: string }>;
        };
        const rawModels = (json.data ?? [])
          .map((m) => m.id ?? '')
          .filter((id) => id.startsWith('claude-'));

        models = dedupeAndSortModels(
          rawModels,
          AI_PROVIDER_META.claude.presetModels,
        );
      }

      const latencyMs = Math.max(1, Date.now() - startMs);
      return ok({
        connected: true,
        provider: req.provider,
        latencyMs,
        models,
        message: `${AI_PROVIDER_META[req.provider].shortLabel} 연결 성공 (${latencyMs}ms · 모델 ${models.length}개 조회됨)`,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return fail('AI_ERROR', '연결 테스트 시간이 초과되었습니다 (15초).');
      }
      const msg = err instanceof Error ? err.message : String(err);
      return fail('AI_ERROR', `네트워크 연결 실패: ${msg}`);
    } finally {
      clearTimeout(timer);
    }
  }

  cancel(requestId: string): { cancelled: boolean } {
    const controller = this.activeControllers.get(requestId);
    if (!controller) return { cancelled: false };
    this.activeControllers.delete(requestId);
    controller.abort();
    return { cancelled: true };
  }

  async startStream(
    req: AiRunRequest,
  ): Promise<
    MessageResponse<{
      started: true;
      requestId: string;
      provider: AiProvider;
      model: string;
    }>
  > {
    const settings = await this.getSettings();
    const provider = settings.provider;
    const providerCfg = settings.providers[provider];
    const apiKey = providerCfg.apiKey.trim();
    const model =
      providerCfg.model.trim() || AI_PROVIDER_META[provider].defaultModel;

    if (!apiKey) {
      return fail(
        'AI_ERROR',
        `${AI_PROVIDER_META[provider].label} API 키가 설정되지 않았습니다. 상단 '✨ AI' 설정에서 API 키를 입력해 주세요.`,
      );
    }

    const windowId =
      req.windowId ?? (await getWindowIdForTab(req.tabId)) ?? undefined;

    const controller = new AbortController();
    this.activeControllers.set(req.requestId, controller);

    void this.executeStream({
      req,
      provider,
      apiKey,
      model,
      windowId,
      controller,
    });

    return ok({
      started: true,
      requestId: req.requestId,
      provider,
      model,
    });
  }

  private emitChunk(
    tabId: number,
    windowId: number | undefined,
    requestId: string,
    delta: string,
  ): void {
    if (!delta) return;
    portHub.sendToTarget(
      { tabId, windowId },
      {
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'AI:STREAM_CHUNK',
        payload: { requestId, tabId, delta },
      },
    );
  }

  private emitDone(
    tabId: number,
    windowId: number | undefined,
    payload: {
      requestId: string;
      ok: boolean;
      fullText: string;
      provider: AiProvider;
      model: string;
      durationMs: number;
      aborted?: boolean;
      error?: string;
    },
  ): void {
    portHub.sendToTarget(
      { tabId, windowId },
      {
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'AI:STREAM_DONE',
        payload: {
          ...payload,
          tabId,
        },
      },
    );
  }

  private async executeStream(params: {
    req: AiRunRequest;
    provider: AiProvider;
    apiKey: string;
    model: string;
    windowId: number | undefined;
    controller: AbortController;
  }): Promise<void> {
    const { req, provider, apiKey, model, windowId, controller } = params;
    const startedAt = Date.now();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let fullText = '';
    let pendingDelta = '';
    let lastEmitAt = 0;

    const flushPending = (force = false) => {
      if (!pendingDelta) return;
      const now = Date.now();
      if (!force && now - lastEmitAt < 35 && !pendingDelta.includes('\n')) {
        return;
      }
      const chunk = pendingDelta;
      pendingDelta = '';
      lastEmitAt = now;
      this.emitChunk(req.tabId, windowId, req.requestId, chunk);
    };

    const appendDelta = (delta: string) => {
      if (!delta) return;
      fullText += delta;
      pendingDelta += delta;
      flushPending(false);
    };

    try {
      if (provider === 'gemini') {
        await this.streamGemini(req, apiKey, model, controller.signal, appendDelta);
      } else if (provider === 'openai') {
        await this.streamOpenAi(req, apiKey, model, controller.signal, appendDelta);
      } else {
        await this.streamClaude(req, apiKey, model, controller.signal, appendDelta);
      }

      flushPending(true);

      this.emitDone(req.tabId, windowId, {
        requestId: req.requestId,
        ok: true,
        fullText,
        provider,
        model,
        durationMs: Math.max(1, Date.now() - startedAt),
      });
    } catch (err) {
      flushPending(true);
      const aborted =
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError');
      const errorMsg = aborted
        ? 'AI 분석이 취소되었습니다.'
        : err instanceof Error
          ? err.message
          : String(err);

      this.emitDone(req.tabId, windowId, {
        requestId: req.requestId,
        ok: false,
        fullText,
        provider,
        model,
        durationMs: Math.max(1, Date.now() - startedAt),
        aborted,
        error: errorMsg,
      });
    } finally {
      clearTimeout(timeoutId);
      this.activeControllers.delete(req.requestId);
    }
  }

  private async streamGemini(
    req: AiRunRequest,
    apiKey: string,
    model: string,
    signal: AbortSignal,
    onDelta: (delta: string) => void,
  ): Promise<void> {
    const cleanModel = model.replace(/^models\//, '');
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;

    const userParts: Array<Record<string, unknown>> = [
      { text: req.userPrompt },
    ];
    if (req.image) {
      userParts.push({
        inline_data: {
          mime_type: req.image.mimeType,
          data: req.image.base64Data,
        },
      });
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: req.systemPrompt }],
        },
        contents: [
          {
            role: 'user',
            parts: userParts,
          },
        ],
        generationConfig: {
          temperature: 0.25,
        },
      }),
      signal,
    });

    if (!res.ok) {
      const detail = await extractHttpErrorDetail(res);
      throw new Error(formatProviderError('gemini', res.status, detail));
    }

    await readSseStream(res, (data) => {
      if (data === '[DONE]') return;
      try {
        const parsed = JSON.parse(data) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
          error?: { message?: string };
        };
        if (parsed.error?.message) {
          throw new Error(`Gemini 스트림 오류: ${parsed.error.message}`);
        }
        const parts = parsed.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (typeof part.text === 'string' && part.text.length > 0) {
              onDelta(part.text);
            }
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Gemini 스트림 오류')) {
          throw err;
        }
      }
    });
  }

  private async streamOpenAi(
    req: AiRunRequest,
    apiKey: string,
    model: string,
    signal: AbortSignal,
    onDelta: (delta: string) => void,
  ): Promise<void> {
    const userContent: unknown = req.image
      ? [
          { type: 'text', text: req.userPrompt },
          {
            type: 'image_url',
            image_url: {
              url: `data:${req.image.mimeType};base64,${req.image.base64Data}`,
            },
          },
        ]
      : req.userPrompt;

    const isReasoningModel = /^(o1|o3|o4|gpt-5)/i.test(model);
    const body: Record<string, unknown> = {
      model,
      stream: true,
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: userContent },
      ],
    };
    if (!isReasoningModel) {
      body.temperature = 0.25;
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const detail = await extractHttpErrorDetail(res);
      throw new Error(formatProviderError('openai', res.status, detail));
    }

    await readSseStream(res, (data) => {
      if (data === '[DONE]') return;
      try {
        const parsed = JSON.parse(data) as {
          choices?: Array<{
            delta?: { content?: string | null };
          }>;
          error?: { message?: string };
        };
        if (parsed.error?.message) {
          throw new Error(`OpenAI 스트림 오류: ${parsed.error.message}`);
        }
        const delta = parsed.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          onDelta(delta);
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('OpenAI 스트림 오류')) {
          throw err;
        }
      }
    });
  }

  private async streamClaude(
    req: AiRunRequest,
    apiKey: string,
    model: string,
    signal: AbortSignal,
    onDelta: (delta: string) => void,
  ): Promise<void> {
    const userContent: unknown = req.image
      ? [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: req.image.mimeType,
              data: req.image.base64Data,
            },
          },
          { type: 'text', text: req.userPrompt },
        ]
      : req.userPrompt;

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        stream: true,
        system: req.systemPrompt,
        messages: [{ role: 'user', content: userContent }],
      }),
      signal,
    });

    if (!res.ok) {
      const detail = await extractHttpErrorDetail(res);
      throw new Error(formatProviderError('claude', res.status, detail));
    }

    await readSseStream(res, (data) => {
      try {
        const parsed = JSON.parse(data) as {
          type?: string;
          delta?: { type?: string; text?: string };
          error?: { message?: string };
        };
        if (parsed.type === 'error') {
          throw new Error(
            `Claude 스트림 오류: ${parsed.error?.message ?? 'unknown error'}`,
          );
        }
        if (
          parsed.type === 'content_block_delta' &&
          parsed.delta?.type === 'text_delta' &&
          typeof parsed.delta.text === 'string'
        ) {
          onDelta(parsed.delta.text);
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Claude 스트림 오류')) {
          throw err;
        }
      }
    });
  }
}

export const aiManager = new AiManager();
