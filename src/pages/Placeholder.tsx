import { Card, Planned } from '../components/ui';

export default function Placeholder({ stage, lead, items }: { stage: string; lead: string; items: string[] }) {
  return (
    <div className="stack">
      <Card title="この画面について" right={<Planned stage={stage} />}>
        <p className="muted">{lead}</p>
        <p className="muted small">まだ使えません。予定している機能：</p>
        <ul className="plan-list">
          {items.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
