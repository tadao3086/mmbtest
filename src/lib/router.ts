import { useEffect, useState } from 'react';

// 画面の切り替えはブラウザの履歴を使う（iPhoneのスワイプ・ブラウザの戻るが効くように）
export interface Route {
  name: 'home' | 'works' | 'work' | 'episode' | 'slot' | 'characters' | 'foreshadows' | 'flow' | 'timeline' | 'decisions' | 'rules' | 'memory' | 'check' | 'inbox' | 'library' | 'requests' | 'request' | 'ai' | 'blocking' | 'devices' | 'settings' | 'notfound';
  params: Record<string, string>;
}

export function parse(path: string): Route {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/') return { name: 'home', params: {} };
  if (p === '/works') return { name: 'works', params: {} };
  const m = p.match(/^\/works\/([\w-]+)$/);
  if (m) return { name: 'work', params: { id: m[1] } };
  const fs = p.match(/^\/works\/([\w-]+)\/(foreshadows|flow|timeline|decisions|rules|memory|check)$/);
  if (fs) return { name: fs[2] as 'foreshadows' | 'flow' | 'timeline' | 'decisions' | 'rules' | 'memory' | 'check', params: { id: fs[1] } };
  if (p === '/rules') return { name: 'rules', params: {} };
  const e = p.match(/^\/episodes\/([\w-]+)$/);
  if (e) return { name: 'episode', params: { id: e[1] } };
  const st = p.match(/^\/episodes\/([\w-]+)\/story$/);
  if (st) return { name: 'slot', params: { id: st[1], kind: 'story', page: '' } };
  const pg = p.match(/^\/episodes\/([\w-]+)\/p\/(\d+)\/(textname|imagename|finalart)$/);
  if (pg) return { name: 'slot', params: { id: pg[1], kind: pg[3], page: pg[2] } };
  if (p === '/inbox') return { name: 'inbox', params: {} };
  if (p === '/library') return { name: 'library', params: {} };
  if (p === '/requests') return { name: 'requests', params: {} };
  const rq = p.match(/^\/requests\/([\w-]+)$/);
  if (rq) return { name: 'request', params: { id: rq[1] } };
  if (p === '/settings') return { name: 'settings', params: {} };
  if (p === '/ai') return { name: 'ai', params: {} };
  if (p === '/blocking') return { name: 'blocking', params: {} };
  if (p === '/devices') return { name: 'devices', params: {} };
  if (p === '/characters') return { name: 'characters', params: {} };
  return { name: 'notfound', params: {} };
}

/** 各画面の「戻る」先（履歴が無いとき＝直接開いたときに使う） */
export function parentOf(r: Route): string | null {
  switch (r.name) {
    case 'home':
      return null;
    case 'work':
    case 'episode':
      return '/works';
    case 'slot':
      return `/episodes/${r.params.id}`;
    case 'characters':
    case 'ai':
    case 'blocking':
      return '/settings';
    case 'foreshadows':
    case 'flow':
    case 'timeline':
    case 'decisions':
    case 'memory':
    case 'check':
      return `/works/${r.params.id}`;
    case 'request':
      return '/requests';
    case 'rules':
      return r.params.id ? `/works/${r.params.id}` : '/settings';
    default:
      return '/';
  }
}

const listeners = new Set<() => void>();
let depth = 0; // このアプリ内で進んだ回数（0なら履歴で戻るとアプリの外に出てしまう）

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (to === location.pathname) return;
  if (opts.replace) history.replaceState({ depth }, '', to);
  else {
    depth++;
    history.pushState({ depth }, '', to);
  }
  listeners.forEach((f) => f());
  window.scrollTo(0, 0);
}

export function goBack(r: Route) {
  if (depth > 0) history.back();
  else {
    const p = parentOf(r);
    if (p) navigate(p, { replace: true });
  }
}

window.addEventListener('popstate', (e) => {
  depth = typeof e.state?.depth === 'number' ? e.state.depth : 0;
  listeners.forEach((f) => f());
});

export function useRoute(): Route {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const f = () => setPath(location.pathname);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);
  return parse(path);
}
