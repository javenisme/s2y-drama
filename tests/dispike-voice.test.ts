import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVoicePlan } from '../shared/voice-plan.ts';
import { startBrowserSpeech, type Recognition } from '../web/src/components/voice/browserSpeech.ts';

class Speech implements Recognition {
  static current: Speech;
  lang = ''; continuous = true; interimResults = false; stopped = false; aborted = false;
  onresult: Recognition['onresult'] = null; onerror: Recognition['onerror'] = null; onend: Recognition['onend'] = null;
  constructor() { Speech.current = this; }
  start() {} stop() { this.stopped = true; } abort() { this.aborted = true; }
}
test('speech is explicitly started, single utterance, bounded, stoppable and cancelled callbacks cannot leak into another project', () => {
  const text: string[] = []; const errors: unknown[] = [];
  const controller = startBrowserSpeech(Speech, 'zh-CN', x => text.push(x), x => errors.push(x));
  const recognition = Speech.current;
  assert.equal(recognition.lang, 'zh-CN'); assert.equal(recognition.continuous, false);
  recognition.onresult?.({results:[{0:{transcript:'镜头一'}},{0:{transcript:'镜头二'}}]});
  assert.deepEqual(text,['镜头一镜头二']);
  recognition.onresult?.({results:[{0:{transcript:'x'.repeat(5000)}}]}); assert.equal(text.at(-1)?.length,4000);
  controller.stop(); assert.equal(recognition.stopped,true);
  const late = recognition.onresult;
  controller.cancel(); late?.({results:[{0:{transcript:'stale'}}]});
  assert.equal(recognition.aborted,true); assert.notEqual(text.at(-1),'stale'); assert.equal(recognition.onresult,null);
});
test('permission refusal and engine error finish once without restart', () => {
  const errors: unknown[] = [];
  startBrowserSpeech(Speech,'en-US',()=>assert.fail(),x=>errors.push(x));
  Speech.current.onerror?.({error:'not-allowed'}); Speech.current.onend?.();
  assert.equal(errors.length,1); assert.match(String(errors[0]),/权限/);
});
test('synchronous speech startup failure is visible', () => {
  class Refused extends Speech { start() { throw new Error('refused'); } }
  let error: string | undefined;
  startBrowserSpeech(Refused,'zh-CN',()=>assert.fail(),x=>error=x);
  assert.match(error!,/无法启动/);
});
test('voice plans allow only bounded canvas edits and reject arbitrary tools, foreign nodes and hidden mutation fields', () => {
  const ids = new Set(['mine']);
  const add={type:'addNode',nodeType:'text',label:'分镜',prompt:'文字'};
  assert.equal(parseVoicePlan({summary:'测试',actions:[add,{type:'updatePrompt',nodeId:'mine',prompt:'新提示词'}]},ids).actions.length,2);
  for (const action of [{...add,command:'rm'}, {...add,nodeType:'stage3d'}, {type:'runNode',nodeId:'mine',prompt:''}, {type:'updatePrompt',nodeId:'foreign',prompt:''}, {...add,prompt:'x'.repeat(4001)}]) {
    assert.throws(()=>parseVoicePlan({summary:'测试',actions:[action]},ids));
  }
  assert.throws(()=>parseVoicePlan({summary:'测试',actions:Array(13).fill(add)},ids));
  assert.equal(parseVoicePlan({summary:'仅说明',actions:[]},ids).actions.length,0);
});
