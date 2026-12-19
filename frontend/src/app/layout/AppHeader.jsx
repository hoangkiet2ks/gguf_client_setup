export default function AppHeader({ editor }) {
  const { isShuttingDown, isFeatureMenuOpen, setIsFeatureMenuOpen, setLibraryOpen, handleShutdown } = editor;
  return <header className="app-header">
    <div className="header-inner">
      <button className="feature-menu-btn sidebar-toggle" onClick={() => setIsFeatureMenuOpen(true)} aria-label="Mở danh sách chức năng" aria-expanded={isFeatureMenuOpen} aria-controls="app-sidebar-mobile" aria-haspopup="dialog" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
      </button>
      <div className="brand">
            <svg className="brand-icon" viewBox="0 0 32 32" fill="none">
              <rect x="2" y="2" width="28" height="28" rx="6" stroke="currentColor" strokeWidth="2"/>
              <circle cx="11" cy="11" r="3" stroke="currentColor" strokeWidth="1.8"/>
              <path d="M2 22l9-9 6 6 7-7 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/>
            </svg>
        <div className="brand-text"><span className="brand-name">Qwen Image Editor</span><span className="brand-sub">Không gian chỉnh ảnh</span></div>
      </div>
      <div className="header-actions">
        <button type="button" className="gallery-header-btn" onClick={() => setLibraryOpen(true)}>Kho ảnh</button>
        <button className="shutdown-btn" onClick={handleShutdown} disabled={isShuttingDown} type="button">{isShuttingDown ? 'Đang tắt…' : 'Tắt server'}</button>
      </div>
    </div>
  </header>;
}
