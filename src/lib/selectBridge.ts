// 選択欄（▼）の選び直しを、どんな操作でも確実にアプリへ伝える。
// 指で選ぶと、ブラウザは「input」と「change」の2つの合図を続けて出し、アプリは「change」で受け取る。
// ところが、AIによる自動操作や一部の入力補助は「input」だけを出すことがあり、
// 画面の見た目は選んだ状態なのにアプリは「まだ選んでいない」と思い込む
// （受信箱の振り分け先・制作依頼で、話を選んでもページが選べなかった件の原因）。
// → 「input」のあとに「change」が来なかったときだけ、代わりに「change」を出す。
export function installSelectBridge(doc: Document = document): void {
  const waiting = new WeakSet<HTMLSelectElement>();
  doc.addEventListener(
    'input',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLSelectElement)) return;
      waiting.add(el);
      setTimeout(() => {
        if (!waiting.has(el)) return;
        waiting.delete(el);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, 0);
    },
    true,
  );
  doc.addEventListener(
    'change',
    (e) => {
      if (e.target instanceof HTMLSelectElement) waiting.delete(e.target);
    },
    true,
  );
}
