const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/bmp': 'bmp' };

export function pastedImages(data) {
  if (!data) return [];
  const items = Array.from(data.items || [])
    .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
    .map(item => item.getAsFile()).filter(Boolean);
  const files = items.length ? items : Array.from(data.files || []).filter(file => file.type.startsWith('image/'));
  return files.map(file => {
    const extension = extensions[file.type];
    if (!extension || /\.(png|jpe?g|webp|bmp)$/i.test(file.name || '')) return file;
    return new File([file], `clipboard-${Date.now()}.${extension}`, { type: file.type, lastModified: file.lastModified });
  });
}

export async function copyPrompt(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch { /* HTTP/LAN or denied Clipboard API: try the legacy copy action. */ }
  const focused = document.activeElement;
  const selection = window.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange()) : [];
  const inputSelection = focused && typeof focused.selectionStart === 'number'
    ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;';
  document.body.appendChild(field);
  try {
    field.select();
    if (!document.execCommand('copy')) throw new Error('Không sao chép được. Hãy chọn nội dung tin nhắn và nhấn Ctrl+C.');
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
    if (inputSelection) focused.setSelectionRange(...inputSelection);
    if (selection) { selection.removeAllRanges(); ranges.forEach(range => selection.addRange(range)); }
  }
}
