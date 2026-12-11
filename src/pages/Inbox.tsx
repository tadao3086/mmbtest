import { useEffect, useMemo, useRef, useState } from 'react';
import { looksLikeRequestText } from '../lib/intake';
import { fileAllReady, fileInboxItem, ingest, listInbox, setInboxStatus, setInboxTarget, trashInboxItem } from '../db/inbox';
import { listWorks } from '../db/repo';
import { db } from '../db/db';
import { AI_LIST, INBOX_STATUS_LABEL, KIND_LABEL, type Episode, type InboxItem, type InboxKind, type InboxStatus, type Work } from '../db/types';
import { makeTemplate, splitReason } from '../lib/intake';
import { decisionCandidates, fileDecisionsFromInbox } from '../db/decisions';
import { memoryFromInbox } from '../db/memories';
import { aiStatus, pullAiInbox } from '../db/aiLink';
import { DECISION_LABEL, type DecisionStatus } from '../db/types';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, PagePicker, fmtDate, toast, useAsync } from '../components/ui';
import { DraftError, checkDraft, draftToNameToolFile } from '../lib/nameDraft';
import { saveFile } from '../lib/saveFile';
import { linkStatus, sendToBlocking } from '../db/blockingLink';

const KIND_NAME: Record<InboxKind, string> = { ...KIND_LABEL, other: 'メモ・議論（資料）', namedraft: '画像ネームの下書き（1話分）' };
type Tab = 'pending' | 'filed' | 'archived' | 'dismissed';

function useTargets() {
  return useAsync(async () => {
    const [works, episodes] = await Promise.all([listWorks(), (await db()).getAll('episodes') as Promise<Episode[]>]);
    return { works, episodes: episodes.sort((a, b) => a.number - b.number) };
  });
}

// iPhoneのショートカットから「/inbox#add=本文」で開かれたら、その本文を受け取る。
// #以降はサーバーに送られない。読んだらすぐ消して、再読み込みで二重に入らないようにする。
let handledHash = '';
export function takeAddFromHash(): string | null {
  const h = location.hash;
  if (!h.startsWith('#add=') || h === handledHash) return null;
  handledHash = h;
  history.replaceState(history.state, '', location.pathname + location.search);
  try {
    return decodeURIComponent(h.slice(5));
  } catch {
    return null;
  }
}

