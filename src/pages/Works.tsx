import { useState } from 'react';
import { createWork, listWorks } from '../db/repo';
import { WORK_STATUS_LABEL } from '../db/types';
import { navigate } from '../lib/router';
import { Card, fmtDate, toast, useAsync } from '../components/ui';

export default function Works() {
  const { data, error } = useAsync(listWorks);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const w = await createWork(title);
      setTitle('');
      toast('作品を登録しました');
      navigate(`/works/${w.id}`);
    } catch (e) {
      toast(String((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <Card title="新しい作品">
        <form
          className="add-row"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="作品名" aria-label="作品名" enterKeyHint="done" />
          <button className="btn primary" type="submit" disabled={busy || !title.trim()}>
            登録
          </button>
        </form>
        <p className="muted small">登録したら、次に話（第1話など）とページ数を決めます。</p>
      </Card>

      <Card title={`作品一覧${data ? `（${data.length}）` : ''}`}>
        {error && <p className="error">{error}</p>}
        {data && data.length === 0 && <p className="muted">まだ作品がありません。上の欄から登録できます。</p>}
        {data && data.length > 0 && (
          <ul className="list">
            {data.map((w) => (
              <li key={w.id}>
                <button className="list-btn" onClick={() => navigate(`/works/${w.id}`)}>
                  <span className="list-main">
                    <span className="list-title">{w.title}</span>
                    <span className="list-sub">更新 {fmtDate(w.updatedAt)}</span>
                  </span>
                  <span className={`badge st-${w.status}`}>{WORK_STATUS_LABEL[w.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
