import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { HelpBody } from '../HelpPage';
import { HELP_SECTIONS, topicOf, type HelpSection, type TopicId } from './topics';

/**
 * DOC-02. A "?" beside a tool, a result or a setting: a short "what is this" in place, and "More" opens the matching
 * section of the Help page over the screen, so nothing on the screen is lost.
 */
export function Info({ topic }: { topic: TopicId }) {
  const tp = topicOf(topic);
  const box = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const [more, setMore] = useState<HelpSection | null>(null);
  // close on a tap elsewhere, Escape, or the screen scrolling under it (it is fixed to the screen, not the page)
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const scrolled = (e: Event) => { if (!(e.target instanceof Node && box.current?.contains(e.target))) setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    document.addEventListener('scroll', scrolled, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
      document.removeEventListener('scroll', scrolled, true);
    };
  }, [open]);
  return (
    <>
      <details ref={box} className="why info" open={open} data-testid={`info-${topic}`}
        onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        {/* placed on the press itself: the toggle event comes only after the opened box has been drawn once */}
        <summary aria-label={`What is ${tp.title}?`} onClick={() => box.current && setPlace(placeNear(box.current.getBoundingClientRect()))}>?</summary>
        {/* only in the page while open: a closed "?" adds no text for search or a screen reader to trip over */}
        {open ? (
          <div className="why-body" role="note" style={place}>
            <p><strong>{tp.title}</strong></p>
            <p>{tp.what}</p>
            <button type="button" className="btn small" data-testid="info-more" onClick={() => { setOpen(false); setMore(tp.more); }}>
              More: {HELP_SECTIONS[tp.more].title}
            </button>
          </div>
        ) : null}
      </details>
      {more ? <HelpSheet section={more} onClose={() => setMore(null)} /> : null}
    </>
  );
}

/**
 * Where the note goes: fixed to the screen beside the "?", so no scrolling panel or toolbar can cut it off; below it
 * when there is more room below, otherwise above, and kept inside the screen's width.
 */
function placeNear(r: DOMRect): CSSProperties {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(340, vw - 16);
  const left = Math.max(8, Math.min(r.right - width, vw - width - 8, r.left));
  const below = vh - r.bottom >= r.top;
  return { position: 'fixed', width, left, right: 'auto', ...(below ? { top: r.bottom + 4, bottom: 'auto' } : { bottom: vh - r.top + 4, top: 'auto' }), maxHeight: (below ? vh - r.bottom : r.top) - 16, overflow: 'auto' };
}

/** The Help page over the current screen, at one section. Escape, Close or a tap outside returns to the screen. */
export function HelpSheet({ section, onClose }: { section: HelpSection; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => { if (before && before !== document.body && before.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="Help" data-testid="help-sheet"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal help help-sheet" ref={box} tabIndex={-1}>
        <div className="help-sheet-head">
          <h3>Help</h3>
          <button type="button" className="btn small" onClick={onClose} data-testid="help-sheet-close">Close</button>
        </div>
        <HelpBody focus={section} />
      </div>
    </div>
  );
}
