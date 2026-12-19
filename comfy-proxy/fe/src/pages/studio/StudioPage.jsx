import CropStudio from './CropStudio';

export default function StudioPage({ studioFile, onConsumed }) {
  return <CropStudio incoming={studioFile} onConsumed={onConsumed} />;
}
