// CHARACTER BASE との連携：CHARACTER BASE の iPhone ⇄ PC の送る・受け取るに、この MANGA MASTER BASE の受け渡し箱を貸す。
// CHARACTER BASE 用の連携コードは、CHARACTER BASE の箱だけを使える（MANGA BLOCKING の箱・作品には触れない）
import { useState } from 'react';
import { createLinkCode, linkStatus, revokeLinkCode, type LinkStatus } from '../db/blockingLink';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from './ui';

export default function CbLinkCard() {
  const st = useAsync(linkStatus);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<LinkStatus['codes'][number] | null>(null);
  const s = st.data;
  const codes = (s?.codes ?? []).filter((c) => c.app === 'cb');
  const active = codes.filter((c) => !c.revokedAt);

  return (
    <Card title="CHARACTER BASEとの連携">
      <p className="muted small">
        CHARACTER BASE の「iPhone ⇄ PC の送る・受け取る」に、この MANGA MASTER BASE の受け渡し箱を使います。連携コードを、CHARACTER BASE の「設定」→「MANGA MASTER BASE とつなぐ」に貼ってください（端末ごとに1回）。
      </p>
      {st.error && <p className="error">{st.error}</p>}
      {s && !s.ready && <p className="muted small">サーバーの置き場所（D1）がまだつながっていません。</p>}
      {s?.ready && (
        <>
          <button
            className={active.length ? 'btn wide' : 'btn primary wide'}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await createLinkCode(`CHARACTER BASE（${new Date().toLocaleDateString('ja-JP')}）`, 'cb');
                setMade(r.paste);
                st.reload();
              } catch (e) {
                toast(String((e as Error).message), 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            {active.length ? '別の端末用に、もう1つ作る' : 'CHARACTER BASE用の連携コードを作る'}
          </button>
          {codes.length > 0 && (
            <ul className="list">
              {codes.map((c) => (
                <li key={c.id} className="ai-work">
                  <div className="list-main">
                    <span className="list-title">
                      {c.name}
                      {c.revokedAt && <span className="chip chip-none">取り消し済み</span>}
                    </span>
                    <span className="list-sub">
                      作成 {fmtDate(c.createdAt)}・最後に使った日 {c.lastUsedAt ? fmtDate(c.lastUsedAt) : 'まだ'}
                    </span>
                  </div>
                  {!c.revokedAt && (
                    <button className="btn small danger" onClick={() => setRevoking(c)}>
                      取り消す
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {made && (
        <Modal title="連携コードができました" onClose={() => setMade(null)}>
          <p className="warn-text small">このコードは鍵の代わりです。今しか表示しないので、すぐにコピーしてください。人に見せたり、SNSに貼ったりしないでください。</p>
          <pre className="raw" aria-label="連携コード">
            {made}
          </pre>
          <button
            className="btn primary wide"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(made);
                toast('コピーしました');
              } catch {
                toast('コピーできませんでした。コードを長押ししてコピーしてください', 'error');
              }
            }}
          >
            📋 連携コードをコピー
          </button>
          <p className="field-label">CHARACTER BASEでの貼り方</p>
          <ol className="small link-steps">
            <li>ホーム画面の「CHARACTER BASE」を開き、「設定」の「MANGA MASTER BASE とつなぐ」を押す</li>
            <li>コピーしたコードを貼って「つなぐ」</li>
            <li>「つながりました」と出たら完了。設定の「ほかの端末へ送る・受け取る」が使えます</li>
          </ol>
        </Modal>
      )}
      {revoking && (
        <Confirm
          title="この連携コードを取り消しますか？"
          message={<>「{revoking.name}」は、すぐに使えなくなります。その端末の CHARACTER BASE は、送る・受け取るができなくなります。またつなぐときは、新しく作って貼り直してください。</>}
          okLabel="取り消す"
          danger
          onClose={() => setRevoking(null)}
          onOk={async () => {
            const c = revoking;
            setRevoking(null);
            try {
              await revokeLinkCode(c.id);
              toast('取り消しました');
              st.reload();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            }
          }}
        />
      )}
    </Card>
  );
}
