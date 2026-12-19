import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE } from '../../shared/network/api';
import { chatListQuery } from '../../shared/network/queryClient';
import './AppSidebar.css';
import { PrivacyModeButton } from '../../shared/privacy/PrivateImage';
import { useJobEvents } from '../../shared/jobs/JobEvents';

// Pose references remain temporarily hidden.
export const features = [
  ['studio', 'Studio cắt ghép', 'M4 3v14a3 3 0 0 0 3 3h14 M3 7h14a3 3 0 0 1 3 3v11 M8 3v13h13'],
  ['chat', 'Chat chỉnh ảnh', 'M4 4h16v12H9l-5 4z'],
  ['edit', 'Chỉnh sửa ảnh', 'M3 3h18v18H3z M3 16l5-5 4 4 3-3 6 6'],
  ['batch', 'Chỉnh sửa liên tiếp', 'M4 3h14v13H4z M8 20h14V7 M5 13l4-4 4 4 2-2 3 3'],
  ['inpaint', 'Tô vùng cần sửa', 'M4 16 16 4l4 4L8 20H4z M13 7l4 4'],
  ['uncover-face', 'Xoá vật thể che mặt', 'M8 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M2 21c0-8 12-8 12 0 M16 6h6 M19 3v6'],
];
export async function chatRequest(method = 'GET') {
  const response = await fetch(`${API_BASE}/api/chats`, { method, signal: AbortSignal.timeout(30000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Không tải được danh sách chat.');
  return data;
}
export function Icon({ path }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>;
}
export function JobShortcut({ editor, onOpenChat }) {
  const { progress } = useJobEvents();
  const current = Object.values(progress).at(-1);
  const client = useQueryClient();
  if (!current) return null;
  const matches = item => item.promptId === current.promptId;
  const chat = client.getQueriesData({ queryKey: ['chat'] }).find(([, data]) => data?.turns?.some(matches))?.[1];
  const pool = client.getQueryData(['batch'])?.items?.some(matches);
  const tool = editor.activePromptId === current.promptId && editor.activeJobFeature;
  const name = chat ? 'Chat' : pool ? 'Pool' : features.find(([id]) => id === tool)?.[1];
  const content = <>{name || 'Đang tạo ảnh'} · {current.value}/{current.max}
    <progress value={current.value} max={current.max}/></>;
  return name ? <button className="job-shortcut" onClick={() => chat ? onOpenChat(chat) : editor.selectFeature(pool ? 'batch' : tool)}>{content}</button>
    : <div className="job-shortcut" role="status">{content}</div>;
}

function SidebarContents({ editor, chats, error, creating, selectedChatId, onOpenChat, onCreate, onRetry, onManage, managing, canCollapseChats, chatsCollapsed, onToggleChats, mobile = false }) {
  const [tip, setTip] = useState(null);
  function showTip(e) {
    const button = e.target.closest('button');
    if (!button || mobile) return;
    setTip({ text:button.getAttribute('aria-label'), y:button.getBoundingClientRect().top });
  }
  const [query, setQuery] = useState('');
  const items = chats.filter(chat => (chat.title || '').toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')));
  return <div className="sidebar-columns">
    {tip && <span className="rail-tip" aria-hidden="true" style={{top:tip.y}}>{tip.text}</span>}
    <nav onPointerOver={showTip} onPointerLeave={() => setTip(null)} onFocus={showTip} onBlur={() => setTip(null)} onScroll={() => setTip(null)} className="sidebar-rail" aria-label="Chức năng ứng dụng">
      {canCollapseChats && chatsCollapsed && <button type="button" title="Mở danh sách chat" aria-label="Mở danh sách chat" aria-expanded="false" onClick={onToggleChats}><Icon path="M4 6h16M4 12h16M4 18h16"/></button>}
      {features.map(([id, label, path]) => <button key={id} type="button" title={label} aria-label={label} aria-current={editor.activeFeature === id ? 'page' : undefined} onClick={() => editor.selectFeature(id)}><Icon path={path}/></button>)}
      <div className="sidebar-rail-divider"/>
      <PrivacyModeButton />
      <button type="button" title="Kho ảnh & album" aria-label="Kho ảnh & album" aria-current={editor.libraryOpen ? 'page' : undefined} onClick={() => { editor.setLibraryOpen(true); editor.setIsFeatureMenuOpen(false); }}><Icon path="M3 5h7l2 2h9v13H3z"/></button>
      <button type="button" title="Kết nối máy AI" aria-label="Kết nối máy AI" onClick={() => { editor.setConnectionOpen(true); editor.setIsFeatureMenuOpen(false); }}><Icon path="M4 3h16v7H4z M4 14h16v7H4z M7 6h.01 M7 17h.01"/></button>
      <button className="sidebar-power" type="button" title={editor.isShuttingDown ? 'Đang tắt server…' : 'Tắt server'} aria-label={editor.isShuttingDown ? 'Đang tắt server' : 'Tắt server'} disabled={editor.isShuttingDown} onClick={editor.handleShutdown}><Icon path="M12 3v9 M6.3 5.7a8 8 0 1 0 11.4 0"/></button>
    </nav>
    <section className="sidebar-chats" aria-label="Các cuộc trò chuyện">
      <header className="sidebar-chat-heading"><strong>ImageGen</strong><div className="sidebar-heading-actions">{canCollapseChats && <button type="button" title="Thu gọn danh sách chat" aria-label="Thu gọn danh sách chat" aria-expanded="true" onClick={onToggleChats}><Icon path="M4 6h16M4 12h16M4 18h16"/></button>}{mobile && <button type="button" aria-label="Đóng sidebar" onClick={() => editor.setIsFeatureMenuOpen(false)}>✕</button>}</div></header>
      <button className="sidebar-new-chat" type="button" disabled={creating} onClick={onCreate}><Icon path="M12 5v14 M5 12h14"/>{creating ? 'Đang tạo…' : 'Cuộc trò chuyện mới'}</button>
      <input className="sidebar-chat-search" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm đoạn chat…" aria-label="Tìm đoạn chat"/>
      <p className="sidebar-recent-label">Đoạn chat · Ghim ở trên</p>
      {error && <div className="sidebar-chat-error" role="alert">{error}<button type="button" onClick={onRetry}>Thử lại</button></div>}
      <div className="sidebar-chat-list">
        {items.map(chat => <div className="sidebar-chat-row" key={chat.id}>
          <button type="button" className={editor.activeFeature === 'chat' && selectedChatId === chat.id ? 'selected' : ''} aria-current={editor.activeFeature === 'chat' && selectedChatId === chat.id ? 'page' : undefined} title={chat.title || 'Cuộc trò chuyện mới'} onClick={() => onOpenChat(chat)}>
            {chat.pinned && <b className="sidebar-pin" aria-label="Đã ghim">⌖</b>}<span>{chat.title || 'Cuộc trò chuyện mới'}</span>{chat.busy && <i aria-label="Đang tạo ảnh" title="Đang tạo ảnh"/>}
          </button>
          <details className="sidebar-chat-menu">
            <summary title="Tuỳ chọn đoạn chat" aria-label={`Tuỳ chọn: ${chat.title}`}>⋯</summary>
            <div>
              <button type="button" disabled={managing} onClick={event => { event.currentTarget.closest('details').open = false; onManage(chat, 'pin'); }}>{chat.pinned ? 'Bỏ ghim' : 'Ghim'}</button>
              <button type="button" disabled={managing} onClick={event => { event.currentTarget.closest('details').open = false; onManage(chat, 'rename'); }}>Đổi tên</button>
              <button className="sidebar-delete-chat" type="button" disabled={managing || chat.busy} title={chat.busy ? 'Đợi tạo ảnh hoàn tất' : 'Xoá chat, giữ ảnh'} onClick={event => { event.currentTarget.closest('details').open = false; onManage(chat, 'delete'); }}>Xoá đoạn chat</button>
            </div>
          </details>
        </div>)}
        {!items.length && !error && <p className="sidebar-empty">{query ? 'Không có đoạn chat phù hợp.' : 'Chưa có cuộc trò chuyện.'}</p>}
      </div>
      <JobShortcut editor={editor} onOpenChat={onOpenChat}/>
    </section>
  </div>;
}
export default function AppSidebar({ editor, selectedChatId, onOpenChat, onChatDeleted, canCollapseChats, chatsCollapsed, onToggleChats }) {
  const dialog = useRef(null);
  const creatingRef = useRef(false);
  const managingRef = useRef(false);
  const [managing, setManaging] = useState(false);
  const [actionError, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const queryClient = useQueryClient();
  const chatsQuery = useQuery(chatListQuery);
  const chats = chatsQuery.data || [];
  const error = actionError || chatsQuery.error?.message || '';
  const setChats = update => queryClient.setQueryData(chatListQuery.queryKey, previous => update(previous || []));
  const refreshChats = () => queryClient.invalidateQueries({ queryKey: chatListQuery.queryKey });
  const { isFeatureMenuOpen, setIsFeatureMenuOpen } = editor;
  // Đổi chat đang mở thì làm mới danh sách (tiêu đề/thời gian có thể đã đổi).
  useEffect(() => { if (selectedChatId) void queryClient.invalidateQueries({ queryKey: chatListQuery.queryKey }); }, [selectedChatId, queryClient]);
  async function create() {
    if (creatingRef.current) return;
    creatingRef.current = true; setCreating(true); setError('');
    try {
      const chat = await chatRequest('POST');
      void refreshChats();
      onOpenChat(chat);
    } catch (err) { setError(err.message); }
    finally { creatingRef.current = false; setCreating(false); }
  }
  async function manage(chat, action) {
    if (managingRef.current) return;
    let body = { pinned: !chat.pinned };
    if (action === 'rename') {
      const title = window.prompt('Đổi tên đoạn chat (tối đa 120 ký tự)', chat.title);
      if (title === null) return;
      if (!title.trim() || title.trim().length > 120) { setError('Tên chat cần từ 1 đến 120 ký tự.'); return; }
      body = { title: title.trim() };
    }
    if (action === 'delete' && !window.confirm(`Xoá đoạn chat “${chat.title}”? Ảnh đã tạo vẫn được giữ nguyên trong kho ảnh.`)) return;
    managingRef.current = true; setManaging(true); setError('');
    try {
      const response = await fetch(`${API_BASE}/api/chats/${chat.id}`, {
        method: action === 'delete' ? 'DELETE' : 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: action === 'delete' ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Không cập nhật được đoạn chat.');
      if (action === 'delete') { setChats(previous => previous.filter(item => item.id !== chat.id)); onChatDeleted(chat.id); }
      else setChats(previous => previous.map(item => item.id === chat.id ? result : item).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt));
      void refreshChats();
    } catch (err) { setError(err.message); }
    finally { managingRef.current = false; setManaging(false); }
  }
  useEffect(() => {
    if (isFeatureMenuOpen && !dialog.current.open) dialog.current.showModal();
    if (!isFeatureMenuOpen && dialog.current.open) dialog.current.close();
  }, [isFeatureMenuOpen]);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => { if (media.matches) setIsFeatureMenuOpen(false); };
    media.addEventListener('change', closeOnDesktop);
    return () => media.removeEventListener('change', closeOnDesktop);
  }, [setIsFeatureMenuOpen]);
  const props = { editor, chats, error, creating, selectedChatId, onOpenChat, canCollapseChats, chatsCollapsed, onToggleChats, managing, onManage: manage, onCreate: create, onRetry: () => { setError(''); void chatsQuery.refetch(); } };
  return <>
    <aside className="app-sidebar"><SidebarContents {...props}/></aside>
    <dialog ref={dialog} id="app-sidebar-mobile" className="sidebar-drawer" aria-label="Chức năng và đoạn chat"
      onClose={() => { if (!dialog.current?.open) setIsFeatureMenuOpen(false); }}
      onClick={event => { if (event.target === event.currentTarget) setIsFeatureMenuOpen(false); }}>
      <SidebarContents {...props} mobile canCollapseChats={false} chatsCollapsed={false}/>
    </dialog>
  </>;
}
