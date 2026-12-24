import type { WorkflowJob } from '@shared/types';
import type { Locale } from './index';

export function formatQueuedReason(
  job: Pick<WorkflowJob, 'queueReason' | 'queueAhead'> | undefined,
  isZh: boolean,
): string {
  if (job?.queueReason === 'video_slot') {
    if (typeof job.queueAhead === 'number' && job.queueAhead > 0) {
      return isZh
        ? `等待视频并发位（前方 ${job.queueAhead} 个）`
        : `Waiting for video slot (${job.queueAhead} ahead)`;
    }
    return isZh ? '等待视频并发位…' : 'Waiting for video slot…';
  }
  return isZh ? '排队等待中…' : 'Waiting in queue…';
}

const queueTranslations = {
  'zh-CN': {
    queued: '排队中',
    queuedEllipsis: '排队中…',
    queuedWaiting: '排队等待中',
    running: '生成中',
    generating: '正在生成…',
    generatingShort: '生成中…',
    done: '已完成',
    cancelled: '已取消',
    failed: '失败',
    cancelQueue: '取消排队',
    cancelQueueShort: '取消排队',
    cancelQueueNoCharge: '移出视频排队（未扣费）',
    cancelGeneration: '取消生成',
    cancelShort: '取消',
    stopAll: '停止全部',
    workflowRunning: '运行中',
    runningCount: (n: number) => `${n} 生成中`,
    queuedCount: (n: number) => `${n} 排队中`,
    videoQueued: '视频正在排队等待生成…',
    imageQueued: '图片正在排队等待生成…',
    audioQueued: '音频排队中…',
    jobKind: {
      workflow: '批量工作流',
      node: '节点生成',
      stitch: '视频合成',
      director: '3D 运镜录制',
      'extract-entities': '角色场景提取',
      export: '项目导出',
      import: '项目导入',
      'template-project': '模板创建',
      'template-canvas': '模板创建',
      'asset-copy': '素材复制',
      'asset-upload': '素材上传',
      'sculta-build': '3D 白模构建',
      'gnm-fit': '照片角色拟合',
      'gnm-performance': '视频表演提取',
      'sculta-render': '3D 渲染',
      'agent-compact': '对话整理',
      'agent-message': 'Agent 回复',
    },
  },
  'en-US': {
    queued: 'Queued',
    queuedEllipsis: 'Queued…',
    queuedWaiting: 'Queued',
    running: 'Running',
    generating: 'Generating…',
    generatingShort: 'Generating…',
    done: 'Done',
    cancelled: 'Cancelled',
    failed: 'Failed',
    cancelQueue: 'Remove from queue',
    cancelQueueShort: 'Cancel Queue',
    cancelQueueNoCharge: 'Remove from queue (no charge)',
    cancelGeneration: 'Cancel generation',
    cancelShort: 'Cancel',
    stopAll: 'Stop all',
    workflowRunning: 'Running',
    runningCount: (n: number) => `${n} running`,
    queuedCount: (n: number) => `${n} queued`,
    videoQueued: 'Video clip queued…',
    imageQueued: 'Image queued…',
    audioQueued: 'Audio queued…',
    jobKind: {
      workflow: 'Workflow Run',
      node: 'Node Run',
      stitch: 'Video Stitch',
      director: '3D Recording',
      'extract-entities': 'Entity Extraction',
      export: 'Export',
      import: 'Import',
      'template-project': 'Template Setup',
      'template-canvas': 'Template Setup',
      'asset-copy': 'Asset Copy',
      'asset-upload': 'Asset Upload',
      'sculta-build': '3D Build',
      'gnm-fit': 'Photo character fitting',
      'gnm-performance': 'Video facial performance',
      'sculta-render': '3D Render',
      'agent-compact': 'Context Compact',
      'agent-message': 'Agent Turn',
    },
  },
};

export const queueCopy: Record<Locale, typeof queueTranslations['zh-CN']> = {
  ...queueTranslations,
  'ja-JP': queueTranslations['en-US'],
  'ko-KR': queueTranslations['en-US'],
};

