// 制作依頼：引き継ぎ資料を組み立て、確認してからコピー／.md保存で渡す
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRequest, currentText, gatherHandoff, getRequest, listRequests, markSent, refStatus, refVersionsOf, requestOutcomes, requestTitle, trashRequest, updateRequest, type RequestOutcome } from '../db/requests';
import { slotHref } from '../db/searchIndex';
import { listWorks } from '../db/repo';
import { db } from '../db/db';
import { AI_LIST, KIND_LABEL, PSTATUS_LABEL, REQUEST_PURPOSE_LABEL, type Episode, type Proposal, type RequestPurpose, type Work } from '../db/types';
import { SECTION_KEYS, SECTION_LABEL, findSecrets, isOn, sectionText, targetLabel } from '../lib/handoff';
import { ruleLevel } from '../db/rules';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, PagePicker, fmtDate, toast, useAsync } from '../components/ui';

const PURPOSES: RequestPurpose[] = ['story', 'textname', 'imagename', 'namedraft', 'free', 'check'];

function useTargets() {
  return useAsync(async () => {
    const [works, episodes] = await Promise.all([listWorks(), (await db()).getAll('episodes') as Promise<Episode[]>]);
    return { works, episodes: episodes.sort((a, b) => a.number - b.number) };
  });
}

