// 制作ルール（共通・作品ごと）と制作記憶（作品ごと）
import { useState } from 'react';
import { addRule, listRules, rulesFor, ruleLevel, trashRule, updateRule, type RuleInput } from '../db/rules';
import { addMemory, listMemories, makeSummaryRequest, setMemoryApproved, trashMemory, updateMemory } from '../db/memories';
import { listDecisions } from '../db/decisions';
import { getWork } from '../db/repo';
import { listEpisodes } from '../db/manga';
import { db } from '../db/db';
import { DECISION_LABEL, RULE_PURPOSE_LABEL, type Episode, type InboxItem, type Memory, type Rule, type RulePurpose } from '../db/types';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';

const PURPOSES: RulePurpose[] = ['all', 'story', 'textname', 'imagename'];

// ---------- 制作ルール ----------
export function RulesPage({ workId }: { workId: string | null }) {
  const { data, error, reload } = useAsync(async () => {
    const work = workId ? await getWork(workId) : null;
    if (workId && !work) return undefined;
    const [mine, common] = await Promise.all([listRules(workId), workId ? listRules(null) : Promise.resolve([] as Rule[])]);
    const conflicts = workId ? (await Promise.all((['story', 'textname', 'imagename'] as const).map((p) => rulesFor(workId, p)))).flatMap((a) => a.conflicts) : [];
    const seen = new Set<string>();
    const uniq = conflicts.filter((c) => {
      const k = c.rules.map((r) => r.id).sort().join('|');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return { work, mine, common, conflicts: uniq };
  }, [workId]);
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Rule | null>(null);

  if (error) return <p className="error">{error}</p>;
  if (data === null) return <p className="muted">読み込み中…</p>;
  if (!data) return <p className="error">この作品は見つかりません。</p>;
  const { work, mine, common, conflicts } = data;

  const row = (r: Rule, editable: boolean) => (
    <section key={r.id} className={`card rule${r.enabled ? '' : ' off'}`} aria-label={`ルール：${r.title}`}>
      <div className="prop-head">
        <span className="chip chip-none">{ruleLevel(r)}</span>
        {!r.enabled && <span className="chip chip-none">使っていない</span>}
      </div>
      <p className="list-title">{r.title}</p>
      <p className="prose small">{r.text}</p>
      {editable && (
        <div className="prop-actions">
          <button className="btn small" onClick={() => setEditing(r)}>
            直す
          </button>
          <button
            className="btn small"
            onClick={async () => {
              await updateRule(r.id, { enabled: !r.enabled });
              toast(r.enabled ? '使わないようにしました（残してあります）' : '使うようにしました');
              reload();
            }}
          >
            {r.enabled ? '使わない' : '使う'}
          </button>
          <button className="btn small danger" aria-label="削除" onClick={() => setDeleting(r)}>
            🗑
          </button>
        </div>
      )}
    </section>
  );

  return (
    <div className="stack">
      <div className="ep-head">
        {work ? (
          <button className="link-btn" onClick={() => navigate(`/works/${work.id}`)}>
            {work.title}に戻る
          </button>
        ) : (
          <button className="link-btn" onClick={() => navigate('/settings')}>
            設定に戻る
          </button>
        )}
        <h2 className="ep-title">{work ? 'この作品の制作ルール' : '共通の制作ルール'}</h2>
      </div>
      <Card>
        <p className="muted small">
          ルールは無くても使えます。AIに毎回同じ注意を書いていると感じたら、ここに足すと、引き継ぎ資料に自動で入ります（第4段階②）。
          {work ? '共通のルールもこの作品に当てはまります。' : 'ここのルールは全作品に当てはまります。'}
        </p>
        <button className="btn primary wide" onClick={() => setEditing('new')}>
          ＋ ルールを足す
        </button>
      </Card>

      {conflicts.length > 0 && (
        <Card title="⚠ 同じ項目のルールが重なっています">
          <p className="muted small">同じ項目名のルールが、ひとつの依頼に2つ以上当てはまります。どれを使うかは、引き継ぎ資料を作るときに選びます（それまでは、どちらも使いません）。片方を「使わない」にすると重なりは消えます。</p>
          {conflicts.map((c) => (
            <p key={c.rules.map((r) => r.id).join()} className="warn-text small">
              「{c.title}」：{c.rules.map((r) => ruleLevel(r)).join(' ／ ')}
            </p>
          ))}
        </Card>
      )}

      {mine.length === 0 && (
        <Card>
          <p className="muted">まだありません。</p>
        </Card>
      )}
      {mine.map((r) => row(r, true))}

      {work && common.length > 0 && (
        <>
          <div className="section-row">
            <h3 className="section-label">共通のルール（全作品）</h3>
            <button className="link-btn" onClick={() => navigate('/rules')}>
              共通のルールを直す
            </button>
          </div>
          {common.map((r) => row(r, false))}
        </>
      )}

      {editing && (
        <RuleModal
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            if (editing === 'new') await addRule(workId, v);
            else await updateRule(editing.id, v);
            setEditing(null);
            toast('保存しました');
            reload();
          }}
        />
      )}
      {deleting && (
        <Confirm
          title="ルールを削除しますか？"
          message={<>「{deleting.title}」を一時保管に移します。設定から元に戻せます。残しておきたいときは「使わない」にもできます。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setDeleting(null)}
          onOk={async () => {
            await trashRule(deleting.id);
            setDeleting(null);
            toast('一時保管に移しました');
            reload();
          }}
        />
      )}
    </div>
  );
}

