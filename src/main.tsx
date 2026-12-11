import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { CrashGuard } from './components/CrashScreen';
import { startUpdateWatcher } from './lib/update';
import { checkSession } from './lib/session';
import { ensureOfficialFromAdopted } from './db/official';
import { migrateStoredImages } from './db/imageMigrate';
import { installSelectBridge } from './lib/selectBridge';
import './styles.css';

installSelectBridge();

// 実際に見えている画面の高さを使う（iPhoneで画面下が見切れた件の対策）
const setVh = () => {
  const h = window.visualViewport?.height ?? window.innerHeight;
  // アプリを切り替えた直後などに、とても小さな高さが届くことがある。そのときは使わない
  if (h < 320) return;
  document.documentElement.style.setProperty('--vh', `${h}px`);
};
setVh();
window.visualViewport?.addEventListener('resize', setVh);
window.addEventListener('resize', setVh);

startUpdateWatcher();
// 0.5.0以前に「採用」した案から、正式版の第1版を作る（何度呼んでも同じ）
ensureOfficialFromAdopted().catch(() => {});
// 0.27.0：前の形式（Blob）で保存した案の画像を、元のデータに移し替える（iPhone で画像が「?」になる対策。何度呼んでも同じ）
migrateStoredImages().catch(() => {});
if (!import.meta.env.DEV) {
  checkSession();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && checkSession());
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashGuard>
      <App />
    </CrashGuard>
  </StrictMode>,
);
