// 画面の途中で問題が起きても真っ白にせず、何が起きたかと「開き直す」を出す（2026-12-08 真っ白になった件の対策）
import { Component, type ReactNode } from 'react';
declare const __APP_VERSION__: string;

export class CrashGuard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    const detail = `${e.name}: ${e.message}\n${(e.stack ?? '').split('\n').slice(0, 6).join('\n')}\n版 ${__APP_VERSION__}・${location.pathname}`;
    return (
      <div className="crash">
        <h1>画面を表示できませんでした</h1>
        <p>この端末に保存した作品・案は消えていません。下の「開き直す」を押してください。直らないときは、下の文をコピーして Claude に送ってください。</p>
        <pre>{detail}</pre>
        <div className="crash-btns">
          <button className="btn primary wide" onClick={() => location.reload()}>
            開き直す
          </button>
          <button className="btn wide" onClick={() => location.assign('/')}>
            ホームを開く
          </button>
          <button
            className="btn wide"
            onClick={() => {
              navigator.clipboard?.writeText(detail).catch(() => undefined);
            }}
          >
            この文をコピー
          </button>
        </div>
      </div>
    );
  }
}
