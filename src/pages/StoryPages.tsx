import { checkWork } from '../db/check';
import { listMemories } from '../db/memories';
import { listRules } from '../db/rules';
import { listDecisions } from '../db/decisions';
import { useMemo, useState } from 'react';
import { getWork } from '../db/repo';
import { listEpisodes } from '../db/manga';
import { listCharRefs, resolveRef } from '../db/charrefs';
import { latestSnapshot } from '../db/charbase';
import {
  createForeshadow,
  createTimelineEvent,
  listForeshadows,
  listTimeline,
  moveTimelineEvent,
  trashStoryItem,
  updateForeshadow,
  updateTimelineEvent,
  foreshadowWarnings,
  type ForeshadowInput,
} from '../db/story';
import { FORESHADOW_STATUS_LABEL, type Episode, type Foreshadow, type ForeshadowStatus, type TimelineEvent } from '../db/types';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, toast, useAsync } from '../components/ui';
import { toInt } from './EpisodeView';

/** 作品の話・登場キャラ（名前つき）をまとめて読む */
function useWorkContext(workId: string) {
  return useAsync(async () => {
    const [work, episodes, refs, snap] = await Promise.all([getWork(workId), listEpisodes(workId), listCharRefs(workId), latestSnapshot()]);
    const cast = new Map<string, string>();
    for (const r of refs) if (!cast.has(r.characterId)) cast.set(r.characterId, resolveRef(r, snap).name);
    return { work, episodes, cast };
  }, [workId]);
}

const epLabel = (eps: Episode[], id: string | null, page: number | null) => {
  if (!id) return null;
  const e = eps.find((x) => x.id === id);
  return e ? `第${e.number}話${page ? ` ${page}p` : ''}` : '（削除された話）';
};

// ---------- 伏線 ----------
type FsFilter = 'open' | 'resolved' | 'dropped' | 'all';

export function ForeshadowPage({ workId }: { workId: string }) {
  const ctx = useWorkContext(workId);
  const list = useAsync(() => listForeshadows(workId), [workId]);
  const [filter, setFilter] = useState<FsFilter>('open');
  const [editing, setEditing] = useState<Foreshadow | 'new' | null>(null);
  if (!ctx.data || !list.data) return <p className="muted">読み込み中…</p>;
  const { work, episodes, cast } = ctx.data;
  if (!work) return <p className="error">作品が見つかりません。</p>;
  const all = list.data;
  const count = (st: ForeshadowStatus[]) => all.filter((f) => st.includes(f.status)).length;
  const shown = all.filter((f) => (filter === 'all' ? true : filter === 'open' ? f.status === 'planned' || f.status === 'planted' : f.status === filter));
  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate(`/works/${workId}`)}>
          {work.title}
        </button>
        <h2 className="ep-title">伏線</h2>
      </div>
      <div className="seg seg4" role="tablist" aria-label="伏線の絞り込み">
        {(
          [
            ['open', `未回収 ${count(['planned', 'planted'])}`],
            ['resolved', `回収済み ${count(['resolved'])}`],
            ['dropped', `やめた ${count(['dropped'])}`],
            ['all', `すべて ${all.length}`],
          ] as [FsFilter, string][]
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? 'seg-item on' : 'seg-item'} onClick={() => setFilter(k)}>
            {l}
          </button>
        ))}
      </div>
      <button className="btn primary wide" onClick={() => setEditing('new')}>
        ＋ 伏線を追加
      </button>
      {shown.length === 0 && (
        <Card>
          <p className="muted">ここにはまだありません。</p>
        </Card>
      )}
      {shown.map((f) => {
        const warns = foreshadowWarnings(f, episodes);
        return (
          <button key={f.id} className="card story-item" onClick={() => setEditing(f)}>
            <span className="story-head">
              <span className="list-title">{f.title}</span>
              <span className={`chip fs-${f.status}`}>{FORESHADOW_STATUS_LABEL[f.status]}</span>
            </span>
            <span className="list-sub">
              張る：{epLabel(episodes, f.plantedEpisodeId, f.plantedPage) ?? '未定'} → 回収：{epLabel(episodes, f.resolveEpisodeId, f.resolvePage) ?? '未定'}
            </span>
            {f.characterIds.length > 0 && <span className="list-sub">キャラ：{f.characterIds.map((id) => cast.get(id) ?? '（作品にいないキャラ）').join('・')}</span>}
            {f.detail.trim() && <span className="story-detail">{f.detail}</span>}
            {warns.map((w) => (
              <span key={w} className="warn-text small">
                ⚠ {w}
              </span>
            ))}
          </button>
        );
      })}
      {editing && (
        <ForeshadowEditor
          workId={workId}
          item={editing === 'new' ? null : editing}
          episodes={episodes}
          cast={cast}
          onClose={() => setEditing(null)}
          onSaved={() => (setEditing(null), list.reload())}
        />
      )}
    </div>
  );
}

