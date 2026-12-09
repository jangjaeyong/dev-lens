export type AiProvider = 'gemini' | 'openai' | 'claude';

export type AiTaskType =
  | 'network-diagnose'
  | 'network-ts-types'
  | 'performance-audit'
  | 'recorder-enhance-e2e'
  | 'recorder-bug-report'
  | 'storage-security-audit'
  | 'capture-ui-review';

export type AiLanguage = 'ko' | 'en';

export interface AiProviderConfig {
  apiKey: string;
  model: string;
}

export interface AiSettings {
  provider: AiProvider;
  redactSensitiveData: boolean;
  language: AiLanguage;
  providers: Record<AiProvider, AiProviderConfig>;
}

export interface AiImageAttachment {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  base64Data: string;
}

export interface AiRunRequest {
  requestId: string;
  tabId: number;
  windowId?: number;
  task: AiTaskType;
  title: string;
  systemPrompt: string;
  userPrompt: string;
  image?: AiImageAttachment;
}

export interface AiTestConnectionRequest {
  provider: AiProvider;
  apiKey: string;
  model?: string;
}

export interface AiTestConnectionResult {
  connected: boolean;
  provider: AiProvider;
  latencyMs: number;
  models: string[];
  message: string;
}

export interface AiStreamChunkPayload {
  requestId: string;
  tabId: number;
  delta: string;
}

export interface AiStreamDonePayload {
  requestId: string;
  tabId: number;
  ok: boolean;
  fullText: string;
  provider: AiProvider;
  model: string;
  durationMs: number;
  aborted?: boolean;
  error?: string;
}

export interface AiProviderPresetMeta {
  id: AiProvider;
  label: string;
  shortLabel: string;
  keyPlaceholder: string;
  consoleUrl: string;
  consoleLabel: string;
  defaultModel: string;
  presetModels: string[];
}

export const AI_PROVIDER_META: Record<AiProvider, AiProviderPresetMeta> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    shortLabel: 'Gemini',
    keyPlaceholder: 'AIza...',
    consoleUrl: 'https://aistudio.google.com/apikey',
    consoleLabel: 'Google AI Studio',
    defaultModel: 'gemini-2.5-flash',
    presetModels: [
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
    ],
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    shortLabel: 'OpenAI',
    keyPlaceholder: 'sk-...',
    consoleUrl: 'https://platform.openai.com/api-keys',
    consoleLabel: 'OpenAI Platform',
    defaultModel: 'gpt-4.1-mini',
    presetModels: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-5-mini'],
  },
  claude: {
    id: 'claude',
    label: 'Anthropic Claude',
    shortLabel: 'Claude',
    keyPlaceholder: 'sk-ant-...',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    consoleLabel: 'Anthropic Console',
    defaultModel: 'claude-sonnet-4-6',
    presetModels: [
      'claude-sonnet-4-6',
      'claude-sonnet-4-5-20250929',
      'claude-haiku-4-5-20251001',
      'claude-sonnet-5-5',
    ],
  },
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'gemini',
  redactSensitiveData: true,
  language: 'ko',
  providers: {
    gemini: {
      apiKey: '',
      model: AI_PROVIDER_META.gemini.defaultModel,
    },
    openai: {
      apiKey: '',
      model: AI_PROVIDER_META.openai.defaultModel,
    },
    claude: {
      apiKey: '',
      model: AI_PROVIDER_META.claude.defaultModel,
    },
  },
};
