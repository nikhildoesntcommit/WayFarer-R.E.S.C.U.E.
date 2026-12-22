import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** The width an element really has, in CSS pixels, so that a chart is drawn at its true size and its text never scales. */
export function useWidth<T extends Element>(first = 560): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(first);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { const w = Math.round(el.getBoundingClientRect().width); if (w > 0) setWidth(w); };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width];
}
