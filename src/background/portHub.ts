import {
  parseDevLensPortName,
  type BackgroundPushEvent,
  type ParsedDevLensPort,
} from '@shared/messaging';

type DisconnectCleanup = () => void | Promise<void>;
type WindowDisconnectCleanup = (windowId: number) => void | Promise<void>;
type TabDisconnectCleanup = (tabId: number) => void | Promise<void>;

/**
 * Grace period before running disconnect cleanup so transient MV3 Service Worker
 * port reconnects or Side Panel <-> Detached Window handoffs never drop active sessions.
 */
const DISCONNECT_GRACE_MS = 1200;

/**
 * Manages long-lived chrome.runtime.Port connections from both:
 * 1. Docked Chrome Side Panel instances (scoped per Chrome browser windowId)
 * 2. Detached DevLens popup windows (pinned strictly per tabId)
 */
class SidePanelPortHub {
  private readonly portBindings = new Map<
    chrome.runtime.Port,
    ParsedDevLensPort
  >();
  private readonly disconnectCleanups = new Set<DisconnectCleanup>();
  private readonly windowDisconnectCleanups = new Set<WindowDisconnectCleanup>();
  private readonly tabDisconnectCleanups = new Set<TabDisconnectCleanup>();
  private readonly pendingWindowCleanupTimers = new Map<
    number,
    ReturnType<typeof setTimeout>
  >();
  private readonly pendingTabCleanupTimers = new Map<
    number,
    ReturnType<typeof setTimeout>
  >();
  private pendingAllCleanupTimer: ReturnType<typeof setTimeout> | null = null;

  register(
    port: chrome.runtime.Port,
    onConnected?: (
      port: chrome.runtime.Port,
      binding: ParsedDevLensPort,
    ) => void | Promise<void>,
  ): boolean {
    const binding = parseDevLensPortName(port.name);
    if (!binding) {
      return false;
    }

    this.portBindings.set(port, binding);

    // Cancel any pending disconnect cleanup if this scope reconnected quickly
    if (binding.kind === 'sidepanel' && binding.windowId !== null) {
      const pendingWinTimer = this.pendingWindowCleanupTimers.get(
        binding.windowId,
      );
      if (pendingWinTimer !== undefined) {
        clearTimeout(pendingWinTimer);
        this.pendingWindowCleanupTimers.delete(binding.windowId);
      }
    } else if (binding.kind === 'detached') {
      const pendingTabTimer = this.pendingTabCleanupTimers.get(binding.tabId);
      if (pendingTabTimer !== undefined) {
        clearTimeout(pendingTabTimer);
        this.pendingTabCleanupTimers.delete(binding.tabId);
      }
    }

    if (this.pendingAllCleanupTimer !== null) {
      clearTimeout(this.pendingAllCleanupTimer);
      this.pendingAllCleanupTimer = null;
    }

    // Consume lightweight keepalive pings cleanly
    port.onMessage.addListener(() => {
      // Heartbeat keeps the MV3 port active while DevLens remains open
    });

    port.onDisconnect.addListener(() => {
      const closed = this.portBindings.get(port);
      this.portBindings.delete(port);

      if (
        closed?.kind === 'sidepanel' &&
        closed.windowId !== null &&
        !this.hasConnectionsForWindow(closed.windowId)
      ) {
        const closedWindowId = closed.windowId;
        const existingTimer =
          this.pendingWindowCleanupTimers.get(closedWindowId);
        if (existingTimer !== undefined) {
          clearTimeout(existingTimer);
        }
        const timer = setTimeout(() => {
          this.pendingWindowCleanupTimers.delete(closedWindowId);
          if (this.hasConnectionsForWindow(closedWindowId)) return;
          for (const cleanup of this.windowDisconnectCleanups) {
            void Promise.resolve(cleanup(closedWindowId)).catch(() => {
              // Ignore cleanup errors on shutdown
            });
          }
        }, DISCONNECT_GRACE_MS);
        this.pendingWindowCleanupTimers.set(closedWindowId, timer);
      }

      if (
        closed?.kind === 'detached' &&
        !this.hasConnectionsForTab(closed.tabId)
      ) {
        const closedTabId = closed.tabId;
        const existingTimer = this.pendingTabCleanupTimers.get(closedTabId);
        if (existingTimer !== undefined) {
          clearTimeout(existingTimer);
        }
        const timer = setTimeout(() => {
          this.pendingTabCleanupTimers.delete(closedTabId);
          if (this.hasConnectionsForTab(closedTabId)) return;
          for (const cleanup of this.tabDisconnectCleanups) {
            void Promise.resolve(cleanup(closedTabId)).catch(() => {
              // Ignore cleanup errors on shutdown
            });
          }
        }, DISCONNECT_GRACE_MS);
        this.pendingTabCleanupTimers.set(closedTabId, timer);
      }

      if (this.portBindings.size === 0) {
        if (this.pendingAllCleanupTimer !== null) {
          clearTimeout(this.pendingAllCleanupTimer);
        }
        this.pendingAllCleanupTimer = setTimeout(() => {
          this.pendingAllCleanupTimer = null;
          if (this.portBindings.size > 0) return;
          for (const cleanup of this.disconnectCleanups) {
            void Promise.resolve(cleanup()).catch(() => {
              // Ignore cleanup errors on shutdown
            });
          }
        }, DISCONNECT_GRACE_MS);
      }
    });

    if (onConnected) {
      void Promise.resolve(onConnected(port, binding));
    }

    return true;
  }

