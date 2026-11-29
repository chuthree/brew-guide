import type { MouseEvent } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';

const isTauri = () => typeof window !== 'undefined' && '__TAURI__' in window;
const androidExternalLinks = registerPlugin<{
  open(options: { url: string }): Promise<void>;
}>('BrewGuideExternalLinks');
const hasAndroidOpener = () =>
  Capacitor.getPlatform() === 'android' &&
  Capacitor.isPluginAvailable('BrewGuideExternalLinks');

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url);
      return;
    } catch (error) {
      console.error(
        'Failed to open external URL in the system browser:',
        error
      );
    }
  }

  if (hasAndroidOpener()) {
    try {
      await androidExternalLinks.open({ url });
    } catch (error) {
      console.error('无法打开系统浏览器:', error);
    }
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function handleExternalUrlClick(
  event: MouseEvent<HTMLAnchorElement>
): void {
  if (!isTauri() && !hasAndroidOpener()) return;

  event.preventDefault();
  void openExternalUrl(event.currentTarget.href);
}
