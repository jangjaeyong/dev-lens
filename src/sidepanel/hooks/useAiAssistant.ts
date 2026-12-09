import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sendToBackground } from '@shared/messaging';
import {
  AI_PROVIDER_META,
  DEFAULT_AI_SETTINGS,
  type AiImageAttachment,
  type AiProvider,
  type AiSettings,
  type AiTaskType,
  type AiTestConnectionResult,
} from '@shared/types/ai';
import type { TabContext } from '@shared/types/tab';
import type { BuiltAiPrompt } from '@shared/utils/aiPrompts';
import type { PushEventListener } from './useExtensionBridge';

export type AiSessionStatus =
  | 'needs-key'
  | 'streaming'
  | 'done'
  | 'error'
  | 'cancelled';

export interface AiDrawerSession {
  requestId: string;
  task: AiTaskType;
  title: string;
  systemPrompt: string;
  userPrompt: string;
  image?: AiImageAttachment;
  redactionCount: number;
  redactedFields: string[];
  provider: AiProvider;
  model: string;
  status: AiSessionStatus;
  content: string;
  durationMs?: number;
  error?: string;
}

interface UseAiAssistantOptions {
  activeTab: TabContext | null;
  connected: boolean;
  subscribe: (listener: PushEventListener) => () => void;
}

