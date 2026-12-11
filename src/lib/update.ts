// 新しい版の自動読み込み（iPhoneが古い画面のままになるのを防ぐ。CHARACTER BASEと同じ方式）
import { registerSW } from 'virtual:pwa-register';

declare const __BUILD_ID__: string;

let updateSW: ((reload?: boolean) => Promise<void>) | null = null;

export async function checkServerVersion(): Promise<{ version: string; build: string } | null> {
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null; // オフライン
  }
}

export function startUpdateWatcher() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      updateSW?.(true);
    },
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
      setInterval(check, 30 * 60 * 1000);
    },
  });
  const compare = async () => {
    const r = await checkServerVersion();
    if (r && r.build !== __BUILD_ID__) {
      const key = 'mmb-reloaded-for';
      if (sessionStorage.getItem(key) === r.build) return; // 無限再読み込み防止
      sessionStorage.setItem(key, r.build);
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((x) => x.update()));
      } catch {
        /* noop */
      }
      location.reload();
    }
  };
  compare();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && compare());
}
