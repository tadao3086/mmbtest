// 端末どうしの送り・受け取り（iPhone ⇄ Mac）の画面と部品
import { useEffect, useState } from 'react';
import { Card, Modal, toast } from '../components/ui';
import { navigate } from '../lib/router';
import {
  existingTitle,
  fetchGroup,
  groupDeviceItems,
  listDeviceItems,
  receiveGroup,
  removeItem,
  sendWork,
  thisDevice,
  type DeviceGroup,
  type ReceiveMode,
} from '../db/deviceTransfer';
import type { RestorePlan } from '../db/backup';

const KEEP_DAYS = 7;
const mb = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))}KB` : `${(n / 1_000_000).toFixed(1)}MB`);
const fmt = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};
/** 箱から消える日 */
const until = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + KEEP_DAYS * 86400_000);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

/** 箱の中身（作品ごと）。電波が無い・ログインが切れているときは空 */
export function useDeviceGroups(tick = 0) {
  const [groups, setGroups] = useState<DeviceGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    listDeviceItems()
      .then((items) => {
        if (!live) return;
        setGroups(groupDeviceItems(items, thisDevice().id));
        setError(null);
      })
      .catch((e) => {
        if (!live) return;
        setGroups([]);
        setError((e as Error).message);
      });
    return () => {
      live = false;
    };
  }, [tick, n]);
  const arrived = (groups ?? []).filter((g) => !g.mine && g.complete);
  return { groups, arrived, error, reload: () => setN((x) => x + 1) };
}

/** ホームのお知らせ：ほかの端末から作品が届いている */
export function DeviceArrivedNotice() {
  const { arrived } = useDeviceGroups();
  if (!arrived.length) return null;
  const g = arrived[0];
  return (
    <button className="notice arrived-notice" onClick={() => navigate('/devices')}>
      📲 {arrived.length === 1 ? `${g.deviceName}から作品「${g.workTitle}」が届いています。` : `ほかの端末から作品が${arrived.length}件届いています。`}受け取る ›
    </button>
  );
}

/** 作品の画面：この作品をもう一方の端末へ送る */
export function DeviceSendCard({ workId, workTitle }: { workId: string; workTitle: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const me = thisDevice();
  return (
    <Card title="ほかの端末へ送る">
      <p className="muted small">
        この作品を、同じパスワードでログインしているもう一方の端末（iPhone・Mac など）へ送ります。相手の端末でアプリを開くと、ホームに「作品が届いています」と出ます。
        <b>{KEEP_DAYS}日以内</b>に受け取ってください（過ぎると消えます）。相手の端末の電源は切れていても大丈夫です。
      </p>
      <button
        className="btn primary"
        disabled={!!busy}
        onClick={async () => {
          setBusy('準備しています…');
          setDone(false);
          try {
            const r = await sendWork(workId, (i, total) => setBusy(total > 1 ? `送っています…（${i}/${total}）` : '送っています…'));
            setDone(true);
            toast(`「${workTitle}」を送りました（${mb(r.bytes)}）`);
          } catch (e) {
            toast(String((e as Error).message), 'error');
          } finally {
            setBusy(null);
          }
        }}
      >
        📲 {busy ?? 'この作品を送る'}
      </button>
      <span className="muted small">いまの端末：{me.name}</span>
      {done && (
        <p className="ok-text small">
          ✓ 送りました。もう一方の端末でMANGA MASTER BASEを開いて、ホームの「作品が届いています」から受け取ってください。
        </p>
      )}
      <button className="link-btn" onClick={() => navigate('/devices')}>
        送ったもの・届いたものを見る ›
      </button>
    </Card>
  );
}

/** 画面：ほかの端末との送り・受け取り */
export default function DeviceTransferPage() {
  const { groups, error, reload } = useDeviceGroups();
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ g: DeviceGroup; plan: RestorePlan; current: string } | null>(null);
  const me = thisDevice();

  if (!groups) return <p className="muted">読み込み中…</p>;
  const arrived = groups.filter((g) => !g.mine);
  const sent = groups.filter((g) => g.mine);

  const finish = async (g: DeviceGroup, plan: RestorePlan, mode: ReceiveMode) => {
    setBusy(g.batch);
    try {
      const r = await receiveGroup(g, plan, mode);
      toast(mode === 'overwrite' ? `「${r.title}」を上書きしました` : `「${r.title}」を受け取りました`);
      setAsk(null);
      navigate(`/works/${r.workId}`);
    } catch (e) {
      toast(String((e as Error).message), 'error');
      setBusy(null);
    }
  };

  const receive = async (g: DeviceGroup) => {
    setBusy(g.batch);
    try {
      const plan = await fetchGroup(g);
      const current = await existingTitle(plan);
      if (current === null) return finish(g, plan, 'new');
      setAsk({ g, plan, current });
      setBusy(null);
    } catch (e) {
      toast(String((e as Error).message), 'error');
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      <p className="muted small">
        いまの端末：<b>{me.name}</b>。作品は端末ごとに保存されています。もう一方の端末へは、作品の画面の「ほかの端末へ送る」で送れます。届いたものは{KEEP_DAYS}日たつと消えます。
      </p>
      {error && <p className="error">{error}</p>}

      <Card title="ほかの端末から届いた作品">
        {arrived.length === 0 ? (
          <p className="muted">届いている作品はありません。</p>
        ) : (
          <ul className="list">
            {arrived.map((g) => (
              <li key={g.batch} className="device-row">
                <span className="list-main">
                  <span className="list-title">{g.workTitle}</span>
                  <span className="list-sub">
                    {g.deviceName}から・{fmt(g.createdAt)}・{mb(g.size)}・{until(g.createdAt)}まで
                  </span>
                </span>
                {g.complete ? (
                  <button className="btn small primary" disabled={!!busy} onClick={() => receive(g)}>
                    {busy === g.batch ? '受け取り中…' : '受け取る'}
                  </button>
                ) : (
                  <span className="muted small">届く途中です</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`この端末（${me.name}）から送ったもの`}>
        {sent.length === 0 ? (
          <p className="muted">まだ受け取られていないものはありません。</p>
        ) : (
          <>
            <ul className="list">
              {sent.map((g) => (
                <li key={g.batch} className="device-row">
                  <span className="list-main">
                    <span className="list-title">{g.workTitle}</span>
                    <span className="list-sub">
                      {fmt(g.createdAt)}に送信・{mb(g.size)}・{until(g.createdAt)}まで
                    </span>
                  </span>
                  <button
                    className="btn small"
                    disabled={!!busy}
                    onClick={async () => {
                      setBusy(g.batch);
                      try {
                        for (const id of g.ids) await removeItem(id);
                        toast('送るのを取り消しました');
                      } catch (e) {
                        toast(String((e as Error).message), 'error');
                      }
                      setBusy(null);
                      reload();
                    }}
                  >
                    取り消す
                  </button>
                </li>
              ))}
            </ul>
            <p className="muted small">もう一方の端末で受け取ると、ここから消えます。</p>
          </>
        )}
      </Card>

      {ask && (
        <Modal title="同じ作品があります" onClose={() => setAsk(null)}>
          <div className="confirm-msg">
            この端末にも「{ask.current}」があります。{ask.g.deviceName}から届いた作品をどう受け取りますか？
            <ul className="device-choices">
              <li>
                <b>上書きする</b>：この端末の「{ask.current}」を、届いた内容に置きかえます。この端末だけで直した所は消えます（設定 → バックアップの「入れ替える前に戻す」で元に戻せます）。
              </li>
              <li>
                <b>別の作品として追加</b>：今の作品はそのまま残し、「{ask.g.workTitle}（{ask.g.deviceName}から）」として追加します。
              </li>
            </ul>
          </div>
          <div className="device-choice-btns">
            <button className="btn danger" disabled={!!busy} onClick={() => finish(ask.g, ask.plan, 'overwrite')}>
              上書きする
            </button>
            <button className="btn primary" disabled={!!busy} onClick={() => finish(ask.g, ask.plan, 'copy')}>
              別の作品として追加
            </button>
            <button className="btn" disabled={!!busy} onClick={() => setAsk(null)}>
              やめる（届いたまま残す）
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
