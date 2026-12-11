import { useState } from 'react';
import { getWork } from '../db/repo';
import { MAX_IMAGE_BYTES, listChapters, listEpisodes, listWorkProposals, summarize, updateEpisode } from '../db/manga';
import { shrinkImage } from '../lib/shrink';
import { toStoredImage, type StoredImage } from '../lib/storedImage';
import { getOfficial } from '../db/official';
import { listForeshadows } from '../db/story';
import type { Episode, Foreshadow } from '../db/types';
import { navigate } from '../lib/router';
import { Card, Modal, toast, useAsync } from '../components/ui';
import { SlotChip, useObjectUrl } from '../components/slot';

type FlowView = 'text' | 'picture';
const VIEW_KEY = 'mmb.flowView';
function loadView(): FlowView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'picture' ? 'picture' : 'text';
  } catch {
    return 'text';
  }
}

/** 選んだ画像を縮めて、端末に保存できる形にする（長い辺1600px） */
async function prepareImage(f: File): Promise<StoredImage> {
  if (!f.type.startsWith('image/')) throw new Error('画像ファイルを選んでください。');
  if (f.size > MAX_IMAGE_BYTES) throw new Error('画像が大きすぎます（20MBまで）。');
  const r = await shrinkImage(f, 1600);
  return toStoredImage(r.blob);
}

