import MaskedEditorPage from '../../shared/editor/MaskedEditorPage';
import PoseReferencePicker from './PoseReferencePicker';

export default function PosePage({ editor }) {
  return <MaskedEditorPage editor={editor} mode="pose" referenceSlot={
    <PoseReferencePicker reference={editor.poseReference} onChange={editor.setPoseReference} />
  } />;
}
