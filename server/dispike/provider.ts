import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { ProviderService, type AudioGenerationRequest, type ImageGenerationRequest, type MediaGenerationResult, type ResolveModelContext, type TextGenerationRequest, type VideoGenerationRequest } from '../providers/store.ts';
import type { ModelDescriptor, ModelModality, ProviderConfig } from '../../shared/types.ts';
import { matchMedia, type MediaRequest } from '../providers/media-model.ts';
import { DEFAULTS, dispikeCatalog, videoHasGeneratedAudio } from './catalog.ts';
import { DispikeError, DispikeGateway } from './gateway.ts';

export const DISP_PROVIDER: ProviderConfig = { id: 'dispike', name: 'Dispike', kind: 'openai-compatible', enabled: true, baseUrl: 'https://tokenhub.dispike.com/v1', hasApiKey: true, defaultTextModel: DEFAULTS.text, defaultImageModel: DEFAULTS.image, defaultVideoModel: DEFAULTS.video, defaultAudioModel: DEFAULTS.audio };

export async function boundedBytes(response: Response, limit = 50 * 1024 * 1024): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new DispikeError('Empty generation output');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const item = await reader.read(); if (item.done) break; size += item.value.length; if (size > limit) { await reader.cancel(); throw new DispikeError('Generation output too large'); } chunks.push(item.value); }
  } finally { reader.releaseLock(); }
  if (!size) throw new DispikeError('Empty generation output');
  return Buffer.concat(chunks);
}

/** Only provider-owned HTTPS object storage may supply a generated-image output. Client URLs are never accepted. */
export function allowedImageOutputUrl(raw: string): boolean {
  try { const u = new URL(raw); return u.protocol === 'https:' && !u.username && !u.password && !u.hash && (!u.port || u.port === '443') && ['volces.com', 'bytepluses.com', 'byteimg.com'].some(domain => u.hostname.endsWith('.' + domain)); } catch { return false; }
}

