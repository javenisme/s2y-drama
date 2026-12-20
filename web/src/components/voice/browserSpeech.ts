/** OpenSkydive browser speech branch; never probes local services or uploads audio itself. */
export interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
export type RecognitionConstructor = new () => Recognition;
export function speechConstructor(scope: Window): RecognitionConstructor | undefined {
  const browser = scope as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}
export function startBrowserSpeech(Constructor: RecognitionConstructor, lang: string, receive: (text: string) => void, finish: (error?: string) => void) {
  const recognition = new Constructor();
  let active = true;
  const done = (error?: string) => { if (active) { active = false; finish(error); } };
  recognition.lang = lang; recognition.continuous = false; recognition.interimResults = true;
  recognition.onresult = event => { if (active) receive(Array.from(event.results).map(result => result[0].transcript).join('').slice(0, 4000)); };
  recognition.onerror = event => done(event.error === 'not-allowed' || event.error === 'service-not-allowed' ? '语音权限被拒绝，请允许后重试，或直接输入文字。' : '语音识别未完成，请检查网络和麦克风，或直接输入文字。');
  recognition.onend = () => done();
  const cancel = () => { active = false; recognition.onresult = null; recognition.onerror = null; recognition.onend = null; recognition.abort(); };
  try { recognition.start(); } catch { done('无法启动语音识别，请重试或直接输入文字。'); }
  return { stop: () => recognition.stop(), cancel };
}
