// 話の画面の上に出す「Claudeの作品情報」の帯。
// ・Claude に見せている作品だけに出す（見せていない・つながらないときは何も出さない）
// ・端末のデータが変わって Claude の作品情報が古くなったら、目立つ帯で知らせる
// ・どちらのときも、その場で「Claudeの作品情報を更新」を押せる
import { useState } from 'react';
import { aiFreshness, shareWork } from '../db/aiLink';
import { fmtDate, toast, useAsync } from './ui';

export default function AiSyncBar({ workId, tick = 0 }: { workId: string; tick?: number }) {
  const st = useAsync(() => aiFreshness(workId), [workId, tick]);
  const [busy, setBusy] = useState(false);
  const s = st.data;
  if (!s || s.state === 'unknown' || s.state === 'unshared') return null;

  const update = async () => {
    setBusy(true);
    try {
      await shareWork(workId);
      toast('Claudeの作品情報を更新しました');
      st.reload();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  };
  const label = busy ? '更新しています…' : 'Claudeの作品情報を更新';

  if (s.state === 'stale')
    return (
      <div className="ai-sync stale" role="status">
        <p className="ai-sync-text">Claudeの作品情報が古くなっています</p>
        <p className="ai-sync-sub">Claude に頼む前に更新してください（前回の更新：{fmtDate(s.updatedAt)}）</p>
        <button className="btn small primary" disabled={busy} onClick={update}>
          {label}
        </button>
      </div>
    );
  return (
    <div className="ai-sync fresh">
      <p className="ai-sync-sub">Claudeの作品情報は最新です（{fmtDate(s.updatedAt)} 更新）</p>
      <button className="btn small" disabled={busy} onClick={update}>
        {label}
      </button>
    </div>
  );
}
