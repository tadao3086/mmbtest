// 作品の画面の「AIに見せる」欄。設定まで行かずに、この作品をAIごとに見せる・やめるを選べる
// ・チェックを入れたAIだけが、この作品を読める（自動では見せない）
// ・住所（つなぎ方）はそのまま。作品を足しても、AIの設定に貼り直さなくてよい
import { useState } from 'react';
import { aiStatus, isShownTo, setShownTo } from '../db/aiLink';
import { navigate } from '../lib/router';
import AiSyncBar from './AiSyncBar';
import { Card, toast, useAsync } from './ui';

export default function WorkAiCard({ workId }: { workId: string }) {
  const st = useAsync(aiStatus);
  const [busy, setBusy] = useState<{ ai: string; on: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  const s = st.data;
  // サーバーにつながらない・準備中のときは何も出さない（作品の作業のじゃまをしない）
  if (!s || !s.ready) return null;
  const ais = [...new Set(s.tokens.filter((t) => !t.revokedAt).map((t) => t.ai))];

  if (ais.length === 0)
    return (
      <Card title="AIに見せる">
        <p className="muted small">まだAIとつないでいません。最初の1回だけ、設定でAIとつなぎます。つないだあとは、この欄のチェックで作品ごとに見せられます。</p>
        <button className="btn" onClick={() => navigate('/ai')}>
          AIとつなぐ（最初の1回）
        </button>
      </Card>
    );

  const toggle = async (ai: string, on: boolean) => {
    setBusy({ ai, on });
    try {
      await setShownTo(s, workId, ai, on);
      toast(on ? `${ai}に見せるようにしました` : `${ai}に見せるのをやめました（端末の作品データは消えません）`);
      st.reload();
      setTick((n) => n + 1);
    } catch (e) {
      toast(String((e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };
  const anyShown = ais.some((ai) => isShownTo(s, workId, ai));

  return (
    <Card title="AIに見せる">
      <div className="ai-checks">
        {ais.map((ai) => {
          // 押した直後から、押した状態で見せる（送り終わるまで他のチェックは押せない）
          const on = busy?.ai === ai ? busy.on : isShownTo(s, workId, ai);
          return (
            <label key={ai} className="check ai-check">
              <input type="checkbox" checked={on} disabled={!!busy} onChange={(e) => toggle(ai, e.target.checked)} />
              <span>{`${ai}に見せる`}</span>
              {busy?.ai === ai && <span className="muted small">送っています…</span>}
            </label>
          );
        })}
      </div>
      <p className="muted small">チェックを入れたAIだけが、この作品を読んで案を受信箱に出せます。チェックを入れると、つないでいる住所で読める作品が1つ増えます（住所はそのままで、貼り直しはいりません）。</p>
      {anyShown && <AiSyncBar workId={workId} tick={tick} />}
    </Card>
  );
}
