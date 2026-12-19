import { OMNI } from '../editModel';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../network/queryClient';
import { useState, useEffect } from 'react';
import { API_BASE } from '../network/api';
import './ModelSelector.css';

export const isQwen21 = name => name === OMNI;

const upscaleKey = ['settings', 'omni-upscale'];
const upscaleUrl = API_BASE + '/api/settings/omni-upscale';

function OmniUpscale() {
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: upscaleKey, retry: false,
    queryFn: ({ signal }) => fetchJson(upscaleUrl, 'Không đọc được thiết lập.', { signal }),
  });
  const update = useMutation({
    mutationFn: enabled => fetchJson(upscaleUrl, 'Không lưu được thiết lập.', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
    }),
    onSuccess: async data => {
      await client.cancelQueries({ queryKey: upscaleKey });
      client.setQueryData(upscaleKey, old => ({ ...old, ...data }));
    },
    onSettled: () => client.invalidateQueries({ queryKey: upscaleKey }),
  });
  const { enabled, available } = settings.data || {};
  return <div className="omni-upscale">
    <button type="button" role="switch" aria-checked={!!enabled}
      disabled={!settings.data || update.isPending} onClick={() => update.mutate(!enabled)}>
      Upscale GPU · 1,25× <span aria-hidden="true" />
    </button>
    <small role="status">{settings.isError ? 'Không đọc được thiết lập upscale.' :
      update.isError ? 'Không lưu được thiết lập. Hãy thử lại.' :
      update.isPending ? 'Đang lưu…' : !settings.data ? 'Đang kiểm tra…' :
      !enabled ? 'Đã tắt · Giữ ảnh render 1024.' :
      !available ? 'Thiếu node CUDA. Giữ ảnh 1024. Kiểm tra node ImageGen trong ComfyUI.' :
      '1024 → 1280 sau khi tạo. Giữ ảnh gốc nếu thiếu VRAM.'}</small>
    <small>Áp dụng ngay cho lượt Omni tiếp theo trong Chat, Chỉnh sửa ảnh và Pool.</small>
  </div>;
}

export default function ModelSelector({ value, onChange }) {
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    let mounted = true;
    fetch(`${API_BASE}/api/models`)
      .then(r => r.json())
      .then(data => {
        if (!mounted) return;
        const items = (data.unet || []).map(m => m.name);
        setModels(items);
        setLoading(false);
      })
      .catch(err => {
        if (!mounted) return;
        setError(err.message);
        setLoading(false);
      });
    return () => { mounted = false; };
  }, []);

  const clean = (n) => {
    if (isQwen21(n)) return 'Qwen Image 2.1 Omni · Q4_K_M';
    if (!n) return 'qwen-rapid-nsfw-v9.0-Q4_K_S';
    const s = n.endsWith('.gguf') ? n.slice(0, -5) : n;
    return s.replace(/_/g, ' ');
  };

  const filtered = search
    ? models.filter(m => m.toLowerCase().includes(search.toLowerCase()))
    : models;

  const select = (name) => {
    onChange({ ...value, unet: name });
    setIsOpen(false);
  };

  if (loading) return <div className="model-selector loading">Đang tải...</div>;
  if (error) return <div className="model-selector error">{error}</div>;

  return (
    <div className={`model-selector ${isOpen ? 'open' : ''}`}>
      <button
        type="button"
        className="model-selector-toggle"
        onClick={() => setIsOpen(!isOpen)}
      >
        <span>Unet: {clean(value?.unet)}</span>
      </button>

      {isQwen21(value?.unet) && <small role="status">{models.includes(value.unet)
        ? 'Turbo · 4 bước · CFG 1 · Denoise 100% · 1024 px'
        : 'Máy AI chưa sẵn sàng cho Qwen 2.1. Hãy chọn model khác.'}</small>}
      {isQwen21(value?.unet) && models.includes(OMNI) && <OmniUpscale />}
      {isOpen && (
        <div className="model-selector-dropdown">
          <input
            className="model-search-input"
            type="text"
            placeholder="Tìm..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <div className="model-list">
            <div
              className={`model-item ${!value?.unet ? 'sel' : ''}`}
              onClick={() => select('')}
            >
              {clean('qwen-rapid-nsfw-v9.0-Q4_K_S.gguf')}
            </div>
            {filtered.map(name => (
              <div
                key={name}
                className={`model-item ${value?.unet === name ? 'sel' : ''}`}
                onClick={() => select(name)}
              >
                {clean(name)}
              </div>
            ))}
          </div>
          <button type="button" className="model-close-btn" onClick={() => setIsOpen(false)}>
            Đóng
          </button>
        </div>
      )}
    </div>
  );
}
