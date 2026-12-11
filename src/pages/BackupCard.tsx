import { useRef, useState } from 'react';
import { BackupError, applyRestore, createBackup, inspectBackup, lastBackupAt, markBackupSaved, recoveryInfo, restoreRecovery, type BackupManifest, type RestorePlan } from '../db/backup';
import { STORE_LABEL, type StoreName } from '../db/types';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';

/** iPhoneでは共有シート（「ファイルに保存」）、Macではダウンロード */
async function saveFile(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: 'application/zip' });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  if (nav.canShare?.({ files: [file] }) && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const SHOW: StoreName[] = ['works', 'episodes', 'candidates', 'charSnapshots', 'trash'];

export default function BackupCard() {
  const info = useAsync(async () => ({ last: await lastBackupAt(), recovery: await recoveryInfo() }));
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [err, setErr] = useState('');
  const [askUndo, setAskUndo] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // ①ZIPを作る → ②「ファイルに保存」を押す、の2段階（iPhoneの共有シートは、押した直後でないと開けないため）
  const [made, setMade] = useState<{ blob: Blob; filename: string; manifest: BackupManifest } | null>(null);
  const backup = async () => {
    setBusy(true);
    try {
      setMade(await createBackup());
    } catch (e) {
      toast(`バックアップを作れませんでした：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!made) return;
    try {
      await saveFile(made.blob, made.filename);
      await markBackupSaved(made.manifest.exportedAt);
      setMade(null);
      toast('バックアップを保存しました');
      info.reload();
    } catch (e) {
      if ((e as Error).name === 'AbortError') toast('保存をやめました。保存するときは、もう一度「ファイルに保存」を押してください。', 'error');
      else toast(`保存できませんでした：${(e as Error).message}`, 'error');
    }
  };

  return (
    <Card title="バックアップ（ZIP）">
      <p className="muted small">
        作品・話・案（画像も含む）・CHARACTER BASE の写し・一時保管を、ZIP 1つにまとめて保存します。iPhoneでは「ファイルに保存」を選んでください。機種変更やデータが消えたときは、このZIPから戻せます。
      </p>
      <p className="warn-text small">⚠ 作品はこの端末の中にだけあります。<b>ホーム画面のアイコンを削除すると、作品もいっしょに消えます</b>（アイコンを新しくするために入れ替えるときも同じです）。Safariの「履歴とWebサイトデータを消去」でも消えることがあります。アイコンを入れ替える前と、大事な作品は、こまめにバックアップしてください。</p>
      <dl className="kv">
        <dt>前回のバックアップ</dt>
        <dd>{info.data?.last ? fmtDate(info.data.last) : 'まだありません'}</dd>
      </dl>
      <div className="row-btns left">
        <button className="btn primary" disabled={busy} onClick={backup}>
          {busy ? '作成中…' : 'バックアップを作る'}
        </button>
        <button className="btn" disabled={busy} onClick={() => input.current?.click()}>
          ZIPから復元
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        className="visually-hidden"
        aria-label="復元するバックアップZIP"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setErr('');
          setBusy(true);
          try {
            setPlan(await inspectBackup(f));
          } catch (ex) {
            setErr(ex instanceof BackupError ? ex.message : '読み込めませんでした。');
          } finally {
            setBusy(false);
          }
        }}
      />
      {err && <p className="error small">{err}</p>}
      {info.data?.recovery && (
        <p className="muted small">
          {fmtDate(info.data.recovery.at)} に「全部入れ替え」をしました。{' '}
          <button className="link-btn" onClick={() => setAskUndo(true)}>
            入れ替える前に戻す
          </button>
        </p>
      )}

      {made && (
        <Modal title="バックアップができました" onClose={() => setMade(null)}>
          <p>
            {made.filename}
            <br />
            <span className="muted small">
              {(made.blob.size / 1024 / 1024).toFixed(1)}MB・画像 {made.manifest.files}枚
            </span>
          </p>
          <p className="muted small">iPhoneでは次の画面で「"ファイル"に保存」を選んでください。</p>
          <button className="btn primary wide" onClick={save}>
            ファイルに保存
          </button>
        </Modal>
      )}
      {plan && (
        <Modal title="このバックアップから復元しますか？" onClose={() => setPlan(null)}>
          <dl className="kv">
            <dt>作った日時</dt>
            <dd>{fmtDate(plan.manifest.exportedAt)}</dd>
            <dt>アプリの版</dt>
            <dd>{plan.manifest.appVersion}</dd>
            {SHOW.map((s) => (
              <FragmentRow key={s} label={STORE_LABEL[s]} n={plan.stores[s].length} />
            ))}
          </dl>
          <div className="restore-choices">
            <button
              className="btn primary wide"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await applyRestore(plan, 'replace');
                  setPlan(null);
                  toast('全部入れ替えました');
                  location.reload();
                } catch (e) {
                  toast((e as Error).message, 'error');
                } finally {
                  setBusy(false);
                }
              }}
            >
              全部入れ替える
            </button>
            <p className="muted small">いまのデータを消して、バックアップの内容にします。入れ替える前の状態は自動で控えを残すので、あとで戻せます。</p>
            <button
              className="btn wide"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await applyRestore(plan, 'merge');
                  setPlan(null);
                  toast(`追加 ${r.added}・更新 ${r.updated}・そのまま ${r.skipped}`);
                  setTimeout(() => location.reload(), 1200);
                } catch (e) {
                  toast((e as Error).message, 'error');
                } finally {
                  setBusy(false);
                }
              }}
            >
              足りない分だけ追加する
            </button>
            <p className="muted small">いまのデータは残し、無いものだけ足します。同じものは更新日時が新しい方を残します。</p>
          </div>
        </Modal>
      )}
      {askUndo && (
        <Confirm
          title="入れ替える前に戻しますか？"
          message={<>「全部入れ替え」をする直前の状態に戻します。いまの状態は、また控えとして残ります。</>}
          okLabel="戻す"
          onClose={() => setAskUndo(false)}
          onOk={async () => {
            try {
              await restoreRecovery();
              toast('入れ替える前に戻しました');
              location.reload();
            } catch (e) {
              toast((e as Error).message, 'error');
              setAskUndo(false);
            }
          }}
        />
      )}
    </Card>
  );
}

function FragmentRow({ label, n }: { label: string; n: number }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{n}件</dd>
    </>
  );
}
