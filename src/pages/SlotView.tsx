import { useEffect, useRef, useState } from 'react';
import { MAX_IMAGE_BYTES, addProposal, getEpisode, listAdoptions, listProposals, setProposalStatus, trashProposal, updateProposalMemo } from '../db/manga';
import { AI_LIST, KIND_LABEL, PSTATUS_LABEL, type Proposal, type ProposalKind, type ProposalStatus } from '../db/types';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';
import { ProposalImage, aiShort } from '../components/slot';
import { BigImage } from './EpisodeView';
import { diffLines, getOfficial, isPartial, restoreVersion, saveOfficialEdit, type OfficialView } from '../db/official';
import { CompareModal, MergeEditor, makeSources, type MergeStart } from './Compare';
import { REASON_LABEL, type Manuscript } from '../db/types';
import { makeTemplate } from '../lib/intake';
import { getWork } from '../db/repo';
import { createRequest } from '../db/requests';

/** ページの中の切り替え：テキストネーム／画像ネーム／完成原稿 */
export function KindTabs({ episodeId, page, kind }: { episodeId: string; page: number; kind: ProposalKind }) {
  const tabs: [ProposalKind, string][] = [
    ['textname', 'テキスト'],
    ['imagename', '画像ネーム'],
    ['finalart', '完成原稿'],
  ];
  return (
    <div className="seg seg3 kind-tabs" role="tablist" aria-label="このページの中身">
      {tabs.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? 'seg-item on' : 'seg-item'} onClick={() => kind !== k && navigate(`/episodes/${episodeId}/p/${page}/${k}`, { replace: true })}>
          {label}
        </button>
      ))}
    </div>
  );
}

const ORDER: Record<ProposalStatus, number> = { adopted: 0, considering: 1, rejected: 2 };