export function getQueueCopy(isZh: boolean) {
  return queueCopy[isZh ? 'zh-CN' : 'en-US'];
}

const translations = {
  'zh-CN': {
    original: '原工作区',
    timedOut: '等待超时，云端任务可能仍在处理中，仍可能扣费。',
    confirmNew: (id: string, saved: boolean) => `云端任务（${id}）${saved ? '的视频已取回' : '已确认未成功'}。重新下单可能重复扣费。确认提交新订单吗？`,
    pending: '平台已接单，仍可能扣费',
    ready: '生成成功，视频未保存',
    query: '继续查询并取回',
    recover: '取回原视频',
    cancelRisk: '取消仅停止本地等待，仍可能扣费',
    stopped: '仅停止本地等待，仍可能扣费',
    stoppedDuringSubmit: (workspace: string) => `仅停止本地等待，未收到任务号，${workspace} 仍可能扣费。`,
    stoppedToast: (workspace: string) => `仅停止本地等待，${workspace} 仍可能扣费。可在任务队列查询。`,
    queuedCancelledToast: '已取消排队（未扣费）',
    workflowCancelledQueuedToast: '已取消排队任务（未扣费）',
    workflowCancelledNoChargeToast: '已取消任务（未扣费）',
    workflowCancelledMixedToast: (queued: number, dispatched: number) =>
      `已取消 ${queued} 个排队任务（未扣费）；${dispatched} 个已提交镜头仍可能扣费，可在任务队列查询。`,
    workflowCancelledDispatchedToast: (dispatched: number) =>
      `仅停止本地等待，${dispatched} 个已提交镜头仍可能扣费，可在任务队列查询。`,
    regenerate: '已有订单会先查询并取回原视频。另下新单可能重复扣费。继续吗？',
    processing: '平台仍在处理，请稍后再查',
    failed: '平台任务未成功',
    recovered: '已取回原视频',
    recoveryError: '取回失败',
  },
  'en-US': {
    original: 'Original workspace',
    timedOut: 'Local wait timed out. The cloud task may still be processing and charges may apply.',
    confirmNew: (id: string, saved: boolean) => `Cloud task ${id} ${saved ? 'was recovered' : 'did not succeed'}. A new order may incur another charge. Place a new order?`,
    pending: 'Accepted. Charges may still apply.',
    ready: 'Generated. Video not saved.',
    query: 'Check and recover',
    recover: 'Recover original video',
    cancelRisk: 'Cancel stops local waiting only. Charges may still apply.',
    stopped: 'Stopped locally. Charges may still apply.',
    stoppedDuringSubmit: (workspace: string) => `Stopped locally. No task ID received. ${workspace} may still be charged.`,
    stoppedToast: (workspace: string) => `Stopped locally. ${workspace} may still be charged. Check Jobs for updates.`,
    queuedCancelledToast: 'Removed from queue (no charge)',
    workflowCancelledQueuedToast: 'Cancelled queued tasks (no charge)',
    workflowCancelledNoChargeToast: 'Cancelled workflow (no charge)',
    workflowCancelledMixedToast: (queued: number, dispatched: number) =>
      `Cancelled ${queued} queued task(s) (no charge); ${dispatched} submitted shot(s) may still incur charges. Check Jobs for updates.`,
    workflowCancelledDispatchedToast: (dispatched: number) =>
      `Stopped locally. ${dispatched} submitted shot(s) may still incur charges. Check Jobs for updates.`,
    regenerate: 'Existing orders will be checked for the original video. A new order may incur another charge. Continue?',
    processing: 'Still processing. Check again later.',
    failed: 'The platform task did not succeed.',
    recovered: 'Original video recovered.',
    recoveryError: 'Recovery failed',
  },
};

export const videoOrders = { ...translations, 'ja-JP': translations['en-US'], 'ko-KR': translations['en-US'] };