export default function RequestsPage() {
  const tg = useTargets();
  const list = useAsync(listRequests);
  const outs = useAsync(requestOutcomes);
  const [making, setMaking] = useState(false);
  const works = tg.data?.works ?? [];
  const eps = tg.data?.episodes ?? [];
  const items = list.data ?? [];
  return (
    <div className="stack">
      <Card title="AIに頼む">
        <p className="muted small">頼む内容を選ぶと、正式版・キャラ設定・ルール・伏線・制作記憶・決定事項をまとめた引き継ぎ資料を作ります。送る前に全文を確認でき、コピーか .md ファイルで渡せます。</p>
        <button className="btn primary wide" onClick={() => setMaking(true)} disabled={works.length === 0}>
          ＋ 新しい依頼
        </button>
        {works.length === 0 && <p className="muted small">先に作品を登録してください。</p>}
      </Card>

      <h3 className="section-label">これまでの依頼（{items.length}）</h3>
      {items.length === 0 && (
        <Card>
          <p className="muted">まだありません。</p>
        </Card>
      )}
      {items.length > 0 && (
        <section className="card" aria-label="依頼の一覧">
          <ul className="list">
            {items.map((r) => {
              const w = works.find((x) => x.id === r.workId);
              const e = eps.find((x) => x.id === r.episodeId);
              return (
                <li key={r.id}>
                  <button className="list-btn" onClick={() => navigate(`/requests/${r.id}`)}>
                    <span className="list-main">
                      <span className="list-title">{requestTitle(r, w, e)}</span>
                      <span className="list-sub">
                        {r.ai || '依頼先未定'}・{r.status === 'sent' ? `${fmtDate(r.sentAt)} に送った` : '下書き'}
                      </span>
                      {outs.data?.get(r.id) && <span className="list-sub">{outcomeLine(outs.data.get(r.id)!)}</span>}
                    </span>
                    <span className={`chip ${r.status === 'sent' ? 'chip-adopted' : 'chip-considering'}`}>{r.status === 'sent' ? '送った' : '下書き'}</span>
                    <span className="chev" aria-hidden>
                      ›
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {making && tg.data && <NewRequestModal works={works} episodes={eps} onClose={() => setMaking(false)} />}
    </div>
  );
}

/** 例：案 2（採用 1・一部採用 1）・受信箱で確認待ち 1 */
function outcomeLine(o: RequestOutcome): string {
  const n = (f: (p: Proposal) => boolean) => o.proposals.filter(f).length;
  const adopted = n((p) => p.status === 'adopted');
  const partial = n((p) => p.status === 'considering' && o.partialIds.has(p.id));
  const parts = [`届いた案 ${o.proposals.length}`];
  const inner = [adopted && `採用 ${adopted}`, partial && `一部採用 ${partial}`].filter(Boolean);
  if (inner.length) parts[0] += `（${inner.join('・')}）`;
  if (o.pending.length) parts.push(`受信箱で確認待ち ${o.pending.length}`);
  return parts.join('・');
}

function statusOf(p: Proposal, o: RequestOutcome): { label: string; cls: string } {
  if (p.status === 'adopted') return { label: '採用', cls: 'chip-adopted' };
  if (p.status === 'considering' && o.partialIds.has(p.id)) return { label: '一部採用', cls: 'chip-partial' };
  return { label: PSTATUS_LABEL[p.status], cls: p.status === 'considering' ? 'chip-considering' : 'chip-none' };
}

function NewRequestModal({ works, episodes, onClose }: { works: Work[]; episodes: Episode[]; onClose: () => void }) {
  const [workId, setWorkId] = useState(works[0]?.id ?? '');
  const [purpose, setPurpose] = useState<RequestPurpose>('textname');
  const [epId, setEpId] = useState('');
  const [page, setPage] = useState('');
  const [ai, setAi] = useState('');
  const [busy, setBusy] = useState(false);
  const eps = episodes.filter((e) => e.workId === workId);
  const ep = eps.find((e) => e.id === epId);
  const needPage = purpose === 'textname' || purpose === 'imagename';
  return (
    <Modal title="新しい依頼" onClose={onClose}>
      <label className="field">
        <span className="field-label">作品</span>
        <select className="input" aria-label="作品" value={workId} onChange={(e) => (setWorkId(e.target.value), setEpId(''), setPage(''))}>
          {works.map((w) => (
            <option key={w.id} value={w.id}>
              {w.title}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field-label">頼む内容</span>
        <select className="input" aria-label="頼む内容" value={purpose} onChange={(e) => setPurpose(e.target.value as RequestPurpose)}>
          {PURPOSES.map((p) => (
            <option key={p} value={p}>
              {REQUEST_PURPOSE_LABEL[p]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field-label">話{purpose === 'free' || purpose === 'check' ? '（任意）' : ''}</span>
        <select className="input" aria-label="話" value={epId} onChange={(e) => (setEpId(e.target.value), setPage(''))}>
          <option value="">{purpose === 'free' || purpose === 'check' ? '作品全体' : '選ぶ'}</option>
          {eps.map((e) => (
            <option key={e.id} value={e.id}>
              第{e.number}話{e.title ? ` ${e.title}` : ''}
            </option>
          ))}
        </select>
      </label>
      {(needPage || (purpose === 'free' && ep)) && (
        <div className="field">
          <span className="field-label">ページ{purpose === 'free' ? '（任意）' : ''}</span>
          <PagePicker count={ep?.pageCount ?? null} value={page} onChange={setPage} optional={purpose === 'free'} />
        </div>
      )}
      <div className="field">
        <span className="field-label">依頼先（あとで決めてもよい）</span>
        <div className="ai-picks" role="radiogroup" aria-label="依頼先">
          {AI_LIST.filter((a) => a !== '自分').map((a) => (
            <button key={a} type="button" role="radio" aria-checked={ai === a} className={ai === a ? 'pick on' : 'pick'} onClick={() => setAi(ai === a ? '' : a)}>
              {a}
            </button>
          ))}
        </div>
      </div>
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy || !workId}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await createRequest({ workId, episodeId: epId || null, page: page ? Number(page) : null, purpose, ai });
              navigate(`/requests/${r.id}`);
            } catch (e) {
              toast(String((e as Error).message), 'error');
              setBusy(false);
            }
          }}
        >
          資料を組み立てる
        </button>
      </div>
    </Modal>
  );
}

export function RequestEditor({ id }: { id: string }) {
  const { data, error, reload } = useAsync(async () => {
    const r = await getRequest(id);
    if (!r) return undefined;
    const [outs, refs, eps] = await Promise.all([requestOutcomes(), refStatus(r), (await db()).getAll('episodes') as Promise<Episode[]>]);
    const out = outs.get(r.id) ?? null;
    try {
      return { r, h: await gatherHandoff(r), err: '', out, refs, eps };
    } catch (e) {
      return { r, h: null, err: String((e as Error).message), out, refs, eps };
    }
  }, [id]);
  const [instruction, setInstruction] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [secrets, setSecrets] = useState<{ list: string[]; then: () => void } | null>(null);
  const [resetting, setResetting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const timer = useRef<number>();

  const r = data?.r;
  const h = data?.h ?? null;
  const text = useMemo(() => (r && h ? currentText(r, h) : ''), [r, h]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (error) return <p className="error">{error}</p>;
  if (data === null) return <p className="muted">読み込み中…</p>;
  if (!data || !r)
    return (
      <div className="empty">
        <p>この依頼は見つかりません。</p>
        <button className="btn primary" onClick={() => navigate('/requests', { replace: true })}>
          AIへの制作依頼へ
        </button>
      </div>
    );
  if (!h) return <p className="error">{data.err}</p>;

  const save = async (patch: Parameters<typeof updateRequest>[1]) => {
    try {
      await updateRequest(r.id, patch);
      reload();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    }
  };
  const unresolved = h.conflicts.filter((c) => !r.ruleChoice[c.key]);
  const send = async (how: 'copy' | 'file') => {
    const go = async () => {
      try {
        if (how === 'copy') {
          await navigator.clipboard.writeText(text);
        } else {
          const blob = new Blob([text], { type: 'text/markdown' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `依頼_${targetLabel(h).replace(/[\\/:*?"<>|\s]+/g, '_')}_${REQUEST_PURPOSE_LABEL[r.purpose].replace(/[（）\s・]/g, '')}.md`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        }
        await markSent(r.id, text, refVersionsOf(h));
        toast(how === 'copy' ? 'コピーしました。AIに貼ってください。返事は受信箱の📋で取り込めます' : '.md ファイルを保存しました。AIに渡してください');
        reload();
      } catch {
        toast(how === 'copy' ? 'コピーできませんでした。全文を長押ししてコピーしてください' : '保存できませんでした', 'error');
      }
    };
    const found = findSecrets(text);
    if (found.length) setSecrets({ list: found, then: go });
    else await go();
  };

  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate('/requests')}>
          AIへの制作依頼の一覧に戻る
        </button>
        <h2 className="ep-title">
          {targetLabel(h)} <span className="ep-sub">{REQUEST_PURPOSE_LABEL[r.purpose]}</span>
        </h2>
        <p className="muted small">{r.status === 'sent' ? `${fmtDate(r.sentAt)} に送りました（もう一度送ると、最後に送った文を残します）` : '下書き（まだ送っていません）'}</p>
      </div>

      {r.status === 'sent' && (
        <Card title="届いた返事と採用状況">
          {!data.out || (data.out.proposals.length === 0 && data.out.pending.length === 0) ? (
            <p className="muted small">まだ届いていません。AIの答えを受信箱の📋で取り込み、「案として登録」すると、ここに並びます。</p>
          ) : (
            <>
              {data.out.pending.length > 0 && (
                <button className="notice" onClick={() => navigate('/inbox')}>
                  ⇩ 受信箱で確認待ちが {data.out.pending.length}件 あります ›
                </button>
              )}
              <ul className="list">
                {data.out.proposals
                  .slice()
                  .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                  .map((p) => {
                    const st = statusOf(p, data.out!);
                    const e = data.eps.find((x) => x.id === p.episodeId);
                    return (
                      <li key={p.id}>
                        <button className="list-btn" onClick={() => navigate(slotHref(p.episodeId, p.kind, p.page))}>
                          <span className="list-main">
                            <span className="hit-head">
                              <span className={`chip ${st.cls}`}>{st.label}</span>
                              <span className="list-title">{p.ai}の案</span>
                            </span>
                            <span className="list-sub">
                              {e ? `第${e.number}話 ` : ''}
                              {p.page ? `${p.page}ページ ` : ''}
                              {KIND_LABEL[p.kind]}・{fmtDate(p.createdAt)}
                            </span>
                            <span className="hit-snippet">{p.content.replace(/\s+/g, ' ').slice(0, 60)}</span>
                          </span>
                          <span className="chev" aria-hidden>
                            ›
                          </span>
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </>
          )}
          {data.refs.length > 0 && (
            <div className="ref-status">
              <p className="field-label">送ったときに見せた正式版</p>
              {data.refs.map((x) => (
                <p key={x.slot} className={x.changed ? 'warn-text small' : 'small'}>
                  {x.label}：第{x.no}版{x.changed ? `（送ったあとに変わりました。いまは${x.currentNo ? `第${x.currentNo}版` : '正式版なし'}）` : '（いまも同じ）'}
                </p>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card title="1. 頼みたいこと">
        <div className="field">
          <span className="field-label">依頼先</span>
          <div className="ai-picks" role="radiogroup" aria-label="依頼先">
            {AI_LIST.filter((a) => a !== '自分').map((a) => (
              <button key={a} type="button" role="radio" aria-checked={r.ai === a} className={r.ai === a ? 'pick on' : 'pick'} onClick={() => save({ ai: r.ai === a ? '' : a })}>
                {a}
              </button>
            ))}
          </div>
        </div>
        <textarea
          className="input textarea"
          rows={4}
          aria-label="頼みたいこと"
          value={instruction ?? r.instruction}
          onChange={(e) => {
            const v = e.target.value;
            setInstruction(v);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => save({ instruction: v }), 800);
          }}
          onBlur={() => instruction !== null && save({ instruction })}
          aria-describedby="req-instruction-note"
        />
        <p id="req-instruction-note" className="muted small req-note">
          ↑ この枠は、自分で自由に書くスペースです（書き換え・書き足しは任意）。最初に入っている文は見本で、ここに書いた内容がそのままAIへの依頼文に入ります。
        </p>
      </Card>

      {h.conflicts.length > 0 && (
        <Card title="⚠ どちらのルールを使いますか？">
          <p className="muted small">同じ項目のルールが重なっています。選ぶまで、どれも資料に入れません。</p>
          {h.conflicts.map((c) => (
            <div key={c.key} className="field" role="radiogroup" aria-label={`ルール「${c.title}」`}>
              <span className="field-label">「{c.title}」</span>
              {c.rules.map((x) => (
                <label key={x.id} className="check">
                  <input type="radio" name={`rule-${c.key}`} checked={r.ruleChoice[c.key] === x.id} onChange={() => save({ ruleChoice: { ...r.ruleChoice, [c.key]: x.id } })} />
                  <span>
                    {x.text}
                    <span className="muted small">（{ruleLevel(x)}）</span>
                  </span>
                </label>
              ))}
              <label className="check">
                <input type="radio" name={`rule-${c.key}`} checked={r.ruleChoice[c.key] === 'none'} onChange={() => save({ ruleChoice: { ...r.ruleChoice, [c.key]: 'none' } })} />
                <span>どれも使わない</span>
              </label>
            </div>
          ))}
        </Card>
      )}

      <Card title="2. 資料に入れるもの">
        {r.editedText !== null && <p className="warn-text small">全文を手で直しています。ここを変えても全文には反映されません（「自動で組み立て直す」で戻せます）。</p>}
        <ul className="sec-list">
          {SECTION_KEYS.map((k) => {
            const t = sectionText(h, k);
            const on = isOn(r.purpose, r.sections, k);
            return (
              <li key={k}>
                <label className={`check${t ? '' : ' muted'}`}>
                  <input type="checkbox" checked={on && !!t} disabled={!t} onChange={(e) => save({ sections: { ...r.sections, [k]: e.target.checked } })} />
                  <span>
                    {SECTION_LABEL[k]}
                    <span className="muted small">
                      {!t
                        ? '（まだありません）'
                        : k === 'official'
                          ? `（${h.officials.map((o) => `${o.label.replace(/（いまの正式版）/, '')} 第${o.no}版`).join('、')}）`
                          : k === 'cast'
                            ? `（${h.cast.map((c) => c.name).join('、')}）`
                            : ''}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {h.officials.length === 0 && r.purpose !== 'free' && r.purpose !== 'check' && <p className="muted small">参照できる正式版はまだありません（白紙から頼む形になります）。</p>}
      </Card>

      <Card title="3. 送る前に確認">
        {unresolved.length > 0 && <p className="warn-text small">重なったルール（{unresolved.map((c) => `「${c.title}」`).join('')}）がまだ選ばれていないので、入っていません。</p>}
        {editing ? (
          <>
            <textarea className="input textarea official-text" rows={16} aria-label="送る全文" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <div className="row-btns">
              <button className="btn" onClick={() => setEditing(false)}>
                やめる
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  await save({ editedText: draft });
                  setEditing(false);
                  toast('全文を直しました');
                }}
              >
                直した全文を使う
              </button>
            </div>
          </>
        ) : (
          <>
            <pre className="raw handoff" aria-label="送る全文">
              {text}
            </pre>
            <p className="muted small">{text.length.toLocaleString()}文字</p>
            <div className="row-btns left">
              <button className="btn small" onClick={() => (setDraft(text), setEditing(true))}>
                ✏️ 全文を手で直す
              </button>
              {r.editedText !== null && (
                <button className="btn small" onClick={() => setResetting(true)}>
                  自動で組み立て直す
                </button>
              )}
            </div>
          </>
        )}
      </Card>

      {!editing && (
        <div className="stack-btns">
          <button className="btn primary wide" onClick={() => send('copy')}>
            📋 プロンプトをコピー
          </button>
          <button className="btn wide" onClick={() => send('file')}>
            💾 .md ファイルで保存
          </button>
          <button className="link-btn danger-text" onClick={() => setDeleting(true)}>
            この依頼を削除
          </button>
        </div>
      )}

      {secrets && (
        <Confirm
          title="秘密の情報が入っていませんか？"
          message={
            <>
              次のようなものが見つかりました：{secrets.list.join('、')}。パスワードや鍵はAIに渡さないでください。「全文を手で直す」で消してから送るのがおすすめです。
            </>
          }
          okLabel="確認したので送る"
          danger
          onClose={() => setSecrets(null)}
          onOk={async () => {
            const f = secrets.then;
            setSecrets(null);
            await f();
          }}
        />
      )}
      {resetting && (
        <Confirm
          title="自動で組み立て直しますか？"
          message={<>手で直した全文は消え、いまの正式版・設定から組み立て直します。</>}
          okLabel="組み立て直す"
          onClose={() => setResetting(false)}
          onOk={async () => {
            setResetting(false);
            await save({ editedText: null });
          }}
        />
      )}
      {deleting && (
        <Confirm
          title="この依頼を削除しますか？"
          message={<>一時保管に移します。届いた案は消えません。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setDeleting(false)}
          onOk={async () => {
            await trashRequest(r.id);
            toast('一時保管に移しました');
            navigate('/requests', { replace: true });
          }}
        />
      )}
    </div>
  );
}