function EpisodeSelect({ label, episodes, value, onChange }: { label: string; episodes: Episode[]; value: string | null; onChange: (v: string | null) => void }) {
  return (
    <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={label}>
      <option value="">未定</option>
      {episodes.map((e) => (
        <option key={e.id} value={e.id}>
          第{e.number}話{e.title ? ` ${e.title}` : ''}
        </option>
      ))}
    </select>
  );
}

function CastChecks({ cast, value, onChange }: { cast: Map<string, string>; value: string[]; onChange: (v: string[]) => void }) {
  if (cast.size === 0) return <p className="muted small">作品の「登場キャラ」にキャラを入れると、ここで選べます。</p>;
  return (
    <div className="ai-picks" role="group" aria-label="関係するキャラ">
      {[...cast.entries()].map(([id, name]) => {
        const on = value.includes(id);
        return (
          <button key={id} type="button" role="checkbox" aria-checked={on} className={on ? 'pick on' : 'pick'} onClick={() => onChange(on ? value.filter((x) => x !== id) : [...value, id])}>
            {name}
          </button>
        );
      })}
    </div>
  );
}

function ForeshadowEditor({
  workId,
  item,
  episodes,
  cast,
  onClose,
  onSaved,
}: {
  workId: string;
  item: Foreshadow | null;
  episodes: Episode[];
  cast: Map<string, string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [v, setV] = useState({
    title: item?.title ?? '',
    detail: item?.detail ?? '',
    status: item?.status ?? ('planned' as ForeshadowStatus),
    plantedEpisodeId: item?.plantedEpisodeId ?? null,
    plantedPage: item?.plantedPage ? String(item.plantedPage) : '',
    resolveEpisodeId: item?.resolveEpisodeId ?? null,
    resolvePage: item?.resolvePage ? String(item.resolvePage) : '',
    characterIds: item?.characterIds ?? [],
  });
  const [deleting, setDeleting] = useState(false);
  const page = (s: string) => (s.trim() ? toInt(s) : null);
  const save = async () => {
    const input: ForeshadowInput & { title: string } = {
      title: v.title,
      detail: v.detail,
      status: v.status,
      plantedEpisodeId: v.plantedEpisodeId,
      plantedPage: page(v.plantedPage),
      resolveEpisodeId: v.resolveEpisodeId,
      resolvePage: page(v.resolvePage),
      characterIds: v.characterIds,
    };
    try {
      if (item) await updateForeshadow(item.id, input);
      else await createForeshadow(workId, input);
      toast('保存しました');
      onSaved();
    } catch (e) {
      toast(String((e as Error).message), 'error');
    }
  };
  return (
    <Modal title={item ? '伏線を直す' : '伏線を追加'} onClose={onClose}>
      <label className="field">
        <span className="field-label">伏線（ひとことで）</span>
        <input className="input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="例：師匠の古い写真" aria-label="伏線の名前" />
      </label>
      <label className="field">
        <span className="field-label">内容・回収のしかた</span>
        <textarea className="input textarea" rows={3} value={v.detail} onChange={(e) => setV({ ...v, detail: e.target.value })} aria-label="内容" />
      </label>
      <div className="field">
        <span className="field-label">状態</span>
        <div className="seg seg4" role="radiogroup" aria-label="状態">
          {(Object.keys(FORESHADOW_STATUS_LABEL) as ForeshadowStatus[]).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={v.status === s} className={v.status === s ? 'seg-item on' : 'seg-item'} onClick={() => setV({ ...v, status: s })}>
              {FORESHADOW_STATUS_LABEL[s]}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="field-label">張る話・ページ</span>
        <div className="ep-page">
          <EpisodeSelect label="張る話" episodes={episodes} value={v.plantedEpisodeId} onChange={(x) => setV({ ...v, plantedEpisodeId: x })} />
          <input className="input" inputMode="numeric" value={v.plantedPage} onChange={(e) => setV({ ...v, plantedPage: e.target.value })} placeholder="p" aria-label="張るページ" />
        </div>
      </div>
      <div className="field">
        <span className="field-label">回収する話・ページ</span>
        <div className="ep-page">
          <EpisodeSelect label="回収する話" episodes={episodes} value={v.resolveEpisodeId} onChange={(x) => setV({ ...v, resolveEpisodeId: x })} />
          <input className="input" inputMode="numeric" value={v.resolvePage} onChange={(e) => setV({ ...v, resolvePage: e.target.value })} placeholder="p" aria-label="回収するページ" />
        </div>
      </div>
      <div className="field">
        <span className="field-label">関係するキャラ</span>
        <CastChecks cast={cast} value={v.characterIds} onChange={(x) => setV({ ...v, characterIds: x })} />
      </div>
      <div className="row-btns">
        {item && (
          <button className="btn danger" onClick={() => setDeleting(true)}>
            🗑 削除
          </button>
        )}
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button className="btn primary" onClick={save}>
          保存
        </button>
      </div>
      {deleting && item && (
        <Confirm
          title="伏線を削除しますか？"
          message={<>「{item.title}」を一時保管に移します。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setDeleting(false)}
          onOk={async () => {
            await trashStoryItem('foreshadows', item.id);
            toast('一時保管に移しました');
            onSaved();
          }}
        />
      )}
    </Modal>
  );
}

// ---------- 時系列 ----------
export function TimelinePage({ workId }: { workId: string }) {
  const ctx = useWorkContext(workId);
  const list = useAsync(() => listTimeline(workId), [workId]);
  const [editing, setEditing] = useState<TimelineEvent | 'new' | null>(null);
  if (!ctx.data || !list.data) return <p className="muted">読み込み中…</p>;
  const { work, episodes, cast } = ctx.data;
  if (!work) return <p className="error">作品が見つかりません。</p>;
  const events = list.data;
  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate(`/works/${workId}`)}>
          {work.title}
        </button>
        <h2 className="ep-title">時系列</h2>
        <p className="muted small">作中の出来事を、起きた順に並べます。話の順番と違ってもかまいません（回想など）。</p>
      </div>
      <button className="btn primary wide" onClick={() => setEditing('new')}>
        ＋ 出来事を追加
      </button>
      {events.length === 0 && (
        <Card>
          <p className="muted">まだありません。</p>
        </Card>
      )}
      <ol className="timeline">
        {events.map((ev, i) => (
          <li key={ev.id} className="tl-item">
            <span className="tl-dot" aria-hidden />
            <div className="tl-body">
              <button className="tl-main" onClick={() => setEditing(ev)}>
                {ev.when && <span className="tl-when">{ev.when}</span>}
                <span className="list-title">{ev.title}</span>
                {ev.detail.trim() && <span className="story-detail">{ev.detail}</span>}
                {ev.episodeIds.length > 0 && <span className="list-sub">話：{ev.episodeIds.map((id) => epLabel(episodes, id, null)).join('・')}</span>}
                {ev.characterIds.length > 0 && <span className="list-sub">キャラ：{ev.characterIds.map((id) => cast.get(id) ?? '（作品にいないキャラ）').join('・')}</span>}
              </button>
              <span className="tl-move">
                <button className="btn small" disabled={i === 0} aria-label={`「${ev.title}」を前へ`} onClick={async () => (await moveTimelineEvent(ev.id, -1), list.reload())}>
                  ↑
                </button>
                <button className="btn small" disabled={i === events.length - 1} aria-label={`「${ev.title}」を後ろへ`} onClick={async () => (await moveTimelineEvent(ev.id, 1), list.reload())}>
                  ↓
                </button>
              </span>
            </div>
          </li>
        ))}
      </ol>
      {editing && (
        <TimelineEditor
          workId={workId}
          item={editing === 'new' ? null : editing}
          episodes={episodes}
          cast={cast}
          onClose={() => setEditing(null)}
          onSaved={() => (setEditing(null), list.reload())}
        />
      )}
    </div>
  );
}

