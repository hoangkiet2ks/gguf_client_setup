import { useState } from 'react';
import { API_BASE } from '../network/api';

const key = 'imagegen:presets:' + API_BASE;
function read() {
  try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
}
export default function QuickPresets({ value, apply, expanded = false, maxLength = 8000 }) {
  const [items, setItems] = useState(read);
  function persist(next) {
    try { localStorage.setItem(key, JSON.stringify(next)); setItems(next); }
    catch { window.alert('Không lưu được preset trên thiết bị này.'); }
  }
  function save() {
    const name = window.prompt('Tên preset trên thiết bị này')?.trim();
    if (!name || (items.some(i => i.name === name) && !window.confirm('Ghi đè preset này?'))) return;
    persist([{ ...value, name }, ...items.filter(i => i.name !== name)]);
  }
  function choose(item) {
    let prompt = item.prompt;
    for (const token of new Set(prompt.match(/\{\{[^{}]+\}\}/g))) {
      const answer = window.prompt(token.slice(2, -2));
      if (answer === null) return;
      prompt = prompt.replaceAll(token, () => answer);
    }
    if (prompt.length > maxLength) return window.alert('Prompt quá dài cho màn hình này.');
    apply({ ...item, prompt });
  }
  return <details className="quick-presets" open={expanded || undefined}><summary hidden={expanded}>☆ Preset</summary>
    <button type="button" disabled={!value.prompt.trim()} onClick={save}>＋ Lưu cấu hình hiện tại</button>
    {items.map(item => <div key={item.name}>
      <button type="button" onClick={() => choose(item)}>{item.name} · {Math.round(item.denoise * 100)}%</button>
      <button type="button" aria-label={'Xóa ' + item.name} onClick={() => window.confirm('Xóa preset này?') && persist(items.filter(i => i !== item))}>×</button>
    </div>)}
  </details>;
}
