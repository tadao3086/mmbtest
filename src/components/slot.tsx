import { imageBlob, type StoredImage } from '../lib/storedImage';
import { useEffect, useState } from 'react';
import { AI_SHORT, type Proposal } from '../db/types';
import type { SlotSummary } from '../db/manga';

export const aiShort = (ai: string) => AI_SHORT[ai] ?? ai;

/** 枠の状態：採用（どのAI）／検討中 N案／未 */
export function SlotChip({ s }: { s: SlotSummary }) {
  if (s.adopted)
    return (
      <span className="chip chip-adopted">
        採用（{aiShort(s.adopted.ai)}）{s.considering > 0 && <span className="chip-sub">＋検討{s.considering}</span>}
      </span>
    );
  if (s.official)
    return (
      <span className="chip chip-adopted">
        正式版（自分）{s.considering > 0 && <span className="chip-sub">＋検討{s.considering}</span>}
      </span>
    );
  if (s.considering > 0) return <span className="chip chip-considering">検討中 {s.considering}案</span>;
  if (s.total > 0) return <span className="chip chip-none">不採用のみ</span>;
  return <span className="chip chip-none">未</span>;
}

export function useObjectUrl(img: Blob | StoredImage | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!img) return setUrl(null);
    const u = URL.createObjectURL(imageBlob(img));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [img]);
  return url;
}

export function ProposalImage({ p, className, onOpen }: { p: Proposal; className?: string; onOpen?: () => void }) {
  const url = useObjectUrl(p.image);
  if (!url) return p.imageLost ? <p className="warn-text small">⚠ 前の版で保存した画像が、この端末では読めなくなっていました。お手数ですが、画像をもう一度登録してください。</p> : null;
  return (
    <button className={`img-btn ${className ?? ''}`} onClick={onOpen} aria-label="画像を大きく見る" type="button">
      <img src={url} alt={`画像ネーム（${p.ai}）`} loading="lazy" />
    </button>
  );
}