/** One instance per account. Credentials stay in memory and all spend is settled by TokenHub. */
export class DispikeProvider extends ProviderService {
  readonly gateway: DispikeGateway;
  readonly root: string;
  private catalog: ModelDescriptor[] = [];
  private catalogAt = 0;
  constructor(configPath: string, root: string, gateway: DispikeGateway) { super(configPath); this.root = path.resolve(root); this.gateway = gateway; }
  override async listProviders() { return [{ ...DISP_PROVIDER }]; }
  override async getAccountStatus() { const c = this.gateway.credential; return { mode: 'byok' as const, signedIn: c.expiresAt > Date.now(), userId: c.userId, displayName: 'Dispike', plan: c.plan, accountScope: c.userId, workspaceId: c.userId, workspaceName: 'Dispike', workspaceType: 'personal' as const, connectorInstalled: false, checkedAt: new Date().toISOString() }; }
  override async getAccountBalanceUsd() { return null; }
  override async getAgentLinkProfile(): ReturnType<ProviderService['getAgentLinkProfile']> { return null; }
  override async withWorkflowAccount<T>(expected: string | undefined, run: () => Promise<T>) { if (expected && expected !== this.gateway.credential.userId) throw new DispikeError('Account changed', 409); return run(); }
  override async listModelsWithWarnings(opts: Parameters<ProviderService['listModelsWithWarnings']>[0] = {}) {
    if (!this.catalogAt || opts.refresh || Date.now() - this.catalogAt > 60_000) {
      const body = await (await this.gateway.request('/v1/models', { signal: opts.signal })).json();
      if (!Array.isArray(body.data)) throw new DispikeError('Dispike model catalog unavailable');
      this.catalog = dispikeCatalog(new Set(body.data.map((m: { id?: string }) => m.id).filter((id: unknown): id is string => typeof id === 'string')), body.data);
      this.catalogAt = Date.now();
    }
    const models = this.catalog.filter(m => (!opts.modality || m.modality === opts.modality) && (!opts.providerId || opts.providerId === 'dispike') && (!opts.query || `${m.id} ${m.name}`.toLowerCase().includes(opts.query.toLowerCase())));
    return { models, warnings: [] };
  }
  override async listModelsFast() { return (await this.listModelsWithWarnings()).models; }
  override async mediaCatalog(_requests: MediaRequest[]) { const models = await this.listModels(); return (type: string, request: MediaRequest) => matchMedia(models, type, request); }
  override async resolveModel(id?: string, modality: ModelModality = 'text', providerId?: string, signal?: AbortSignal, _options?: ResolveModelContext | boolean) {
    if (providerId && providerId !== 'dispike') throw new DispikeError('请在 Dispike 模型目录重新选择模型。', 400);
    const models = await this.listModels({ modality, signal });
    const model = models.find(m => m.id === (id || DEFAULTS[modality]));
    if (!model) throw new DispikeError('当前账户不支持此模型，请重新选择。', 400);
    return { model, provider: { ...DISP_PROVIDER } };
  }
  override async estimateMediaCostUsd() { return undefined; }
  override async validateSpeechVoice(_model: ModelDescriptor, voice?: string) { if (voice && voice !== 'default') throw new DispikeError('当前模型使用描述音色，请在提示词中描述声音。', 400); }
  private cost(response: Response): number { const raw = response.headers.get('x-litellm-response-cost'); const n = raw === null ? NaN : Number(raw); return Number.isFinite(n) && n >= 0 ? n : 0; }
  private async settledVideoCost(taskId: string, signal?: AbortSignal): Promise<number | undefined> {
    try {
      const result = await (await this.gateway.json('/v1/videos/charges', { video_ids: [taskId] }, signal)).json();
      const charge = result.data?.find((item: { id?: string }) => item.id === taskId);
      // The authoritative wallet ledger uses 1000 internal units per USD (customer Credits = internal / 100).
      if (['charged', 'refunded', 'not_charged'].includes(charge?.status) && Number.isSafeInteger(charge.credits) && charge.credits >= 0) return charge.credits / 1000;
    } catch { /* Keep the generated asset even if billing reconciliation is temporarily unavailable. */ }
    return undefined;
  }
  private async checkQuote(endpoint: string, body: unknown, signal?: AbortSignal) {
    const quote = await (await this.gateway.json(endpoint, body, signal)).json();
    if (!['held', 'free'].includes(quote.hold?.status) || !Number.isSafeInteger(quote.hold?.credits) || quote.hold.credits < 0) throw new DispikeError('当前报价不可得，未提交生成。', 503);
    return quote;
  }
  private async asset(input: string | Buffer): Promise<string> {
    if (Buffer.isBuffer(input)) return `data:image/png;base64,${input.toString('base64')}`;
    if (/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(input) && input.length < 30 * 1024 * 1024) return input;
    // Never fetch a URL or read an arbitrary host file supplied by a canvas.
    const abs = await realpath(input).catch(() => '');
    if (!abs.startsWith(`${this.root}${path.sep}`)) throw new DispikeError('素材必须来自当前账户项目。', 400);
    const bytes = await readFile(abs);
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new DispikeError('素材大小不符合要求。', 400);
    const mime = /\.webp$/i.test(abs) ? 'image/webp' : /\.jpe?g$/i.test(abs) ? 'image/jpeg' : 'image/png';
    return `data:${mime};base64,${bytes.toString('base64')}`;
  }
  private async output(response: Response, modelId: string, mime: string, saveToPath?: string): Promise<MediaGenerationResult> {
    const buffer = await boundedBytes(response, mime === 'video/mp4' ? 200 * 1024 * 1024 : undefined);
    if (saveToPath) {
      if (!path.resolve(saveToPath).startsWith(`${this.root}${path.sep}`)) throw new DispikeError('Unsafe output path', 400);
      await mkdir(path.dirname(saveToPath), { recursive: true });
      const dir = await realpath(path.dirname(saveToPath));
      if (!dir.startsWith(`${this.root}${path.sep}`)) throw new DispikeError('Unsafe output path', 400);
      await writeFile(saveToPath, buffer, { flag: 'wx' });
    }
    return { modelId, providerId: 'dispike', estimatedCostUsd: this.cost(response), outputs: [{ buffer, mimeType: mime, savedPath: saveToPath }] };
  }
  override async generateText(req: TextGenerationRequest) {
    if (req.tools?.length || req.messages.some(message => message.tool_calls?.length || message.role === 'tool')) throw new DispikeError('云端 Agent 工具调用尚未就绪，未提交生成。', 503);
    const { model } = await this.resolveModel(req.model, 'text', req.providerId, req.signal);
    // Client media URLs and tool invocation are not passed through the text adapter.
    const messages = req.messages.map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : (() => { throw new DispikeError('请先将素材保存到项目，文本节点仅接受文本。', 400); })() }));
    await req.beforeDispatch?.();
    const response = await this.gateway.json('/v1/chat/completions', { model: model.id, messages, stream: false, max_completion_tokens: Math.min(req.maxTokens ?? 4096, 16_384), temperature: req.temperature, response_format: req.responseFormat }, req.signal);
    const body = await response.json(); const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new DispikeError('No text output returned; check usage before retrying');
    await req.onDelta?.(content);
    return { content, modelId: model.id, providerId: 'dispike', toolCalls: [], estimatedCostUsd: this.cost(response), usage: { promptTokens: body.usage?.prompt_tokens, completionTokens: body.usage?.completion_tokens, totalTokens: body.usage?.total_tokens } };
  }
  async imageBody(req: ImageGenerationRequest) {
    if (req.outscale || (req.mode && !['text-to-image', 'image-to-image', 'text_to_image', 'image_to_image'].includes(req.mode))) throw new DispikeError('当前适配尚不支持此图片模式，未提交生成。', 400);
    const { model } = await this.resolveModel(req.model, 'image', req.requiredProviderId ?? req.providerId, req.signal);
    const refs = [...(req.referenceImages ?? []), ...(req.consistencyImagePaths ?? [])];
    if (refs.length > 8) throw new DispikeError('最多支持 8 张参考图。', 400);
    return { model: model.id, prompt: req.prompt, n: 1, size: req.aspectRatio === '9:16' ? '1440x2560' : req.aspectRatio === '16:9' ? '2560x1440' : '2048x2048', ...(refs.length ? { image: await Promise.all(refs.map(ref => this.asset(ref))) } : {}) };
  }
  override async generateImage(req: ImageGenerationRequest) {
    const body = await this.imageBody(req);
    await this.checkQuote('/v1/images/quote', body, req.signal); // Fail closed when authoritative pricing is unavailable.
    await req.beforeDispatch?.();
    const response = await this.gateway.request('/v1/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(req.idempotencyKey ? { 'Idempotency-Key': req.idempotencyKey } : {}) }, body: JSON.stringify(body), signal: req.signal });
    const cost = this.cost(response); const result = await response.json(); const item = result.data?.[0];
    let bytes: Buffer;
    if (typeof item?.b64_json === 'string' && item.b64_json.length > 0 && item.b64_json.length <= 70 * 1024 * 1024) bytes = Buffer.from(item.b64_json, 'base64');
    else if (typeof item?.url === 'string' && allowedImageOutputUrl(item.url)) {
      // Never forward the user's API key to object storage, and never follow redirects to other hosts.
      const downloaded = await this.gateway.fetcher(item.url, { redirect: 'error', signal: req.signal ?? AbortSignal.timeout(120_000) });
      if (!downloaded.ok || !/^image\/(?:png|jpeg|webp)(?:;|$)/i.test(downloaded.headers.get('content-type') ?? '')) { await downloaded.body?.cancel(); throw new DispikeError('图片已生成但下载未完成，请先检查账单和结果，不要重复生成。'); }
      bytes = await boundedBytes(downloaded);
    } else throw new DispikeError('图片返回格式不可用，请检查账单和结果后再重试。');
    const mime = bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : bytes.subarray(0, 4).toString() === 'RIFF' ? 'image/webp' : 'image/png';
    const out = await this.output(new Response(new Uint8Array(bytes)), body.model, mime, req.saveToPath);
    return { ...out, estimatedCostUsd: cost };
  }
  async videoBody(req: VideoGenerationRequest) {
    if (req.mode && !['text-to-video', 'image-to-video', 'text_to_video', 'image_to_video'].includes(req.mode)) throw new DispikeError('当前适配尚不支持此视频模式，未提交生成。', 400);
    const { model } = await this.resolveModel(req.model, 'video', req.requiredProviderId ?? req.providerId, req.signal);
    // The workflow includes its first frame again in the generic reference collection.
    const extraReferences = (req.referenceImages ?? []).filter(reference => reference !== req.image);
    if (req.video || req.audio || req.lastImage || extraReferences.length) throw new DispikeError('当前云端适配支持文生视频与单首帧图生视频。', 400);
    if (!model.capabilities?.durations?.includes(req.duration ?? 5)) throw new DispikeError('请选择模型支持的视频时长。', 400);
    if (req.resolution && !model.capabilities?.resolutions?.includes(req.resolution)) throw new DispikeError('请选择模型支持的视频分辨率。', 400);
    if (req.aspectRatio && !model.capabilities?.aspectRatios?.includes(req.aspectRatio)) throw new DispikeError('请选择模型支持的视频比例。', 400);
    if (req.generateAudio === true && !videoHasGeneratedAudio(model.id)) throw new DispikeError('此模型不支持生成视频声音，请关闭视频声音。', 400);
    return { model: model.id, prompt: req.prompt, seconds: String(req.duration ?? 5), ...(req.image ? { input_reference: await this.asset(req.image) } : {}), extra_body: { ...(!req.image ? { ratio: req.aspectRatio ?? '16:9' } : {}), resolution: req.resolution ?? '720p', ...(videoHasGeneratedAudio(model.id) ? { generate_audio: req.generateAudio ?? true } : {}) } };
  }
  override async generateVideo(req: VideoGenerationRequest) {
    const body = await this.videoBody(req);
    await this.checkQuote('/v1/videos/quote', body, req.signal);
    // Preserve the executor's durable pre-dispatch receipt before any paid request.
    await req.beforeDispatch?.({}, { durationSec: req.duration ?? 5, resolution: req.resolution ?? '720p' });
    const response = await this.gateway.request('/v1/videos', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(req.idempotencyKey ? { 'Idempotency-Key': req.idempotencyKey } : {}) }, body: JSON.stringify(body), signal: req.signal });
    const job = await response.json();
    if (typeof job.id !== 'string' || !job.id || job.id.length > 500) throw new DispikeError('Video submission outcome unknown; check account tasks before retrying');
    // The task ID is persisted before polling so a disconnect must never cause a resubmission.
    const accountHash = createHash('sha256').update(this.gateway.credential.userId).digest('hex');
    await req.onReceipt?.({ taskId: job.id, accountHash, modelId: body.model, providerId: 'dispike', estimatedCostUsd: 0, status: 'pending' });
    const started = Date.now();
    while (Date.now() - started < 20 * 60_000) {
      req.signal?.throwIfAborted();
      const state = await (await this.gateway.request(`/v1/videos/${encodeURIComponent(job.id)}`, { signal: req.signal })).json();
      if (state.status === 'failed') throw new DispikeError('视频生成失败，请查看 Dispike 任务与账单。');
      if (state.status === 'completed') {
        const output = await this.output(await this.gateway.request(`/v1/videos/${encodeURIComponent(job.id)}/content`, { signal: req.signal }), body.model, 'video/mp4', req.saveToPath);
        const actualCostUsd = await this.settledVideoCost(job.id, req.signal);
        await req.onReceipt?.({ taskId: job.id, accountHash, modelId: body.model, providerId: 'dispike', estimatedCostUsd: actualCostUsd ?? output.estimatedCostUsd, ...(actualCostUsd !== undefined ? { actualCostUsd } : {}), status: 'succeeded' });
        return { ...output, estimatedCostUsd: actualCostUsd ?? output.estimatedCostUsd, predictionId: job.id };
      }
      req.onProgressUpdate?.(Math.min(95, Number(state.progress) || 5), 'Dispike 正在生成视频');
      await delay(4000, undefined, { signal: req.signal });
    }
    throw new DispikeError('视频仍在处理，请保留任务记录，不要重复提交。', 504);
  }
  override async generateAudio(req: AudioGenerationRequest) {
    const { model } = await this.resolveModel(req.model, 'audio', req.requiredProviderId ?? req.providerId, req.signal);
    await this.validateSpeechVoice(model, req.voice);
    if (!req.prompt.trim() || req.prompt.length > 3000) throw new DispikeError('配音文本长度需在 1–3000 字符之间。', 400);
    await req.beforeDispatch?.();
    const response = await this.gateway.request('/v1/audio/speech', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(req.idempotencyKey ? { 'Idempotency-Key': req.idempotencyKey } : {}) }, body: JSON.stringify({ model: model.id, input: req.prompt, voice: 'default', response_format: 'mp3' }), signal: req.signal });
    if (!response.headers.get('content-type')?.startsWith('audio/')) throw new DispikeError('Audio output unavailable; check usage before retrying');
    return this.output(response, model.id, 'audio/mpeg', req.saveToPath);
  }
  override async recoverVideo(order: Parameters<ProviderService['recoverVideo']>[0], update: Parameters<ProviderService['recoverVideo']>[1]) {
    const hash = createHash('sha256').update(this.gateway.credential.userId).digest('hex');
    if (order.accountHash !== hash) throw new DispikeError('Video belongs to another account', 403);
    const state = await (await this.gateway.request(`/v1/videos/${encodeURIComponent(order.taskId)}`)).json();
    if (state.status === 'failed') { await update('failed'); return; }
    if (state.status !== 'completed') return;
    await update('succeeded');
    const response = await this.gateway.request(`/v1/videos/${encodeURIComponent(order.taskId)}/content`);
    return boundedBytes(response, 200 * 1024 * 1024);
  }
}
