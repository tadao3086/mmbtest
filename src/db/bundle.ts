// 端末の中のデータから、作品の写し（バンドル）を作る
import { db } from './db';
import { latestSnapshot } from './charbase';
import { refSettings, resolveRef } from './charrefs';
import { CB_FIELD_LABEL, CB_FIELD_ORDER } from '../lib/cbFields';
import { BUNDLE_VERSION, type WorkBundle } from '../lib/bundle';
import type { CharRef, Decision, Episode, Foreshadow, Manuscript, Memory, Rule, TimelineEvent, Work } from './types';

export async function buildBundle(workId: string): Promise<WorkBundle> {
  const d = await db();
  const work = (await d.get('works', workId)) as Work | undefined;
  if (!work) throw new Error('作品が見つかりません（削除された可能性があります）。');
  const get = <T>(s: Parameters<typeof d.getAllFromIndex>[0]) => d.getAllFromIndex(s, 'workId', workId) as Promise<T[]>;
  const [episodes, mss, refs, fs, tl, mems, decs, allRules, snap] = await Promise.all([
    get<Episode>('episodes'),
    get<Manuscript>('manuscripts'),
    get<CharRef>('charRefs'),
    get<Foreshadow>('foreshadows'),
    get<TimelineEvent>('timeline'),
    get<Memory>('memories'),
    get<Decision>('decisions'),
    d.getAll('rules') as Promise<Rule[]>,
    latestSnapshot(),
  ]);
  const msById = new Map(mss.map((m) => [m.id, m]));
  const order = (k: string) => {
    const i = CB_FIELD_ORDER.indexOf(k);
    return i < 0 ? 999 : i;
  };
  return {
    bundleVersion: BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    work: { id: work.id, title: work.title, theme: work.theme ?? '', direction: work.direction ?? '', longPlan: work.longPlan ?? '' },
    episodes: episodes
      .sort((a, b) => a.number - b.number)
      .map((e) => ({
        id: e.id,
        number: e.number,
        title: e.title,
        pageCount: e.pageCount,
        official: Object.fromEntries(
          Object.entries(e.official ?? {})
            .map(([k, id]) => [k, msById.get(id)] as const)
            .filter(([, m]) => !!m)
            .map(([k, m]) => [k, { id: m!.id, no: m!.no, content: m!.content }]),
        ),
      })),
    cast: refs
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((ref) => {
        const v = resolveRef(ref, snap);
        return {
          episodeId: ref.episodeId,
          key: `${ref.characterId}|${ref.variantId ?? ''}|${ref.worldId ?? ''}`,
          name: v.name,
          role: ref.role,
          note: ref.note,
          variantName: v.variantName,
          worldName: v.worldName,
          settings: refSettings(ref, snap)
            .sort((a, b) => order(a.fieldKey) - order(b.fieldKey))
            .map((s) => ({ label: CB_FIELD_LABEL[s.fieldKey] ?? snap?.customFieldLabels?.[s.fieldKey] ?? s.fieldKey, value: s.value, draft: s.status !== 'confirmed' })),
        };
      }),
    castSnapshotAt: snap?.exportedAt ?? null,
    rules: allRules.filter((r) => r.enabled && (r.workId === null || r.workId === workId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    foreshadows: fs.map((f) => ({ title: f.title, detail: f.detail, status: f.status, plantedEpisodeId: f.plantedEpisodeId, plantedPage: f.plantedPage, resolveEpisodeId: f.resolveEpisodeId, resolvePage: f.resolvePage })),
    timeline: tl.map((t) => ({ order: t.order, when: t.when, title: t.title, detail: t.detail, episodeIds: t.episodeIds })),
    memories: mems.filter((m) => m.approved).map((m) => ({ title: m.title, text: m.text, episodeId: m.episodeId ?? null, createdAt: m.createdAt })),
    decisions: decs.map((x) => ({ status: x.status, text: x.text, reason: x.reason ?? '', episodeId: x.episodeId ?? null })),
  };
}
