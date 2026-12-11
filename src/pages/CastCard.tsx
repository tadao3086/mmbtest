import { useMemo, useState } from 'react';
import { latestSnapshot, type CbSnapshot } from '../db/charbase';
import { addCharRef, importCastFromCbWork, listCharRefs, resolveRef, trashCharRef, updateCharRef, type ResolvedRef } from '../db/charrefs';
import { CB_FIELD_LABEL, CB_FIELD_ORDER, CB_STATUS_LABEL } from '../lib/cbFields';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';

/** 登場キャラ（作品ごと・話ごと）。CHARACTER BASE のキャラをIDで結ぶ。読むだけで、CHARACTER BASE は変えない */
export default function CastCard({ workId, episodeId = null }: { workId: string; episodeId?: string | null }) {
  const { data, reload } = useAsync(async () => {
    const [refs, snap] = await Promise.all([listCharRefs(workId), latestSnapshot()]);
    return { refs, snap };
  }, [workId, episodeId]);
  const [picking, setPicking] = useState(false);
  const [detail, setDetail] = useState<ResolvedRef | null>(null);
  const [removing, setRemoving] = useState<ResolvedRef | null>(null);

  const mine = data ? data.refs.filter((r) => r.episodeId === episodeId).map((r) => resolveRef(r, data.snap)) : [];
  const workCast = data && episodeId ? data.refs.filter((r) => r.episodeId === null) : [];
  return (
    <Card
      title={episodeId ? `この話の登場キャラ（${mine.length}）` : `登場キャラ（${mine.length}）`}
      right={
        data?.snap && (
          <button className="btn small primary" onClick={() => setPicking(true)}>
            ＋ キャラを追加
          </button>
        )
      }
    >
      {data && !data.snap && (
        <div className="empty-inline">
          <p className="muted small">CHARACTER BASE のバックアップをまだ読み込んでいません。設定から読み込むと、キャラを選べるようになります。</p>
          <button className="btn small" onClick={() => navigate('/settings')}>
            設定で読み込む
          </button>
        </div>
      )}
      {data?.snap && mine.length === 0 && <p className="muted small">{episodeId ? 'この話に出るキャラを選んでおくと、引き継ぎや整合性チェックに使えます。' : 'この作品に出るキャラを、CHARACTER BASE から選びます。'}</p>}
      {mine.length > 0 && (
        <ul className="list">
          {mine.map((r) => (
            <li key={r.ref.id} className="cast-row">
              <button className="list-btn" onClick={() => setDetail(r)}>
                <span className="list-main">
                  <span className="list-title">
                    {r.name}
                    {r.ref.role && <span className="cast-role">{r.ref.role}</span>}
                  </span>
                  {(r.variantName || r.worldName) && (
                    <span className="list-sub">
                      {r.variantName && `派生：${r.variantName}`}
                      {r.variantName && r.worldName && '・'}
                      {r.worldName && `世界線：${r.worldName}`}
                    </span>
                  )}
                  {r.state === 'missing' && <span className="warn-text small">CHARACTER BASE の写しに見つかりません（作品からは消していません）</span>}
                  {r.state === 'cbTrash' && <span className="warn-text small">CHARACTER BASE でごみ箱に入っています</span>}
                </span>
                <span className="chev" aria-hidden>
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data?.snap && <p className="muted small">{fmtDate(data.snap.exportedAt)} 時点の CHARACTER BASE の写しで表示しています。</p>}

      {picking && data?.snap && (
        <Picker
          snap={data.snap}
          workId={workId}
          episodeId={episodeId}
          suggestIds={workCast.map((r) => r.characterId)}
          onClose={() => setPicking(false)}
          onAdded={reload}
        />
      )}
      {detail && data && (
        <Detail
          r={detail}
          snap={data.snap}
          onClose={() => setDetail(null)}
          onRemove={() => (setRemoving(detail), setDetail(null))}
          onSaved={() => (setDetail(null), reload())}
        />
      )}
      {removing && (
        <Confirm
          title="登場キャラから外しますか？"
          message={<>「{removing.name}」を{episodeId ? 'この話' : 'この作品'}の登場キャラから外します（一時保管に移ります）。CHARACTER BASE のキャラは消えません。</>}
          okLabel="外す"
          danger
          onClose={() => setRemoving(null)}
          onOk={async () => {
            await trashCharRef(removing.ref.id, removing.name);
            setRemoving(null);
            toast('外しました');
            reload();
          }}
        />
      )}
    </Card>
  );
}

function Picker({
  snap,
  workId,
  episodeId,
  suggestIds,
  onClose,
  onAdded,
}: {
  snap: CbSnapshot;
  workId: string;
  episodeId: string | null;
  suggestIds: string[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [variantId, setVariantId] = useState('');
  const [worldId, setWorldId] = useState('');
  const [role, setRole] = useState('');
  const [cbWork, setCbWork] = useState('');
  const chars = useMemo(() => {
    const list = snap.characters.filter((c) => !c.deletedAt && (!q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase())));
    const rank = (id: string) => (suggestIds.includes(id) ? 0 : 1);
    return list.sort((a, b) => rank(a.id) - rank(b.id) || Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name, 'ja'));
  }, [snap, q, suggestIds]);
  const c = chosen ? snap.characters.find((x) => x.id === chosen) : null;
  const variants = c ? snap.variants.filter((v) => v.characterId === c.id && !v.deletedAt) : [];
  const worlds = snap.worlds.filter((w) => !w.deletedAt);
  const cbWorks = snap.works.filter((w) => !w.deletedAt && snap.workCharacters.some((x) => x.workId === w.id));

  return (
    <Modal title="登場キャラを追加" onClose={onClose}>
      {!c ? (
        <>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で探す" aria-label="キャラを名前で探す" />
          {episodeId && suggestIds.length > 0 && <p className="muted small">作品の登場キャラを先に並べています。</p>}
          <ul className="list pick-list">
            {chars.map((x) => (
              <li key={x.id}>
                <button className="list-btn" onClick={() => setChosen(x.id)}>
                  <span className="list-title">
                    {x.favorite && '★ '}
                    {x.name}
                  </span>
                  {suggestIds.includes(x.id) && <span className="chip chip-none">作品の登場キャラ</span>}
                </button>
              </li>
            ))}
            {chars.length === 0 && <li className="muted small">見つかりません。</li>}
          </ul>
          {!episodeId && cbWorks.length > 0 && (
            <div className="field">
              <span className="field-label">CHARACTER BASE の作品から、登場キャラをまとめて追加</span>
              <div className="add-row">
                <select className="input" value={cbWork} onChange={(e) => setCbWork(e.target.value)} aria-label="CHARACTER BASE の作品">
                  <option value="">作品を選ぶ</option>
                  {cbWorks.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.title || '（名前なし）'}
                    </option>
                  ))}
                </select>
                <button
                  className="btn"
                  disabled={!cbWork}
                  onClick={async () => {
                    const r = await importCastFromCbWork(workId, snap, cbWork);
                    toast(`${r.added}人を追加しました${r.skipped ? `（${r.skipped}人はすでにいます）` : ''}`);
                    onAdded();
                    onClose();
                  }}
                >
                  追加
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="list-title">{c.name}</p>
          {variants.length > 0 && (
            <label className="field">
              <span className="field-label">派生デザイン（任意）</span>
              <select className="input" value={variantId} onChange={(e) => setVariantId(e.target.value)} aria-label="派生デザイン">
                <option value="">基本</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name || '（名前なし）'}
                  </option>
                ))}
              </select>
            </label>
          )}
          {worlds.length > 0 && (
            <label className="field">
              <span className="field-label">世界線（任意）</span>
              <select className="input" value={worldId} onChange={(e) => setWorldId(e.target.value)} aria-label="世界線">
                <option value="">基本</option>
                {worlds.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name || '（名前なし）'}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span className="field-label">役どころ（任意）</span>
            <input className="input" value={role} onChange={(e) => setRole(e.target.value)} placeholder="例：主人公、ライバル、先生" aria-label="役どころ" />
          </label>
          <div className="row-btns">
            <button className="btn" onClick={() => setChosen(null)}>
              選び直す
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                try {
                  await addCharRef(workId, episodeId, snap, { characterId: c.id, variantId, worldId, role });
                  toast(`${c.name}を追加しました`);
                  onAdded();
                  setChosen(null);
                  setVariantId('');
                  setWorldId('');
                  setRole('');
                } catch (e) {
                  toast(String((e as Error).message), 'error');
                }
              }}
            >
              追加
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** キャラの詳細（読むだけ）：CHARACTER BASE の設定項目を、派生・世界線の指定に合わせて表示 */
function Detail({ r, snap, onClose, onRemove, onSaved }: { r: ResolvedRef; snap: CbSnapshot | null; onClose: () => void; onRemove: () => void; onSaved: () => void }) {
  const [role, setRole] = useState(r.ref.role);
  const [note, setNote] = useState(r.ref.note);
  const settings = useMemo(() => {
    if (!snap) return [];
    const all = snap.settings.filter((s) => s.characterId === r.ref.characterId && s.value.trim());
    // 基本設定に、派生・世界線の設定を上書きして見せる
    const pick = new Map<string, (typeof all)[number]>();
    for (const s of all.filter((s) => !s.variantId && !s.worldId)) pick.set(s.fieldKey, s);
    for (const s of all.filter((s) => s.worldId && s.worldId === r.ref.worldId && !s.variantId)) pick.set(s.fieldKey, s);
    for (const s of all.filter((s) => s.variantId && s.variantId === r.ref.variantId)) pick.set(s.fieldKey, s);
    const order = (k: string) => {
      const i = CB_FIELD_ORDER.indexOf(k);
      return i < 0 ? 999 : i;
    };
    return [...pick.values()].sort((a, b) => order(a.fieldKey) - order(b.fieldKey));
  }, [snap, r]);
  const label = (k: string) => CB_FIELD_LABEL[k] ?? snap?.customFieldLabels?.[k] ?? k;
  return (
    <Modal title={r.name} onClose={onClose}>
      <p className="muted small">
        CHARACTER BASE のID {r.ref.characterId}
        {r.variantName && ` ・派生：${r.variantName}`}
        {r.worldName && ` ・世界線：${r.worldName}`}
        <br />
        結んだとき：{fmtDate(r.ref.snapshotExportedAt)} 時点の写し
      </p>
      <label className="field">
        <span className="field-label">役どころ</span>
        <input className="input" value={role} onChange={(e) => setRole(e.target.value)} aria-label="役どころ" />
      </label>
      <label className="field">
        <span className="field-label">この作品でのメモ</span>
        <textarea className="input textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} aria-label="この作品でのメモ" />
      </label>
      <div className="row-btns">
        <button className="btn small danger" onClick={onRemove}>
          外す
        </button>
        <button
          className="btn small primary"
          onClick={async () => {
            await updateCharRef(r.ref.id, { role: role.trim(), note: note.trim() });
            toast('保存しました');
            onSaved();
          }}
        >
          保存
        </button>
      </div>
      <h3 className="section-label">CHARACTER BASE の設定（読むだけ）</h3>
      {settings.length === 0 && <p className="muted small">設定が入っていないか、写しに見つかりません。</p>}
      <dl className="settings-list">
        {settings.map((s) => (
          <div key={s.id} className="setting-item">
            <dt>
              {label(s.fieldKey)}
              <span className={s.status === 'confirmed' ? 'st-ok' : 'st-draft'}>{CB_STATUS_LABEL[s.status] ?? s.status}</span>
              {s.locked && <span aria-label="ロック">🔒</span>}
            </dt>
            <dd>{s.value}</dd>
          </div>
        ))}
      </dl>
      <p className="muted small">設定を変えるときは CHARACTER BASE で変更し、新しいバックアップを読み込んでください。</p>
    </Modal>
  );
}
