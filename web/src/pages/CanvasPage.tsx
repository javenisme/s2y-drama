import { useEffect, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';
import { useLocation, useNavigationType, useParams } from 'react-router';
import { CanvasWorkspace } from '../components/canvas/CanvasWorkspace';
import { TemplateQuickEdit } from '../components/canvas/TemplateQuickEdit';

export function CanvasPage() {
  const location = useLocation();
  const navigation = useNavigationType();
  const { projectId, canvasId } = useParams();
  const opened = useRef<string | null>(null);
  const canvas = useAppStore(s => s.getActiveCanvas());
  useEffect(() => {
    if (!projectId || !canvasId || !canvas || opened.current === location.key ||
        location.state?.actorProject !== projectId || location.state?.actorCanvas !== canvasId) return;
    const store = useAppStore.getState();
    if (store.activeProjectId !== projectId || store.activeCanvasId !== canvasId ||
        store.getActiveCanvas() !== canvas) return;
    opened.current = location.key;
    const zh = store.locale === 'zh-CN';
    const stage = canvas.nodes.find(n => n.type === 'stage3d' && n.data.stage3d?.actors?.some(a => a.gnmHead))
      ?? canvas.nodes.find(n => n.type === 'stage3d')
      ?? store.addNode('stage3d', { data: { label: zh ? '数字演员工作室' : 'Digital Actor Studio' } });
    if (stage) store.openDirector3D(stage.id, true);
    else store.pushToast(zh ? '无法打开演员工作室' : 'Could not open the actor studio', 'error');
  }, [canvas, canvasId, projectId, location.key, location.state]);

  // Only the original remix navigation should offer guidance, never reload or Back.
  const showQuickEdit = navigation === 'PUSH' && location.state?.remixedTemplateId === 'tpl-comic-changan-16x9';
  return (
    <>
      {showQuickEdit && <TemplateQuickEdit key={location.key} />}
      <CanvasWorkspace />
    </>
  );
}

export default CanvasPage;
