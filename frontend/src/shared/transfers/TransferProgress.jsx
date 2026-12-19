import { resumeTransfers } from './backgroundTransfers';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { currentTransfer, subscribeTransfer } from './transfers.mjs';
import './TransferProgress.css';

export default function TransferProgress() {
  const transfer = useSyncExternalStore(subscribeTransfer, currentTransfer);
  const [notice, setNotice] = useState('');
  useEffect(() => { void resumeTransfers(setNotice).catch(error => setNotice(error.message)); }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!transfer) return notice ? <div className="file-transfer" role="status">{notice}</div> : null;
  const { label, percent } = transfer;
  return <div className="file-transfer">
    <span>{label}</span>
    <progress aria-label={label} max={100} value={percent ?? undefined}/>
    {percent != null && <span>{percent}%</span>}
  </div>;
}
