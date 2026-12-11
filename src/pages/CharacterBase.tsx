import { useMemo, useRef, useState } from 'react';
import { CbImportError, deleteSnapshot, latestSnapshot, listSnapshots, parseCharacterBaseText, parseCharacterBaseZip, saveSnapshot, type CbSnapshot } from '../db/charbase';
import { navigate } from '../lib/router';
import { Card, Confirm, fmtDate, toast, useAsync } from '../components/ui';

/** 設定画面に置く「CHARACTER BASE 連携」カード */
export function CharacterBaseCard() {
  const { data, reload } = useAsync(listSnapshots);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [removing, setRemoving] = useState<CbSnapshot | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  // 貼り付けた文を取り込む（0.43.0）
  const importText = async (t: string) => {
    setErr('');
    try {
      const snap = parseCharacterBaseText(t);
      const r = await saveSnapshot(snap);
      if (!r.saved) toast('この内容はもう取り込んであります', 'error');
      else toast(`${snap.counts.characters}キャラを取り込みました`);
      setPasteOpen(false);
      setPasteText('');
      reload();
    } catch (ex) {
      setErr(ex instanceof CbImportError ? ex.message : '取り込めませんでした。');
    }
  };
  const fromClipboard = async () => {
    let t = '';
    try {
      t = await navigator.clipboard.readText();
    } catch {
      setPasteOpen(true);
      setErr('自動で貼り付けられませんでした。下の欄を長押しして「ペースト」し、「取り込む」を押してください。');
      return;
    }
    await importText(t);
  };
  const latest = data?.filter((s) => s.kind === 'full').sort((a, b) => b.exportedAt.localeCompare(a.exportedAt))[0];

  return (
    <Card title="CHARACTER BASE 連携">
      <p className="muted small">
        CHARACTER BASE のキャラクターの名前・ID・作品などを<b>読むだけ</b>で使います。CHARACTER BASE 本体とそのデータは一切変わりません。画像は読み込みません。
      </p>
      <details className="howto">
        <summary>取り込み方（iPhone はコピーがかんたん）</summary>
        <ol>
          <li>CHARACTER BASE を開き、その他 → 制作資料出力 →「キャラをコピー（2アプリ共通）」を押します</li>
          <li>このアプリに戻り、下の「コピーしたキャラを貼り付けて取り込む」を押します</li>
        </ol>
        <p className="muted small">PC からまとめて移すときは、CHARACTER BASE の 設定 → バックアップ（ZIP）で作ったファイルを「バックアップZIPから読み込む」で選ぶこともできます。</p>
      </details>
      {latest ? (
        <dl className="kv">
          <dt>参照中の写し</dt>
          <dd>{latest.counts.characters}キャラ・作品{latest.counts.works}</dd>
          <dt>バックアップ作成</dt>
          <dd>{fmtDate(latest.exportedAt)}</dd>
          <dt>読み込んだ日</dt>
          <dd>{fmtDate(latest.importedAt)}</dd>
          <dt>CHARACTER BASE</dt>
          <dd>
            版 {latest.appVersion || '—'}・形式 v{latest.formatVersion}
          </dd>
        </dl>
      ) : (
        <p className="muted">まだ読み込んでいません。</p>
      )}
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        className="visually-hidden"
        aria-label="CHARACTER BASE のバックアップZIP"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setBusy(true);
          setErr('');
          try {
            const snap = await parseCharacterBaseZip(f, f.name);
            const r = await saveSnapshot(snap);
            if (!r.saved) toast(r.reason ?? '読み込みませんでした', 'error');
            else toast(`${snap.counts.characters}キャラを読み込みました`);
            reload();
          } catch (ex) {
            setErr(ex instanceof CbImportError ? ex.message : '読み込めませんでした。');
          } finally {
            setBusy(false);
          }
        }}
      />
      {err && <p className="error small">{err}</p>}
      <button className="btn primary wide" disabled={busy} onClick={() => void fromClipboard()}>
        コピーしたキャラを貼り付けて取り込む
      </button>
      {pasteOpen && (
        <div className="cb-paste">
          <textarea
            className="input"
            rows={3}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="ここに長押しして「ペースト」"
            aria-label="CHARACTER BASE からコピーした文"
          />
          <button className="btn primary" disabled={!pasteText.trim()} onClick={() => void importText(pasteText)}>
            取り込む
          </button>
        </div>
      )}
      <div className="row-btns left">
        <button className="btn" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? '読み込み中…' : 'ZIPから読み込む（PC向け）'}
        </button>
        {latest && (
          <button className="btn" onClick={() => navigate('/characters')}>
            キャラ一覧を見る
          </button>
        )}
      </div>
      {data && data.length > 0 && (
        <details className="howto">
          <summary>読み込んだ写しの履歴（{data.length}）</summary>
          <ul className="list">
            {data.map((s) => (
              <li key={s.id} className="trash-row">
                <span className="list-main">
                  <span className="list-title">
                    {fmtDate(s.exportedAt)} 作成{s.kind !== 'full' && '（キャラ1体）'}
                    {latest?.id === s.id && <span className="chip chip-adopted"> 参照中</span>}
                  </span>
                  <span className="list-sub">
                    {s.counts.characters}キャラ・{s.fileName}
                  </span>
                </span>
                <button className="btn small danger" onClick={() => setRemoving(s)} aria-label="この写しを削除">
                  🗑
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {removing && (
        <Confirm
          title="写しを削除しますか？"
          message={<>この端末に読み込んだ写しだけを消します。CHARACTER BASE 本体のデータは消えません。ZIPを読み込めば、また作れます。</>}
          okLabel="写しを削除"
          danger
          onClose={() => setRemoving(null)}
          onOk={async () => {
            await deleteSnapshot(removing.id);
            setRemoving(null);
            toast('写しを削除しました');
            reload();
          }}
        />
      )}
    </Card>
  );
}

/** キャラクター一覧（読み取り専用） */
export default function CharactersPage() {
  const res = useAsync(async () => ({ snap: await latestSnapshot() }));
  const error = res.error;
  const data = res.data === null ? undefined : res.data.snap;
  const [q, setQ] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const rows = useMemo(() => {
    if (!data) return [];
    const works = new Map(data.works.map((w) => [w.id, w.title]));
    return data.characters
      .filter((c) => showDeleted || !c.deletedAt)
      .filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name, 'ja'))
      .map((c) => ({
        c,
        variants: data.variants.filter((v) => v.characterId === c.id && !v.deletedAt).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        works: data.workCharacters.filter((x) => x.characterId === c.id).map((x) => works.get(x.workId)).filter(Boolean) as string[],
      }));
  }, [data, q, showDeleted]);

  if (error) return <p className="error">{error}</p>;
  if (data === null)
    return (
      <div className="empty">
        <p>CHARACTER BASE のバックアップをまだ読み込んでいません。</p>
        <button className="btn primary" onClick={() => navigate('/settings', { replace: true })}>
          設定で読み込む
        </button>
      </div>
    );
  if (data === undefined) return <p className="muted">読み込み中…</p>;
  const deletedCount = data.characters.filter((c) => c.deletedAt).length;
  return (
    <div className="stack">
      <p className="muted small">
        CHARACTER BASE の {fmtDate(data.exportedAt)} 時点の写しです（読み取り専用）。キャラの設定を変えるときは CHARACTER BASE で行い、もう一度「キャラをコピー」して貼り付け直してください（設定 → CHARACTER BASE 連携）。
      </p>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で探す" aria-label="名前で探す" />
      <Card title={`キャラクター（${rows.length}）`}>
        {rows.length === 0 && <p className="muted">見つかりません。</p>}
        <ul className="list">
          {rows.map(({ c, variants, works }) => (
            <li key={c.id} className="char-row">
              <span className="list-title">
                {c.favorite && '★ '}
                {c.name}
                {c.deletedAt && <span className="chip chip-none">ごみ箱</span>}
                {c.isSample && <span className="chip chip-none">サンプル</span>}
              </span>
              {variants.length > 0 && <span className="list-sub">派生：{variants.map((v) => v.name || '（名前なし）').join('・')}</span>}
              {works.length > 0 && <span className="list-sub">作品：{works.join('・')}</span>}
              <span className="list-sub mono">ID {c.id}</span>
            </li>
          ))}
        </ul>
      </Card>
      {deletedCount > 0 && (
        <button className="link-btn" onClick={() => setShowDeleted((v) => !v)}>
          {showDeleted ? 'ごみ箱のキャラを隠す' : `CHARACTER BASE でごみ箱に入っているキャラも表示（${deletedCount}）`}
        </button>
      )}
    </div>
  );
}
