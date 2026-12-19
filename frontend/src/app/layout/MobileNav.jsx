import { useEffect, useRef, useState } from 'react';
import { features, Icon, JobShortcut } from './AppSidebar';
import GalleryPick from '../../shared/components/GalleryPick';

export default function MobileNav({ editor, openTool, onOpenChat }) {
  const sheet = useRef(null), input = useRef(null);
  const [tool, setTool] = useState('edit');
  const [picking, setPicking] = useState(false);
  const active = editor.libraryOpen ? 'gallery' : editor.activeFeature;
  const tools = features.filter(([key]) => !['chat', 'batch'].includes(key));
  useEffect(() => {
    const viewport = window.visualViewport;
    const update = () => {
      const typing = document.activeElement?.matches('input,textarea,[contenteditable=true]');
      document.documentElement.classList.toggle('typing', Boolean(typing && (
        window.matchMedia('(pointer:coarse)').matches || viewport?.height < innerHeight - 100)));
      if (innerWidth >= 1024) sheet.current?.close();
    };
    const events = ['focusin','focusout','resize'];
    events.forEach(name => window.addEventListener(name, update));
    viewport?.addEventListener('resize', update);
    return () => {
      events.forEach(name => window.removeEventListener(name, update));
      viewport?.removeEventListener('resize', update);
      document.documentElement.classList.remove('typing');
    };
  }, []);
  function choose(key) {
    if (key === 'more') editor.setIsFeatureMenuOpen(true);
    else if (key === 'create') sheet.current.showModal();
    else if (key === 'gallery') editor.setLibraryOpen(true);
    else if (editor.libraryOpen && editor.activeFeature === key) editor.setLibraryOpen(false);
    else if (active !== key) editor.selectFeature(key);
  }
  return <>
    <nav className="mobile-nav" aria-label="Điều hướng chính">
      {[
        ['chat','Chat',features.find(([id]) => id === 'chat')[2]],
        ['gallery','Kho ảnh','M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 6 M15 8h.1'],
        ['create','Tạo','M5 12h14 M12 5v14'],
        ['batch','Pool',features.find(([id]) => id === 'batch')[2]],
        ['more','Thêm','M4 6h16 M4 12h16 M4 18h16']
      ].map(([key,label,path]) => <button key={key} onClick={() => choose(key)}
        aria-current={(active === key || key === 'create' && tools.some(([id]) => id === active)) ? 'page' : undefined}>
        <Icon path={path}/>{label}
      </button>)}
      <JobShortcut editor={editor} onOpenChat={onOpenChat}/>
    </nav>
    <dialog ref={sheet} className="action-sheet create-sheet" aria-label="Tạo ảnh"
      onClick={e => { if (e.target === sheet.current) sheet.current.close(); }}>
      <div><header>Chọn công cụ<button aria-label="Đóng" onClick={() => sheet.current.close()}>×</button></header>
        {tools.map(([id,label,path]) => <button key={id} aria-pressed={tool === id} onClick={() => setTool(id)}>
          <Icon path={path}/>{label}</button>)}
        <footer>
          <button onClick={() => input.current.click()}>Từ thiết bị</button>
          <button onClick={() => { sheet.current.close(); setPicking(true); }}>Từ kho ảnh</button>
        </footer>
        <button onClick={() => { sheet.current.close(); editor.selectFeature(tool); }}>Mở công cụ</button>
        <input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp,image/bmp" onChange={e => {
          const file = e.target.files[0];
          if (file) { sheet.current.close(); openTool(file, tool); }
          e.target.value = '';
        }}/>
      </div>
    </dialog>
    {picking && <GalleryPick onPick={file => openTool(file, tool)} onClose={() => setPicking(false)}/>}
  </>;
}
