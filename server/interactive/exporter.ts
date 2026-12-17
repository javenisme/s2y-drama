import { createHash, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import JSZip from 'jszip';
import { localAssetLocation } from '../../shared/asset-urls.ts';
import interactiveCopy from '../../shared/interactive-copy.json' with { type: 'json' };
import {
  applyEffects, buildInitialVariables, clamp, createPlaySession, evaluateCondition,
  getSpoilerSafeTree, getStoryEdges, getVisibleChoices, resolveBranchInteraction, restoreSave, serializeSave, stepPlaySession, unlock,
} from '../../shared/interactive-engine.ts';
import {
  INTERACTIVE_SCHEMA_VERSION, type InteractiveExportOptions, type InteractiveExportSummary,
  type InteractiveStoryDocument, type ValidationReport,
} from '../../shared/interactive-types.ts';
import { validateInteractiveStory } from '../../shared/interactive-validator.ts';
import { mimeTypeFromFilename, type ProjectStore } from '../projects/store.ts';
import copy from './exporter-copy.json' with { type: 'json' };
import { projectIdSchema, storySchema } from './service.ts';

function blocked(validation: ValidationReport): never {
  throw Object.assign(new Error(copy.exportBlocked), {
    status: 422, code: 'EXPORT_BLOCKED', validation,
  });
}

const STRUCTURAL_KEYS = new Set([
  'id', 'projectId', 'startNodeId', 'targetNodeId', 'nextNodeId',
  'timeoutChoiceId', 'timeoutTargetNodeId', 'successTargetNodeId', 'failTargetNodeId',
  'variableId', 'sourceCanvasNodeId', 'sourceCanvasId', 'sourceShotId',
  'eventId', 'choiceId', 'nodeId', 'edgeKey', 'endingId', 'sourceNodeId', 'templateId',
]);

function sanitize(value: string) {
  return value
    .replace(/(?:https?:\/\/|file:\/+|[a-z]:[\\/]|\\\\|\/(?:Users|home|private|tmp|var|mnt|Volumes|opt|root|etc|usr|bin|sbin|System|Library)\/)[^\s"'<>]*/gi, '')
    .replace(/(?:\bBearer\s+|(?:api[_-]?key|token|secret|pass(?:word|wd)|authorization)\s*[:=]\s*)\S+/gi, '[redacted]');
}

function portableJson(value: unknown, external?: Set<string>) {
  return JSON.stringify(value, (key, field) => {
    if (typeof field !== 'string') return field;
    if (STRUCTURAL_KEYS.has(key)) return field;
    if (external?.has(field) && ['url', 'posterUrl', 'audioUrl', 'coverUrl'].includes(key)) return field;
    return sanitize(field);
  }).replaceAll('<', '\\u003c');
}

function safeCodePoint(codePoint: number): string {
  return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : '';
}

function decodeEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);?/g, (_, dec) => safeCodePoint(parseInt(dec, 10)));
}

function sanitizeSvgBytes(bytes: Buffer): Buffer {
  let cleaned = bytes.toString('utf8');
  // Iterate to a fixed point so nested tag smuggling (e.g. <sc<script/>ript>) cannot reassemble active tags.
  for (let pass = 0; pass < 16; pass++) {
    const next = cleaned
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<script\b[^>]*\/?>/gi, '')
      .replace(/<\/script\s*>/gi, '')
      .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, '')
      .replace(/<foreignObject\b[^>]*\/?>/gi, '')
      .replace(/<\/foreignObject\s*>/gi, '')
      .replace(/<(?:animate|animateTransform|animateMotion|set)\b[\s\S]*?(?:<\/(?:animate|animateTransform|animateMotion|set)\s*>|\/>)/gi, '')
      .replace(/<(?:iframe|object|embed)\b[\s\S]*?(?:<\/(?:iframe|object|embed)\s*>|\/>)/gi, '')
      .replace(/<(?:iframe|object|embed)\b[^>]*\/?>/gi, '')
      .replace(/[\s/]+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s/>]+)/gi, '')
      .replace(
        /(\b(?:xlink:)?href\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/gi,
        (match, prefix: string, dq?: string, sq?: string, bare?: string) => {
          const value = dq ?? sq ?? bare ?? '';
          const normalized = decodeEntities(value).replace(/[\u0000-\u0020]+/g, '').toLowerCase();
          if (/^(?:javascript:|vbscript:|data:(?!image\/(?:png|jpe?g|webp|gif)))/.test(normalized)) {
            return `${prefix}""`;
          }
          return match;
        },
      );
    if (next === cleaned) break;
    cleaned = next;
  }
  return Buffer.from(cleaned, 'utf8');
}

