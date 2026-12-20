/**
 * Shown over the plan or the map once the first run has played out and the others are still being worked out. Without it
 * the screen stands still on an empty building. The ring turns by a CSS transform, which keeps going while the page works.
 */
export function Finishing({ done, most }: { done: number; most: number }) {
  return (
    <div className="finishing" data-testid="finishing">
      <span className="finishing-ring" aria-hidden="true" />
      <p>
        <strong role="status">Repeating the evacuation</strong>
        <span className="num" data-testid="finishing-count">{done} of up to {most} runs</span>
      </p>
    </div>
  );
}