export function useAiAssistant({
  activeTab,
  connected,
  subscribe,
}: UseAiAssistantOptions) {
  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [session, setSession] = useState<AiDrawerSession | null>(null);
  const [discoveredModels, setDiscoveredModels] = useState<
    Partial<Record<AiProvider, string[]>>
  >({});

  const activeRequestIdRef = useRef<string | null>(null);
  const sessionRef = useRef<AiDrawerSession | null>(null);
  const settingsRef = useRef<AiSettings>(settings);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // Load persisted AI settings on connection
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    void sendToBackground('AI:GET_SETTINGS').then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setSettings(res.data);
      }
      setSettingsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [connected]);

  // Subscribe to real-time streaming chunks & completion events
  useEffect(() => {
    return subscribe((event) => {
      if (event.type === 'AI:STREAM_CHUNK') {
        const { requestId, delta } = event.payload;
        if (activeRequestIdRef.current !== requestId) return;
        setSession((prev) =>
          prev && prev.requestId === requestId
            ? { ...prev, content: prev.content + delta }
            : prev,
        );
        return;
      }

      if (event.type === 'AI:STREAM_DONE') {
        const payload = event.payload;
        if (activeRequestIdRef.current !== payload.requestId) return;
        activeRequestIdRef.current = null;
        setSession((prev) => {
          if (!prev || prev.requestId !== payload.requestId) return prev;
          return {
            ...prev,
            provider: payload.provider,
            model: payload.model,
            content: payload.fullText || prev.content,
            durationMs: payload.durationMs,
            status: payload.ok
              ? 'done'
              : payload.aborted
                ? 'cancelled'
                : 'error',
            error: payload.ok ? undefined : payload.error,
          };
        });
      }
    });
  }, [subscribe]);

  const activeProviderConfig = settings.providers[settings.provider];
  const isConfigured = activeProviderConfig.apiKey.trim().length > 0;
  const activeProviderLabel = AI_PROVIDER_META[settings.provider].shortLabel;

  const saveSettings = useCallback(
    async (next: AiSettings): Promise<{ ok: boolean; error?: string }> => {
      const res = await sendToBackground('AI:SAVE_SETTINGS', next);
      if (res.ok) {
        setSettings(res.data);
        return { ok: true };
      }
      return { ok: false, error: res.error.message };
    },
    [],
  );

  const testConnection = useCallback(
    async (
      provider: AiProvider,
      apiKey: string,
      model?: string,
    ): Promise<
      | { ok: true; data: AiTestConnectionResult }
      | { ok: false; error: string }
    > => {
      const res = await sendToBackground('AI:TEST_CONNECTION', {
        provider,
        apiKey,
        model,
      });
      if (res.ok) {
        if (res.data.models.length > 0) {
          setDiscoveredModels((prev) => ({
            ...prev,
            [provider]: res.data.models,
          }));
        }
        return { ok: true, data: res.data };
      }
      return { ok: false, error: res.error.message };
    },
    [],
  );

  const cancelCurrent = useCallback(async () => {
    const reqId = activeRequestIdRef.current;
    if (!reqId) return;
    await sendToBackground('AI:CANCEL', { requestId: reqId });
  }, []);

  const executeBuiltPrompt = useCallback(
    async (built: BuiltAiPrompt, image?: AiImageAttachment) => {
      // Cancel any previous in-flight AI stream cleanly
      if (activeRequestIdRef.current) {
        const prevId = activeRequestIdRef.current;
        activeRequestIdRef.current = null;
        void sendToBackground('AI:CANCEL', { requestId: prevId });
      }

      const curSettings = settingsRef.current;
      const provider = curSettings.provider;
      const providerCfg = curSettings.providers[provider];
      const model =
        providerCfg.model.trim() || AI_PROVIDER_META[provider].defaultModel;
      const requestId = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setIsDrawerOpen(true);

      // Even without an API key, open drawer cleanly with 1-click prompt copy + settings button
      if (!providerCfg.apiKey.trim()) {
        setSession({
          requestId,
          task: built.task,
          title: built.title,
          systemPrompt: built.systemPrompt,
          userPrompt: built.userPrompt,
          image,
          redactionCount: built.redaction.count,
          redactedFields: built.redaction.fields,
          provider,
          model,
          status: 'needs-key',
          content: '',
        });
        return;
      }

      activeRequestIdRef.current = requestId;
      setSession({
        requestId,
        task: built.task,
        title: built.title,
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        image,
        redactionCount: built.redaction.count,
        redactedFields: built.redaction.fields,
        provider,
        model,
        status: 'streaming',
        content: '',
      });

      const res = await sendToBackground('AI:RUN_STREAM', {
        requestId,
        tabId: activeTab?.tabId ?? -1,
        windowId: activeTab?.windowId,
        task: built.task,
        title: built.title,
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        image,
      });

      if (!res.ok) {
        if (activeRequestIdRef.current === requestId) {
          activeRequestIdRef.current = null;
        }
        setSession((prev) =>
          prev && prev.requestId === requestId
            ? { ...prev, status: 'error', error: res.error.message }
            : prev,
        );
      }
    },
    [activeTab?.tabId, activeTab?.windowId],
  );

  const retryLast = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur) return;
    void executeBuiltPrompt(
      {
        task: cur.task,
        title: cur.title,
        systemPrompt: cur.systemPrompt,
        userPrompt: cur.userPrompt,
        redaction: {
          count: cur.redactionCount,
          fields: cur.redactedFields,
        },
      },
      cur.image,
    );
  }, [executeBuiltPrompt]);

  const promptOptions = useMemo(
    () => ({
      redactSensitiveData: settings.redactSensitiveData,
      language: settings.language,
    }),
    [settings.redactSensitiveData, settings.language],
  );

  const openSettings = useCallback(() => setIsSettingsOpen(true), []);
  const closeSettings = useCallback(() => setIsSettingsOpen(false), []);
  const openDrawer = useCallback(() => setIsDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setIsDrawerOpen(false), []);

  return {
    settings,
    settingsLoaded,
    isConfigured,
    activeProviderLabel,
    promptOptions,
    discoveredModels,
    isSettingsOpen,
    openSettings,
    closeSettings,
    isDrawerOpen,
    openDrawer,
    closeDrawer,
    session,
    isStreaming: session?.status === 'streaming',
    saveSettings,
    testConnection,
    runBuiltPrompt: executeBuiltPrompt,
    retryLast,
    cancelCurrent,
  };
}