function RuleModal({ initial, onClose, onSave }: { initial: Rule | null; onClose: () => void; onSave: (v: RuleInput) => Promise<void> }) {
  const [purpose, setPurpose] = useState<RulePurpose>(initial?.purpose ?? 'all');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [text, setText] = useState(initial?.text ?? '');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={initial ? 'ルールを直す' : 'ルールを足す'} onClose={onClose}>
      <label className="field">
        <span className="field-label">いつ使う？</span>
        <select className="input" aria-label="いつ使う" value={purpose} onChange={(e) => setPurpose(e.target.value as RulePurpose)}>
          {PURPOSES.map((p) => (
            <option key={p} value={p}>
              {RULE_PURPOSE_LABEL[p]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field-label">項目名（例：言葉づかい・ページ数・コマ数・画風）</span>
        <input className="input" aria-label="項目名" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">ルール</span>
        <textarea className="input textarea" rows={4} aria-label="ルール" value={text} onChange={(e) => setText(e.target.value)} placeholder="例：小学生が読める言葉で書く。難しい漢字にはふりがな" />
      </label>
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy || !title.trim() || !text.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await onSave({ purpose, title, text });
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

// ---------- 制作記憶 ----------
export function MemoryPage({ workId }: { workId: string }) {
  const { data, error, reload } = useAsync(async () => {
    const work = await getWork(workId);
    if (!work) return undefined;
    const [mems, decisions, episodes] = await Promise.all([listMemories(workId), listDecisions(workId), listEpisodes(workId)]);
    return { work, mems, decisions, episodes };
  }, [workId]);
  const [editing, setEditing] = useState<Memory | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Memory | null>(null);
  const [source, setSource] = useState<InboxItem | null>(null);

  if (error) return <p className="error">{error}</p>;
  if (data === null) return <p className="muted">読み込み中…</p>;
  if (!data) return <p className="error">この作品は見つかりません。</p>;
  const { work, mems, decisions, episodes } = data;
  const waiting = mems.filter((m) => !m.approved);
  const approved = mems.filter((m) => m.approved);
  const epName = (id?: string | null) => {
    const e = id ? episodes.find((x) => x.id === id) : undefined;
    return e ? `第${e.number}話` : '';
  };
  const fromDec = (['decided', 'open', 'next'] as const).map((s) => ({ s, items: decisions.filter((d) => d.status === s) }));

  const card = (m: Memory) => (
    <section key={m.id} className={`card mem${m.approved ? ' ok' : ''}`} aria-label={`制作記憶：${m.title}`}>
      <div className="prop-head">
        <span className={`chip ${m.approved ? 'chip-adopted' : 'chip-considering'}`}>{m.approved ? '承認済み' : '承認待ち'}</span>
        {m.source?.ai && <span className="ai-tag">{m.source.ai}</span>}
        <span className="muted small prop-date">{fmtDate(m.updatedAt)}</span>
      </div>
      <p className="list-title">
        {m.title}
        {m.episodeId && <span className="muted small">（{epName(m.episodeId) || '削除された話'}）</span>}
      </p>
      <p className="prose small">{m.text}</p>
      <div className="prop-actions">
        {m.approved ? (
          <button
            className="btn small"
            onClick={async () => {
              await setMemoryApproved(m.id, false);
              toast('承認を外しました（引き継ぎに使いません）');
              reload();
            }}
          >
            承認を外す
          </button>
        ) : (
          <button
            className="btn small adopt"
            onClick={async () => {
              await setMemoryApproved(m.id, true);
              toast('承認しました（引き継ぎに使います）');
              reload();
            }}
          >
            ✓ 承認する
          </button>
        )}
        <button className="btn small" onClick={() => setEditing(m)}>
          直す
        </button>
        {m.source?.inboxId && (
          <button
            className="btn small"
            onClick={async () => {
              const it = (await (await db()).get('sources', m.source!.inboxId!)) as InboxItem | undefined;
              if (it) setSource(it);
              else toast('出典の原文は見つかりません', 'error');
            }}
          >
            出典
          </button>
        )}
        <button className="btn small danger" aria-label="削除" onClick={() => setDeleting(m)}>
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
        <h2 className="ep-title">制作記憶</h2>
      </div>
      <Card>
        <p className="muted small">AIとの話し合いの要約を残します。承認したものだけ、別のAIへの引き継ぎ資料に入ります。直すと承認し直しになります。決めた理由・未決・次の作業は「決定事項」のものを使います。</p>
        <div className="stack-btns">
          <button className="btn primary wide" onClick={() => setEditing('new')}>
            ＋ 自分で書く
          </button>
          <button
            className="btn wide"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(makeSummaryRequest({ workId: work.id, workTitle: work.title }));
                toast('依頼文をコピーしました。AIとの会話の最後に貼り、答えを受信箱へ入れて「制作記憶に入れる」を押してください');
              } catch {
                toast('コピーできませんでした', 'error');
              }
            }}
          >
            AIに要約してもらう依頼文をコピー
          </button>
        </div>
      </Card>

      {waiting.length > 0 && <h3 className="section-label">承認待ち（{waiting.length}）</h3>}
      {waiting.map(card)}
      <h3 className="section-label">承認済み（{approved.length}）</h3>
      {approved.length === 0 && (
        <Card>
          <p className="muted">まだありません。</p>
        </Card>
      )}
      {approved.map(card)}

      <Card title="決定事項から（そのまま引き継ぎに使います）" right={<button className="link-btn" onClick={() => navigate(`/works/${work.id}/decisions`)}>決定事項へ</button>}>
        {fromDec.every((g) => g.items.length === 0) ? (
          <p className="muted small">決定事項はまだありません。</p>
        ) : (
          fromDec
            .filter((g) => g.items.length > 0)
            .map((g) => (
              <div key={g.s} className="mem-dec">
                <b className="small">{g.s === 'decided' ? '決めたことと理由' : DECISION_LABEL[g.s]}</b>
                <ul className="merged-from">
                  {g.items.map((d) => (
                    <li key={d.id}>
                      {d.text}
                      {d.reason && <span className="muted">（理由：{d.reason}）</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))
        )}
      </Card>

      {editing && (
        <MemoryModal
          initial={editing === 'new' ? null : editing}
          episodes={episodes}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            if (editing === 'new') await addMemory(work.id, { ...v, approved: v.approve });
            else await updateMemory(editing.id, v);
            setEditing(null);
            toast(editing !== 'new' && editing.approved && editing.text !== v.text.trim() ? '保存しました。中身を直したので承認し直してください' : '保存しました');
            reload();
          }}
        />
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
          message={<>「{deleting.title}」を一時保管に移します。設定から元に戻せます。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setDeleting(null)}
          onOk={async () => {
            await trashMemory(deleting.id);
            setDeleting(null);
            toast('一時保管に移しました');
            reload();
          }}
        />
      )}
    </div>
  );
}

function MemoryModal({
  initial,
  episodes,
  onClose,
  onSave,
}: {
  initial: Memory | null;
  episodes: Episode[];
  onClose: () => void;
  onSave: (v: { title: string; text: string; episodeId: string | null; approve: boolean }) => Promise<void>;
}) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [text, setText] = useState(initial?.text ?? '');
  const [ep, setEp] = useState(initial?.episodeId ?? '');
  const [approve, setApprove] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={initial ? '制作記憶を直す' : '制作記憶を書く'} onClose={onClose}>
      <label className="field">
        <span className="field-label">題名（空なら1行目）</span>
        <input className="input" aria-label="題名" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">関係する話（任意）</span>
        <select className="input" aria-label="関係する話" value={ep} onChange={(e) => setEp(e.target.value)}>
          <option value="">作品全体</option>
          {episodes.map((e) => (
            <option key={e.id} value={e.id}>
              第{e.number}話{e.title ? ` ${e.title}` : ''}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field-label">中身</span>
        <textarea className="input textarea" rows={8} aria-label="中身" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {!initial && (
        <label className="check">
          <input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />
          <span>承認済みにする（引き継ぎに使う）</span>
        </label>
      )}
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy || !text.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await onSave({ title, text, episodeId: ep || null, approve });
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
