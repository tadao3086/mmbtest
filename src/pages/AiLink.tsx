// AIとの直接連携（第5段階）：見せる作品・AIごとの専用の住所・直接届いたもの
import { useState } from 'react';
import { aiStatus, createAiToken, pullAiInbox, revokeAiToken, type AiStatus } from '../db/aiLink';
import { listWorks } from '../db/repo';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';

export default function AiLinkPage() {
  const works = useAsync(listWorks);
  const st = useAsync(aiStatus);
  const [busy, setBusy] = useState<string | null>(null);
  const [making, setMaking] = useState<string | null>(null);
  const [made, setMade] = useState<{ url: string; ai: string } | null>(null);
  const [revoking, setRevoking] = useState<AiStatus['tokens'][number] | null>(null);
  const reload = () => st.reload();

  const run = async (key: string, f: () => Promise<void>, ok: string) => {
    setBusy(key);
    try {
      await f();
      toast(ok);
      reload();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };

  const s = st.data;
  const shared = new Map((s?.bundles ?? []).map((b) => [b.work_id, b]));
  const title = (id: string) => works.data?.find((w) => w.id === id)?.title ?? shared.get(id)?.title ?? '（この端末に無い作品）';

  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate('/settings')}>
          設定に戻る
        </button>
        <h2 className="ep-title">AIとの直接連携</h2>
      </div>
      <Card>
        <p className="small">AI（Claude など）が、このアプリの作品を直接読んで、案を受信箱に出せるようにします。コピーして貼る方法は今までどおり使えます。</p>
        <ul className="plan-list small">
          <li>ここでつなぐのは最初の1回だけ。どの作品を見せるかは、作品の画面の「AIに見せる」でAIごとにチェックします</li>
          <li>AIが見られるのは、チェックを入れた作品の作品情報だけ（Cloudflare の本人のアカウントに置きます）</li>
          <li>AIにできるのは「読む」と「案を受信箱に出す」だけ。採用・正式版の書き換え・削除・権限の変更はできません</li>
          <li>AIごとに専用の住所（鍵つき）を作って、AIの設定に貼ります。いつでも取り消せます</li>
        </ul>
      </Card>

      {st.error && <p className="error">{st.error}</p>}
      {s && !s.ready && (
        <Card title="準備中">
          <p className="small">サーバーの置き場所（Cloudflare の D1、無料）がまだつながっていません。つなぐ手順はチャットで案内します。つながるまで、このページの操作は使えません。</p>
          {s.error && <p className="muted small">{s.error}</p>}
        </Card>
      )}

      {s?.ready && (
        <>
          {s.inbox > 0 && (
            <button
              className="notice"
              disabled={!!busy}
              onClick={() =>
                run(
                  'pull',
                  async () => {
                    const r = await pullAiInbox();
                    if (r.failed) toast(`${r.failed}件は取り込めませんでした`, 'error');
                  },
                  'AIから直接届いたものを受信箱に入れました',
                )
              }
            >
              ⇩ AIから直接届いたものが {s.inbox}件 あります。受信箱に取り込む ›
            </button>
          )}

          <Card title="AIにつなぐ">
            <p className="muted small">つなぎたいAIを押すと、そのAIだけが使える専用の住所（鍵つき）を作ります。その住所をAIの設定に1回貼れば、あとは作品の画面のチェックだけで、見せる作品を足したり外したりできます。</p>
            <div className="stack-btns">
              <button className="btn primary wide" onClick={() => setMaking('Claude')}>
                Claude につなぐ
              </button>
              <button className="btn wide" onClick={() => setMaking('ChatGPT')}>
                ChatGPT につなぐ
              </button>
            </div>
            {s.tokens.length > 0 && <p className="field-label">つないだAI</p>}
            <ul className="list">
              {s.tokens.map((t) => (
                <li key={t.id} className="ai-work">
                  <div className="list-main">
                    <span className="list-title">
                      {t.name}（{t.ai}）{t.revokedAt && <span className="chip chip-none">取り消し済み</span>}
                    </span>
                    <span className="list-sub">見せる作品：{t.workIds.length ? t.workIds.map(title).join('、') : 'まだなし（作品の画面でチェック）'}</span>
                    <span className="list-sub">
                      作成 {fmtDate(t.createdAt)}・最後に使った日 {t.lastUsedAt ? fmtDate(t.lastUsedAt) : 'まだ'}・{t.uses}回
                    </span>
                  </div>
                  {!t.revokedAt && (
                    <button className="btn small danger" onClick={() => setRevoking(t)}>
                      取り消す
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}

      {making && s && (
        <MakeToken
          ai={making}
          onClose={() => setMaking(null)}
          onMade={(m) => (setMaking(null), setMade(m), reload())}
        />
      )}
      {made && (
        <Modal title={`${made.ai} 専用の住所ができました`} onClose={() => setMade(null)}>
          <p className="warn-text small">この住所は鍵の代わりです。今しか表示しないので、すぐにコピーしてください。人に見せたり、SNSに貼ったりしないでください。漏れたら「取り消す」を押せば使えなくなります。</p>
          <pre className="raw" aria-label="接続先の住所">
            {made.url}
          </pre>
          <button
            className="btn primary wide"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(made.url);
                toast('コピーしました');
              } catch {
                toast('コピーできませんでした。住所を長押ししてコピーしてください', 'error');
              }
            }}
          >
            📋 住所をコピー
          </button>
          <p className="field-label">{made.ai === 'ChatGPT' ? 'ChatGPT での入れ方' : 'Claude での入れ方'}</p>
          {made.ai === 'ChatGPT' ? (
            <p className="small">ChatGPT（Web）の設定で開発者モードを入れ、アプリの作成から、この住所を「MCP サーバーの URL」に貼ります。認証は「なし」を選びます。</p>
          ) : (
            <p className="small">Claude の設定 →「コネクタ」→「カスタムコネクタを追加」で、名前（例：MANGA MASTER BASE）と、この住所を貼ります。</p>
          )}
          <p className="field-label">貼ったあと</p>
          <p className="small">見せたい作品の画面を開き、「AIに見せる」欄の「{made.ai}に見せる」にチェックを入れてください。作品を増やしたときも、その作品の画面でチェックするだけです。</p>
        </Modal>
      )}
      {revoking && (
        <Confirm
          title="このAIとの接続を取り消しますか？"
          message={<>「{revoking.name}」の専用の住所は、すぐに使えなくなります（AIはもう読めず、案も出せません）。元には戻せません。またつなぐときは、新しく作ってください。</>}
          okLabel="取り消す"
          danger
          onClose={() => setRevoking(null)}
          onOk={async () => {
            const t = revoking;
            setRevoking(null);
            await run('revoke', () => revokeAiToken(t.id), '取り消しました');
          }}
        />
      )}
    </div>
  );
}

function MakeToken({ ai, onClose, onMade }: { ai: string; onClose: () => void; onMade: (m: { url: string; ai: string }) => void }) {
  const [busy, setBusy] = useState(false);
  const name = `${ai}用（${new Date().toLocaleDateString('ja-JP')}）`;
  return (
    <Modal title={`${ai} につなぐ`} onClose={onClose}>
      <p className="small">{ai} だけが使える専用の住所を作ります。この時点では、{ai} はどの作品も読めません。つないだあと、見せたい作品の画面でチェックを入れます。</p>
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await createAiToken(name, ai, []);
              onMade({ url: r.url, ai });
            } catch (e) {
              toast(String((e as Error).message), 'error');
              setBusy(false);
            }
          }}
        >
          専用の住所を作る
        </button>
      </div>
    </Modal>
  );
}
