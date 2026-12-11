// ログインの確認とログアウト（ログインの判定そのものはサーバー＝src/worker.ts が行う）

/** オンラインのとき、ログインが切れていたらログイン画面へ。オフラインなら端末内のデータでそのまま使える */
export async function checkSession(): Promise<void> {
  if (!navigator.onLine) return;
  try {
    const r = await fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' });
    if (r.status === 401) location.replace(`/login?next=${encodeURIComponent(location.pathname)}`);
  } catch {
    /* 通信できないときはそのまま使う */
  }
}

/** ログアウト：この端末の画面の控え（キャッシュ）も消して、ログイン画面へ。作品データは消さない */
export async function logout(): Promise<void> {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = (await caches?.keys?.()) ?? [];
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    /* noop */
  }
  const f = document.createElement('form');
  f.method = 'post';
  f.action = '/api/logout';
  document.body.appendChild(f);
  f.submit();
}
