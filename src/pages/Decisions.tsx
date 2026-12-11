// 決定事項（作品ごと）：未決・決定・次の作業・不採用。状態を変えると履歴に残る
import { useState } from 'react';
import { addDecision, listDecisions, setDecisionStatus, trashDecision, updateDecision } from '../db/decisions';
import { getWork } from '../db/repo';
import { listEpisodes } from '../db/manga';
import { db } from '../db/db';
import { DECISION_LABEL, type Decision, type DecisionStatus, type Episode, type InboxItem } from '../db/types';
import { makeDecisionRequest } from '../lib/intake';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';

type Tab = 'open' | 'decided' | 'next' | 'rejected';
const TABS: Tab[] = ['open', 'decided', 'next', 'rejected'];

export default function Decisions({ workId }: { workId: string }) {
  const { data, error, reload } = useAsync(async () => {
    const work = await getWork(workId);
    if (!work) return undefined;
    const [items, episodes] = await Promise.all([listDecisions(workId), listEpisodes(workId)]);
    return { work, items, episodes };
  }, [workId]);
  const [tab, setTab] = useState<Tab>('open');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Decision | null>(null);
  const [moving, setMoving] = useState<{ d: Decision; to: DecisionStatus } | null>(null);
  const [history, setHistory] = useState<Decision | null>(null);
  const [source, setSource] = useState<InboxItem | null>(null);
  const [deleting, setDeleting] = useState<Decision | null>(null);
  const [showDone, setShowDone] = useState(false);

  if (error) return <p className="error">{error}</p>;
  if (data === null) return <p className="muted">読み込み中…</p>;
  if (!data)
    return (
      <div className="empty">
        <p>この作品は見つかりません。</p>
        <button className="btn primary" onClick={() => navigate('/works', { replace: true })}>
          作品一覧へ
        </button>
      </div>
    );
  const { work, items, episodes } = data;
  const count = (s: DecisionStatus) => items.filter((x) => x.status === s).length;
  const shown = items.filter((x) => x.status === tab);
  const done = items.filter((x) => x.status === 'done');
  const epName = (id?: string | null) => {
    const e = id ? episodes.find((x) => x.id === id) : undefined;
    return e ? `第${e.number}話${e.title ? ` ${e.title}` : ''}` : '';
  };

  const change = async (d: Decision, to: DecisionStatus, reason?: string) => {
    try {
      await setDecisionStatus(d.id, to, reason);
      toast(`「${DECISION_LABEL[to]}」にしました`);
      reload();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    }
  };
  const openSource = async (d: Decision) => {
    const it = d.source?.inboxId ? ((await (await db()).get('sources', d.source.inboxId)) as InboxItem | undefined) : undefined;
    if (it) setSource(it);
    else toast('出典の原文は見つかりません（削除された可能性があります）', 'error');
  };

  const card = (d: Decision) => (
    <section key={d.id} className={`card dec dec-${d.status}`} aria-label={`${DECISION_LABEL[d.status]}：${d.text}`}>
      <div className="prop-head">
        <span className={`chip ${d.status === 'decided' ? 'chip-adopted' : d.status === 'open' || d.status === 'next' ? 'chip-considering' : 'chip-none'}`}>{DECISION_LABEL[d.status]}</span>
        {d.source?.ai && <span className="ai-tag">{d.source.ai}</span>}
        <span className="muted small prop-date">{fmtDate(d.updatedAt)}</span>
      </div>
      <p className="list-title">{d.text}</p>
      {d.reason && <p className="small">理由：{d.reason}</p>}
      {d.episodeId && <p className="muted small">関係する話：{epName(d.episodeId) || '（削除された話）'}</p>}
      <div className="prop-actions">
        {d.status === 'open' && (
          <>
            <button className="btn small adopt" onClick={() => setMoving({ d, to: 'decided' })}>
              ✓ 決定にする
            </button>
            <button className="btn small" onClick={() => setMoving({ d, to: 'rejected' })}>
              不採用にする
            </button>
          </>
        )}
        {d.status === 'next' && (
          <button className="btn small adopt" onClick={() => change(d, 'done')}>
            ✓ 済み
          </button>
        )}
        {d.status === 'done' && (
          <button className="btn small" onClick={() => change(d, 'next')}>
            次の作業に戻す
          </button>
        )}
        {(d.status === 'decided' || d.status === 'rejected') && (
          <button className="btn small" onClick={() => setMoving({ d, to: 'open' })}>
            未決に戻す
          </button>
        )}
        <button className="btn small" onClick={() => setEditing(d)}>
          直す
        </button>
        {(d.history?.length ?? 0) > 1 && (
          <button className="btn small" onClick={() => setHistory(d)}>
            履歴
          </button>
        )}
        {d.source?.inboxId && (
          <button className="btn small" onClick={() => openSource(d)}>
            出典
          </button>
        )}
        <button className="btn small danger" aria-label="削除" onClick={() => setDeleting(d)}>
          🗑
        </button>
      </div>
    </section>
  );

  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate(`/works/${work.id}`)}>
          {work.title}に戻る
        </button>
        <h2 className="ep-title">決定事項</h2>
      </div>
      <Card>
        <p className="muted small">AIとの話し合いで決まったこと・まだ決まっていないこと・やめた案・次にやることを、理由と出典つきで残します。</p>
        <div className="stack-btns">
          <button className="btn primary wide" onClick={() => setAdding(true)}>
            ＋ 追加
          </button>
          <button
            className="btn wide"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(makeDecisionRequest({ workId: work.id, workTitle: work.title }));
                toast('依頼文をコピーしました。AIとの会話の最後に貼ってください。答えは受信箱へ');
              } catch {
                toast('コピーできませんでした', 'error');
              }
            }}
          >
            AIに書き出してもらう依頼文をコピー
          </button>
        </div>
      </Card>

      <div className="seg seg4" role="tablist" aria-label="決定事項の絞り込み">
        {TABS.map((s) => (
          <button key={s} role="tab" aria-selected={tab === s} className={tab === s ? 'seg-item on' : 'seg-item'} onClick={() => setTab(s)}>
            {DECISION_LABEL[s]} {count(s)}
          </button>
        ))}
      </div>

      {shown.length === 0 && (
        <Card>
          <p className="muted">{tab === 'open' ? '未決はありません。' : 'ここにはまだありません。'}</p>
        </Card>
      )}
      {shown.map(card)}
      {tab === 'next' && done.length > 0 && (
        <>
          <button className="link-btn" onClick={() => setShowDone((v) => !v)}>
            {showDone ? '済みを隠す' : `済みも表示（${done.length}）`}
          </button>
          {showDone && done.map(card)}
        </>
      )}

      {adding && (
        <EditModal
          title="決定事項を追加"
          episodes={episodes}
          initial={{ status: tab, text: '', reason: '', episodeId: '' }}
          showStatus
          onClose={() => setAdding(false)}
          onSave={async (v) => {
            await addDecision(work.id, { status: v.status, text: v.text, reason: v.reason, episodeId: v.episodeId || null });
            setAdding(false);
            setTab(v.status === 'done' ? 'next' : (v.status as Tab));
            toast('追加しました');
            reload();
          }}
        />
      )}
      {editing && (
        <EditModal
          title="直す"
          episodes={episodes}
          initial={{ status: editing.status, text: editing.text, reason: editing.reason ?? '', episodeId: editing.episodeId ?? '' }}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            await updateDecision(editing.id, { text: v.text, reason: v.reason, episodeId: v.episodeId || null });
            setEditing(null);
            toast('保存しました');
            reload();
          }}
        />
      )}
      {moving && <MoveModal m={moving} onClose={() => setMoving(null)} onOk={async (reason) => (setMoving(null), await change(moving.d, moving.to, reason))} />}
      {history && (
        <Modal title="履歴" onClose={() => setHistory(null)}>
          <p className="list-title">{history.text}</p>
          <ul className="history">
            {(history.history ?? []).map((h, i) => (
              <li key={i}>
                <span className="muted small">{fmtDate(h.at)}</span> {h.from ? `${DECISION_LABEL[h.from]} → ${DECISION_LABEL[h.to]}` : `${DECISION_LABEL[h.to]}として登録`}
                {h.from === h.to && h.note ? '' : ''}
                {h.note && <span className="muted small">（{h.note}）</span>}
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {source && (
        <Modal title="出典の原文" onClose={() => setSource(null)}>
          <p className="muted small">
            {source.sourceAi}・{source.title}・{fmtDate(source.createdAt)}
          </p>
          <pre className="raw">{source.raw}</pre>
        </Modal>
      )}
      {deleting && (
        <Confirm
          title="削除しますか？"
          message={<>「{deleting.text.slice(0, 40)}」を一時保管に移します。設定から元に戻せます。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setDeleting(null)}
          onOk={async () => {
            await trashDecision(deleting.id);
            setDeleting(null);
            toast('一時保管に移しました');
            reload();
          }}
        />
      )}
    </div>
  );
}

interface EditValue {
  status: DecisionStatus;
  text: string;
  reason: string;
  episodeId: string;
}

function EditModal({
  title,
  episodes,
  initial,
  showStatus,
  onClose,
  onSave,
}: {
  title: string;
  episodes: Episode[];
  initial: EditValue;
  showStatus?: boolean;
  onClose: () => void;
  onSave: (v: EditValue) => Promise<void>;
}) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      {showStatus && (
        <div className="field">
          <span className="field-label">種類</span>
          <div className="ai-picks" role="radiogroup" aria-label="種類">
            {TABS.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={v.status === s} className={v.status === s ? 'pick on' : 'pick'} onClick={() => setV({ ...v, status: s })}>
                {DECISION_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
      )}
      <label className="field">
        <span className="field-label">内容</span>
        <textarea className="input textarea" rows={3} aria-label="内容" value={v.text} onChange={(e) => setV({ ...v, text: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">理由（任意）</span>
        <textarea className="input textarea" rows={2} aria-label="理由" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">関係する話（任意）</span>
        <select className="input" aria-label="関係する話" value={v.episodeId} onChange={(e) => setV({ ...v, episodeId: e.target.value })}>
          <option value="">作品全体</option>
          {episodes.map((e) => (
            <option key={e.id} value={e.id}>
              第{e.number}話{e.title ? ` ${e.title}` : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy || !v.text.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await onSave(v);
            } catch (e) {
              toast(String((e as Error).message), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          保存
        </button>
      </div>
    </Modal>
  );
}

function MoveModal({ m, onClose, onOk }: { m: { d: Decision; to: DecisionStatus }; onClose: () => void; onOk: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title={`「${DECISION_LABEL[m.to]}」にする`} onClose={onClose}>
      <p className="list-title">{m.d.text}</p>
      <label className="field">
        <span className="field-label">理由（任意。履歴にも残ります）</span>
        <textarea className="input textarea" rows={3} aria-label="理由" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button className="btn primary" onClick={() => onOk(reason)}>
          {DECISION_LABEL[m.to]}にする
        </button>
      </div>
    </Modal>
  );
}
