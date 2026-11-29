import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';

/** Inside the plan editor the forms are docked beside the canvas (EDIT-01) instead of covering it. */
export const DockedForms = createContext(false);

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose?: () => void }) {
  const docked = useContext(DockedForms);
  // EDIT-21: focus moves into the form when it opens (the form itself, so a phone does not raise its keyboard) and back
  // to where it was when it closes, so a screen-reader user hears it open and is not left stranded
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => { if (before && before !== document.body && before.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  // Enter in a field confirms the form, as its primary button does
  const enter = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose?.();
    const t = e.target as HTMLElement;
    if (e.key !== 'Enter' || t.tagName !== 'INPUT' || (t as HTMLInputElement).type === 'checkbox' || t.closest('form')) return;
    const ok = box.current?.querySelector<HTMLButtonElement>('.actions .btn.primary:not(:disabled)');
    if (ok) { e.preventDefault(); ok.click(); }
  };
  if (docked) {
    return (
      <section ref={box} tabIndex={-1} className="inspector" role="dialog" aria-label={title} data-testid="inspector" onKeyDown={enter}>
        <h3>{title}</h3>
        {children}
      </section>
    );
  }
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={title} onPointerDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" ref={box as React.RefObject<HTMLDivElement>} tabIndex={-1} onKeyDown={enter}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** A number with its unit in small caps, per the visual spec. */
export function Num({ v, unit, digits = 0, className = '' }: { v: number; unit?: string; digits?: number; className?: string }) {
  const text = Number.isFinite(v) ? v.toFixed(digits) : '—';
  return (
    <span className={`num ${className}`}>
      {text}
      {unit ? <span className="unit">{unit}</span> : null}
    </span>
  );
}

export function Stamp({ kind, children }: { kind: 'pass' | 'warn' | 'critical'; children: ReactNode }) {
  return <span className={`stamp ${kind}`}>{children}</span>;
}
