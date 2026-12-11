// MANGA BLOCKING から届いた画像ネーム（受け渡し箱）。つないでいない・電波が無いときは何も出さない
import { useEffect, useState } from 'react';
import { groupArrived, linkStatus, targetOf, type ArrivedGroup } from '../db/blockingLink';

export function useArrivals(tick = 0) {
  const [groups, setGroups] = useState<ArrivedGroup[]>([]);
  const [linked, setLinked] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    linkStatus()
      .then((s) => {
        if (!live) return;
        setGroups(s.ready ? groupArrived(s.arrived) : []);
        setLinked(s.ready && s.codes.some((c) => !c.revokedAt));
      })
      .catch(() => live && setGroups([]));
    return () => {
      live = false;
    };
  }, [tick, n]);
  return { groups, linked, reload: () => setN((x) => x + 1) };
}

export const pagesLabel = (g: ArrivedGroup) => (g.pages.length ? `${g.pages.length}ページ（${g.pages.join('・')}p）` : '');

/** 話の画面：この話あてに届いたもの */
export function ArrivedForEpisode({ episodeId, groups, onOpen }: { episodeId: string; groups: ArrivedGroup[]; onOpen: (g: ArrivedGroup) => void }) {
  const mine = groups.filter((g) => targetOf(g) === episodeId);
  if (!mine.length) return null;
  return (
    <section className="arrived" aria-label="MANGA BLOCKINGから届いた画像ネーム">
      <p className="arrived-head">⇩ MANGA BLOCKINGから画像ネームが届きました</p>
      {mine.map((g) => (
        <div key={g.key} className="arrived-row">
          <span className="arrived-text">
            <b>{g.projectName}</b>
            <small>{pagesLabel(g)}</small>
          </span>
          <button className="btn small primary" onClick={() => onOpen(g)}>
            見て取り込む
          </button>
        </div>
      ))}
    </section>
  );
}
