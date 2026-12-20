/** Strict hosted subset of OpenSkydive canvas tools. Model output is untrusted. */
export type VoiceAction = { type: 'addNode'; nodeType: 'text' | 'image' | 'video' | 'audio'; prompt: string; label: string }
  | { type: 'updatePrompt'; nodeId: string; prompt: string };
export interface VoicePlan { summary: string; actions: VoiceAction[] }
export function parseVoicePlan(value: unknown, nodeIds: ReadonlySet<string>): VoicePlan {
  const raw = value as Partial<VoicePlan> | null;
  if (!raw || typeof raw.summary !== 'string' || raw.summary.length > 1000 || !Array.isArray(raw.actions) || raw.actions.length > 12) throw new Error('语音操作计划无效，未修改画布。');
  const actions = raw.actions.map(item => {
    if (!item || typeof item !== 'object' || typeof item.prompt !== 'string' || item.prompt.length > 4000) throw new Error('Invalid voice action');
    if (item.type === 'addNode' && ['text','image','video','audio'].includes(item.nodeType) && typeof item.label === 'string' && item.label.length <= 120) {
      if (Object.keys(item).some(key => !['type','nodeType','prompt','label'].includes(key))) throw new Error('Unsupported voice action field');
      return { type: item.type, nodeType: item.nodeType, prompt: item.prompt, label: item.label };
    }
    if (item.type === 'updatePrompt' && typeof item.nodeId === 'string' && nodeIds.has(item.nodeId)) {
      if (Object.keys(item).some(key => !['type','nodeId','prompt'].includes(key))) throw new Error('Unsupported voice action field');
      return { type: item.type, nodeId: item.nodeId, prompt: item.prompt };
    }
    throw new Error('Unsupported voice action');
  });
  return { summary: raw.summary, actions } as VoicePlan;
}