const extensions = new Map(['png', 'jpg', 'webp', 'gif', 'avif', 'svg', 'bmp', 'mp4', 'mov', 'webm', 'm4v',
  'mkv', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'].map(ext => [mimeTypeFromFilename(`file.${ext}`), ext]));

async function readMedia(store: ProjectStore, projectId: string, source: string) {
  if (source.startsWith('data:')) {
    const match = /^data:([\w.+/-]+)(?:;charset=[\w-]+)?(;base64)?,(.*)$/is.exec(source);
    if (!match || !extensions.has(match[1])) throw new Error('Unsupported embedded media.');
    const rawBytes = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]));
    const bytes = match[1].toLowerCase() === 'image/svg+xml' ? sanitizeSvgBytes(rawBytes) : rawBytes;
    return { mime: match[1], bytes };
  }
  const { sourceProjectId, relativePath } = localAssetLocation({ relativePath: source, url: source });
  if (!relativePath || (sourceProjectId && sourceProjectId !== projectId)) throw new Error('Invalid asset.');
  const mime = mimeTypeFromFilename(relativePath);
  if (!extensions.has(mime)) throw new Error('Unsupported media.');
  const absolute = await store.resolveAssetAbsolutePath(projectId, relativePath);
  if (!(await stat(absolute)).isFile()) throw new Error('Invalid file.');
  const rawBytes = await readFile(absolute);
  const bytes = mime === 'image/svg+xml' ? sanitizeSvgBytes(rawBytes) : rawBytes;
  return { mime, bytes };
}

export async function exportInteractiveStory(store: ProjectStore, story: InteractiveStoryDocument, opts: InteractiveExportOptions):
Promise<{ buffer: Buffer; contentType: string; summary: InteractiveExportSummary }> {
  const validation = validateInteractiveStory(story, { strictMedia: !opts.allowPlaceholders });
  if (validation.budgetExceeded || validation.issues.some(issue => issue.severity === 'error')) blocked(validation);
  const manifest = storySchema.parse(story);
  const projectId = projectIdSchema.parse(manifest.projectId);
  await store.resolveProjectRoot(projectId);
  const zip = new JSZip();
  const inline: Record<string, string> = {};
  const paths = new Map<string, string>();
  const hashes = new Map<string, string>();
  const external = new Set<string>();
  let referencedAssetCount = 0;

  async function media(file?: string, url?: string, nodeId?: string) {
    const source = file || url;
    if (!source) return;
    try {
      referencedAssetCount++;
      if (!file && /^https:\/\//i.test(source)) {
        const remote = new URL(source);
        if (remote.username || remote.password) throw new Error('Invalid media URL.');
        external.add(source);
        return source;
      }
      const cached = paths.get(source);
      if (cached) return cached;
      const { mime, bytes } = await readMedia(store, projectId, source);
      if (!bytes.length) throw new Error('Empty file.');
      const hash = createHash('sha256').update(bytes).digest('hex');
      let asset = hashes.get(hash);
      if (!asset) {
        asset = `./assets/${hash}.${extensions.get(mime)}`;
        if (opts.format === 'zip') zip.file(asset.slice(2), bytes, { createFolders: false });
        else inline[asset] = `data:${mime};base64,${bytes.toString('base64')}`;
        hashes.set(hash, asset);
      }
      paths.set(source, asset);
      return asset;
    } catch {
      validation.valid = validation.publishable = false;
      validation.issues.push({
        id: `missing-media-${nodeId ?? 'cover'}`, nodeId, severity: 'error', code: 'missing_media',
        message: copy.mediaReadError, fixHint: copy.mediaFixHint,
      });
      blocked(validation);
    }
  }

  for (const node of manifest.nodes) {
    const binding = node.media;
    delete binding.previousMedia;
    binding.url = await media(binding.assetPath, binding.url, node.id);
    binding.posterUrl = await media(binding.posterPath, binding.posterUrl, node.id);
    binding.audioUrl = await media(binding.audioPath, binding.audioUrl, node.id);
    binding.assetPath = binding.url?.startsWith('./assets/') ? binding.url : undefined;
    binding.posterPath = binding.posterUrl?.startsWith('./assets/') ? binding.posterUrl : undefined;
    binding.audioPath = binding.audioUrl?.startsWith('./assets/') ? binding.audioUrl : undefined;
  }
  manifest.coverUrl = await media(manifest.coverAssetPath, manifest.coverUrl);
  manifest.coverAssetPath = manifest.coverUrl?.startsWith('./assets/') ? manifest.coverUrl : undefined;
  for (const usage of validation.stats.sharedMediaAssets) usage.assetPath = paths.get(usage.assetPath) ?? '';
  const json = portableJson(manifest, external);
  const html = playerHtml(json, inline, external.size > 0);
  let buffer: Buffer;
  if (opts.format === 'zip') {
    zip.file('index.html', html);
    zip.file('story.json', json);
    zip.file('README.txt', copy.readme
      + (external.size ? copy.online : copy.offline) + copy.saves);
    buffer = await zip.generateAsync({ type: 'nodebuffer' });
  } else buffer = Buffer.from(html);
  return {
    buffer, contentType: opts.format === 'zip' ? 'application/zip' : 'text/html; charset=utf-8',
    summary: {
      format: opts.format, filename: `${manifest.id}-${randomUUID().slice(0, 8)}.${opts.format}`,
      sizeBytes: buffer.length, referencedAssetCount, dedupedAssetCount: hashes.size,
      nodeCount: manifest.nodes.length, endingCount: validation.stats.endingCount,
      validation: JSON.parse(portableJson(validation)),
    },
  };
}

