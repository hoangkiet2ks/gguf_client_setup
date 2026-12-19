import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import useEditorController from './useEditorController';
import TransferProgress from '../shared/transfers/TransferProgress';
import MobileNav from './layout/MobileNav';
import AppSidebar, { chatRequest } from './layout/AppSidebar';
import ReceiveImages from './ReceiveImages';
import GenerationActions from '../shared/editor/GenerationActions';
import './App.css';

const EditPage = lazy(() => import('../features/edit/EditPage'));
const InpaintPage = lazy(() => import('../features/inpaint/InpaintPage'));
const PosePage = lazy(() => import('../features/pose/PosePage'));
const FaceUncoverPage = lazy(() => import('../features/face-uncover/FaceUncoverPage'));
const StudioPage = lazy(() => import('../features/studio/StudioPage'));
const ImageChat = lazy(() => import('../features/chat/ImageChat'));
const BatchPage = lazy(() => import('../features/batch/BatchPage'));
const ImageLibrary = lazy(() => import('../features/gallery/ImageLibrary'));
const ServerConnection = lazy(() => import('../features/connection/ServerConnection'));
const loadingPage = <p role="status">Đang mở màn hình…</p>;

const pages = {
  edit: EditPage, inpaint: InpaintPage,
  pose: PosePage, 'uncover-face': FaceUncoverPage, studio: StudioPage,
};

export default function App() {
  const editor = useEditorController();
  const [chatsCollapsed, setChatsCollapsed] = useState(false);
  const canCollapseChats = !Capacitor.isNativePlatform();
  const [selectedChatId, setSelectedChatId] = useState(() => localStorage.getItem('image-chat:last-id') || '');
  const [chatSelection, setChatSelection] = useState(null);
  const [chatVersion, setChatVersion] = useState(0);
  function chatDeleted(id) {
    if (localStorage.getItem('image-chat:last-id') === id) localStorage.removeItem('image-chat:last-id');
    if (selectedChatId === id) { setSelectedChatId(''); setChatSelection(null); setChatVersion(value => value + 1); }
  }
  const rememberChat = useCallback(id => {
    setSelectedChatId(id);
    setChatSelection(previous => previous?.id === id ? previous : null);
  }, []);
  function openChat(record, galleryName) {
    setSelectedChatId(record.id);
    setChatSelection({ id: record.id, galleryName });
    editor.selectFeature('chat');
  }
  // Máy AI yêu cầu mã truy cập: mở hộp thoại "Kết nối máy AI" để nhập một lần.
  const { setConnectionOpen } = editor;
  useEffect(() => {
    const openConnection = () => setConnectionOpen(true);
    window.addEventListener('qwen-auth-required', openConnection);
    return () => window.removeEventListener('qwen-auth-required', openConnection);
  }, [setConnectionOpen]);
  const [studioFile, setStudioFile] = useState(null);
  function openTool(file, feature = 'edit') {
    if (feature === 'studio') setStudioFile(file);
    else { editor.setImage(file); editor.setMask(null); }
    editor.selectFeature(feature);
  }
  async function chatFromGallery(name) {
    openChat(await chatRequest('POST'), name);
  }
  const Page = pages[editor.activeFeature] || EditPage;
  return (
    <div className={`app${canCollapseChats && chatsCollapsed ? ' chats-collapsed' : ''}`}>
      {Capacitor.getPlatform() === 'android' && <ReceiveImages editor={editor} openChat={openChat}/>}
      <TransferProgress />
      <MobileNav onOpenChat={openChat} editor={editor} openTool={openTool}/>
      <AppSidebar editor={{ ...editor, activeFeature: editor.libraryOpen ? 'gallery' : editor.activeFeature }} selectedChatId={selectedChatId} onOpenChat={openChat} onChatDeleted={chatDeleted} canCollapseChats={canCollapseChats} chatsCollapsed={canCollapseChats && chatsCollapsed} onToggleChats={() => setChatsCollapsed(value => !value)} />
      <Suspense fallback={loadingPage}>{editor.connectionOpen && <ServerConnection onClose={() => editor.setConnectionOpen(false)} />}</Suspense>
      <main className={`app-main${editor.libraryOpen ? ' app-main-library' : editor.activeFeature === 'chat' ? ' app-main-chat' : ''}`}>
        <Suspense fallback={loadingPage}>{editor.libraryOpen && <ImageLibrary onPool={() => editor.selectFeature('batch')} embedded navigationOpen={editor.isFeatureMenuOpen || editor.connectionOpen} onClose={() => editor.setLibraryOpen(false)} onDeleted={editor.handleDelete} onChat={chatFromGallery} onEdit={openTool} />}</Suspense>
        <div className="app-workspace" hidden={editor.libraryOpen}>
        <Suspense fallback={loadingPage}>{editor.activeFeature === 'batch' ? <BatchPage onOpenGallery={() => editor.setLibraryOpen(true)} /> : editor.activeFeature === 'chat' ? <ImageChat onPool={() => editor.selectFeature('batch')} onEdit={openTool} key={chatVersion} selection={chatSelection} onChatSelected={rememberChat} /> : (
          <aside className={`control-panel${editor.activeFeature === 'studio' ? ' control-panel-studio' : ''}`}>
            <Page editor={editor} studioFile={studioFile} onConsumed={() => setStudioFile(null)} />
            {editor.activeFeature !== 'studio' && <GenerationActions editor={editor} />}
          </aside>
        )}</Suspense>
        </div>
      </main>
    </div>
  );
}
