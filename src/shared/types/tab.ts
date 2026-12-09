export type FeatureTab =
  | 'network'
  | 'storage'
  | 'performance'
  | 'screenshot'
  | 'recorder';

export interface TabContext {
  tabId: number;
  windowId: number;
  url: string;
  title: string;
  favIconUrl?: string;
  status?: string;
  discarded?: boolean;
  isInspectable: boolean;
}
