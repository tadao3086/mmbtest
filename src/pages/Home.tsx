import { FlowBar } from '../components/FlowBar';
import { addSampleWorks } from '../lib/sampleWorks';
import { loadDashboard } from '../db/repo';
import { WORK_STATUS_LABEL, type WorkStatus } from '../db/types';
import { navigate } from '../lib/router';
import { Card, fmtDate, toast, useAsync } from '../components/ui';
import { usePersist } from './Settings';
import { listEpisodes, listWorkProposals } from '../db/manga';
import { listWorks } from '../db/repo';
import { StepBars, nextLine, progressOf, stepPath } from '../components/NextStep';
import { SafariNotice } from '../components/SafariNotice';
import { useArrivals } from '../components/Arrivals';
import { targetOf } from '../db/blockingLink';
import { DeviceArrivedNotice } from './DeviceTransfer';

export default function Home() {
  const { data, error, reload } = useAsync(loadDashboard);
  const persisted = usePersist();
  const arrivals = useArrivals();
  if (error)
    return (
      <div className="empty">
        <p className="error">ホームを読み込めませんでした（作品は消えていません）。</p>
        <p className="muted small">{error}</p>
        <div className="row-btns">
          <button className="btn" onClick={reload}>
            もう一度読み込む
          </button>
          <button className="btn primary" onClick={() => location.reload()}>
            アプリを開き直す
          </button>
        </div>
      </div>
    );
  if (!data) return <p className="muted">読み込み中…</p>;

  const rank: Record<WorkStatus, number> = { active: 0, idea: 1, paused: 2, done: 3 };
  const activeWorks = [...data.works].sort((a, b) => rank[a.status] - rank[b.status]);

  return (
    <div className="stack">
      <SafariNotice />
      <FlowBar here={[2, 5]} />
      {needBackup(data.lastBackupAt, data.works.length) && (
        <button className="notice" onClick={() => navigate('/settings')}>
          💾 {data.lastBackupAt ? '前回のバックアップから7日以上たっています。' : 'まだバックアップがありません。'}設定からZIPに保存しておきましょう ›
        </button>
      )}
      {arrivals.groups.length > 0 && (
        <button
          className="notice arrived-notice"
          onClick={() => {
            const g = arrivals.groups;
            const t = g.length === 1 ? targetOf(g[0]) : undefined;
            navigate(t ? `/episodes/${t}` : '/blocking');
          }}
        >
          ⇩ MANGA BLOCKINGから画像ネームが届いています（{arrivals.groups.length === 1 ? `「${arrivals.groups[0].projectName}」${arrivals.groups[0].pages.length}ページ` : `${arrivals.groups.length}件`}）。取り込む ›
        </button>
      )}
      <DeviceArrivedNotice />
      {data.inboxPending > 0 && (
        <button className="notice" onClick={() => navigate('/inbox')}>
          ⇩ 受信箱に確認待ちが {data.inboxPending}件 あります ›
        </button>
      )}
      <HomeNextSteps />

      <Card title="次の制作">
        {data.nextActions.length === 0 ? (
          <p className="muted">
            まだありません。作品を開いて「次の作業」を書くか、決定事項に「次の作業」を登録すると、ここに並びます。
          </p>
        ) : (
          <ul className="list">
            {data.nextActions.map((a) => (
              <li key={a.key}>
                <button className="list-btn" onClick={() => navigate(a.href)}>
                  <span className="list-main">
                    <span className="list-title">{a.text}</span>
                    <span className="list-sub">{a.title}</span>
                  </span>
                  <span className="chev" aria-hidden>›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="作品の進捗" right={<button className="link-btn" onClick={() => navigate('/works')}>すべて見る</button>}>
        <StatusBar byStatus={data.byStatus} total={data.works.length} />
        {data.works.length === 0 ? (
          <div className="empty-inline">
            <p className="muted">作品がまだありません。初めての方は、サンプル作品で流れを試せます。</p>
            <button className="btn primary" onClick={() => navigate('/works')}>
              作品を登録する
            </button>
            <button
              className="btn"
              onClick={async () => {
                try {
                  await addSampleWorks();
                  toast('サンプル作品を2つ入れました（設定からまとめて消せます）');
                  reload();
                } catch (e) {
                  toast('入れられませんでした：' + (e as Error).message, 'error');
                }
              }}
            >
              サンプル作品で試す
            </button>
          </div>
        ) : (
          <ul className="work-tracks">
            {activeWorks.slice(0, 6).map((w) => {
              const sm = data.summaries.find((x) => x.work.id === w.id)!;
              return (
                <li key={w.id}>
                  <button className="track-btn" onClick={() => navigate(`/works/${w.id}`)}>
                    <span className="track-head">
                      <span className="list-title">{w.title}</span>
                      <span className={`badge st-${w.status}`}>{WORK_STATUS_LABEL[w.status]}</span>
                    </span>
                    {sm.episodes === 0 ? (
                      <span className="muted small">話はまだありません</span>
                    ) : (
                      <span className="nums">
                        <span className="num-box">
                          <b>{sm.episodes}</b>話
                        </span>
                        <span className={sm.considering ? 'num-box warn' : 'num-box'}>
                          検討中 <b>{sm.considering}</b>案
                        </span>
                        <span className={sm.undecidedSlots ? 'num-box' : 'num-box ok'}>
                          採用待ち <b>{sm.undecidedSlots}</b>
                        </span>
                      </span>
                    )}
                    {sm.episodes > 0 && sm.undecidedSlots > 0 && <span className="muted small">採用待ちの内訳：{waitingText(sm.waiting)}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {data.works.length > activeWorks.slice(0, 6).length && (
          <p className="muted small">ほか {data.works.length - activeWorks.slice(0, 6).length} 作品は「すべて見る」から。</p>
        )}
        <p className="muted small">「採用待ち」は、ストーリー（話ごとに1つ）とテキストネーム・画像ネーム（ページごとに1つずつ）のうち、まだ採用を決めていない数です。「検討中」は、まだ採用・不採用を決めていない案の数です。</p>
      </Card>

      <div className="grid2">
        <Card title="検討中の案">
          <p className="big-num">{data.considering}</p>
          <span className="muted small">全作品の合計</span>
        </Card>
        <Card title="未解決事項">
          <p className="big-num">{data.openIssues}</p>
          {data.openByWork.length === 0 ? (
            <span className="muted small">未決はありません</span>
          ) : (
            data.openByWork.map((o) => (
              <button key={o.workId} className="link-btn block" onClick={() => navigate(`/works/${o.workId}/decisions`)}>
                {o.title} {o.count}件 ›
              </button>
            ))
          )}
        </Card>
      </div>

      <Card title="保存の状態">
        <dl className="kv">
          <dt>この端末への保存</dt>
          <dd>
            自動保存 ON
            {persisted === true && <span className="ok-text">（消されにくい設定 済）</span>}
            {persisted === false && <span className="warn-text">（ホーム画面に追加して使ってください）</span>}
          </dd>
          <dt>キャラ参照</dt>
          <dd>
            {data.charSnapshotAt ? (
              <button className="link-btn" onClick={() => navigate('/characters')}>
                {fmtDate(data.charSnapshotAt)} 時点の写し
              </button>
            ) : (
              <button className="link-btn" onClick={() => navigate('/settings')}>
                未読み込み（設定から）
              </button>
            )}
          </dd>
          <dt>クラウド同期</dt>
          <dd>
            <span className="muted">使っていません（この端末だけに保存。必要になったら検討）</span>
          </dd>
          <dt>バックアップ</dt>
          <dd>
            <button className="link-btn" onClick={() => navigate('/settings')}>
              {data.lastBackupAt ? fmtDate(data.lastBackupAt) : 'まだありません'}
            </button>
          </dd>
          <dt>一時保管</dt>
          <dd>{data.trashCount}件</dd>
        </dl>
      </Card>
    </div>
  );
}

const ORDER: WorkStatus[] = ['idea', 'active', 'paused', 'done'];

/** 全作品の状態を色分けした1本のバー＋凡例 */
function StatusBar({ byStatus, total }: { byStatus: Record<WorkStatus, number>; total: number }) {
  return (
    <div className="status-bar-wrap">
      <div className="status-bar" role="img" aria-label={ORDER.map((s) => `${WORK_STATUS_LABEL[s]}${byStatus[s]}`).join('、')}>
        {total === 0 ? (
          <span className="seg-empty" />
        ) : (
          ORDER.filter((s) => byStatus[s] > 0).map((s) => <span key={s} className={`seg-fill sf-${s}`} style={{ flexGrow: byStatus[s] }} />)
        )}
      </div>
      <ul className="legend">
        {ORDER.map((s) => (
          <li key={s}>
            <span className={`dot sf-${s}`} aria-hidden />
            {WORK_STATUS_LABEL[s]}
            <b>{byStatus[s]}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}


function needBackup(last: string | null, works: number): boolean {
  if (works === 0) return false;
  if (!last) return true;
  return Date.now() - new Date(last).getTime() > 7 * 24 * 3600 * 1000;
}

/** ホームの「次の一歩」：作品ごとに、まだ終わっていない最初の話の次にやること（完成・休止中の作品は出さない） */
function HomeNextSteps() {
  const { data } = useAsync(async () => {
    const works = (await listWorks()).filter((w) => w.status === 'active' || w.status === 'idea');
    const rows = await Promise.all(
      works.map(async (w) => {
        const [eps, props] = await Promise.all([listEpisodes(w.id), listWorkProposals(w.id)]);
        const sorted = [...eps].sort((a, b) => a.number - b.number);
        const hit = sorted.map((ep) => ({ ep, p: progressOf(ep, props) })).find((x) => x.p.next) ?? null;
        return { w, hasEps: eps.length > 0, hit, at: w.updatedAt ?? '' };
      }),
    );
    return rows.filter((r) => !r.hasEps || r.hit).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
  });
  if (!data || data.length === 0) return null;
  return (
    <Card title="次の一歩">
      <ul className="list">
        {data.map(({ w, hit }) => (
          <li key={w.id}>
            <button className="list-btn next-home" onClick={() => navigate(hit && hit.p.next ? stepPath(hit.ep, hit.p.next) : `/works/${w.id}`)}>
              <span className="list-main">
                <span className="list-title">{w.title}</span>
                {hit ? (
                  <>
                    <StepBars p={hit.p} />
                    <span className="next-line small-line">
                      第{hit.ep.number}話：{nextLine(hit.p)}
                    </span>
                  </>
                ) : (
                  <span className="next-line small-line">次は 第1話を追加</span>
                )}
              </span>
              <span className="chev" aria-hidden>
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** 採用待ちの内訳を「ストーリー 1・テキストネーム 2・画像ネーム 3」の形に（0のものは出さない） */
function waitingText(w: { story: number; textname: number; imagename: number }): string {
  return (
    [
      ['ストーリー', w.story],
      ['テキストネーム', w.textname],
      ['画像ネーム', w.imagename],
    ] as const
  )
    .filter(([, n]) => n > 0)
    .map(([l, n]) => `${l} ${n}`)
    .join('・');
}
