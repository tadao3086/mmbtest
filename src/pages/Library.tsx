import { useMemo, useRef, useState } from 'react';
import { addMaterial, listLibrary, updateMaterial } from '../db/library';
import { setInboxStatus, trashInboxItem } from '../db/inbox';
import { buildSearchDocs } from '../db/searchIndex';
import { listWorks } from '../db/repo';
import { db } from '../db/db';
import { AI_LIST, INBOX_STATUS_LABEL, type InboxItem, type Work } from '../db/types';
import { DOC_TYPE_LABEL, TYPE_GROUPS, searchDocs, type Hit } from '../lib/search';
import { navigate } from '../lib/router';
import { Card, Confirm, Modal, fmtDate, toast, useAsync } from '../components/ui';

type Filter = 'todo' | 'done' | 'all';

export default function Library() {
  const works = useAsync(listWorks);
  const lib = useAsync(listLibrary);
  const docs = useAsync(buildSearchDocs);
  const [q, setQ] = useState('');
  const [workId, setWorkId] = useState('');
  const [group, setGroup] = useState('all');
  const [filter, setFilter] = useState<Filter>('todo');
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState<InboxItem | null>(null);
  const [deleting, setDeleting] = useState<InboxItem | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const reload = () => (lib.reload(), docs.reload());

  const hits = useMemo(() => (docs.data ? searchDocs(docs.data, q, { workId, group, limit: 200 }) : []), [docs.data, q, workId, group]);
  const wName = (id?: string) => (id ? works.data?.find((w) => w.id === id)?.title ?? '作品？' : '作品未定');
  const items = lib.data ?? [];
  const nTodo = items.filter((x) => !x.organized).length;
  const shown = items.filter((x) => (filter === 'all' ? true : filter === 'done' ? !!x.organized : !x.organized));

  const openSource = async (id: string) => {
    const it = (await (await db()).get('sources', id)) as InboxItem | undefined;
    if (it) setOpened(it);
    else toast('見つかりませんでした', 'error');
  };

  return (
    <div className="stack">
      <Card title="まとめて検索">
        <input
          type="search"
          className="input"
          aria-label="検索する言葉"
          placeholder="言葉を入れて探す"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          enterKeyHint="search"
        />
        <div className="search-filters">
          <select className="input" aria-label="作品で絞り込む" value={workId} onChange={(e) => setWorkId(e.target.value)}>
            <option value="">全作品</option>
            {(works.data ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.title}
              </option>
            ))}
          </select>
          <select className="input" aria-label="種類で絞り込む" value={group} onChange={(e) => setGroup(e.target.value)}>
            {TYPE_GROUPS.map((g) => (
              <option key={g.key} value={g.key}>
                {g.label}
              </option>
            ))}
          </select>
        </div>
        <p className="muted small">空白で区切ると、全部の言葉を含むものを探します。ひらがな・カタカナは同じものとして探します。</p>
        {q.trim() && (
          <p className="muted small" aria-live="polite">
            {hits.length === 0 ? '見つかりませんでした。' : `${hits.length}件${hits.length >= 200 ? '（多いので最初の200件）' : ''}`}
          </p>
        )}
      </Card>

      {q.trim() ? (
        hits.length > 0 && (
          <section className="card" aria-label="検索結果">
          <ul className="list hits">
            {hits.map((h) => (
              <li key={`${h.doc.type}-${h.doc.id}`}>
                <HitRow h={h} onOpen={() => (h.doc.href ? navigate(h.doc.href) : void openSource(h.doc.id))} />
              </li>
            ))}
          </ul>
          </section>
        )
      ) : (
        <>
          <Card title="資料">
            <p className="muted small">受信箱で「資料にする」を押したものと、ここで入れたものが並びます。未整理のままでも検索できます。</p>
            <div className="row-btns left">
              <button className="btn primary" onClick={() => setAdding(true)}>
                資料を追加
              </button>
              <button className="btn" onClick={() => fileRef.current?.click()}>
                ファイルを選ぶ
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".md,.markdown,.txt,.json,text/plain,text/markdown,application/json"
              className="visually-hidden"
              aria-label="資料のファイル"
              onChange={async (e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                let n = 0;
                for (const f of files) {
                  try {
                    if (f.size > 5 * 1024 * 1024) throw new Error('5MBまでです');
                    await addMaterial(await f.text(), { fileName: f.name });
                    n++;
                  } catch (err) {
                    toast(`${f.name}：${(err as Error).message}`, 'error');
                  }
                }
                if (n) toast(`${n}件を資料に入れました`);
                reload();
              }}
            />
          </Card>

          <div className="seg seg3" role="tablist" aria-label="資料の絞り込み">
            {(['todo', 'done', 'all'] as Filter[]).map((f) => (
              <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'seg-item on' : 'seg-item'} onClick={() => setFilter(f)}>
                {f === 'todo' ? `未整理 ${nTodo}` : f === 'done' ? `整理済み ${items.length - nTodo}` : `すべて ${items.length}`}
              </button>
            ))}
          </div>

          {shown.length === 0 && (
            <Card>
              <p className="muted">{filter === 'todo' ? '未整理の資料はありません。' : 'ここにはまだありません。'}</p>
            </Card>
          )}
          {shown.map((it) => (
            <section key={it.id} className="card inbox-item" aria-label={`資料：${it.title}`}>
              <div className="prop-head">
                {it.sourceAi !== '不明' && <span className="ai-tag">{it.sourceAi}</span>}
                <span className={`chip ${it.organized ? 'chip-adopted' : 'chip-considering'}`}>{it.organized ? '整理済み' : '未整理'}</span>
                <span className="muted small prop-date">{fmtDate(it.createdAt)}</span>
              </div>
              <p className="list-title">{it.title}</p>
              <p className="inbox-target">→ {wName(it.workId)}</p>
              {it.memo && <p className="muted small">📝 {it.memo}</p>}
              <div className="prop-actions">
                <button className="btn small" onClick={() => setOpened(it)}>
                  開いて整理
                </button>
                <button className="btn small danger" aria-label="削除" onClick={() => setDeleting(it)}>
                  🗑
                </button>
              </div>
            </section>
          ))}
        </>
      )}

      {adding && <AddModal works={works.data ?? []} onClose={() => setAdding(false)} onDone={() => (setAdding(false), reload())} />}
      {opened && works.data && <OpenModal item={opened} works={works.data} onClose={() => setOpened(null)} onSaved={() => (setOpened(null), reload())} />}
      {deleting && (
        <Confirm
          title="資料を削除しますか？"
          message={<>「{deleting.title}」を一時保管に移します。設定の「一時保管」から戻せます。</>}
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

function HitRow({ h, onOpen }: { h: Hit; onOpen: () => void }) {
  return (
    <button className="list-btn hit" onClick={onOpen}>
      <span className="list-main">
        <span className="hit-head">
          <span className="chip chip-none">{DOC_TYPE_LABEL[h.doc.type]}</span>
          <span className="list-title">{h.doc.title}</span>
        </span>
        <span className="list-sub">{h.doc.where}</span>
        <span className="hit-snippet">
          {h.snippet.before}
          {h.snippet.match && <mark>{h.snippet.match}</mark>}
          {h.snippet.after}
        </span>
      </span>
      <span className="chev" aria-hidden>
        ›
      </span>
    </button>
  );
}

function AddModal({ works, onClose, onDone }: { works: Work[]; onClose: () => void; onDone: () => void }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [workId, setWorkId] = useState('');
  const [ai, setAi] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="資料を追加" onClose={onClose}>
      <label className="field">
        <span className="field-label">題名（空なら1行目）</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="題名" />
      </label>
      <label className="field">
        <span className="field-label">作品（あとで決めてもよい）</span>
        <select className="input" value={workId} onChange={(e) => setWorkId(e.target.value)} aria-label="作品">
          <option value="">作品未定</option>
          {works.map((w) => (
            <option key={w.id} value={w.id}>
              {w.title}
            </option>
          ))}
        </select>
      </label>
      <div className="field">
        <span className="field-label">どのAIとのやりとり？（任意）</span>
        <div className="ai-picks" role="radiogroup" aria-label="AI">
          {AI_LIST.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={ai === a} className={ai === a ? 'pick on' : 'pick'} onClick={() => setAi(ai === a ? '' : a)}>
              {a}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span className="field-label">本文（そのまま保存します）</span>
        <textarea className="input textarea" rows={10} value={text} onChange={(e) => setText(e.target.value)} aria-label="本文" />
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
              await addMaterial(text, { title, workId: workId || undefined, ai });
              toast('資料に入れました');
              onDone();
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

/** 開いて読む・整理する。受信箱のもの（資料以外）は読むだけ＋受信箱へ */
function OpenModal({ item, works, onClose, onSaved }: { item: InboxItem; works: Work[]; onClose: () => void; onSaved: () => void }) {
  const material = item.status === 'archived';
  const [title, setTitle] = useState(item.title);
  const [workId, setWorkId] = useState(item.workId ?? '');
  const [memo, setMemo] = useState(item.memo ?? '');
  const [organized, setOrganized] = useState(!!item.organized);
  return (
    <Modal title={material ? '資料' : `受信箱（${INBOX_STATUS_LABEL[item.status]}）`} onClose={onClose}>
      <p className="muted small">
        {item.fileName ?? '貼り付け'}・{fmtDate(item.createdAt)}
        {item.sourceAi !== '不明' ? `・${item.sourceAi}` : ''}
      </p>
      {material && (
        <>
          <label className="field">
            <span className="field-label">題名</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="題名" />
          </label>
          <label className="field">
            <span className="field-label">作品</span>
            <select className="input" value={workId} onChange={(e) => setWorkId(e.target.value)} aria-label="作品">
              <option value="">作品未定</option>
              {works.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">メモ</span>
            <textarea className="input textarea" rows={3} value={memo} onChange={(e) => setMemo(e.target.value)} aria-label="メモ" />
          </label>
          <label className="check">
            <input type="checkbox" checked={organized} onChange={(e) => setOrganized(e.target.checked)} />
            <span>整理済みにする</span>
          </label>
        </>
      )}
      <p className="field-label">原文</p>
      <pre className="raw">{item.raw}</pre>
      <div className="row-btns">
        {material ? (
          <>
            <button
              className="btn"
              onClick={async () => {
                await setInboxStatus(item.id, 'pending');
                toast('受信箱の確認待ちに戻しました（案として登録できます）');
                onSaved();
              }}
            >
              受信箱に戻す
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                try {
                  await updateMaterial(item.id, { title, workId: workId || null, memo, organized });
                  toast('保存しました');
                  onSaved();
                } catch (e) {
                  toast(String((e as Error).message), 'error');
                }
              }}
            >
              保存
            </button>
          </>
        ) : (
          <button className="btn primary" onClick={() => navigate('/inbox')}>
            受信箱で開く
          </button>
        )}
      </div>
    </Modal>
  );
}