function TimelineEditor({
  workId,
  item,
  episodes,
  cast,
  onClose,
  onSaved,
}: {
  workId: string;
  item: TimelineEvent | null;
  episodes: Episode[];
  cast: Map<string, string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [v, setV] = useState({
    when: item?.when ?? '',
    title: item?.title ?? '',
    detail: item?.detail ?? '',
    episodeIds: item?.episodeIds ?? [],
    characterIds: item?.characterIds ?? [],
  });
  const [deleting, setDeleting] = useState(false);
  const epMap = useMemo(() => new Map(episodes.map((e) => [e.id, e])), [episodes]);
  return (
    <Modal title={item ? '出来事を直す' : '出来事を追加'} onClose={onClose}>
      <label className="field">
        <span className="field-label">作中の時（任意）</span>
        <input className="input" value={v.when} onChange={(e) => setV({ ...v, when: e.target.value })} placeholder="例：4月・入学式の朝" aria-label="作中の時" />
      </label>
      <label className="field">
        <span className="field-label">出来事</span>
        <input className="input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="例：DAOちゃんが転校してくる" aria-label="出来事" />
      </label>
      <label className="field">
        <span className="field-label">くわしく（任意）</span>
        <textarea className="input textarea" rows={3} value={v.detail} onChange={(e) => setV({ ...v, detail: e.target.value })} aria-label="くわしく" />
      </label>
      <div className="field">
        <span className="field-label">描かれる話</span>
        {episodes.length === 0 ? (
          <p className="muted small">話を追加すると選べます。</p>
        ) : (
          <div className="ai-picks" role="group" aria-label="描かれる話">
            {episodes.map((e) => {
              const on = v.episodeIds.includes(e.id);
              return (
                <button
                  key={e.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  className={on ? 'pick on' : 'pick'}
                  onClick={() => setV({ ...v, episodeIds: on ? v.episodeIds.filter((x) => x !== e.id) : [...v.episodeIds, e.id].sort((a, b) => (epMap.get(a)?.number ?? 0) - (epMap.get(b)?.number ?? 0)) })}
                >
                  第{e.number}話
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className="field">
        <span className="field-label">関係するキャラ</span>
        <CastChecks cast={cast} value={v.characterIds} onChange={(x) => setV({ ...v, characterIds: x })} />
      </div>
      <div className="row-btns">
        {item && (
          <button className="btn danger" onClick={() => setDeleting(true)}>
            🗑 削除
          </button>
        )}
        <button className="btn" onClick={onClose}>
          やめる
        </button>
        <button
          className="btn primary"
          onClick={async () => {
            try {
              if (item) await updateTimelineEvent(item.id, v);
              else await createTimelineEvent(workId, v);
              toast('保存しました');
              onSaved();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            }
          }}
        >
          保存
        </button>
      </div>
      {deleting && item && (
        <Confirm
          title="出来事を削除しますか？"
          message={<>「{item.title}」を一時保管に移します。</>}
          okLabel="一時保管に移す"
          danger
          onClose={() => setDeleting(false)}
          onOk={async () => {
            await trashStoryItem('timeline', item.id);
            toast('一時保管に移しました');
            onSaved();
          }}
        />
      )}
    </Modal>
  );
}

/** 作品画面に置く入口（件数つき） */
export function StoryLinks({ workId }: { workId: string }) {
  const { data } = useAsync(async () => {
    const mems = await listMemories(workId);
    const issues = await checkWork(workId);
    return {
      fs: await listForeshadows(workId),
      tl: await listTimeline(workId),
      ds: await listDecisions(workId),
      mems: mems.length,
      waiting: mems.filter((m) => !m.approved).length,
      rules: (await listRules(workId)).length,
      warn: issues.filter((i) => i.level === 'warn').length,
    };
  }, [workId]);
  const open = data?.fs.filter((f) => f.status === 'planned' || f.status === 'planted').length ?? 0;
  const undecided = data?.ds.filter((x) => x.status === 'open').length ?? 0;
  const next = data?.ds.filter((x) => x.status === 'next').length ?? 0;
  return (
    <Card title="物語の管理">
      <div className="story-links">
        <button className="slot-row" onClick={() => navigate(`/works/${workId}/flow`)}>
          <span className="slot-name">物語の流れ</span>
          <span className="chip chip-none">第1話から通して読む</span>
          <span className="chev" aria-hidden>
            ›
          </span>
        </button>
        <button className="slot-row" onClick={() => navigate(`/works/${workId}/decisions`)}>
          <span className="slot-name">決定事項</span>
          <span className={undecided ? 'chip chip-considering' : 'chip chip-none'}>
            未決 {undecided}・次の作業 {next}
          </span>
          <span className="chev" aria-hidden>
            ›
          </span>
        </button>
        <button className="slot-row" onClick={() => navigate(`/works/${workId}/check`)}>
          <span className="slot-name">整合性チェック</span>
          <span className={data?.warn ? 'chip chip-considering' : 'chip chip-none'}>{data?.warn ? `要確認 ${data.warn}` : '要確認なし'}</span>
          <span className="chev" aria-hidden>
            ›
          </span>
        </button>
        <button className="slot-row" onClick={() => navigate(`/works/${workId}/memory`)}>
          <span className="slot-name">制作記憶</span>
          <span className={data?.waiting ? 'chip chip-considering' : 'chip chip-none'}>{data?.waiting ? `承認待ち ${data.waiting}` : `${data?.mems ?? 0}件`}</span>
          <span className="chev" aria-hidden>
            ›
          </span>
        </button>
        <button className="slot-row" onClick={() => navigate(`/works/${workId}/rules`)}>
          <span className="slot-name">制作ルール</span>
          <span className="chip chip-none">{data?.rules ?? 0}件</span>
          <span className="chev" aria-hidden>
            ›
          </span>
        </button>
        <button className="slot-row" onClick={() => navigate(`/works/${workId}/foreshadows`)}>
          <span className="slot-name">伏線</span>
          <span className={open ? 'chip chip-considering' : 'chip chip-none'}>
            未回収 {open}／全 {data?.fs.length ?? 0}
          </span>
          <span className="chev" aria-hidden>
            ›
          </span>
        </button>
        <button className="slot-row" onClick={() => navigate(`/works/${workId}/timeline`)}>
          <span className="slot-name">時系列</span>
          <span className="chip chip-none">{data?.tl.length ?? 0}件</span>
          <span className="chev" aria-hidden>
            ›
          </span>
        </button>
      </div>
    </Card>
  );
}

/** 話の画面に置く：この話で張る・回収する伏線と、この話で描く出来事 */
export function EpisodeStory({ ep }: { ep: Episode }) {
  const { data } = useAsync(async () => ({ fs: await listForeshadows(ep.workId), tl: await listTimeline(ep.workId) }), [ep.id]);
  if (!data) return null;
  const plant = data.fs.filter((f) => f.plantedEpisodeId === ep.id);
  const resolve = data.fs.filter((f) => f.resolveEpisodeId === ep.id);
  const events = data.tl.filter((e) => e.episodeIds.includes(ep.id));
  return (
    <Card title="この話の伏線・出来事">
      {plant.length + resolve.length + events.length === 0 && <p className="muted small">この話に結びついた伏線・出来事はまだありません。</p>}
      {plant.length > 0 && (
        <p className="small">
          <b>張る：</b>
          {plant.map((f) => `${f.title}${f.plantedPage ? `（${f.plantedPage}p）` : ''}`).join('、')}
        </p>
      )}
      {resolve.length > 0 && (
        <p className="small">
          <b>回収する：</b>
          {resolve.map((f) => `${f.title}${f.resolvePage ? `（${f.resolvePage}p）` : ''}${f.status === 'resolved' ? ' ✓' : ''}`).join('、')}
        </p>
      )}
      {events.length > 0 && (
        <p className="small">
          <b>出来事：</b>
          {events.map((e) => (e.when ? `${e.when} ${e.title}` : e.title)).join('、')}
        </p>
      )}
      <div className="row-btns left">
        <button className="btn small" onClick={() => navigate(`/works/${ep.workId}/foreshadows`)}>
          伏線を見る
        </button>
        <button className="btn small" onClick={() => navigate(`/works/${ep.workId}/timeline`)}>
          時系列を見る
        </button>
      </div>
    </Card>
  );
}