export default function SlotView({ episodeId, kind, page }: { episodeId: string; kind: ProposalKind; page: number | null }) {
  const { data, error, reload } = useAsync(async () => {
    const ep = await getEpisode(episodeId);
    if (!ep) return undefined;
    if (page !== null && (page < 1 || page > ep.pageCount)) return { ep, mine: [], adoptions: [], all: [], official: null };
    const [all, adoptions, official] = await Promise.all([listProposals(episodeId), listAdoptions(episodeId), getOfficial(episodeId, kind, page)]);
    const mine = all.filter((p) => p.kind === kind && p.page === page);
    return { ep, mine, adoptions: adoptions.filter((a) => a.kind === kind && a.page === page), all, official };
  }, [episodeId, kind, page]);
  const [adding, setAdding] = useState(false);
  const [showRejected, setShowRejected] = useState(false);
  const [big, setBig] = useState<Proposal | null>(null);
  const [deleting, setDeleting] = useState<Proposal | null>(null);
  const [unadopt, setUnadopt] = useState<{ p: Proposal; s: ProposalStatus } | null>(null);
  const [comparing, setComparing] = useState(false);
  const [merging, setMerging] = useState<MergeStart | null>(null);
  // 受信箱から登録して開いたときは、いま入った案（いちばん新しい案）まで画面を動かす
  useEffect(() => {
    if (!data || !data.mine.length) return;
    let flag: string | null = null;
    try {
      flag = sessionStorage.getItem('mmb-show-newest');
      sessionStorage.removeItem('mmb-show-newest');
    } catch {
      flag = null;
    }
    if (!flag) return;
    const newest = [...data.mine].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    requestAnimationFrame(() => document.getElementById(`prop-${newest.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }, [data]);

  if (error) return <p className="error">{error}</p>;
  if (data === null) return <p className="muted">読み込み中…</p>;
  if (!data)
    return (
      <div className="empty">
        <p>この話は見つかりません。</p>
        <button className="btn primary" onClick={() => navigate('/works', { replace: true })}>
          作品一覧へ
        </button>
      </div>
    );
  const { ep, mine, adoptions } = data;
  if (page !== null && (page < 1 || page > ep.pageCount)) return <p className="error">このページはありません（全{ep.pageCount}ページ）。</p>;
  const sorted = [...mine].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.createdAt.localeCompare(b.createdAt));
  const visible = sorted.filter((p) => showRejected || p.status !== 'rejected');
  const rejectedCount = mine.filter((p) => p.status === 'rejected').length;
  const where = page === null ? `第${ep.number}話` : `第${ep.number}話 ${page}ページ`;
  const byId = new Map(data.all.map((p) => [p.id, p]));
  const current = data.official?.current ?? null;
  const sources = makeSources(current, sorted);

  const change = async (p: Proposal, s: ProposalStatus, confirmed = false) => {
    if (p.status === 'adopted' && s !== 'adopted' && !confirmed) return setUnadopt({ p, s });
    try {
      await setProposalStatus(p.id, s);
      toast(s === 'adopted' ? `${aiShort(p.ai)}の案を採用しました` : `${PSTATUS_LABEL[s]}にしました`);
      reload();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    }
  };

  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate(`/episodes/${ep.id}`)}>
          第{ep.number}話に戻る
        </button>
        <h2 className="ep-title">
          {where} <span className="ep-sub">{KIND_LABEL[kind]}</span>
        </h2>
        {page !== null && (
          <>
            <div className="pager pager2">
              <button className="btn small" disabled={page <= 1} onClick={() => navigate(`/episodes/${ep.id}/p/${page - 1}/${kind}`, { replace: true })}>
                ‹ {page - 1 >= 1 ? `${page - 1}p` : ''}
              </button>
              <button className="btn small" disabled={page >= ep.pageCount} onClick={() => navigate(`/episodes/${ep.id}/p/${page + 1}/${kind}`, { replace: true })}>
                {page + 1 <= ep.pageCount ? `${page + 1}p` : ''} ›
              </button>
            </div>
            <KindTabs episodeId={ep.id} page={page} kind={kind} />
          </>
        )}
      </div>

      {data.official && <OfficialCard view={data.official} episodeId={ep.id} kind={kind} page={page} proposals={data.all} onChanged={reload} onOpenImage={setBig} />}

      {kind !== 'finalart' && <button
        className="btn wide"
        onClick={async () => {
          try {
            const r = await createRequest({ workId: ep.workId, episodeId: ep.id, page, purpose: kind });
            navigate(`/requests/${r.id}`);
          } catch (e) {
            toast(String((e as Error).message), 'error');
          }
        }}
      >
        ➚ {page === null ? 'この話のストーリー' : `このページの${KIND_LABEL[kind]}`}をAIに頼む（引き継ぎ資料つき）
      </button>}

      <div className="section-row">
        <h3 className="section-label">AIの案</h3>
        <button
          className="link-btn"
          onClick={async () => {
            const w = await getWork(ep.workId);
            const text = makeTemplate({ workId: ep.workId, workTitle: w?.title ?? '', episodeId: ep.id, episodeNumber: ep.number, page, kind });
            try {
              await navigator.clipboard.writeText(text);
              toast('このページ用のテンプレートをコピーしました。AIへの依頼文に貼ってください');
            } catch {
              toast('コピーできませんでした', 'error');
            }
          }}
        >
          AIに頼む用テンプレートをコピー
        </button>
      </div>
      <button className="btn primary wide" onClick={() => setAdding(true)}>
        ＋ AIの案を追加
      </button>
      {sources.length >= 2 && (
        <div className="row-btns left">
          <button className="btn" onClick={() => setComparing(true)}>
            ⇄ 比べる・部分採用
          </button>
          <button className="btn" onClick={() => setMerging({ text: current?.content ?? '', base: sources.find((s) => s.key === 'official') ?? null, used: [] })}>
            ✂ まとめ直す
          </button>
        </div>
      )}

      {visible.length === 0 && (
        <Card>
          <p className="muted">まだ案がありません。AIの出力を貼り付けて追加してください。</p>
        </Card>
      )}

      {visible.map((p) => (
        <ProposalCard
          key={p.id}
          p={p}
          partial={isPartial(p, current)}
          base={p.baseVersionId ? { no: data.official?.versions.find((v) => v.id === p.baseVersionId)?.no ?? null, isCurrent: p.baseVersionId === current?.id } : null}
          onStatus={(s) => change(p, s)} onOpenImage={() => setBig(p)} onDelete={() => setDeleting(p)} onSaved={reload} />
      ))}

      {visible.length > 0 && (
        <button className="btn wide" onClick={() => setAdding(true)}>
          ＋ 他のAIの案を追加
        </button>
      )}

      {rejectedCount > 0 && (
        <button className="link-btn" onClick={() => setShowRejected((v) => !v)}>
          {showRejected ? '不採用の案を隠す' : `不採用の案も表示（${rejectedCount}）`}
        </button>
      )}

      {adoptions.length > 0 && (
        <Card title="採用の履歴">
          <ul className="history">
            {adoptions.map((a) => {
              const p = byId.get(a.proposalId);
              const prev = a.previousId ? byId.get(a.previousId) : null;
              return (
                <li key={a.id}>
                  <span className="muted small">{fmtDate(a.at)}</span> {p ? aiShort(p.ai) : '（削除された案）'}の案を採用
                  {a.previousId && <span className="muted small">（前の採用：{prev ? aiShort(prev.ai) : '削除された案'}）</span>}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {adding && (
        <AddProposal
          kind={kind}
          where={where}
          onClose={() => setAdding(false)}
          onAdd={async (input) => {
            await addProposal(ep.id, { ...input, kind, page });
            setAdding(false);
            toast('案を追加しました（検討中）');
            reload();
          }}
        />
      )}
      {big && <BigImage p={big} onClose={() => setBig(null)} />}
      {comparing && <CompareModal sources={sources} onClose={() => setComparing(false)} onMerge={(st) => (setComparing(false), setMerging(st))} />}
      {merging && (
        <MergeEditor
          episodeId={ep.id}
          kind={kind}
          page={page}
          sources={sources}
          start={merging}
          published={!!ep.published}
          onClose={() => setMerging(null)}
          onSaved={() => (setMerging(null), reload())}
        />
      )}
      {unadopt && (
        <Confirm
          title="採用をやめますか？"
          message={<>この案から作った正式版の印が外れ、このページは「正式版なし」になります。正式版の版の履歴は残るので、あとで「この版に戻す」で戻せます。</>}
          okLabel={unadopt.s === 'rejected' ? '不採用にする' : '検討中に戻す'}
          onClose={() => setUnadopt(null)}
          onOk={async () => {
            const u = unadopt;
            setUnadopt(null);
            await change(u.p, u.s, true);
          }}
        />
      )}
      {deleting && (
        <Confirm
          title="案を削除しますか？"
          message={<>{aiShort(deleting.ai)}の案を一時保管に移します。設定から元に戻せます。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setDeleting(null)}
          onOk={async () => {
            try {
              await trashProposal(deleting.id);
              toast('一時保管に移しました');
              setDeleting(null);
              reload();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            }
          }}
        />
      )}
    </div>
  );
}

function ProposalCard({
  p,
  partial,
  base,
  onStatus,
  onOpenImage,
  onDelete,
  onSaved,
}: {
  p: Proposal;
  partial: boolean;
  base: { no: number | null; isCurrent: boolean } | null;
  onStatus: (s: ProposalStatus) => void;
  onOpenImage: () => void;
  onDelete: () => void;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [memoOpen, setMemoOpen] = useState(false);
  const [memo, setMemo] = useState(p.memo);
  const long = p.content.length > 160 || p.content.split('\n').length > 6;
  return (
    <section id={`prop-${p.id}`} className={`card prop prop-${partial ? 'partial' : p.status}`} aria-label={`${p.ai}の案（${partial ? '一部採用' : PSTATUS_LABEL[p.status]}）`}>
      <div className="prop-head">
        <span className="ai-tag">{p.ai}</span>
        {partial ? (
          <span className="chip chip-partial">一部採用</span>
        ) : (
          <span className={`chip chip-${p.status === 'adopted' ? 'adopted' : p.status === 'considering' ? 'considering' : 'none'}`}>{PSTATUS_LABEL[p.status]}</span>
        )}
        <span className="muted small prop-date">{fmtDate(p.createdAt)}</span>
      </div>
      {(p.requestId || base) && (
        <p className="muted small prop-origin">
          {p.requestId && (
            <button className="link-btn inline" onClick={() => navigate(`/requests/${p.requestId}`)}>
              AIへの制作依頼への返事 ›
            </button>
          )}
          {base && (
            <span className={base.isCurrent ? '' : 'warn-text'}>
              {base.no ? `第${base.no}版を見て書いた案` : '見せた版は削除済み'}
              {!base.isCurrent && base.no ? '（いまの正式版とは違う版）' : ''}
            </span>
          )}
        </p>
      )}
      {(p.image || p.imageLost) && <ProposalImage p={p} className="prop-img" onOpen={onOpenImage} />}
      {p.content.trim() && (
        <>
          {p.kind === 'imagename' && <span className="read-label">プロンプト</span>}
          <p className={long && !open ? 'prose clamp' : 'prose'}>{p.content}</p>
          {long && (
            <button className="link-btn" onClick={() => setOpen((v) => !v)}>
              {open ? 'たたむ' : '全文を見る'}
            </button>
          )}
        </>
      )}
      {memoOpen ? (
        <div className="memo-edit">
          <textarea className="input textarea" rows={3} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="この案について考えたこと" aria-label="メモ" />
          <div className="row-btns">
            <button className="btn small" onClick={() => (setMemo(p.memo), setMemoOpen(false))}>
              やめる
            </button>
            <button
              className="btn small primary"
              onClick={async () => {
                try {
                  await updateProposalMemo(p.id, memo.trim());
                  setMemoOpen(false);
                  toast('メモを保存しました');
                  onSaved();
                } catch (e) {
                  toast(String((e as Error).message), 'error');
                }
              }}
            >
              メモを保存
            </button>
          </div>
        </div>
      ) : (
        p.memo && <p className="memo">📝 {p.memo}</p>
      )}
      <div className="prop-actions">
        {p.status !== 'adopted' && (
          <button className="btn small adopt" onClick={() => onStatus('adopted')}>
            ✓ 採用する
          </button>
        )}
        {p.status !== 'considering' && (
          <button className="btn small" onClick={() => onStatus('considering')}>
            検討中にする
          </button>
        )}
        {p.status !== 'rejected' && (
          <button className="btn small" onClick={() => onStatus('rejected')}>
            不採用
          </button>
        )}
        {p.content.trim() && (
          <button className="btn small" onClick={() => copyText(p.content)}>
            コピー
          </button>
        )}
        {!memoOpen && (
          <button className="btn small" onClick={() => setMemoOpen(true)}>
            📝 メモ
          </button>
        )}
        <button className="btn small danger" onClick={onDelete} aria-label="この案を削除">
          🗑
        </button>
      </div>
    </section>
  );
}

function AddProposal({
  kind,
  where,
  onClose,
  onAdd,
}: {
  kind: ProposalKind;
  where: string;
  onClose: () => void;
  onAdd: (input: { ai: string; content: string; image?: Blob; memo: string }) => Promise<void>;
}) {
  const [ai, setAi] = useState<string>('');
  const [other, setOther] = useState('');
  const [content, setContent] = useState('');
  const [memo, setMemo] = useState('');
  const [image, setImage] = useState<File | undefined>();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const aiName = ai === 'その他' ? other.trim() : ai;
  return (
    <Modal title={`${where} ${KIND_LABEL[kind]}の案を追加`} onClose={onClose}>
      <div className="field">
        <span className="field-label">どのAIの案？</span>
        <div className="ai-picks" role="radiogroup" aria-label="AI">
          {[...AI_LIST, 'その他'].map((a) => (
            <button key={a} type="button" role="radio" aria-checked={ai === a} className={ai === a ? 'pick on' : 'pick'} onClick={() => (setAi(a), setErr(''))}>
              {a}
            </button>
          ))}
        </div>
        {ai === 'その他' && <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="AIの名前" aria-label="AIの名前" />}
      </div>
      <label className="field">
        <span className="field-label">{kind === 'imagename' ? '画像生成に使ったプロンプト／AIへの指示文' : `${KIND_LABEL[kind]}の本文（AIの出力を貼り付け）`}</span>
        <textarea className="input textarea" rows={8} value={content} onChange={(e) => (setContent(e.target.value), setErr(''))} />
        {kind === 'imagename' && <span className="muted small">MANGA BLOCKINGの「ChatGPTに貼る文章」（共通作画指示文＋補助情報シート）を貼ると、完成原稿の画面の「作画用に書き出す」でそのまま使えます。</span>}
      </label>
      {kind === 'imagename' && (
        <label className="field">
          <span className="field-label">生成した画像（任意）</span>
          <input
            className="input file"
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f && f.size > MAX_IMAGE_BYTES) {
                setErr('画像が大きすぎます（20MBまで）。');
                return;
              }
              setImage(f);
              setErr('');
            }}
          />
        </label>
      )}
      <label className="field">
        <span className="field-label">メモ（任意）</span>
        <textarea className="input textarea" rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="気になる点・使いたい部分など" />
      </label>
      {err && <p className="error small">{err}</p>}
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            if (!aiName) return setErr('どのAIの案か選んでください。');
            setBusy(true);
            try {
              await onAdd({ ai: aiName, content, image, memo });
            } catch (e) {
              setErr(String((e as Error).message));
            } finally {
              setBusy(false);
            }
          }}
        >
          追加する
        </button>
      </div>
    </Modal>
  );
}

/** 本文・プロンプトをコピー（別のAIに貼って使い回す用） */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast('コピーしました');
  } catch {
    toast('コピーできませんでした。本文を長押ししてコピーしてください。', 'error');
  }
}

/** 正式版：いまの版の表示・手直し（自動保存）・版の履歴・違い・戻す */
function OfficialCard({
  view,
  episodeId,
  kind,
  page,
  proposals,
  onChanged,
  onOpenImage,
}: {
  view: OfficialView;
  episodeId: string;
  kind: ProposalKind;
  page: number | null;
  proposals: Proposal[];
  onChanged: () => void;
  onOpenImage: (p: Proposal) => void;
}) {
  const cur = view.current;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(cur?.content ?? '');
  const [state, setState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');
  const [history, setHistory] = useState(false);
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();
  const latest = useRef(text);
  const base = useRef<string | null>(cur?.id ?? null); // 書き始めたときの正式版（別の画面で変わったら気づけるように）
  const src = cur?.sourceProposalId ? proposals.find((p) => p.id === cur.sourceProposalId) : undefined;
  const changedSincePublish = view.isPublished && view.publishedVersion && cur && view.publishedVersion.id !== cur.id;

  const save = async () => {
    window.clearTimeout(timer.current);
    setState('saving');
    try {
      const ms = await saveOfficialEdit(episodeId, kind, page, latest.current, base.current);
      if (ms.conflict) toast('別の画面で正式版が変わっていました。上書きせず、この文を新しい版として残しました（前の版は履歴にあります）', 'error');
      base.current = ms.id;
      setState('saved');
    } catch (e) {
      setState('error');
      toast(String((e as Error).message), 'error');
    }
  };
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && editing && state === 'dirty' && save();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, state]);

  const long = (cur?.content.length ?? 0) > 200 || (cur?.content.split('\n').length ?? 0) > 8;
  return (
    <section className="card official" aria-label="正式版">
      <div className="card-head">
        <h2>正式版</h2>
        {cur && (
          <span className="official-tags">
            <span className="chip chip-adopted">第{cur.no}版</span>
            {view.publishedVersion?.id === cur.id && <span className="chip chip-pub">公開した版</span>}
            {changedSincePublish && <span className="chip chip-considering">公開後に改稿</span>}
          </span>
        )}
      </div>
      {!cur && !editing && (
        <>
          <p className="muted">正式版はまだありません。下のAIの案を「採用する」と、その中身が正式版になります。自分で書くこともできます。</p>
          <button className="btn" onClick={() => (setText(''), (latest.current = ''), (base.current = null), setEditing(true))}>
            ✏️ 自分で書く
          </button>
        </>
      )}
      {cur && !editing && (
        <>
          <p className="muted small">
            元：{cur.sourceAi ?? '自分'}{cur.sourceProposalId && !src ? '（元の案は削除済み）' : ''} ・ {REASON_LABEL[cur.reason]}
            {cur.restoredFromNo ? `（第${cur.restoredFromNo}版から）` : ''} ・ {fmtDate(cur.updatedAt)}
          </p>
          {cur.mergedFrom && cur.mergedFrom.length > 0 && (
            <details className="small merged-box">
              <summary>使った案の行（{cur.mergedFrom.reduce((n, m) => n + m.lines.length, 0)}）</summary>
              {cur.mergedFrom.map((m) => (
                <div key={m.proposalId}>
                  <b>{m.ai}</b>
                  {!proposals.some((p) => p.id === m.proposalId) && <span className="muted">（元の案は削除済み）</span>}
                  <ul className="merged-from">
                    {m.lines.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </details>
          )}
          {kind === 'imagename' && src?.image && <ProposalImage p={src} className="prop-img" onOpen={() => onOpenImage(src)} />}
          {cur.content.trim() ? <p className={long && !open ? 'prose clamp' : 'prose'}>{cur.content}</p> : <p className="muted">（本文なし）</p>}
          {long && (
            <button className="link-btn" onClick={() => setOpen((v) => !v)}>
              {open ? 'たたむ' : '全文を見る'}
            </button>
          )}
          <div className="prop-actions">
            <button className="btn small primary" onClick={() => (setText(cur.content), (latest.current = cur.content), (base.current = cur.id), setEditing(true))}>
              ✏️ 手直し
            </button>
            {cur.content.trim() && (
              <button className="btn small" onClick={() => copyText(cur.content)}>
                コピー
              </button>
            )}
          </div>
        </>
      )}
      {editing && (
        <div className="official-edit">
          {view.isPublished && <p className="muted small">この話は公開済みです。直すと「改稿」として新しい版になり、公開した版はそのまま残ります。</p>}
          <textarea
            className="input textarea official-text"
            rows={12}
            value={text}
            aria-label="正式版の本文"
            onChange={(e) => {
              setText(e.target.value);
              latest.current = e.target.value;
              setState('dirty');
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(save, 1000);
            }}
            onBlur={() => state === 'dirty' && save()}
          />
          <div className="save-line">
            <span className={state === 'error' ? 'error' : state === 'saved' ? 'ok-text' : 'muted'}>
              {state === 'saved' ? '✓ 保存済み' : state === 'saving' ? '保存中…' : state === 'dirty' ? '入力中…' : '保存できませんでした'}
            </span>
            <button
              className="btn small primary"
              onClick={async () => {
                if (state === 'dirty') await save();
                setEditing(false);
                onChanged();
              }}
            >
              完了
            </button>
          </div>
        </div>
      )}
      {view.versions.length > 0 && !editing && (
        <button className="link-btn" onClick={() => setHistory(true)}>
          版の履歴（{view.versions.length}）
        </button>
      )}
      {history && <VersionHistory view={view} onClose={() => setHistory(false)} onRestored={() => (setHistory(false), onChanged())} />}
    </section>
  );
}

function VersionHistory({ view, onClose, onRestored }: { view: OfficialView; onClose: () => void; onRestored: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [diffOf, setDiffOf] = useState<Manuscript | null>(null);
  const [restoring, setRestoring] = useState<Manuscript | null>(null);
  return (
    <Modal title="版の履歴" onClose={onClose}>
      <p className="muted small">版は消えずに残ります。前の版に戻すと、その中身で新しい版を作ります。</p>
      <ul className="versions">
        {view.versions.map((m) => (
          <li key={m.id} className={m.id === view.current?.id ? 'ver current' : 'ver'}>
            <div className="ver-head">
              <b>第{m.no}版</b>
              {m.id === view.current?.id && <span className="chip chip-adopted">いまの正式版</span>}
              {m.id === view.publishedVersion?.id && <span className="chip chip-pub">公開した版</span>}
            </div>
            <span className="muted small">
              {REASON_LABEL[m.reason]}
              {m.restoredFromNo ? `（第${m.restoredFromNo}版から）` : ''}・元：{m.sourceAi ?? '自分'}・{fmtDate(m.updatedAt)}
            </span>
            {open === m.id && <p className="prose small">{m.content || '（本文なし）'}</p>}
            {diffOf?.id === m.id && view.current && <Diff a={m.content} b={view.current.content} />}
            <div className="prop-actions">
              <button className="btn small" onClick={() => setOpen(open === m.id ? null : m.id)}>
                {open === m.id ? '閉じる' : '見る'}
              </button>
              {view.current && m.id !== view.current.id && (
                <>
                  <button className="btn small" onClick={() => setDiffOf(diffOf?.id === m.id ? null : m)}>
                    いまとの違い
                  </button>
                  <button className="btn small" onClick={() => setRestoring(m)}>
                    この版に戻す
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {restoring && (
        <Confirm
          title={`第${restoring.no}版に戻しますか？`}
          message={<>第{restoring.no}版の中身で新しい版を作り、正式版にします。いまの版も履歴に残ります。</>}
          okLabel="戻す"
          onClose={() => setRestoring(null)}
          onOk={async () => {
            try {
              await restoreVersion(restoring.id);
              toast(`第${restoring.no}版に戻しました`);
              onRestored();
            } catch (e) {
              toast(String((e as Error).message), 'error');
              setRestoring(null);
            }
          }}
        />
      )}
    </Modal>
  );
}

/** 2つの版の違い（−：前の版にだけある行、＋：いまの版にだけある行） */
function Diff({ a, b }: { a: string; b: string }) {
  const lines = diffLines(a, b);
  if (lines.every((l) => l.type === 'same')) return <p className="muted small">違いはありません。</p>;
  return (
    <div className="diff" aria-label="違い">
      <p className="muted small">− この版だけ ／ ＋ いまの正式版だけ</p>
      {lines.map((l, i) => (
        <div key={i} className={`diff-line ${l.type}`}>
          <span aria-hidden>{l.type === 'add' ? '＋' : l.type === 'del' ? '−' : '　'}</span>
          {l.text || ' '}
        </div>
      ))}
    </div>
  );
}
