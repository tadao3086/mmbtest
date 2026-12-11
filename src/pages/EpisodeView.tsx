import { useEffect, useState } from 'react';
import { getEpisode, listChapters, listProposals, summarize, trashEpisode, updateEpisode } from '../db/manga';
import { listEpisodeManuscripts, publishEpisode, revisedSlots, slot, unpublishEpisode } from '../db/official';
import type { Manuscript } from '../db/types';
import CastCard from './CastCard';
import { EpisodeStory } from './StoryPages';
import { getWork } from '../db/repo';
import { KIND_LABEL, type Episode, type Proposal } from '../db/types';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';
import { ProposalImage, SlotChip, aiShort, useObjectUrl } from '../components/slot';
import { parseReturnFile, type ReturnFile } from '../lib/nameReturn';
import { importNameReturn, planNameImport, type ImportPlanRow } from '../db/nameImport';
import { ArrivedForEpisode, pagesLabel, useArrivals } from '../components/Arrivals';
import { clearArrived, loadArrived, targetOf, type ArrivedGroup } from '../db/blockingLink';
import AiSyncBar from '../components/AiSyncBar';
import { NextStepCard, progressOf } from '../components/NextStep';

export default function EpisodeView({ id }: { id: string }) {
  const { data, error, reload } = useAsync(async () => {
    const ep = await getEpisode(id);
    if (!ep) return { ep: undefined };
    const [work, proposals, manuscripts] = await Promise.all([getWork(ep.workId), listProposals(id), listEpisodeManuscripts(id)]);
    return { ep, work, proposals, manuscripts };
  }, [id]);
  const [mode, setMode] = useState<'list' | 'read'>('list');
  const [editing, setEditing] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const [askPublish, setAskPublish] = useState(false);
  const [importing, setImporting] = useState(false);
  const [arrived, setArrived] = useState<ArrivedGroup | null>(null);
  const [syncTick, setSyncTick] = useState(0);
  const arrivals = useArrivals(syncTick);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">読み込み中…</p>;
  if (!data.ep)
    return (
      <div className="empty">
        <p>この話は見つかりません（削除された可能性があります）。</p>
        <button className="btn primary" onClick={() => navigate('/works', { replace: true })}>
          作品一覧へ
        </button>
      </div>
    );
  const { ep, work, proposals, manuscripts } = data as { ep: Episode; work: { title: string } | undefined; proposals: Proposal[]; manuscripts: Manuscript[] };
  const pages = Array.from({ length: ep.pageCount }, (_, i) => i + 1);
  const story = summarize(proposals, 'story', null, ep);
  const decided = 1 + ep.pageCount * 2;
  // 正式版の数を種類ごとに（「2/9」だけだと何の数か分からないので内訳も出す）
  const tnDone = pages.filter((pg) => summarize(proposals, 'textname', pg, ep).official).length;
  const inDone = pages.filter((pg) => summarize(proposals, 'imagename', pg, ep).official).length;
  const adoptedCount = (story.official ? 1 : 0) + tnDone + inDone;
  const revised = revisedSlots(ep).length;
  const consideringCount = proposals.filter((p) => p.status === 'considering').length;
  const prog = progressOf(ep, proposals);
  const hereArrived = arrivals.groups.find((g) => targetOf(g) === ep.id);

  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate(`/works/${ep.workId}`)}>
          {work?.title ?? '作品'}
        </button>
        <h2 className="ep-title">
          第{ep.number}話{ep.title && <span className="ep-sub"> {ep.title}</span>}
        </h2>
        <p className="muted small">
          {ep.pageCount}ページ ・ 正式版あり {adoptedCount}/{decided} ・ 検討中の案 {consideringCount}
        </p>
        <p className="muted small">
          正式版の内訳：ストーリー {story.official ? 1 : 0}/1・テキストネーム {tnDone}/{ep.pageCount}・画像ネーム {inDone}/{ep.pageCount}
        </p>
        {ep.published && (
          <p className="pub-line">
            <span className="chip chip-pub">公開済み {fmtDate(ep.published.at)}</span>
            {revised > 0 && <span className="chip chip-considering">公開後に改稿 {revised}か所</span>}
          </p>
        )}
        <div className="row-btns left">
          <button className="btn small" onClick={() => setEditing(true)}>
            話の設定
          </button>
          <button className="btn small" onClick={() => setAskPublish(true)}>
            {ep.published ? '公開済みを取り消す' : '公開済みにする'}
          </button>
        </div>
      </div>

      <ArrivedForEpisode episodeId={ep.id} groups={arrivals.groups} onOpen={setArrived} />

      <NextStepCard
        ep={ep}
        p={prog}
        workTitle={work?.title ?? ''}
        proposals={proposals}
        onImport={() => (hereArrived ? setArrived(hereArrived) : setImporting(true))}
        onAiUpdated={() => setSyncTick((n) => n + 1)}
        tick={syncTick}
        link={{ linked: arrivals.linked, arrived: !!hereArrived }}
      />

      {/* Claude に頼む工程では、手順ガイドの中に「作品情報を更新」が出るので、帯は重ねて出さない */}
      {!(prog.next && prog.next.kind !== 'finalart') && <AiSyncBar workId={ep.workId} tick={syncTick} />}

      <div className="seg seg2" role="tablist" aria-label="表示">
        <button role="tab" aria-selected={mode === 'list'} className={mode === 'list' ? 'seg-item on' : 'seg-item'} onClick={() => setMode('list')}>
          採用の状況
        </button>
        <button role="tab" aria-selected={mode === 'read'} className={mode === 'read' ? 'seg-item on' : 'seg-item'} onClick={() => setMode('read')}>
          正式版を通して読む
        </button>
      </div>

      {mode === 'list' ? (
        <>
          <Card title="ストーリー（話全体）">
            <button className="slot-row" onClick={() => navigate(`/episodes/${ep.id}/story`)}>
              <span className="slot-name">ストーリー</span>
              <SlotChip s={story} />
              <span className="chev" aria-hidden>
                ›
              </span>
            </button>
          </Card>
          <Card title="ページごとのネームと完成原稿">
            <p className="flow-origin">画像ネームのコマ割り・人物・吹き出しは、ホーム画面の「M.BLOCKING」で作ります（流れの ③）。できたら下のボタンで取り込みます。</p>
            <button className="btn small wide import-btn" onClick={() => setImporting(true)}>
              📥 MANGA BLOCKINGから画像ネームを取り込む
            </button>
            <ul className="page-list">
              {pages.map((pg) => (
                <li key={pg} className="page-item">
                  <span className="page-no">{pg}p</span>
                  <span className="page-slots">
                    {(['textname', 'imagename', 'finalart'] as const).map((k) => (
                      <button key={k} className={prog.next?.kind === k && prog.next.page === pg ? 'slot-row compact now' : 'slot-row compact'} onClick={() => navigate(`/episodes/${ep.id}/p/${pg}/${k}`)} aria-label={`${pg}ページの${KIND_LABEL[k]}`}>
                        <span className="slot-name">{k === 'textname' ? 'テキスト' : k === 'imagename' ? '画像' : '完成'}</span>
                        <SlotChip s={summarize(proposals, k, pg, ep)} />
                      </button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      ) : (
        <ReadThrough ep={ep} proposals={proposals} manuscripts={manuscripts} pages={pages} />
      )}

      <CastCard workId={ep.workId} episodeId={ep.id} />

      <EpisodeStory ep={ep} />

      <Card title="削除">
        <p className="muted small">話を削除すると、この話の案もまとめて一時保管に移ります。設定から元に戻せます。</p>
        <button className="btn danger" onClick={() => setAskDelete(true)}>
          🗑 この話を削除
        </button>
      </Card>

      {importing && <ImportNameModal ep={ep} onClose={() => setImporting(false)} onDone={() => (setImporting(false), reload(), setSyncTick((n) => n + 1))} />}
      {arrived && <ImportNameModal ep={ep} preset={arrived} onClose={() => setArrived(null)} onDone={() => (setArrived(null), reload(), setSyncTick((n) => n + 1))} />}
      {editing && <EpisodeSettings ep={ep} onClose={() => setEditing(false)} onSaved={() => (setEditing(false), reload())} />}
      {askPublish && (
        <Confirm
          title={ep.published ? '公開済みを取り消しますか？' : '公開済みにしますか？'}
          message={
            ep.published ? (
              <>「公開済み」の印を外します。版の履歴は消えません。</>
            ) : (
              <>いまの正式版を「公開した版」として固定します。このあと直すと「改稿」として新しい版になり、公開した版はいつでも読めます。</>
            )
          }
          okLabel={ep.published ? '取り消す' : '公開済みにする'}
          onClose={() => setAskPublish(false)}
          onOk={async () => {
            try {
              if (ep.published) await unpublishEpisode(ep.id);
              else await publishEpisode(ep.id);
              toast(ep.published ? '公開済みを取り消しました' : '公開済みにしました');
              setAskPublish(false);
              reload();
            } catch (e) {
              toast(String((e as Error).message), 'error');
              setAskPublish(false);
            }
          }}
        />
      )}
      {askDelete && (
        <Confirm
          title="話を削除しますか？"
          message={<>第{ep.number}話と、その案をすべて一時保管に移します。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setAskDelete(false)}
          onOk={async () => {
            try {
              await trashEpisode(ep.id);
              toast('一時保管に移しました');
              navigate(`/works/${ep.workId}`, { replace: true });
            } catch (e) {
              toast(String((e as Error).message), 'error');
              setAskDelete(false);
            }
          }}
        />
      )}
    </div>
  );
}

/** 正式版だけを、ストーリー → 1ページ目 → … の順に通して表示。公開済みなら「公開した版」も読める */
function ReadThrough({ ep, proposals, manuscripts, pages }: { ep: Episode; proposals: Proposal[]; manuscripts: Manuscript[]; pages: number[] }) {
  const [which, setWhich] = useState<'current' | 'published'>('current');
  const [big, setBig] = useState<Proposal | null>(null);
  const ptr = which === 'published' && ep.published ? ep.published.versions : ep.official ?? {};
  const byId = new Map(manuscripts.map((m) => [m.id, m]));
  const get = (kind: 'story' | 'textname' | 'imagename', page: number | null) => {
    const id = ptr[slot(kind, page)];
    return id ? byId.get(id) ?? null : null;
  };
  const label = (m: Manuscript) => (
    <span className="chip chip-adopted">
      {m.sourceAi ? aiShort(m.sourceAi) : '自分'}・第{m.no}版
    </span>
  );
  const story = get('story', null);
  return (
    <div className="stack">
      {ep.published && (
        <div className="seg seg2" role="tablist" aria-label="読む版">
          <button role="tab" aria-selected={which === 'current'} className={which === 'current' ? 'seg-item on' : 'seg-item'} onClick={() => setWhich('current')}>
            いまの正式版
          </button>
          <button role="tab" aria-selected={which === 'published'} className={which === 'published' ? 'seg-item on' : 'seg-item'} onClick={() => setWhich('published')}>
            公開した版
          </button>
        </div>
      )}
      <Card title="ストーリー" right={story && label(story)}>
        {story ? <p className="prose">{story.content}</p> : <Missing to={`/episodes/${ep.id}/story`} />}
      </Card>
      {pages.map((pg) => {
        const t = get('textname', pg);
        const im = get('imagename', pg);
        const imSrc = im?.sourceProposalId ? proposals.find((p) => p.id === im.sourceProposalId) : undefined;
        return (
          <Card key={pg} title={`${pg}ページ`}>
            <div className="read-block">
              <div className="read-label">テキストネーム {t && label(t)}</div>
              {t ? <p className="prose">{t.content}</p> : <Missing to={`/episodes/${ep.id}/p/${pg}/textname`} />}
            </div>
            <div className="read-block">
              <div className="read-label">画像ネーム {im && label(im)}</div>
              {im ? (
                <>
                  {im.content.trim() && <p className="prose">{im.content}</p>}
                  {imSrc && <ProposalImage p={imSrc} className="read-img" onOpen={() => setBig(imSrc)} />}
                </>
              ) : (
                <Missing to={`/episodes/${ep.id}/p/${pg}/imagename`} />
              )}
            </div>
          </Card>
        );
      })}
      {big && <BigImage p={big} onClose={() => setBig(null)} />}
    </div>
  );
}

function Missing({ to }: { to: string }) {
  return (
    <button className="missing" onClick={() => navigate(to)}>
      正式版はまだありません（案を見る ›）
    </button>
  );
}

export function BigImage({ p, onClose }: { p: Proposal; onClose: () => void }) {
  const url = useObjectUrl(p.image);
  return (
    <Modal title={`画像ネーム（${p.ai}）`} onClose={onClose}>
      {url && <img className="big-img" src={url} alt="画像ネーム" />}
    </Modal>
  );
}

function EpisodeSettings({ ep, onClose, onSaved }: { ep: Episode; onClose: () => void; onSaved: () => void }) {
  const [num, setNum] = useState(String(ep.number));
  const [title, setTitle] = useState(ep.title);
  const [pages, setPages] = useState(String(ep.pageCount));
  const [chapterId, setChapterId] = useState(ep.chapterId ?? '');
  const [synopsis, setSynopsis] = useState(ep.synopsis ?? '');
  const [climax, setClimax] = useState(!!ep.climax);
  const chapters = useAsync(() => listChapters(ep.workId), [ep.workId]);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="話の設定" onClose={onClose}>
      <label className="field">
        <span className="field-label">第何話</span>
        <input className="input" inputMode="numeric" value={num} onChange={(e) => setNum(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">話のタイトル（任意）</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">ページ数</span>
        <input className="input" inputMode="numeric" value={pages} onChange={(e) => setPages(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">章（任意）</span>
        <select className="input" value={chapterId} onChange={(e) => setChapterId(e.target.value)} aria-label="章">
          <option value="">章なし</option>
          {chapters.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        {chapters.data?.length === 0 && <span className="muted small">章は作品の画面の「章」ボタンから作れます。</span>}
      </label>
      <label className="field">
        <span className="field-label">ひとことあらすじ（任意・2〜3行）</span>
        <textarea className="input textarea" rows={3} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} />
        <span className="muted small">作品の画面の「物語の流れ」に、第1話から順に並びます。</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={climax} onChange={(e) => setClimax(e.target.checked)} />
        <span>この話は山場</span>
      </label>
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
              await updateEpisode(ep.id, { number: toInt(num), title, pageCount: toInt(pages), chapterId: chapterId || null, synopsis, climax });
              toast('保存しました');
              onSaved();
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

/** 全角数字も受け付ける（iPhoneの日本語キーボード対策） */
export function toInt(s: string): number {
  const h = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s/g, '');
  return /^\d+$/.test(h) ? Number(h) : NaN;
}

/** MANGA BLOCKINGの「MANGA MASTER BASE へ送るファイル」を選び、各ページの画像ネームに検討中の案として入れる */
function ImportNameModal({ ep, preset, onClose, onDone }: { ep: Episode; preset?: ArrivedGroup; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<ReturnFile | null>(null);
  const [plan, setPlan] = useState<ImportPlanRow[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!preset);
  const adds = plan.filter((r) => r.action === 'add').length;
  // 画像が本当に開けるか、取り込む前に確かめる
  const check = async (parsed: ReturnFile) => {
    if (typeof createImageBitmap === 'function')
      for (const p of parsed.pages) {
        try {
          (await createImageBitmap(p.image)).close();
        } catch {
          throw new Error(`${p.page}ページの画像が開けません。MANGA BLOCKINGで、もう一度送ってください。`);
        }
      }
    setPlan(await planNameImport(ep.id, parsed));
    setFile(parsed);
  };
  // 受け渡し箱から届いたもの：開いたらすぐ読み込む
  useEffect(() => {
    if (!preset) return;
    let live = true;
    loadArrived(preset)
      .then((f) => (live ? check(f) : undefined))
      .catch((x) => {
        if (live) setErr((x as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);
  return (
    <Modal title={`第${ep.number}話に画像ネームを取り込む`} onClose={onClose}>
      {preset ? (
        <p className="muted small">
          MANGA BLOCKINGから届いた「{preset.projectName}」{pagesLabel(preset)}です。各ページの画像ネームに「検討中の案」として入ります（採用はページごとに選びます）。
        </p>
      ) : (
        <p className="muted small">MANGA BLOCKINGの書き出し画面で「MANGA MASTER BASE へ送るファイルを作る」を押して保存したファイルを選んでください。各ページの画像ネームに「検討中の案」として入ります（採用はページごとに選びます）。</p>
      )}
      {loading && <p className="small">読み込んでいます…</p>}
      {!preset && <input
        className="input file"
        type="file"
        accept=".json,application/json"
        aria-label="MANGA BLOCKINGのファイル"
        onChange={async (e) => {
          setErr('');
          setFile(null);
          setPlan([]);
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            await check(parseReturnFile(await f.text()));
          } catch (x) {
            setErr((x as Error).message);
          }
        }}
      />}
      {err && <p className="error small">{err}</p>}
      {file && (
        <>
          <p className="small">
            「{file.projectName || '（名前なし）'}」{file.pages.length}ページ → 第{ep.number}話（全{ep.pageCount}ページ）
          </p>
          <ul className="import-list">
            {file.pages.map((p) => {
              const row = plan.find((r) => r.page === p.page);
              return (
                <li key={p.page} className={row?.action === 'add' ? 'import-row' : 'import-row skip'}>
                  <ImportThumb blob={p.image} />
                  <span className="import-no">{p.page}p</span>
                  <span className="small">{row?.action === 'add' ? '取り込む' : row?.action === 'skip-out' ? `この話にないページ（全${ep.pageCount}ページ）` : '同じものが入っています'}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {preset && file && adds === 0 && (
        <button
          className="btn wide"
          onClick={async () => {
            await clearArrived(preset);
            toast('同じものが入っていたので、届いたものを片付けました');
            onDone();
          }}
        >
          届いたものを片付ける
        </button>
      )}
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          disabled={!file || adds === 0 || busy}
          onClick={async () => {
            if (!file) return;
            setBusy(true);
            try {
              const r = await importNameReturn(ep.id, file);
              if (preset) await clearArrived(preset); // 取り込めたら受け渡し箱から消す
              toast(`${r.added}ページ分を画像ネームの「検討中の案」として取り込みました`);
              onDone();
            } catch (x) {
              setErr((x as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {adds}ページ分を取り込む
        </button>
      </div>
    </Modal>
  );
}

function ImportThumb({ blob }: { blob: Blob }) {
  const url = useObjectUrl(blob);
  return url ? <img className="import-thumb" src={url} alt="画像ネーム" /> : <span className="import-thumb" />;
}
