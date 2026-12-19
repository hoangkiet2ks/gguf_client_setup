import { useLayoutEffect, useRef, useState } from 'react';
import { gridWindow } from './gridWindow.mjs';

export default function LibraryGrid({ items, children }) {
  const ref = useRef(null);
  const [range, setRange] = useState({ start: 0, end: 40, top: 0, bottom: 0 });
  useLayoutEffect(() => {
    const grid = ref.current;
    let frame;
    function measure() {
      const rect = grid.getBoundingClientRect();
      if (!rect.width) return;
      const style = getComputedStyle(grid);
      const columns = style.gridTemplateColumns.split(' ').length;
      const gap = parseFloat(style.columnGap) || 0;
      const tile = (grid.clientWidth - gap * (columns - 1)) / columns;
      if (tile <= 0) return;
      const next = gridWindow(items.length, columns, tile, gap, -rect.top, window.innerHeight);
      setRange(old => old.start === next.start && old.end === next.end &&
        old.top === next.top && old.bottom === next.bottom ? old : next);
    }
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }
    measure();
    const resize = new ResizeObserver(schedule);
    resize.observe(grid);
    resize.observe(grid.parentElement);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [items.length]);
  return <div ref={ref} className="library-grid windowed-grid" style={{ paddingTop: range.top, paddingBottom: range.bottom }}>
    {items.slice(range.start, range.end).map(children)}
  </div>;
}
