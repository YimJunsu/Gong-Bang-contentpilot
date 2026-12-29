import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readHistory, mergeHistory, writeHistory, similarPosts, historyNotes, HISTORY_FILE } from './history.mjs';

const L = (n) => `https://blog.naver.com/me/${n}`;
// 폴더에서 본 글 → 발행 뒤 RSS에서 같은 제목으로 보이면 주소가 붙고 한 줄로 남는다
let h = mergeHistory([], [{ title: '케이뱅크 산타선물, 최대 5만원', folder: 'a/20261218-케이뱅크', date: '2026-12-17' }]);
h = mergeHistory(h, [{ title: '케이뱅크 산타선물 최대 5만원', link: L(1), date: '2026-12-18' }]);
assert.equal(h.length, 1);
assert.deepEqual([h[0].link, h[0].folder, h[0].date], [L(1), 'a/20261218-케이뱅크', '2026-12-18']);
// 폴더가 지워져 더는 안 보여도 남는다
assert.equal(mergeHistory(h, []).length, 1);
// 제목을 고쳐도 주소가 같으면 같은 글, 주소가 다르면 제목이 같아도 다른 글
assert.equal(mergeHistory(h, [{ title: '바뀐 제목', link: L(1) }]).length, 1);
assert.equal(mergeHistory(h, [{ title: h[0].title, link: L(2) }]).length, 2);
// 빈 값으로 기존 값을 지우지 않고, 원본 배열도 바꾸지 않는다
const before = JSON.stringify(h);
assert.equal(mergeHistory(h, [{ title: '새 제목', link: L(1), keyword: '' }])[0].folder, 'a/20261218-케이뱅크');
assert.equal(JSON.stringify(h), before);
// 같은 폴더를 쓰는 다른 블로그의 같은 제목은 따로
assert.equal(mergeHistory([{ title: '같은 제목', blog: 'a' }], [{ title: '같은 제목', blog: 'b' }]).length, 2);

const posts = [{ title: '케이뱅크 산타선물, 최대 5만원 받기 전 꼭 볼 3가지', link: L(1) }, { title: '케이뱅크 돈나무 키우기 방법', link: L(2) }, { title: '덕유산 CCTV 실시간' }];
const sim = similarPosts('케이뱅크 산타선물 받는 방법', posts);
assert.equal(sim[0].link, L(1));
assert.ok(!sim.some((p) => p.title.includes('덕유산')));
assert.ok(historyNotes(sim).includes(L(1)) && historyNotes(sim).includes('FAIL: 이미 쓴 글과 겹침'));
assert.ok(!historyNotes(sim, { stop: false }).includes('FAIL:'));

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bh-history-'));
try {
  assert.deepEqual(readHistory(tmp), []);
  await writeHistory(tmp, h);
  assert.deepEqual(readHistory(tmp), h);
  assert.deepEqual(await fs.readdir(tmp), [HISTORY_FILE]);
  await fs.writeFile(path.join(tmp, HISTORY_FILE), '{깨짐');
  assert.throws(() => readHistory(tmp), /형식 오류/);
} finally { await fs.rm(tmp, { recursive: true, force: true }); }
console.log('history.check ok');
