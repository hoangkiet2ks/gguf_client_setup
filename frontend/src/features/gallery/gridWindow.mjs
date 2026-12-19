export function gridWindow(count, columns, tile, gap, offset, viewport) {
  const pitch = tile + gap;
  const rows = Math.ceil(count / columns);
  const first = Math.min(Math.max(0, rows - 1), Math.max(0, Math.floor(offset / pitch) - 2));
  const end = Math.min(rows, Math.max(first + 1, Math.ceil((offset + viewport) / pitch) + 2));
  return { start: first * columns, end: Math.min(count, end * columns),
    top: first * pitch, bottom: (rows - end) * pitch };
}
