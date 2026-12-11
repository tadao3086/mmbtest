// MANGA BLOCKING との連携：連携コードを作る・取り消す／受け渡し箱の中身を見る
import { useState } from 'react';
import { assignArrival, clearArrived, createLinkCode, groupArrived, linkStatus, removeLinkItem, revokeLinkCode, targetOf, type ArrivedGroup, type LinkItem, type LinkStatus } from '../db/blockingLink';
import { pagesLabel } from '../components/Arrivals';
import { listWorks } from '../db/repo';
import { db } from '../db/db';
import type { Episode } from '../db/types';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';

const daysLeft = (iso: string, keep: number) => Math.max(0, Math.ceil((Date.parse(iso) + keep * 86400_000 - Date.now()) / 86400_000));

export default function BlockingLinkPage() {
  const st = useAsync(linkStatus);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<LinkStatus['codes'][number] | null>(null);
  const [removing, setRemoving] = useState<LinkItem | null>(null);
  const targets = useAsync(async () => {
    const [works, episodes] = await Promise.all([listWorks(), (await db()).getAll('episodes') as Promise<Episode[]>]);
    const title = new Map(works.map((w) => [w.id, w.title]));
    return episodes
      .filter((e) => title.has(e.workId))
      .map((e) => ({ id: e.id, label: `${title.get(e.workId)} 第${e.number}話`, workId: e.workId, number: e.number }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ja') || a.number - b.number);
  });
  const [pick, setPick] = useState<Record<string, string>>({});
  const [dropping, setDropping] = useState<ArrivedGroup | null>(null);
  const s = st.data;
  const groups = s ? groupArrived(s.arrived) : [];
  const epLabel = (id?: string) => targets.data?.find((t) => t.id === id)?.label;
  const mine = (s?.codes ?? []).filter((c) => c.app !== 'cb'); // CHARACTER BASE 用のコードは設定の別の欄で扱う
  const active = mine.filter((c) => !c.revokedAt);

  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate('/settings')}>
          設定に戻る
        </button>
        <h2 className="ep-title">MANGA BLOCKINGとの連携</h2>
      </div>

      <Card>
        <ol className="link-flow">
          <li>
            <b>受信箱</b>の画像ネームの下書きで「MANGA BLOCKINGへ送る」
          </li>
          <li>
            <b>MANGA BLOCKING</b>を開くと「届いた下書き」が出る。押せばそのまま開ける
          </li>
          <li>
            仕上がったら、MANGA BLOCKINGの書き出し画面で「MANGA MASTER BASEへ送る」。<b>話の画面</b>に「届きました」と出るので、見て取り込む
          </li>
        </ol>
        <ul className="plan-list small">
          <li>はじめに1回だけ、下の「連携コード」をMANGA BLOCKINGに貼ります</li>
          <li>受け渡し箱は一時置き場です。受け取ったら消え、受け取らなくても{s?.keepDays ?? 7}日で自動で消えます</li>
          <li>ファイルを保存して読み込む今までの方法も、そのまま使えます</li>
        </ul>
      </Card>

      {st.error && <p className="error">{st.error}</p>}
      {s && !s.ready && (
        <Card title="準備中">
          <p className="small">サーバーの置き場所（Cloudflare の D1、無料）がまだつながっていません。「AIとの直接連携」と同じ置き場所を使います。</p>
          {s.error && <p className="muted small">{s.error}</p>}
        </Card>
      )}

      {s?.ready && (
        <>
          <Card title="連携コード">
            {active.length === 0 ? (
              <p className="small">まだつないでいません。コードを作って、MANGA BLOCKINGの「MANGA MASTER BASEとつなぐ」に貼ってください。</p>
            ) : (
              <p className="muted small">つないだ端末ごとにコードがあります。使わなくなった端末や、漏れたかもしれないときは「取り消す」。</p>
            )}
            <button
              className={active.length ? 'btn wide' : 'btn primary wide'}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await createLinkCode(`MANGA BLOCKING（${new Date().toLocaleDateString('ja-JP')}）`);
                  setMade(r.paste);
                  st.reload();
                } catch (e) {
                  toast(String((e as Error).message), 'error');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {active.length ? '別の端末用に、もう1つ作る' : '連携コードを作る'}
            </button>
            {mine.length > 0 && (
              <ul className="list">
                {mine.map((c) => (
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
          </Card>

          <Card title={`MANGA BLOCKINGから届いた画像ネーム（${groups.length}）`}>
            {groups.length === 0 ? (
              <p className="muted small">ありません。MANGA BLOCKINGの書き出し画面の「MANGA MASTER BASEへ送る」で届きます。</p>
            ) : (
              <ul className="list">
                {groups.map((g) => {
                  const t = targetOf(g);
                  const known = t && epLabel(t);
                  return (
                    <li key={g.key} className="arrived-item">
                      <div className="list-main">
                        <span className="list-title">{g.projectName}</span>
                        <span className="list-sub">
                          {pagesLabel(g)}・あと{daysLeft(g.createdAt, s.keepDays)}日で自動で消えます
                        </span>
                        {known ? (
                          <span className="list-sub">→ {known}</span>
                        ) : (
                          <label className="arrived-pick">
                            <span className="small">どの話に取り込みますか？</span>
                            <select className="input" value={pick[g.key] ?? ''} onChange={(e) => setPick({ ...pick, [g.key]: e.target.value })} aria-label={`${g.projectName}の取り込み先`}>
                              <option value="">話を選ぶ</option>
                              {(targets.data ?? []).map((o) => (
                                <option key={o.id} value={o.id}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                      <div className="arrived-btns">
                        <button
                          className="btn small primary"
                          disabled={!known && !pick[g.key]}
                          onClick={() => {
                            const to = known ? t! : pick[g.key];
                            if (!known) assignArrival(g.key, to);
                            navigate(`/episodes/${to}`);
                          }}
                        >
                          話の画面で取り込む
                        </button>
                        <button className="btn small" onClick={() => setDropping(g)}>
                          取り込まずに消す
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card title={`MANGA BLOCKINGがまだ受け取っていないもの（${s.waiting.length}）`}>
            {s.waiting.length === 0 ? (
              <p className="muted small">ありません。受信箱の画像ネームの下書きから送れます。</p>
            ) : (
              <ul className="list">
                {s.waiting.map((it) => (
                  <li key={it.id} className="ai-work">
                    <div className="list-main">
                      <span className="list-title">{it.title}</span>
                      <span className="list-sub">
                        送った日 {fmtDate(it.createdAt)}・あと{daysLeft(it.createdAt, s.keepDays)}日で自動で消えます
                      </span>
                    </div>
                    <button className="btn small" onClick={() => setRemoving(it)}>
                      送るのをやめる
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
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
          <p className="field-label">MANGA BLOCKINGでの貼り方</p>
          <ol className="small link-steps">
            <li>MANGA BLOCKINGを開き、ホームのいちばん下の「MANGA MASTER BASE とつなぐ」を押す</li>
            <li>コピーしたコードを貼って「つなぐ」</li>
            <li>「つながりました」と出たら完了。次からは、送った下書きがホームに出ます</li>
          </ol>
        </Modal>
      )}
      {revoking && (
        <Confirm
          title="この連携コードを取り消しますか？"
          message={<>「{revoking.name}」は、すぐに使えなくなります。その端末のMANGA BLOCKINGは、下書きを受け取れなくなります。またつなぐときは、新しく作って貼り直してください。</>}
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
      {dropping && (
        <Confirm
          title="取り込まずに消しますか？"
          message={<>「{dropping.projectName}」{pagesLabel(dropping)}を受け渡し箱から消します。MANGA BLOCKINGの作品は消えません（また送れます）。</>}
          okLabel="消す"
          onClose={() => setDropping(null)}
          onOk={async () => {
            const g = dropping;
            setDropping(null);
            await clearArrived(g);
            toast('消しました');
            st.reload();
          }}
        />
      )}
      {removing && (
        <Confirm
          title="送るのをやめますか？"
          message={<>「{removing.title}」を受け渡し箱から消します。受信箱の「資料」にある元の下書きは消えません。</>}
          okLabel="やめる"
          onClose={() => setRemoving(null)}
          onOk={async () => {
            const it = removing;
            setRemoving(null);
            try {
              await removeLinkItem(it.id);
              toast('受け渡し箱から消しました');
              st.reload();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            }
          }}
        />
      )}
    </div>
  );
}