/** ストーリー本文の冒頭（あらすじが無いときの代わり） */
function opening(text: string, max = 90): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 物語の流れ：第1話〜最終話のあらすじ・山場・伏線を1画面で上から下へ読む */
export function StoryFlowPage({ workId }: { workId: string }) {
  const { data, error, reload } = useAsync(async () => {
    const [work, eps, chapters, ps, fs] = await Promise.all([getWork(workId), listEpisodes(workId), listChapters(workId), listWorkProposals(workId), listForeshadows(workId)]);
    const sorted = [...eps].sort((a, b) => a.number - b.number);
    const openings = new Map<string, string>();
    await Promise.all(
      sorted.map(async (e) => {
        if (e.synopsis?.trim()) return;
        const o = await getOfficial(e.id, 'story', null).catch(() => null);
        if (o?.current?.content.trim()) openings.set(e.id, opening(o.current.content));
      }),
    );
    return { work, eps: sorted, chapters, ps, fs, openings };
  }, [workId]);
  const [editing, setEditing] = useState<Episode | null>(null);
  const [view, setViewState] = useState<FlowView>(loadView);
  const [viewing, setViewing] = useState<Episode | null>(null);
  const setView = (v: FlowView) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* 保存できなくても表示は切り替える */
    }
  };

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">読み込み中…</p>;
  const { work, eps, chapters, ps, fs, openings } = data;
  if (!work) return <p className="error">作品が見つかりません。</p>;

  const climaxes = eps.filter((e) => e.climax).length;
  const written = eps.filter((e) => e.synopsis?.trim()).length;
  const openFs = fs.filter((f) => f.status === 'planned' || f.status === 'planted').length;
  const chapterName = (e: Episode) => chapters.find((c) => c.id === e.chapterId)?.title ?? '';

  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate(`/works/${workId}`)}>
          {work.title}
        </button>
        <h2 className="ep-title">物語の流れ</h2>
        <p className="muted small flow-summary">
          全{eps.length}話・あらすじ {written}/{eps.length}・山場 {climaxes}・未回収の伏線 {openFs}
        </p>
      </div>

      {eps.length > 0 && (
        <div className="seg seg2" role="tablist" aria-label="見かた">
          {(
            [
              ['text', '文字で見る'],
              ['picture', `絵で見る（${eps.filter((e) => e.flowImage).length}/${eps.length}）`],
            ] as [FlowView, string][]
          ).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'seg-item on' : 'seg-item'} onClick={() => setView(k)}>
              {l}
            </button>
          ))}
        </div>
      )}

      {eps.length > 0 && view === 'picture' ? (
        <PictureGrid eps={eps} chapterName={chapterName} onOpen={setViewing} onChanged={reload} />
      ) : eps.length === 0 ? (
        <Card>
          <p className="muted small">まだ話がありません。作品の画面で話を追加すると、ここに第1話から順に並びます。</p>
          <button className="btn primary wide" onClick={() => navigate(`/works/${workId}`)}>
            作品の画面へ
          </button>
        </Card>
      ) : (
        <Card>
          <ol className="flow-line">
            {eps.map((e, i) => {
              const ch = chapterName(e);
              const showChapter = ch && (i === 0 || chapterName(eps[i - 1]) !== ch);
              const plant = fs.filter((f) => f.plantedEpisodeId === e.id && f.status !== 'dropped');
              const resolve = fs.filter((f) => f.resolveEpisodeId === e.id && f.status !== 'dropped');
              const story = summarize(
                ps.filter((p) => p.episodeId === e.id),
                'story',
                null,
                e,
              );
              return (
                <li key={e.id} className={e.climax ? 'flow-item climax' : 'flow-item'}>
                  {showChapter && <p className="flow-chapter">{ch}</p>}
                  <button className="flow-head" onClick={() => navigate(`/episodes/${e.id}`)}>
                    <span className="flow-title">
                      第{e.number}話{e.title && ` ${e.title}`}
                    </span>
                    <span className="chev" aria-hidden>
                      ›
                    </span>
                  </button>
                  <div className="flow-chips">
                    {e.climax && <span className="chip chip-climax">山場</span>}
                    <span className="muted small">ストーリー</span> <SlotChip s={story} />
                  </div>
                  {e.synopsis?.trim() ? (
                    <p className="flow-synopsis">{e.synopsis}</p>
                  ) : openings.get(e.id) ? (
                    <p className="flow-synopsis from-story">
                      <span className="flow-note">ストーリーの冒頭：</span>
                      {openings.get(e.id)}
                    </p>
                  ) : (
                    <p className="flow-synopsis empty-text">あらすじはまだありません</p>
                  )}
                  <FsLines plant={plant} resolve={resolve} />
                  <button className="link-btn small flow-edit" onClick={() => setEditing(e)}>
                    {e.synopsis?.trim() ? 'あらすじ・山場を直す' : 'あらすじを書く・山場を付ける'}
                  </button>
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      {viewing && (
        <PictureModal
          ep={viewing}
          onClose={() => setViewing(null)}
          onChanged={() => {
            setViewing(null);
            reload();
          }}
        />
      )}

      {editing && (
        <SynopsisEditor
          ep={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function FsLines({ plant, resolve }: { plant: Foreshadow[]; resolve: Foreshadow[] }) {
  if (plant.length + resolve.length === 0) return null;
  return (
    <div className="flow-fs">
      {plant.length > 0 && (
        <p className="small">
          <span className="flow-fs-label">張る</span>
          {plant.map((f) => f.title).join('、')}
        </p>
      )}
      {resolve.length > 0 && (
        <p className="small">
          <span className="flow-fs-label resolve">回収</span>
          {resolve.map((f) => `${f.title}${f.status === 'resolved' ? ' ✓' : ''}`).join('、')}
        </p>
      )}
    </div>
  );
}

/** あらすじ（2〜3行）と山場の印。話の設定と同じ値を直す */
export function SynopsisEditor({ ep, onClose, onSaved }: { ep: Episode; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState(ep.synopsis ?? '');
  const [climax, setClimax] = useState(!!ep.climax);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`第${ep.number}話のあらすじ`} onClose={onClose}>
      <label className="field">
        <span className="field-label">ひとことあらすじ（2〜3行）</span>
        <textarea className="input textarea" rows={4} value={text} placeholder="例：投稿が燃え広がる。トゲルが初登場。DAOちゃんが師匠に画面を見せる。" onChange={(e) => setText(e.target.value)} />
        <span className="muted small">「物語の流れ」に並ぶ文です。長いストーリー本文とは別に、短く書きます。{text.trim().length > 120 && `（いま${text.trim().length}字。短い方が一目で読めます）`}</span>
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
              await updateEpisode(ep.id, { synopsis: text, climax });
              toast('保存しました');
              onSaved();
            } catch (err) {
              toast(String((err as Error).message), 'error');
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

/** 絵で見る：話ごとの1枚を、第1話から順に2列で並べる */
function PictureGrid({ eps, chapterName, onOpen, onChanged }: { eps: Episode[]; chapterName: (e: Episode) => string; onOpen: (e: Episode) => void; onChanged: () => void }) {
  return (
    <>
      <p className="muted small">話ごとに、その話を表す画像を1枚入れられます（決めゴマ・表紙・扉絵など）。</p>
      <ol className="flow-grid">
        {eps.map((e, i) => {
          const ch = chapterName(e);
          const showChapter = ch && (i === 0 || chapterName(eps[i - 1]) !== ch);
          return [
            showChapter ? (
              <li key={`ch-${e.id}`} className="flow-grid-chapter">
                {ch}
              </li>
            ) : null,
            <li key={e.id} className="flow-tile">
              {e.flowImage ? <TileImage ep={e} onOpen={() => onOpen(e)} /> : <AddImageTile ep={e} onAdded={onChanged} />}
              <p className="flow-tile-label">
                {e.climax && <span className="chip chip-climax">山場</span>}
                <span>
                  第{e.number}話{e.title && ` ${e.title}`}
                </span>
              </p>
            </li>,
          ];
        })}
      </ol>
    </>
  );
}

function TileImage({ ep, onOpen }: { ep: Episode; onOpen: () => void }) {
  const url = useObjectUrl(ep.flowImage);
  return (
    <button className="flow-tile-img" onClick={onOpen} aria-label={`第${ep.number}話の画像を大きく見る`}>
      {url && <img src={url} alt={`第${ep.number}話の画像`} />}
    </button>
  );
}

/** 画像がまだない話：押すとそのまま画像を選べる */
function AddImageTile({ ep, onAdded }: { ep: Episode; onAdded: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <label className={busy ? 'flow-tile-add busy' : 'flow-tile-add'}>
      <span aria-hidden>＋</span>
      <span className="small">{busy ? '保存しています…' : '画像を入れる'}</span>
      <input
        className="visually-hidden"
        type="file"
        accept="image/*"
        aria-label={`第${ep.number}話の画像を入れる`}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setBusy(true);
          try {
            await updateEpisode(ep.id, { flowImage: await prepareImage(f) });
            toast(`第${ep.number}話に画像を入れました`);
            onAdded();
          } catch (err) {
            toast(String((err as Error).message), 'error');
          } finally {
            setBusy(false);
          }
        }}
      />
    </label>
  );
}

/** 大きく見る＋入れ替え・消す・話を開く */
function PictureModal({ ep, onClose, onChanged }: { ep: Episode; onClose: () => void; onChanged: () => void }) {
  const url = useObjectUrl(ep.flowImage);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  return (
    <Modal title={`第${ep.number}話${ep.title ? ` ${ep.title}` : ''}`} onClose={onClose}>
      {url && <img className="flow-big" src={url} alt={`第${ep.number}話の画像`} />}
      {ep.synopsis?.trim() && <p className="flow-synopsis">{ep.synopsis}</p>}
      <div className="row-btns">
        <button className="btn primary" onClick={() => navigate(`/episodes/${ep.id}`)}>
          この話を開く
        </button>
      </div>
      <div className="row-btns">
        <label className={busy ? 'btn file-btn busy' : 'btn file-btn'}>
          {busy ? '保存しています…' : '画像を入れ替える'}
          <input
            className="visually-hidden"
            type="file"
            accept="image/*"
            aria-label="画像を入れ替える"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setBusy(true);
              try {
                await updateEpisode(ep.id, { flowImage: await prepareImage(f) });
                toast('画像を入れ替えました');
                onChanged();
              } catch (err) {
                toast(String((err as Error).message), 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
        {confirmDel ? (
          <button
            className="btn danger"
            onClick={async () => {
              await updateEpisode(ep.id, { flowImage: null });
              toast('画像を外しました');
              onChanged();
            }}
          >
            本当に外す
          </button>
        ) : (
          <button className="btn" onClick={() => setConfirmDel(true)}>
            画像を外す
          </button>
        )}
      </div>
      {confirmDel && <p className="muted small">外すのは「物語の流れ」の画像だけです。話の中身・完成原稿はそのまま残ります。</p>}
    </Modal>
  );
}
