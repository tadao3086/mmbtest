// 違いの比較と部分採用（まとめ直し）
import { useMemo, useRef, useState } from 'react';
import { diffLines, mergeLines, saveMerged } from '../db/official';
import { KIND_LABEL, PSTATUS_LABEL, type Manuscript, type MergedFrom, type Proposal, type ProposalKind } from '../db/types';
import { Modal, toast } from '../components/ui';
import { aiShort } from '../components/slot';
import { paragraphs } from '../lib/text';

export interface Source {
  key: string; // 'official' か 案のID
  label: string;
  text: string;
  proposal: Proposal | null;
  msId?: string; // 正式版のときは版のID
}

export function makeSources(current: Manuscript | null, proposals: Proposal[]): Source[] {
  const out: Source[] = [];
  if (current) out.push({ key: 'official', label: `正式版（第${current.no}版）`, text: current.content, proposal: null, msId: current.id });
  for (const p of proposals)
    if (p.content.trim()) out.push({ key: p.id, label: `${p.ai}の案（${PSTATUS_LABEL[p.status]}・${p.createdAt.slice(5, 10).replace('-', '/')}）`, text: p.content, proposal: p });
  return out;
}

/** 2つを選んで比べ、相手にだけある行に印を付けて、まとめ直し画面へ */
export function CompareModal({ sources, onClose, onMerge }: { sources: Source[]; onClose: () => void; onMerge: (start: MergeStart) => void }) {
  const [aKey, setAKey] = useState(sources[0]?.key ?? '');
  const [bKey, setBKey] = useState(sources[1]?.key ?? sources[0]?.key ?? '');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const a = sources.find((s) => s.key === aKey);
  const b = sources.find((s) => s.key === bKey);
  const lines = useMemo(() => (a && b ? diffLines(a.text, b.text) : []), [a, b]);
  const addCount = lines.filter((l) => l.type === 'add').length;
  const same = a && b && a.key === b.key;

  const pickAll = (on: boolean) => setPicked(on ? new Set(lines.map((l, i) => (l.type === 'add' ? i : -1)).filter((i) => i >= 0)) : new Set());

  return (
    <Modal title="比べる" onClose={onClose}>
      <div className="compare-pick">
        <label className="field">
          <span className="field-label">基準（この文に足していきます）</span>
          <select className="input" aria-label="基準" value={aKey} onChange={(e) => (setAKey(e.target.value), setPicked(new Set()))}>
            {sources.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">比べる相手（使いたい行を選びます）</span>
          <select className="input" aria-label="比べる相手" value={bKey} onChange={(e) => (setBKey(e.target.value), setPicked(new Set()))}>
            {sources.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {same ? (
        <p className="muted small">同じものを選んでいます。比べる相手を変えてください。</p>
      ) : lines.every((l) => l.type === 'same') ? (
        <p className="muted small">違いはありません。</p>
      ) : (
        <>
          <p className="muted small">
            <span className="diff-key del">− 基準だけ</span> <span className="diff-key add">＋ 相手だけ</span>　相手の行に印を付けると、基準のその位置に入ります。
          </p>
          {addCount > 1 && (
            <div className="row-btns left">
              <button className="btn small" onClick={() => pickAll(true)}>
                相手の行を全部選ぶ
              </button>
              <button className="btn small" onClick={() => pickAll(false)}>
                選ぶのをやめる
              </button>
            </div>
          )}
          <div className="diff compare" aria-label="違い">
            {lines.map((l, i) =>
              l.type === 'add' ? (
                <label key={i} className={`diff-line add diff-pick${picked.has(i) ? ' on' : ''}`}>
                  <input
                    type="checkbox"
                    checked={picked.has(i)}
                    onChange={(e) => {
                      const n = new Set(picked);
                      if (e.target.checked) n.add(i);
                      else n.delete(i);
                      setPicked(n);
                    }}
                  />
                  <span>{l.text || ' '}</span>
                </label>
              ) : (
                <div key={i} className={`diff-line ${l.type}`}>
                  <span aria-hidden>{l.type === 'del' ? '−' : '　'}</span>
                  {l.text || ' '}
                </div>
              ),
            )}
          </div>
        </>
      )}
      <div className="row-btns">
        <button className="btn" onClick={onClose}>
          閉じる
        </button>
        <button
          className="btn primary"
          disabled={!a || !b || !!same}
          onClick={() => {
            if (!a || !b) return;
            const { text, used } = mergeLines(a.text, b.text, picked);
            onMerge({ text, base: a, used: b.proposal && used.length ? [{ proposalId: b.proposal.id, ai: b.proposal.ai, lines: used }] : [] });
          }}
        >
          {picked.size ? `選んだ${picked.size}行でまとめ直す` : '基準のまま まとめ直す'}
        </button>
      </div>
    </Modal>
  );
}

export interface MergeStart {
  text: string;
  base: Source | null;
  used: MergedFrom[];
}

/** まとめ直し：自由に書き直し、下のタブで各案を見ながら段落を入れる。保存で新しい版になる */
export function MergeEditor({
  episodeId,
  kind,
  page,
  sources,
  start,
  published,
  onClose,
  onSaved,
}: {
  episodeId: string;
  kind: ProposalKind;
  page: number | null;
  sources: Source[];
  start: MergeStart;
  published: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [text, setText] = useState(start.text);
  const [used, setUsed] = useState<MergedFrom[]>(start.used);
  const [tab, setTab] = useState(sources.find((s) => s.key !== start.base?.key)?.key ?? sources[0]?.key ?? '');
  const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const cur = sources.find((s) => s.key === tab);

  const insert = (para: string, src: Source) => {
    const pos = caret.current ?? text.length;
    const before = text.slice(0, pos);
    const after = text.slice(pos);
    const pre = before && !before.endsWith('\n') ? '\n' : '';
    const post = after && !after.startsWith('\n') ? '\n' : '';
    const next = before + pre + para + post + after;
    setText(next);
    caret.current = (before + pre + para).length;
    if (src.proposal) {
      const p = src.proposal;
      setUsed((u) => {
        const i = u.findIndex((x) => x.proposalId === p.id);
        if (i < 0) return [...u, { proposalId: p.id, ai: p.ai, lines: [para] }];
        const copy = [...u];
        copy[i] = { ...copy[i], lines: [...copy[i].lines, para] };
        return copy;
      });
    }
    toast(`${src.proposal ? aiShort(src.proposal.ai) : '正式版'}の段落を入れました`);
  };

  const usedAis = [...new Set(used.map((u) => u.ai))];
  return (
    <Modal title={`まとめ直す（${KIND_LABEL[kind]}）`} onClose={onClose}>
      <p className="muted small">
        自由に書き直せます。保存すると新しい版になり、前の版は履歴に残ります。{published && 'この話は公開済みです。公開した版はそのまま残ります。'}
      </p>
      <p className="muted small">
        元：{start.base?.label ?? '白紙'}
        {usedAis.length > 0 && `　使った案：${usedAis.join('・')}`}
      </p>
      <textarea
        ref={ta}
        className="input textarea official-text"
        rows={12}
        aria-label="まとめ直す本文"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onSelect={(e) => (caret.current = (e.target as HTMLTextAreaElement).selectionStart)}
        onBlur={(e) => (caret.current = e.target.selectionStart)}
      />
      <p className="field-label">見ながら入れる（最後に触った位置に入ります）</p>
      <div className="tabs" role="tablist" aria-label="入れる元">
        {sources.map((s) => (
          <button key={s.key} role="tab" aria-selected={tab === s.key} className={tab === s.key ? 'tab on' : 'tab'} onClick={() => setTab(s.key)}>
            {s.proposal ? aiShort(s.proposal.ai) : '正式版'}
          </button>
        ))}
      </div>
      {cur && (
        <ul className="paras" aria-label={`${cur.label}の段落`}>
          {paragraphs(cur.text).map((para, i) => (
            <li key={i} className="para">
              <p className="prose small">{para}</p>
              <button className="btn small" onClick={() => insert(para, cur)}>
                ＋ 入れる
              </button>
            </li>
          ))}
        </ul>
      )}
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
              const ms = await saveMerged(episodeId, kind, page, text, {
                baseManuscriptId: start.base?.msId ?? null,
                baseProposalId: start.base?.proposal?.id ?? null,
                mergedFrom: used,
              });
              toast(ms.conflict ? `別の画面で正式版が変わっていましたが、第${ms.no}版として残しました（前の版は履歴にあります）` : `第${ms.no}版として正式版にしました`);
              onSaved();
            } catch (e) {
              toast(String((e as Error).message), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          保存して正式版にする
        </button>
      </div>
    </Modal>
  );
}
