// Safari のまま使っている iPhone・iPad の人にだけ、「ホーム画面に追加して使う」を案内する（作品は端末の中にしかないため）
import { useState } from 'react';
import { Modal } from './ui';

const KEY = 'mmb-safari-notice-until';
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
function hidden() {
  try {
    return Number(localStorage.getItem(KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
}

export function SafariNotice({ force = false }: { force?: boolean }) {
  const [open, setOpen] = useState(false);
  const [gone, setGone] = useState(false);
  if (!force && (gone || !isIos() || isStandalone() || hidden())) return null;
  return (
    <>
      <div className="notice safari-notice">
        <button className="safari-main" onClick={() => setOpen(true)}>
          📱 Safariのままだと、しばらく開かないうちに作品が消えることがあります。ホーム画面に追加して使いましょう ›
        </button>
        <button
          className="safari-later"
          onClick={() => {
            try {
              localStorage.setItem(KEY, String(Date.now() + 7 * 86400_000));
            } catch {
              /* 無視 */
            }
            setGone(true);
          }}
        >
          7日後にまた知らせる
        </button>
      </div>
      {open && (
        <Modal title="ホーム画面に追加して使う" onClose={() => setOpen(false)}>
          <p className="small">このアプリの作品は、この端末の中にだけ保存しています。Safariのまま使うと、iPhoneが自動で整理したときや、Safariの「履歴とWebサイトデータを消去」をしたときに、作品が消えることがあります。</p>
          <p className="field-label">追加のしかた</p>
          <ol className="small link-steps">
            <li>画面の下（iPadは上）の共有ボタン（四角から矢印が出たマーク）を押す</li>
            <li>「ホーム画面に追加」を押す</li>
            <li>ホーム画面にできた「M.M.BASE」から開く</li>
          </ol>
          <p className="field-label">もうSafariで作品を作っているとき</p>
          <p className="small">Safariとホーム画面のアプリは、保存場所が別です。先にSafariで「設定 → バックアップを作る」で保存し、ホーム画面のアプリの「設定 → ZIPから復元」で読み込むと移せます。</p>
          <button className="btn primary wide" onClick={() => setOpen(false)}>
            わかった
          </button>
        </Modal>
      )}
    </>
  );
}
