// 整合性チェック：アプリが機械的に調べた結果と、AIに確認を頼む入口。どちらも自動では直さない
import { checkWork } from '../db/check';
import { createRequest } from '../db/requests';
import { getWork } from '../db/repo';
import { navigate } from '../lib/router';
import { Card, toast, useAsync } from '../components/ui';

export default function CheckPage({ workId }: { workId: string }) {
  const { data, error, reload } = useAsync(async () => {
    const work = await getWork(workId);
    if (!work) return undefined;
    return { work, issues: await checkWork(workId) };
  }, [workId]);
  if (error) return <p className="error">{error}</p>;
  if (data === null) return <p className="muted">調べています…</p>;
  if (!data) return <p className="error">この作品は見つかりません。</p>;
  const { work, issues } = data;
  const warn = issues.filter((i) => i.level === 'warn');
  const info = issues.filter((i) => i.level === 'info');
  const row = (i: (typeof issues)[number], k: number) => (
    <li key={k}>
      <button className="list-btn" disabled={!i.href} onClick={() => i.href && navigate(i.href)}>
        <span className="list-main">
          <span className="hit-head">
            <span className={`chip ${i.level === 'warn' ? 'chip-considering' : 'chip-none'}`}>{i.area}</span>
          </span>
          <span className="small">{i.message}</span>
        </span>
        {i.href && (
          <span className="chev" aria-hidden>
            ›
          </span>
        )}
      </button>
    </li>
  );
  return (
    <div className="stack">
      <div className="ep-head">
        <button className="link-btn" onClick={() => navigate(`/works/${work.id}`)}>
          {work.title}に戻る
        </button>
        <h2 className="ep-title">整合性チェック</h2>
      </div>

      <Card title="アプリが調べたこと">
        <p className="muted small">話数の重なり、正式版の印の切れ、消えた話を指す伏線・時系列、キャラの参照切れ、採用の重なりなどを調べます。見つけても自動では直しません。押すとその場所へ移動します。</p>
        <p className={warn.length ? 'warn-text' : 'ok-text'}>{warn.length ? `要確認 ${warn.length}件` : '✓ 要確認はありません'}{info.length ? `・お知らせ ${info.length}件` : ''}</p>
        <button className="btn small" onClick={() => (reload(), toast('もう一度調べました'))}>
          もう一度調べる
        </button>
      </Card>

      {warn.length > 0 && (
        <section className="card" aria-label="要確認">
          <h2 className="card-title-plain">要確認</h2>
          <ul className="list">{warn.map(row)}</ul>
        </section>
      )}
      {info.length > 0 && (
        <section className="card" aria-label="お知らせ">
          <h2 className="card-title-plain">お知らせ</h2>
          <ul className="list">{info.map(row)}</ul>
        </section>
      )}

      <Card title="AIに確認を頼む">
        <p className="muted small">人物（性格・口調・設定）・伏線・物語の流れの食い違いは、アプリでは分かりません。全部の話のストーリー・キャラ設定・伏線・時系列・決定事項をまとめた資料を作り、AIに確認を頼めます。答えの「未決」の箇条書きは、受信箱から決定事項に登録できます。</p>
        <button
          className="btn primary wide"
          onClick={async () => {
            try {
              const r = await createRequest({ workId: work.id, purpose: 'check' });
              navigate(`/requests/${r.id}`);
            } catch (e) {
              toast(String((e as Error).message), 'error');
            }
          }}
        >
          ➚ AIに整合性の確認を頼む（引き継ぎ資料つき）
        </button>
      </Card>
    </div>
  );
}
