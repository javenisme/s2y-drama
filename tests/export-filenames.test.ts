import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveDisposition } from '../server/workflows/http-jobs.ts';

test('project bundle downloads keep Unicode names with a plain ZIP suffix in both header forms', () => {
  const header=archiveDisposition('想安全回家的男人（Reel 复制）.zip','project-1');
  assert.match(header,/filename="[^";]+\.zip";/);
  const encoded=header.match(/filename\*=UTF-8''([^;]+)/)![1];
  assert.equal(decodeURIComponent(encoded),'想安全回家的男人（Reel 复制）.zip');
  assert.doesNotMatch(header,/opendesign|opentv|\.zip\.zip/i);
});
test('legacy archive download names normalize to ZIP without changing legacy package import support', () => {
  for(const suffix of ['opendesign-tv','opentv']) {
    const header=archiveDisposition(`Project.${suffix}.zip`,'project-1');
    assert.equal(header,'attachment; filename="Project.zip"; filename*=UTF-8\'\'Project.zip');
  }
});