  onWindowDisconnected(cleanup: WindowDisconnectCleanup): () => void {
    this.windowDisconnectCleanups.add(cleanup);
    return () => {
      this.windowDisconnectCleanups.delete(cleanup);
    };
  }

  onTabDisconnected(cleanup: TabDisconnectCleanup): () => void {
    this.tabDisconnectCleanups.add(cleanup);
    return () => {
      this.tabDisconnectCleanups.delete(cleanup);
    };
  }

  onAllDisconnected(cleanup: DisconnectCleanup): () => void {
    this.disconnectCleanups.add(cleanup);
    return () => {
      this.disconnectCleanups.delete(cleanup);
    };
  }

  hasConnections(): boolean {
    return this.portBindings.size > 0;
  }

  hasConnectionsForWindow(windowId: number): boolean {
    for (const binding of this.portBindings.values()) {
      if (
        binding.kind === 'sidepanel' &&
        (binding.windowId === windowId || binding.windowId === null)
      ) {
        return true;
      }
    }
    return false;
  }

  hasConnectionsForTab(tabId: number): boolean {
    for (const binding of this.portBindings.values()) {
      if (binding.kind === 'detached' && binding.tabId === tabId) {
        return true;
      }
    }
    return false;
  }

  isTabObserved(tabId: number, windowId?: number): boolean {
    if (this.hasConnectionsForTab(tabId)) return true;
    if (windowId !== undefined && this.hasConnectionsForWindow(windowId)) {
      return true;
    }
    return false;
  }

  sendToPort(port: chrome.runtime.Port, event: BackgroundPushEvent): void {
    try {
      port.postMessage(event);
    } catch {
      this.portBindings.delete(port);
    }
  }

  /**
   * Sends a push event strictly to docked Side Panel port(s) attached to the specified Chrome windowId.
   */
  sendToWindow(windowId: number, event: BackgroundPushEvent): void {
    for (const [port, binding] of this.portBindings.entries()) {
      if (
        binding.kind === 'sidepanel' &&
        (binding.windowId === windowId || binding.windowId === null)
      ) {
        this.sendToPort(port, event);
      }
    }
  }

  /**
   * Sends a push event strictly to detached DevLens popup port(s) pinned to the specified tabId.
   */
  sendToDetachedTab(tabId: number, event: BackgroundPushEvent): void {
    for (const [port, binding] of this.portBindings.entries()) {
      if (binding.kind === 'detached' && binding.tabId === tabId) {
        this.sendToPort(port, event);
      }
    }
  }

  /**
   * Sends a push event to both the docked Side Panel for `windowId` AND any detached popup pinned to `tabId`.
   */
  sendToTarget(
    target: { tabId?: number; windowId?: number },
    event: BackgroundPushEvent,
  ): void {
    for (const [port, binding] of this.portBindings.entries()) {
      const matchWindow =
        target.windowId !== undefined &&
        binding.kind === 'sidepanel' &&
        (binding.windowId === target.windowId || binding.windowId === null);
      const matchDetached =
        target.tabId !== undefined &&
        binding.kind === 'detached' &&
        binding.tabId === target.tabId;

      if (matchWindow || matchDetached) {
        this.sendToPort(port, event);
      }
    }
  }

  broadcast(event: BackgroundPushEvent): void {
    for (const port of this.portBindings.keys()) {
      this.sendToPort(port, event);
    }
  }
}

export const portHub = new SidePanelPortHub();
