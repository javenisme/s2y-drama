import { Button } from 'open-design-ui/button';
import { Link } from 'react-router';
import { useProjectActions } from '../components/chrome/ProjectActions';
import { ProjectCover, useProjectCovers } from '../components/home/CardCover';
import { buildWorkspacePath } from '../router/paths';
import { useAppStore } from '../store/useAppStore';

export function ActorsPage() {
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const loaded = useAppStore(s => s.projectsLoaded);
  const { projects, busy, handleQuickNew } = useProjectActions();
  const covers = useProjectCovers(projects);
  return (
    <section className="otv-projects-drop-wrap">
      <div className="otv-page-header">
        <h1 className="otv-page-title">{zh ? '数字演员工作室' : 'Digital Actor Studio'}</h1>
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleQuickNew(true)}>
          {zh ? '新建演员项目' : 'New actor project'}
        </Button>
      </div>
      <p className="otv-muted">
        {zh ? '用一张授权照片创建角色，上传最长 5 秒的单人视频提取表情。选好机位后，将画面送到 Studio 作为参考图。'
          : 'Create an actor from an authorized portrait. Capture expressions from up to 5 seconds of solo footage, then send a camera view to Studio as a reference.'}
      </p>
      <h2>{zh ? '按项目继续表演' : 'Continue by project'}</h2>
      <p className="otv-subtle">
        {zh ? '演员保存在各自项目内。打开项目会复用当前画布的舞台，没有舞台时会自动添加一个。'
          : 'Actors stay in their project. Opening a project reuses a stage on its active canvas or adds one if needed.'}
      </p>
      {!loaded ? <p role="status">{zh ? '正在加载项目…' : 'Loading projects…'}</p>
        : !projects.length ? <p>{zh ? '新建第一个演员项目，开始排练。' : 'Create your first actor project to start rehearsing.'}</p>
        : <div className="otv-grid-3">
          {projects.map(p => {
            const cid = p.activeCanvasId ?? p.canvases?.[0]?.id;
            return (
              <article key={p.id} className="otv-card otv-project-card">
                <Link className="otv-project-open" to={buildWorkspacePath(p.id, 'canvas', cid)}
                  state={{ actorProject: p.id, actorCanvas: cid }}>
                  <div className="otv-media-stage"><ProjectCover sources={covers.get(p.id)!} /></div>
                  <div className="otv-card-pad">{p.name}</div>
                </Link>
              </article>
            );
          })}
        </div>}
    </section>
  );
}