export default function Inbox() {
  const list = useAsync(async () => {
    // 決定事項まで登録し終えたメモが確認待ちに残っていたら、「資料」へ移す（前の版で残ったもの）
    const all = await listInbox();
    const done = all.filter((x) => x.status === 'pending' && x.kind === 'other' && x.decisionsFiledAt);
    for (const x of done) await setInboxStatus(x.id, 'archived');
    if (done.length) window.dispatchEvent(new Event('mmb-inbox-changed'));
    return done.length ? listInbox() : all;
  });
  // AIから直接届いたものは、受信箱を開いたら自動で受け取る（つながらなければ何もしない）
  const direct = useAsync(async () => {
    try {
      const st = await aiStatus();
      if (!st.ready || st.inbox === 0) return { got: 0, failed: 0 };
      return await pullAiInbox();
    } catch {
      return { got: 0, failed: 0 };
    }
  });
  const tg = useTargets();
  const [tab, setTab] = useState<Tab>('pending');
  const [pasting, setPasting] = useState(false);
  const [tpl, setTpl] = useState(false);
  const [editing, setEditing] = useState<InboxItem | null>(null);
  const [viewing, setViewing] = useState<InboxItem | null>(null);
  const [deleting, setDeleting] = useState<InboxItem | null>(null);
  const [filingDec, setFilingDec] = useState<InboxItem | null>(null);
  const [toMemory, setToMemory] = useState<InboxItem | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [askLink, setAskLink] = useState(false);
  // MANGA BLOCKING とつないであるか（連携コードが1つでもあるか）。つながらなければ「つないでいない」扱い
  const link = useAsync(async () => {
    try {
      const st = await linkStatus();
      return st.ready && st.codes.some((c) => !c.revokedAt);
    } catch {
      return false;
    }
  });
  const linked = !!link.data;
  const fileRef = useRef<HTMLInputElement>(null);
  const items = list.data ?? [];
  const count = (s: InboxStatus) => items.filter((x) => x.status === s).length;
  const shown = items.filter((x) => x.status === tab);
  const ready = items.filter((x) => x.status === 'pending' && !x.problems.length && x.episodeId && x.kind && x.kind !== 'other' && x.kind !== 'namedraft').length;
  const reload = () => (list.reload(), tg.reload());
  const canFile = (it: InboxItem) => it.status === 'pending' && !it.problems.length && !!it.episodeId && !!it.kind && it.kind !== 'other' && it.kind !== 'namedraft';
  // 案として登録して、その案の画面をそのまま開く（採用ボタンがすぐ押せる）
  const fileAndOpen = async (it: InboxItem) => {
    try {
      const f = await fileInboxItem(it.id);
      toast('検討中の案として登録しました。よければ「✓ 採用する」を押してください');
      try {
        sessionStorage.setItem('mmb-show-newest', '1');
      } catch {
        /* 保存できなくても登録はできている */
      }
      window.dispatchEvent(new Event('mmb-inbox-changed'));
      if (f.episodeId && f.kind) navigate(f.kind === 'story' ? `/episodes/${f.episodeId}/story` : `/episodes/${f.episodeId}/p/${f.page}/${f.kind}`);
      else reload();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    }
  };
  useEffect(() => {
    const d = direct.data;
    if (!d || (!d.got && !d.failed)) return;
    toast(`AIから届いた ${d.got}件を受け取りました${d.failed ? `（${d.failed}件は取り込めませんでした）` : ''}`);
    setTab('pending');
    reload();
    window.dispatchEvent(new Event('mmb-inbox-changed'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [direct.data]);

  const receive = async (text: string, from: string) => {
    if (!text.trim()) {
      toast(`${from}が空です。先にAIの答えをコピーしてください`, 'error');
      return;
    }
    try {
      const n = (await ingest(text)).length;
      toast(`${from}から ${n}件を受け取りました`);
      setTab('pending');
      reload();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    }
  };

  useEffect(() => {
    // 開いたとき・すでに開いている画面にショートカットから届いたとき
    const check = () => {
      const t = takeAddFromHash();
      if (t !== null) void receive(t, 'ショートカット');
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const label = (it: InboxItem) => {
    if (!tg.data) return '';
    const w = tg.data.works.find((x) => x.id === it.workId);
    const e = tg.data.episodes.find((x) => x.id === it.episodeId);
    const parts = [w?.title ?? '作品？', e ? `第${e.number}話` : '話？'];
    if (it.kind === 'textname' || it.kind === 'imagename') parts.push(it.page ? `${it.page}p` : 'ページ？');
    parts.push(it.kind ? KIND_NAME[it.kind] : '種類？');
    return it.kind === 'other' ? KIND_NAME.other : parts.join(' / ');
  };

  return (
    <div className="stack">
      <Card title="AIの出力を受け取る">
        <p className="muted small">
          AIの答えをコピーしてから「コピーした内容を取り込む」を押すだけで受け取れます。ファイル（.md・.txt・.json、まとめて選べます）も選べます。原文はそのまま残します。登録しても「検討中の案」になるだけで、正式版は変わりません。
        </p>
        <button
          className="btn primary wide"
          onClick={async () => {
            let text: string;
            try {
              text = await navigator.clipboard.readText();
            } catch {
              toast('コピーした内容を読めませんでした。貼り付け画面を開きます', 'error');
              setPasting(true);
              return;
            }
            await receive(text, 'コピーした内容');
          }}
        >
          📋 コピーした内容を取り込む
        </button>
        <div className="row-btns left">
          <button className="btn" onClick={() => setPasting(true)}>
            貼り付けて取り込む
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            ファイルを選ぶ
          </button>
          <button className="btn" onClick={() => setTpl(true)}>
            AIに渡すテンプレート
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".md,.markdown,.txt,.json,text/plain,text/markdown,application/json"
          className="visually-hidden"
          aria-label="取り込むファイル"
          onChange={async (e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            let n = 0;
            for (const f of files) {
              try {
                if (f.size > 5 * 1024 * 1024) throw new Error('5MBまでです');
                n += (await ingest(await f.text(), { fileName: f.name })).length;
              } catch (err) {
                toast(`${f.name}：${(err as Error).message}`, 'error');
              }
            }
            if (n) toast(`${n}件を受け取りました`);
            reload();
          }}
        />
      </Card>


      <div className="seg seg4" role="tablist" aria-label="受信箱の絞り込み">
        {(['pending', 'filed', 'archived', 'dismissed'] as Tab[]).map((s) => (
          <button key={s} role="tab" aria-selected={tab === s} className={tab === s ? 'seg-item on' : 'seg-item'} onClick={() => setTab(s)}>
            {s === 'pending' ? '確認待ち' : s === 'filed' ? '登録済み' : s === 'archived' ? '資料' : '片付け'} {count(s)}
          </button>
        ))}
      </div>

      {tab === 'pending' && ready > 0 && (
        <button
          className="btn primary wide"
          onClick={async () => {
            const r = await fileAllReady();
            toast(`${r.filed}件を検討中の案として登録しました`);
            reload();
          }}
        >
          振り分け先が決まっている {ready}件 をまとめて登録
        </button>
      )}

      {shown.length === 0 && (
        <Card>
          <p className="muted">{tab === 'pending' ? '確認待ちはありません。' : 'ここにはまだありません。'}</p>
        </Card>
      )}

      {shown.map((it) => {
        const isDraft = it.kind === 'namedraft';
        const isReady = !it.problems.length && !!it.episodeId && !!it.kind && it.kind !== 'other' && !isDraft;
        const draftOk = isDraft && !it.problems.length && !!it.episodeId;
        return (
          <section key={it.id} className="card inbox-item" aria-label={`受信：${it.title}`}>
            <div className="prop-head">
              <span className="ai-tag">{it.sourceAi}</span>
              <span className={`chip ${it.status === 'pending' ? (isReady ? 'chip-adopted' : 'chip-considering') : 'chip-none'}`}>
                {it.status === 'pending' ? (isReady ? '登録できます' : draftOk ? '送れます' : it.kind === 'other' && !it.problems.length ? 'メモ・議論' : '確認が必要') : INBOX_STATUS_LABEL[it.status]}
              </span>
              <span className="muted small prop-date">{fmtDate(it.createdAt)}</span>
            </div>
            <button type="button" className="list-title inbox-title-btn" onClick={() => setViewing(it)}>
              {it.title}
            </button>
            <p className="inbox-target">
              → {label(it)}
              {it.how === 'name' && <span className="muted small">（名前から判断）</span>}
            </p>
            {isDraft && <DraftSummary body={it.body} />}
            {looksLikeRequestText(it.raw) ? (
              <p className="warn-text small">⚠ これはAIに送る「依頼文」で、AIの返事ではありません。右の🗑で消してかまいません。AIに送って、返ってきた答えを取り込んでください。</p>
            ) : (
              it.problems.map((p) => (
                <p key={p} className="warn-text small">
                  ⚠ {p}
                </p>
              ))
            )}
            {(it.decisions.length > 0 || it.openQuestions.length > 0 || it.nextActions.length > 0 || (it.rejectedList?.length ?? 0) > 0) && (
              <div className="dec-line">
                <span className="muted small">
                  決定 {it.decisions.length}・未決 {it.openQuestions.length}・不採用 {it.rejectedList?.length ?? 0}・次の作業 {it.nextActions.length}
                  {it.decisionsFiledAt && `（${fmtDate(it.decisionsFiledAt)} 決定事項に登録済み）`}
                </span>
                <button className="btn small" onClick={() => setFilingDec(it)}>
                  {it.decisionsFiledAt ? 'もう一度登録' : '決定事項に登録'}
                </button>
              </div>
            )}
            <div className="prop-actions">
              <button className="btn small" onClick={() => setViewing(it)}>
                全文を読む
              </button>
              {isDraft && (
                <button
                  className={draftOk ? 'btn small adopt' : 'btn small'}
                  disabled={!draftOk || sending === it.id}
                  onClick={async () => {
                    const ep = tg.data?.episodes.find((e) => e.id === it.episodeId);
                    const w = ep && tg.data?.works.find((x) => x.id === ep.workId);
                    if (!ep || !w) return toast('振り分け先の話が見つかりません。振り分け先を決め直してください。', 'error');
                    if (!linked) return setAskLink(true);
                    setSending(it.id);
                    try {
                      const name = `${w.title} 第${ep.number}話`;
                      const r = draftToNameToolFile(it.body, name);
                      await sendToBlocking(name, { kind: 'name-project', workId: w.id, workTitle: w.title, episodeId: ep.id, episodeNumber: ep.number }, r.file);
                      if (it.status === 'pending') await setInboxStatus(it.id, 'archived');
                      toast('MANGA BLOCKINGへ送りました。MANGA BLOCKINGを開くと「届いた下書き」に出ます（この下書きは「資料」に移しました）');
                      reload();
                    } catch (e) {
                      toast(e instanceof DraftError ? e.message : `送れませんでした：${(e as Error).message}`, 'error');
                    } finally {
                      setSending(null);
                    }
                  }}
                >
                  {sending === it.id ? '送っています…' : 'MANGA BLOCKINGへ送る'}
                </button>
              )}
              {isDraft && (
                <button
                  className="btn small"
                  disabled={!draftOk}
                  onClick={async () => {
                    const ep = tg.data?.episodes.find((e) => e.id === it.episodeId);
                    const w = ep && tg.data?.works.find((x) => x.id === ep.workId);
                    if (!ep || !w) return toast('振り分け先の話が見つかりません。振り分け先を決め直してください。', 'error');
                    try {
                      const name = `${w.title} 第${ep.number}話`;
                      const r = draftToNameToolFile(it.body, name);
                      const fname = `${name}_画像ネーム下書き.json`.replace(/[\\/:*?"<>|\s]+/g, '_');
                      const how = await saveFile(new File([r.file], fname, { type: 'application/json' }));
                      if (how === 'cancelled') return;
                      if (it.status === 'pending') await setInboxStatus(it.id, 'archived');
                      toast('保存しました。MANGA BLOCKINGの「読み込み」で開いてください（この下書きは「資料」に移しました）');
                      reload();
                    } catch (e) {
                      toast(e instanceof DraftError ? e.message : `ファイルにできませんでした：${(e as Error).message}`, 'error');
                    }
                  }}
                >
                  ファイルで保存
                </button>
              )}
              {it.status === 'pending' && it.kind !== 'other' && !isDraft && (
                <button
                  className={isReady ? 'btn small adopt' : 'btn small'}
                  disabled={!isReady}
                  onClick={() => fileAndOpen(it)}
                >
                  案として登録
                </button>
              )}
              {it.status === 'pending' && (
                <button className="btn small" onClick={() => setEditing(it)}>
                  振り分け先
                </button>
              )}
              {it.kind === 'other' && it.status !== 'filed' && (
                <button className="btn small" onClick={() => setToMemory(it)}>
                  制作記憶に入れる
                </button>
              )}
              {it.status === 'filed' && it.episodeId && (
                <button
                  className="btn small"
                  onClick={() => navigate(it.kind === 'story' ? `/episodes/${it.episodeId}/story` : `/episodes/${it.episodeId}/p/${it.page}/${it.kind}`)}
                >
                  案を見る
                </button>
              )}
              {it.status === 'pending' && (
                <>
                  <button
                    className="btn small"
                    onClick={async () => {
                      await setInboxStatus(it.id, 'archived');
                      toast('資料として保管しました');
                      reload();
                    }}
                  >
                    資料にする
                  </button>
                  <button
                    className="btn small"
                    onClick={async () => {
                      await setInboxStatus(it.id, 'dismissed');
                      toast('片付けました');
                      reload();
                    }}
                  >
                    片付ける
                  </button>
                </>
              )}
              {(it.status === 'archived' || it.status === 'dismissed') && (
                <button
                  className="btn small"
                  onClick={async () => {
                    await setInboxStatus(it.id, 'pending');
                    reload();
                  }}
                >
                  確認待ちに戻す
                </button>
              )}
              <button className="btn small danger" aria-label="削除" onClick={() => setDeleting(it)}>
                🗑
              </button>
            </div>
          </section>
        );
      })}

      {pasting && <PasteModal onClose={() => setPasting(false)} onDone={() => (setPasting(false), reload())} />}
      {tpl && tg.data && <TemplateModal works={tg.data.works} episodes={tg.data.episodes} onClose={() => setTpl(false)} />}
      {editing && tg.data && <TargetModal item={editing} works={tg.data.works} episodes={tg.data.episodes} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), reload())} />}
      {toMemory && tg.data && <ToMemoryModal item={toMemory} works={tg.data.works} onClose={() => setToMemory(null)} onDone={() => (setToMemory(null), reload())} />}
      {filingDec && tg.data && <FileDecisionsModal item={filingDec} works={tg.data.works} episodes={tg.data.episodes} onClose={() => setFilingDec(null)} onDone={async () => {
            // メモ・議論は、決定事項に登録したら終わり：確認待ちから「資料」へ自動で移す（あとで読み返せる）
            const it = filingDec;
            setFilingDec(null);
            if (it.kind === 'other' && it.status === 'pending') {
              await setInboxStatus(it.id, 'archived');
              toast('決定事項に登録しました。このメモは「資料」に移しました');
              window.dispatchEvent(new Event('mmb-inbox-changed'));
            }
            reload();
          }} />}
      {askLink && (
        <Confirm
          title="MANGA BLOCKINGとまだつないでいません"
          message={<>はじめに1回だけ、連携コードを作ってMANGA BLOCKINGに貼ると、このボタンで送れるようになります。今は「ファイルで保存」でも渡せます。</>}
          okLabel="つなぎ方を見る"
          onClose={() => setAskLink(false)}
          onOk={() => {
            setAskLink(false);
            navigate('/blocking');
          }}
        />
      )}
      {viewing && (
        <Modal title="全文" onClose={() => setViewing(null)}>
          <p className="muted small">
            {viewing.fileName ?? '貼り付け'}・{fmtDate(viewing.createdAt)}
          </p>
          <pre className="raw">{viewing.raw}</pre>
          {canFile(viewing) && (
            <button className="btn primary wide" onClick={() => (setViewing(null), fileAndOpen(viewing))}>
              案として登録して、採用の画面を開く
            </button>
          )}
        </Modal>
      )}
      {deleting && (
        <Confirm
          title="受信したものを削除しますか？"
          message={<>「{deleting.title}」を一時保管に移します。登録済みの案は消えません。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setDeleting(null)}
          onOk={async () => {
            await trashInboxItem(deleting.id);
            setDeleting(null);
            toast('一時保管に移しました');
            reload();
          }}
        />
      )}
    </div>
  );
}

function PasteModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('');
  const [ai, setAi] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="貼り付けて取り込む" onClose={onClose}>
      <div className="field">
        <span className="field-label">どのAIの出力？（見出しに書かれていればそちらを使います）</span>
        <div className="ai-picks" role="radiogroup" aria-label="AI">
          {AI_LIST.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={ai === a} className={ai === a ? 'pick on' : 'pick'} onClick={() => setAi(ai === a ? '' : a)}>
              {a}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span className="field-label">AIの出力</span>
        <textarea className="input textarea" rows={10} value={text} onChange={(e) => setText(e.target.value)} aria-label="AIの出力" placeholder="--- で囲んだ見出しがあれば、作品・話・ページ・種類が自動で決まります" />
      </label>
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
              const items = await ingest(text, { ai });
              const ok = items.filter((x) => !x.problems.length).length;
              toast(`${items.length}件を受け取りました${items.length - ok ? `（確認が必要 ${items.length - ok}件）` : ''}`);
              onDone();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          取り込む
        </button>
      </div>
    </Modal>
  );
}

/** 作品・話・ページ・種類を選ぶ（受信箱の振り分けと、テンプレート作りで共通） */
function TargetFields({
  works,
  episodes,
  v,
  onChange,
}: {
  works: Work[];
  episodes: Episode[];
  v: { workId: string; episodeId: string; page: string; kind: InboxKind | '' };
  onChange: (v: { workId: string; episodeId: string; page: string; kind: InboxKind | '' }) => void;
}) {
  const eps = episodes.filter((e) => e.workId === v.workId);
  const ep = eps.find((e) => e.id === v.episodeId);
  return (
    <>
      <label className="field">
        <span className="field-label">種類</span>
        <select className="input" value={v.kind} onChange={(e) => onChange({ ...v, kind: e.target.value as InboxKind | '' })} aria-label="種類">
          <option value="">選ぶ</option>
          {(Object.keys(KIND_NAME) as InboxKind[]).filter((k) => k !== 'finalart').map((k) => (
            <option key={k} value={k}>
              {KIND_NAME[k]}
            </option>
          ))}
        </select>
      </label>
      {v.kind !== 'other' && (
        <>
          <label className="field">
            <span className="field-label">作品</span>
            <select className="input" value={v.workId} onChange={(e) => onChange({ ...v, workId: e.target.value, episodeId: '' })} aria-label="作品">
              <option value="">選ぶ</option>
              {works.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">話</span>
            <select className="input" value={v.episodeId} onChange={(e) => onChange({ ...v, episodeId: e.target.value, page: '' })} aria-label="話" disabled={!v.workId}>
              <option value="">選ぶ</option>
              {eps.map((e) => (
                <option key={e.id} value={e.id}>
                  第{e.number}話{e.title ? ` ${e.title}` : ''}
                </option>
              ))}
            </select>
          </label>
          {(v.kind === 'textname' || v.kind === 'imagename') && (
            <div className="field">
              <span className="field-label">ページ</span>
              <PagePicker count={ep?.pageCount ?? null} value={v.page} onChange={(page) => onChange({ ...v, page })} />
            </div>
          )}
        </>
      )}
    </>
  );
}

function TargetModal({ item, works, episodes, onClose, onSaved }: { item: InboxItem; works: Work[]; episodes: Episode[]; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ workId: item.workId ?? '', episodeId: item.episodeId ?? '', page: item.page ? String(item.page) : '', kind: (item.kind ?? '') as InboxKind | '' });
  return (
    <Modal title="振り分け先を決める" onClose={onClose}>
      {Object.keys(item.declared).length > 0 && (
        <p className="muted small">
          原文の見出し：{Object.entries(item.declared)
            .map(([k, val]) => `${k}=${val}`)
            .join('、')}
        </p>
      )}
      <TargetFields works={works} episodes={episodes} v={v} onChange={setV} />
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          onClick={async () => {
            const r = await setInboxTarget(item.id, { workId: v.workId || undefined, episodeId: v.episodeId || undefined, page: v.page ? Number(v.page) : null, kind: v.kind || null });
            toast(r.problems.length ? `まだ確認が必要です：${r.problems[0]}` : '振り分け先を決めました', r.problems.length ? 'error' : 'ok');
            onSaved();
          }}
        >
          決める
        </button>
      </div>
    </Modal>
  );
}

function TemplateModal({ works, episodes, onClose }: { works: Work[]; episodes: Episode[]; onClose: () => void }) {
  const [v, setV] = useState({ workId: works[0]?.id ?? '', episodeId: '', page: '', kind: 'textname' as InboxKind | '' });
  const text = useMemo(() => {
    const w = works.find((x) => x.id === v.workId);
    const e = episodes.find((x) => x.id === v.episodeId);
    if (!w || !v.kind) return '';
    return makeTemplate({ workId: w.id, workTitle: w.title, episodeId: e?.id, episodeNumber: e?.number, page: v.page ? Number(v.page) : null, kind: v.kind });
  }, [v, works, episodes]);
  return (
    <Modal title="AIに渡すテンプレート" onClose={onClose}>
      <p className="muted small">AIへの依頼文の最後に貼ると、返ってきた答えの振り分け先（作品・話・ページ・種類）が自動で決まります。</p>
      <TargetFields works={works} episodes={episodes} v={v} onChange={setV} />
      {text && <pre className="raw">{text}</pre>}
      <div className="row-btns">
        <button
          className="btn primary"
          disabled={!text}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              toast('コピーしました。AIへの依頼文に貼ってください');
            } catch {
              toast('コピーできませんでした。上の文を長押ししてコピーしてください', 'error');
            }
          }}
        >
          コピー
        </button>
      </div>
    </Modal>
  );
}

/** 受信箱の1件の「決定・未決・不採用・次の作業」から、印を付けた行だけを決定事項に登録する（本人の承認） */
function FileDecisionsModal({ item, works, episodes, onClose, onDone }: { item: InboxItem; works: Work[]; episodes: Episode[]; onClose: () => void; onDone: () => void }) {
  const [workId, setWorkId] = useState(item.workId ?? '');
  const [rows, setRows] = useState(() => decisionCandidates(item, splitReason).map((r) => ({ ...r, on: true, episodeId: item.episodeId ?? '' })));
  const [busy, setBusy] = useState(false);
  const eps = episodes.filter((e) => e.workId === workId);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const n = rows.filter((r) => r.on && r.text.trim()).length;
  return (
    <Modal title="決定事項に登録" onClose={onClose}>
      <p className="muted small">印を付けた行だけを登録します。種類・文・理由は直せます。出典として、この受信箱の原文とつないでおきます。</p>
      <label className="field">
        <span className="field-label">作品</span>
        <select className="input" aria-label="作品" value={workId} onChange={(e) => (setWorkId(e.target.value), setRows(rows.map((r) => ({ ...r, episodeId: '' }))))}>
          <option value="">選ぶ</option>
          {works.map((w) => (
            <option key={w.id} value={w.id}>
              {w.title}
            </option>
          ))}
        </select>
      </label>
      <ul className="dec-rows">
        {rows.map((r, i) => (
          <li key={i} className={r.on ? 'dec-row on' : 'dec-row'}>
            <label className="check">
              <input type="checkbox" checked={r.on} onChange={(e) => set(i, { on: e.target.checked })} />
              <span>登録する</span>
            </label>
            <select className="input" aria-label={`${i + 1}行目の種類`} value={r.status} onChange={(e) => set(i, { status: e.target.value as DecisionStatus })}>
              {(['decided', 'open', 'rejected', 'next'] as DecisionStatus[]).map((s) => (
                <option key={s} value={s}>
                  {DECISION_LABEL[s]}
                </option>
              ))}
            </select>
            <textarea className="input textarea" rows={2} aria-label={`${i + 1}行目の内容`} value={r.text} onChange={(e) => set(i, { text: e.target.value })} />
            <input className="input" aria-label={`${i + 1}行目の理由`} placeholder="理由（任意）" value={r.reason} onChange={(e) => set(i, { reason: e.target.value })} />
            {eps.length > 0 && (
              <select className="input" aria-label={`${i + 1}行目の関係する話`} value={r.episodeId} onChange={(e) => set(i, { episodeId: e.target.value })}>
                <option value="">作品全体</option>
                {eps.map((e) => (
                  <option key={e.id} value={e.id}>
                    第{e.number}話{e.title ? ` ${e.title}` : ''}
                  </option>
                ))}
              </select>
            )}
          </li>
        ))}
      </ul>
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={busy || !workId || n === 0}
          onClick={async () => {
            setBusy(true);
            try {
              const out = await fileDecisionsFromInbox(
                item.id,
                workId,
                rows.filter((r) => r.on && r.text.trim()).map((r) => ({ status: r.status, text: r.text, reason: r.reason, episodeId: r.episodeId || null })),
              );
              toast(`${out.length}件を決定事項に登録しました`);
              onDone();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          {n}件を登録
        </button>
      </div>
    </Modal>
  );
}

/** 受信箱の1件を「承認待ち」の制作記憶にする（承認は制作記憶の画面で） */
function ToMemoryModal({ item, works, onClose, onDone }: { item: InboxItem; works: Work[]; onClose: () => void; onDone: () => void }) {
  const [workId, setWorkId] = useState(item.workId ?? '');
  return (
    <Modal title="制作記憶に入れる" onClose={onClose}>
      <p className="muted small">「承認待ち」として入ります。制作記憶の画面で中身を確かめて承認すると、引き継ぎ資料に使われます。原文は受信箱にも残ります。</p>
      <label className="field">
        <span className="field-label">作品</span>
        <select className="input" aria-label="作品" value={workId} onChange={(e) => setWorkId(e.target.value)}>
          <option value="">選ぶ</option>
          {works.map((w) => (
            <option key={w.id} value={w.id}>
              {w.title}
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
          disabled={!workId}
          onClick={async () => {
            try {
              await memoryFromInbox(item.id, workId);
              await setInboxStatus(item.id, 'archived');
              toast('制作記憶に入れました（承認待ち）。受信箱の原文は資料庫に移しました');
              onDone();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            }
          }}
        >
          入れる
        </button>
      </div>
    </Modal>
  );
}

/** 画像ネームの下書き：何ページ・誰が出るかをひと目で */
function DraftSummary({ body }: { body: string }) {
  const { draft, problems } = useMemo(() => checkDraft(body), [body]);
  if (problems.length || !draft) return null;
  const pages = [...draft.pages].sort((a, b) => a.page - b.page);
  const panels = pages.reduce((n, p) => n + p.rows.reduce((m, r) => m + r.panels.length, 0), 0);
  return (
    <p className="small muted">
      {pages.length}ページ（{pages.map((p) => p.page).join('・')}p）・コマ{panels}・キャラ {draft.characters.map((c) => `${c.id}＝${c.name}`).join('、') || 'なし'}
    </p>
  );
}