function engineSource() {
  const functions = [
    clamp, unlock, evaluateCondition, applyEffects, buildInitialVariables, getVisibleChoices, getStoryEdges,
    createPlaySession, stepPlaySession, getSpoilerSafeTree, resolveBranchInteraction, serializeSave, restoreSave,
  ];
  // Serialized engine functions lose their module scope in the offline player.
  return `const engineCopy = ${portableJson(interactiveCopy.engine)};
    const INTERACTIVE_SCHEMA_VERSION = ${INTERACTIVE_SCHEMA_VERSION};
    const structuredClone = value => JSON.parse(JSON.stringify(value));
    if (!Array.prototype.findLast) Object.defineProperty(Array.prototype, 'findLast', {
      value(predicate) {
        for (let index = this.length - 1; index >= 0; index--) if (predicate(this[index])) return this[index];
      }
    });
    ${functions.map(fn => fn.toString()).join('\n')}
    return {
      create: ${createPlaySession.name}, step: ${stepPlaySession.name}, tree: ${getSpoilerSafeTree.name},
      choices: ${getVisibleChoices.name}, branch: ${resolveBranchInteraction.name},
      save: ${serializeSave.name}, restore: ${restoreSave.name}
    };`;
}

function playerHtml(json: string, inline: Record<string, string>, hasExternal: boolean) {
  const sources = `'self' data: blob: file:${hasExternal ? ' https:' : ''}`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${sources}; media-src ${sources}; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${copy.player.title}</title><style>
*{box-sizing:border-box}body{margin:0;color:#f7f4ed;background:#090b10;font:16px/1.5 system-ui,sans-serif}
body,main{display:grid;place-items:center;height:100vh;height:100dvh;overflow:hidden}
main{width:100vw;grid-template-rows:auto minmax(0,1fr) auto;gap:8px;padding:8px}
header,footer{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;width:100%;font-size:14px}
header strong{margin-right:auto;max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button{font:inherit;color:inherit;background:#242936eb;border:1px solid #ffffff44;border-radius:12px;padding:10px 15px;cursor:pointer;min-width:44px;min-height:44px;touch-action:manipulation}
button:hover:not(:disabled),button:focus-visible{border-color:#ffdb9b;background:#414657}button:disabled{opacity:.55;cursor:default}
#stage{position:relative;isolation:isolate;background:#101726;overflow:hidden;border-radius:12px}
img,video{width:100%;height:100%;object-fit:contain;position:absolute;inset:0;z-index:-1}
#subtitle,#feedback{position:absolute;text-align:center;left:5%;width:90%;text-shadow:0 1px 5px #000;color:white;pointer-events:none;white-space:pre-line}
#subtitle{bottom:6%;font-size:clamp(15px,2.2vw,26px);background:#0008;border-radius:6px}
#feedback{top:4%;color:#ffdfa9}#subtitle:empty{display:none}
#prompt,#tree{position:absolute;inset:0;background:linear-gradient(transparent,#080b13b3);text-shadow:0 1px 5px #000;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:safe center;padding:12px;overflow:auto}
#prompt:empty,#tree[hidden],[hidden]{display:none}#prompt button,#tree button{width:min(100%,390px);flex-shrink:0}
#quick:empty,#quick:has(#prompt:empty){display:none}#quick{width:100%}
#quick #prompt{position:static;flex-direction:row;padding:0;background:none}
#quick #prompt button{width:auto;padding:4px 12px;min-height:36px}
#spots[data-mode]{position:absolute;inset:0;user-select:none;background:linear-gradient(#0006,transparent 36%,#0002)}
#spots[data-mode=character_walk]{cursor:crosshair}
.instruction{position:absolute;top:3%;left:5%;width:90%;text-align:center;text-shadow:0 1px 4px black;pointer-events:none;font-size:clamp(12px,2vw,18px)}
.anchor{position:absolute;transform:translate(-50%,-50%);text-align:center}
.pin,.prop{font-size:clamp(12px,1.5vw,16px);max-width:40%;padding:6px 10px;border:2px solid #ffd694;overflow-wrap:anywhere;box-shadow:0 3px 16px #0005}
.pin:before{content:"";display:block;width:9px;height:9px;border-radius:50%;background:#ffd694;margin:0 auto 4px}
.prop{cursor:grab;touch-action:none;background:#192236f2}.prop.dragging{cursor:grabbing;z-index:2}
.prop small{display:block;color:#ffe1a8}
.drop{border:2px dashed #ffda98;background:#121b2a99;border-radius:50%;display:grid;place-items:center;
width:clamp(72px,16%,136px);aspect-ratio:1;padding:6px;font-size:14px;pointer-events:none}
.drop.over,.pin.near{border-color:white;background:#236254}
.actor{pointer-events:none;color:white;text-shadow:0 1px 4px black;font-size:13px;white-space:nowrap}
.actor:before{content:attr(data-avatar);display:block;color:var(--accent,#ffcd84);font-size:32px;line-height:1.1}
.actor meter:not([hidden]){display:block;width:54px;margin:auto;accent-color:#ffce83}
#stage:has(#spots[data-mode]) :is(#subtitle,#feedback){display:none}
#tree{background:#0d111bec;z-index:3}#tree button[aria-current=true]{border-color:#ffce83}
#play{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2}
#time{font-variant-numeric:tabular-nums;color:#ffdfa9}.spot{position:absolute;background:#b781304d;border-color:#ffe7af;padding:4px}
progress{width:100%;height:4px;position:absolute;bottom:0;left:0;accent-color:#ffce83}
</style></head><body><main>
<header><strong id="title"></strong><span id="hud"></span><button id="unmute" hidden>${copy.player.unmute}</button><button id="openTree">${copy.player.tree}</button></header>
<section id="stage"><img id="image" alt=""><video id="video" playsinline></video><audio id="audio"></audio>
<div id="feedback"></div><div id="subtitle"></div><div id="spots"></div><div id="prompt"></div>
<button id="play" hidden>${copy.player.play}</button>
<div id="tree" hidden></div><progress id="progress" max="1" value="0"></progress></section>
<footer><div id="quick"></div><button id="back">${copy.player.back}</button><button id="pause">${copy.player.pause}</button><button id="restart">${copy.player.restart}</button><span id="time"></span></footer>
</main><script type="application/json" id="story">${json}</script>
<script>
(() => {
  'use strict';
  const engine = (() => { ${engineSource()} })();
  const byId = id => document.getElementById(id);
  const story = JSON.parse(byId('story').textContent);
  const labels = ${portableJson(copy.player)};
  const files = ${JSON.stringify(inline)};
  for (const [key, uri] of Object.entries(files)) {
    if (uri.length <= 8 * 1024 * 1024) continue;
    const [type, data] = uri.split(',');
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    files[key] = URL.createObjectURL(new Blob([bytes], { type: type.slice(5, -7) }));
  }
  for (const node of story.nodes) {
    for (const key of ['url','posterUrl','audioUrl']) node.media[key] = files[node.media[key]] || node.media[key];
  }
  const storageKey = 'opentv:interactive:' + story.id + ':' + story.storyVersion;
  const stage = byId('stage'), image = byId('image'), video = byId('video'), audio = byId('audio');
  const prompt = byId('prompt'), tree = byId('tree'), spots = byId('spots');
  const ratio = story.aspectRatio === '9:16' ? 9 / 16 : 16 / 9;
  function resize() {
    const height = document.querySelector('main').clientHeight - document.querySelector('header').offsetHeight
      - document.querySelector('footer').offsetHeight - 32;
    const width = Math.min(innerWidth - 16, height * ratio);
    stage.style.width = width + 'px';
    stage.style.height = width / ratio + 'px';
  }
  addEventListener('resize', resize);
  document.title = story.title;
  let state = engine.create(story, { autoStart: true });
  let remaining = 0, taps = 0, paused = false, lastSave = 0, lastTick = performance.now();
  let resume = false, scene, videoFailed = false, displayTime = 0;
  let walk, muted = false;
  const keys = new Set();
  const directions = { w:[0,-1], arrowup:[0,-1], s:[0,1], arrowdown:[0,1], a:[-1,0], arrowleft:[-1,0], d:[1,0], arrowright:[1,0] };
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey));
    const restored = engine.restore(story, raw);
    if (restored.ok) {
      state = restored.session;
      remaining = raw.remaining || 0;
      taps = raw.taps || 0;
      resume = true;
    }
  } catch {}
  const current = () => story.nodes.find(node => node.id === state.currentNodeId);
  const active = () => current().events.find(event => event.id === state.activePromptEventId);
  const visit = () => state.currentNodeId + '@' + state.nodeSnapshots[state.currentNodeId]?.enteredAtSeq;
  const getTree = () => engine.tree(story, state);
  function save() {
    lastSave = performance.now();
    try { localStorage.setItem(storageKey, JSON.stringify({ ...engine.save(state), remaining, taps })); } catch {}
  }
  addEventListener('pagehide', save);
  function button(parent, label, action, disabled = false) {
    const element = document.createElement('button');
    element.textContent = label;
    element.disabled = disabled;
    element.onclick = action;
    parent.append(element);
    return element;
  }
  function step(action) {
    const previous = state;
    const result = engine.step(story, state, action);
    if (!result.changed) return false;
    state = result.state;
    const changed = result.transitioned || previous.status !== state.status ||
      previous.activePromptEventId !== state.activePromptEventId || previous.qteRetriesUsed !== state.qteRetriesUsed;
    if (changed) {
      remaining = 0;
      taps = 0;
      paused = false;
      tree.hidden = true;
      render();
    } else if (result.newTraces.length) renderHud();
    if (changed || result.newTraces.length || performance.now() - lastSave > 1000) save();
    return true;
  }
  const choose = choiceId => step({ type: 'choose', choiceId, actionKey: visit() + ':choose' });
  const rewind = targetNodeId => step(targetNodeId ? { type: 'rewind', targetNodeId } : { type: 'rewind_last_choice' });
  const copy = value => JSON.parse(JSON.stringify(value));
  Object.defineProperty(window, '__opentvInteractivePlayer', { value: Object.freeze({
    getState: () => copy(state), choose, rewind, getTree: () => copy(getTree())
  }) });
  function renderHud() {
    byId('title').textContent = story.title + ' · ' + current().title;
    byId('hud').textContent = story.variables.filter(def => def.showInHud).map(def =>
      (def.hudLabel || def.name) + ' ' + state.variables[def.id]).join('  ·  ');
    byId('feedback').textContent = state.lastFeedback || '';
    byId('openTree').textContent = labels.tree + ' ' + getTree().unlockPercent + '%';
    byId('back').disabled = !state.lastChoiceNodeId;
    resize();
  }
  const frozen = () => paused || !tree.hidden || document.hidden;
  const continuing = () => state.status === 'awaiting_choice' && current().choiceTrigger?.pauseOnPrompt === false ||
    state.status === 'ended' && current().media.kind === 'video';
  const playing = () => !frozen() && (state.status === 'playing' && !active()?.pauseClip ||
    continuing() && displayTime < current().media.durationMs);
  function setMuted(value) {
    muted = video.muted = audio.muted = value;
    byId('unmute').hidden = !value;
    resize();
  }
  byId('unmute').onclick = () => { setMuted(false); sync(); };
  async function playTrack(track, token) {
    const attemptMuted = muted;
    try {
      await track.play();
    } catch (error) {
      if (token !== scene || !playing() || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError' && !attemptMuted) {
        setMuted(true);
        return playTrack(track, token);
      }
      if (error.name === 'NotAllowedError' && track === video) { paused = true; sync(); }
      else if (track === video) videoFailed = true;
    }
  }
  function sync() {
    lastTick = performance.now();
    if (frozen()) keys.clear();
    byId('pause').textContent = paused ? labels.resume : labels.pause;
    byId('play').hidden = !paused;
    for (const track of [video, audio]) {
      if (!playing() || !track.hasAttribute('src') || track.ended) { track.pause(); continue; }
      void playTrack(track, scene);
    }
  }
  function tap() {
    const event = active();
    if (frozen() || state.status !== 'awaiting_qte' || !event?.qte) return;
    if (++taps >= event.qte.requiredTaps) step({ type: 'qte_result', eventId: event.id, success: true });
    else byId('qte').textContent = event.qte.prompt + ' · ' + taps + '/' + event.qte.requiredTaps;
  }
  function place(element, point) {
    element.style.left = point.xPct + '%';
    element.style.top = point.yPct + '%';
  }
  function marker(name, label, point) {
    const element = document.createElement('div');
    element.className = 'anchor ' + name;
    element.textContent = label;
    place(element, point);
    spots.append(element);
    return element;
  }
  function draggable(card, target, zone, commit) {
    let pointer;
    function hit(event) {
      const box = target.getBoundingClientRect();
      return Math.hypot(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2) <= box.width / 2;
    }
    function clear() {
      pointer = undefined;
      card.classList.remove('dragging');
      target.classList.remove('over');
      place(card, zone);
    }
    card.onpointerdown = event => {
      if (frozen() || event.button !== 0 || pointer !== undefined) return;
      pointer = event.pointerId;
      card.setPointerCapture(pointer);
      card.classList.add('dragging');
    };
    card.onpointermove = event => {
      if (pointer !== event.pointerId || frozen()) return;
      const box = spots.getBoundingClientRect();
      card.style.left = event.clientX - box.left + 'px';
      card.style.top = event.clientY - box.top + 'px';
      target.classList.toggle('over', hit(event));
    };
    card.onpointerup = event => {
      if (pointer !== event.pointerId) return;
      clear();
      if (hit(event)) commit();
    };
    card.onlostpointercapture = card.onpointercancel = clear;
  }
  function walker(config, zones) {
    const actor = config.actor;
    const point = { xPct: actor.startX, yPct: actor.startY };
    const sprite = marker('actor', actor.name, point);
    sprite.dataset.avatar = ({ umbrella_traveler: '☂', palace_empress: '♛', cyber_agent: '◈' })[actor.avatarStyle] || '●';
    if (actor.accentColor) sprite.style.setProperty('--accent', actor.accentColor);
    const meter = document.createElement('meter');
    meter.max = config.confirmDwellMs;
    meter.hidden = true;
    sprite.append(meter);
    let target, near;
    spots.onclick = event => {
      if (frozen() || event.target !== spots) return;
      const box = spots.getBoundingClientRect();
      target = { xPct: (event.clientX - box.left) * 100 / box.width, yPct: (event.clientY - box.top) * 100 / box.height };
    };
    const distance = zone => Math.hypot(zone.xPct - point.xPct, zone.yPct - point.yPct);
    const bound = value => Math.min(100, Math.max(0, value));
    return {
      moveTo(zone) { target = zone; },
      advance(delta) {
        let dx = 0, dy = 0;
        if (keys.size) target = null;
        for (const key of keys) {
          dx += directions[key][0];
          dy += directions[key][1];
        }
        const dt = Math.min(80, delta);
        let stride = actor.speedPctPerSec * dt / 1000;
        if (target) {
          dx = target.xPct - point.xPct;
          dy = target.yPct - point.yPct;
          if (distance(target) <= stride) { stride = distance(target); target = null; }
        }
        const length = Math.hypot(dx, dy) || 1;
        point.xPct = bound(point.xPct + dx * stride / length);
        point.yPct = bound(point.yPct + dy * stride / length);
        place(sprite, point);
        let closest;
        for (const zone of zones) {
          if (zone.enabled && distance(zone) <= zone.radiusPct && (!closest || distance(zone) < distance(closest))) closest = zone;
        }
        if (near !== closest) {
          near?.element.classList.remove('near');
          near = closest;
          near?.element.classList.add('near');
          meter.value = 0;
          meter.hidden = !near;
        }
        if (near) {
          meter.value += dt;
          if (meter.value >= meter.max) near.commit();
        }
      }
    };
  }
  function renderChoices(node, token) {
    const config = engine.branch(story, node);
    const mode = config.mode;
    const spatial = mode !== 'drama_buttons';
    const drag = mode === 'prop_drag';
    const walking = mode === 'character_walk';
    const zones = [];
    let target;
    if (spatial) {
      byId('quick').append(prompt);
      spots.dataset.mode = mode;
      const instruction = document.createElement('div');
      instruction.className = 'instruction';
      instruction.textContent = config.promptText || (walking ? labels.walk
        : drag ? labels.drag : labels.click);
      spots.append(instruction);
      if (drag) target = marker('drop', config.dropTarget.label, config.dropTarget);
    }
    const icons = { door: '▣', person: '♟', key: '⚿', cup: '☕', weapon: '⚔', signal: '◉', flag: '⚑' };
    const visibleChoices = engine.choices(node, state.variables);
    for (let idx = 0; idx < visibleChoices.length; idx++) {
      const { choice, enabled, lockedHint } = visibleChoices[idx];
      const commit = () => {
        if (enabled && token === visit() && !frozen() && state.status === 'awaiting_choice') choose(choice.id);
      };
      const label = choice.label + (lockedHint ? ' · ' + lockedHint : '');
      if (!spatial || config.allowButtonFallback) button(prompt, label, commit, !enabled);
      if (!spatial) continue;
      const zone = config.zones.find(item => item.choiceId === choice.id);
      const propHome = drag
        ? { xPct: Math.round(((idx + 1) / (visibleChoices.length + 1)) * 100), yPct: 84 }
        : zone;
      const element = button(spots, (icons[zone.icon] || '●') + ' ' + label, event => {
        if (frozen()) return;
        if (walking) walk.moveTo(zone);
        else if (!drag || !event.detail) commit();
      }, !enabled);
      element.className = drag ? 'anchor prop' : 'anchor pin';
      element.dataset.choiceId = choice.id;
      element.title = lockedHint || zone.hint || choice.label;
      place(element, propHome);
      if (drag && enabled) {
        if (zone.hint) {
          const hint = document.createElement('small');
          hint.textContent = zone.hint;
          element.append(hint);
        }
        draggable(element, target, propHome, commit);
      }
      zones.push({ ...zone, enabled, element, commit });
    }
    if (walking) walk = walker(config, zones);
  }
  function render() {
    const node = current(), media = node.media, event = active();
    const token = visit();
    displayTime = state.currentTimeMs;
    const holdFrame = state.status === 'ended' && !media.url && !media.posterUrl && !video.hidden && video.readyState >= 2;
    if (holdFrame) {
      scene = token;
    } else if (scene !== token) {
      scene = token;
      videoFailed = false;
      const backdrop = media.kind === 'video' ? media.posterUrl : media.url || media.posterUrl;
      image.hidden = !backdrop;
      video.hidden = media.kind !== 'video';
      if (backdrop) image.src = backdrop;
      else image.removeAttribute('src');
      video.onerror = () => {
        if (scene === token) { videoFailed = true; video.hidden = true; }
      };
      if (media.posterUrl) video.poster = media.posterUrl;
      else video.removeAttribute('poster');
      for (const track of [video, audio]) {
        const src = track === audio ? media.audioUrl : !video.hidden && media.url;
        track.pause();
        track.removeAttribute('src');
        if (src) {
          const targetSec = (state.currentTimeMs + (track === video ? media.trimStartMs || 0 : 0)) / 1000;
          const applySeek = () => {
            if (token !== scene) return;
            try {
              if (targetSec > 0) track.currentTime = Math.min(targetSec, Math.max(0, track.duration - 0.001));
            } catch {}
          };
          track.onloadedmetadata = applySeek;
          track.src = src;
          if (track.readyState >= 1) applySeek();
        } else {
          track.onloadedmetadata = null;
          track.load();
        }
      }
    }
    keys.clear();
    walk = undefined;
    spots.onclick = null;
    delete spots.dataset.mode;
    if (prompt.parentNode !== stage) stage.append(prompt);
    prompt.replaceChildren();
    spots.replaceChildren();
    if (state.status === 'awaiting_choice') {
      remaining = remaining || node.choiceTrigger?.countdownMs || 0;
      renderChoices(node, token);
    } else if (state.status === 'awaiting_qte' && event?.qte) {
      remaining = remaining || event.qte.windowMs;
      button(prompt, event.qte.prompt + ' · ' + taps + '/' + event.qte.requiredTaps, tap).id = 'qte';
    } else if (state.status === 'ended') {
      const ending = state.completedEnding;
      prompt.textContent = ending ? ending.title + ' · ' + (ending.summary || '') : node.title;
      button(prompt, labels.viewTree, openTree);
      if (state.lastChoiceNodeId) button(prompt, labels.rewind, () => rewind());
    } else if (event?.hotspot) {
      const hotspot = event.hotspot;
      const element = button(spots, hotspot.label, () => {
        if (token === visit() && !frozen()) step({ type: 'hotspot_click', eventId: event.id });
      });
      element.className = 'spot';
      Object.assign(element.style, {
        left: 'min(' + hotspot.xPct + '%, 100% - 44px)', top: 'min(' + hotspot.yPct + '%, 100% - 44px)',
        width: hotspot.widthPct + '%', height: hotspot.heightPct + '%'
      });
    }
    renderHud();
    sync();
  }
  function openTree() {
    tree.hidden = false;
    const data = getTree();
    tree.textContent = labels.unlocked + ' ' + data.unlockPercent + '% · ' + labels.endings + ' ' + data.unlockedEndings + '/' + data.totalEndings;
    button(tree, labels.continuePlaying, () => { tree.hidden = true; sync(); });
    for (const item of data.nodes) {
      const from = data.edges.filter(edge => edge.target === item.nodeId && !edge.hiddenRoute)
        .map(edge => data.nodes.find(node => node.nodeId === edge.source)?.code).join(' / ');
      const label = item.visibility === 'unlocked' ? item.code + ' ' + item.title : labels.locked;
      button(tree, (from ? from + ' → ' : '') + label, () => rewind(item.nodeId), item.visibility !== 'unlocked')
        .setAttribute('aria-current', String(item.isCurrent));
    }
    sync();
  }
  byId('openTree').onclick = openTree;
  byId('restart').onclick = () => step({ type: 'restart' });
  byId('play').onclick = byId('pause').onclick = () => { paused = !paused; tree.hidden = true; sync(); };
  byId('back').onclick = () => rewind();
  document.addEventListener('visibilitychange', () => { save(); sync(); });
  addEventListener('blur', () => keys.clear());
  document.addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
  document.addEventListener('keydown', event => {
    if (frozen() || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (walk && Object.hasOwn(directions, key)) {
      event.preventDefault();
      keys.add(key);
      return;
    }
    if (event.repeat) return;
    if (state.status === 'awaiting_qte' && [key, event.code.toLowerCase()].includes(active()?.qte?.key.toLowerCase())) {
      event.preventDefault();
      tap();
    } else if (state.status === 'awaiting_choice') {
      const visible = engine.choices(current(), state.variables);
      const byHotkey = visible.find(({ choice }) => choice.hotkey?.toLowerCase() === key);
      const byDigit = !byHotkey && /^[1-4]$/.test(key) ? visible[Number(key) - 1] : undefined;
      const option = byHotkey || byDigit;
      if (option?.enabled) {
        event.preventDefault();
        choose(option.choice.id);
      }
    }
  });
  function tick(now) {
    const delta = Math.max(0, now - lastTick);
    lastTick = now;
    const node = current(), media = node.media;
    if (!frozen() && remaining > 0) {
      remaining = Math.max(0, remaining - delta);
      if (!remaining) {
        if (state.status === 'awaiting_choice') step({ type: 'timeout' });
        else if (state.status === 'awaiting_qte') step({ type: 'qte_result', eventId: state.activePromptEventId, success: false });
      }
    } else if (playing() && state.status === 'playing') {
      const film = media.kind === 'video' && !videoFailed;
      if (film && (video.readyState < 1 || video.seeking)) {
        requestAnimationFrame(tick);
        return;
      }
      const time = film ? Math.max(0, video.currentTime * 1000 - (media.trimStartMs || 0)) : state.currentTimeMs + delta;
      const end = time >= media.durationMs || (film && video.ended);
      const token = visit();
      step({ type: 'time_update', timeMs: end ? media.durationMs : time });
      if (end && token === visit() && state.status === 'playing' && !active()?.pauseClip) {
        step({ type: 'clip_end', actionKey: token + ':end' });
      }
    }
    if (walk && !frozen()) walk.advance(delta);
    if (node === current() && continuing() && playing()) {
      const film = media.kind === 'video' && !videoFailed;
      const time = film ? video.currentTime * 1000 - (media.trimStartMs || 0) : displayTime + delta;
      displayTime = film && video.ended ? media.durationMs : Math.min(media.durationMs, Math.max(displayTime, time));
      if (displayTime === media.durationMs) sync();
    } else if (!continuing()) displayTime = state.currentTimeMs;
    if (!frozen() && remaining > 0 && now - lastSave > 1000) save();
    const here = current();
    const line = here.subtitles?.find(item => item.startMs <= displayTime && displayTime < item.endMs);
    const subtitle = line ? (line.speaker ? line.speaker + ' · ' : '') + line.text :
      !here.subtitles?.length && (here.dialogue || (!here.media.url && here.summary)) || '';
    if (byId('subtitle').textContent !== subtitle) byId('subtitle').textContent = subtitle;
    byId('progress').value = displayTime / here.media.durationMs;
    byId('time').textContent = remaining > 0 ? (remaining / 1000).toFixed(1) + 's' : '';
    requestAnimationFrame(tick);
  }
  render();
  if (!resume) save();
  requestAnimationFrame(tick);
})();
</script></body></html>`;
}
