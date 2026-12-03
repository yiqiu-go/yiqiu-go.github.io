import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';

const LATEST = 'https://api.github.com/repos/yiqiu-go/yiqiu-go.github.io/releases/latest';
const versionPattern = /^v?(\d+)\.(\d+)\.(\d+)$/;

type Release = {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string; state?: string }[];
};

function newerVersion(current: string, release: Release): string | null {
  const installed = versionPattern.exec(current);
  const latest = versionPattern.exec(release.tag_name ?? '');
  if (!installed || !latest || release.draft || release.prerelease) return null;
  const version = latest.slice(1).join('.');
  const installers = navigator.platform.startsWith('Mac')
    ? [`EchoGo_${version}_arm64.dmg`, `EchoGo_${version}_arm64.zip`]
    : [`EchoGo_${version}_x64-setup.exe`];
  if (!release.assets?.some(asset => asset.state === 'uploaded' && asset.name && installers.includes(asset.name))) return null;
  for (let i = 1; i <= 3; i++) {
    const difference = Number(latest[i]) - Number(installed[i]);
    if (difference !== 0) return difference > 0 ? version : null;
  }
  return null;
}

/** Check once per launch, or after connectivity returns if the first attempt failed. */
export function watchForAppUpdate(hint: HTMLElement, status: HTMLElement, link: HTMLButtonElement): void {
  let checking = false;
  async function check(): Promise<void> {
    if (checking || !navigator.onLine) return;
    checking = true;
    try {
      const [current, response] = await Promise.all([
        getVersion(),
        fetch(LATEST, { signal: AbortSignal.timeout(8000) }),
      ]);
      if (!response.ok) return;
      const version = newerVersion(current, await response.json());
      removeEventListener('online', check);
      if (!version) return;

      const available = `新版 v${version} 可下载`;
      status.textContent = available;
      link.onclick = () => {
        status.textContent = available;
        void invoke('open_app_releases').catch(() => { status.textContent = '打不开发布页，可到弈秋官网下载。'; });
      };
      hint.hidden = false;
    } catch {
      // The check is optional. A failed request leaves the app ready to use offline.
    } finally {
      checking = false;
    }
  }
  addEventListener('online', check);
  void check();
}
