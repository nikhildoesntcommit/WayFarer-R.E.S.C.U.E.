/** Each piece of furniture as a floor plan draws it, from above. */
const box = (w: number, h: number, r = 1) => <rect x={16 - w / 2} y={16 - h / 2} width={w} height={h} rx={r} className="body" />;

const DRAWN: Record<string, JSX.Element> = {
  Table: <>{box(26, 17)}</>,
  Desk: <>{box(26, 13)}<path d="M19 22.5v-13" /></>,
  Chair: <>{box(13, 13, 2)}<path d="M9.5 8.5h13" className="thick" /></>,
  Bench: <>{box(28, 7)}<path d="M12 12.5v7M20 12.5v7" /></>,
  Cupboard: <>{box(24, 12)}<path d="M4 10l24 12M28 10L4 22" /></>,
  Sofa: <>{box(28, 15, 3)}<path d="M8 23.5V13h16v10.5M16 13v10.5" /></>,
  Bed: <>{box(16, 27)}<path d="M11 6h10v5H11zM8 14.5h16" /></>,
  Stage: <>{box(29, 20)}<path d="M4.5 17.5h23M9.5 12h13" /></>,
  Pillar: <rect x="11" y="11" width="10" height="10" className="solid" />,
  Box: <>{box(17, 17)}<path d="M7.5 7.5l17 17" /></>,
};

export function FurnitureIcon({ label }: { label: string }) {
  return <svg className="furn-icon" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">{DRAWN[label] ?? DRAWN.Box}</svg>;
}
