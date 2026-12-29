import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readSource, findSources, setDraftMark, ownFolder, unfinishedPost } from './source.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gb-source-'));
try {
  const blog = path.join(tmp, 'blog', '내블로그');
  await fs.mkdir(path.join(blog, 'model', '모델'), { recursive: true });
  const put = (o) => fs.writeFile(path.join(blog, 'gongbang.json'), typeof o === 'string' ? o : JSON.stringify(o));

  // 연결 파일이 없는 폴더도 그대로 쓴다
  assert.equal(readSource(blog).linked, false);
  assert.equal(readSource('').linked, false);

  await put('\uFEFF' + JSON.stringify({ name: '내 블로그', model: 'model/모델', thumbnailNote: '썸네일은 이렇게' }));
  assert.match(readSource(blog).error, /모델-설정/); // 폴더만 있고 안내 문서가 없으면 알린다
  await fs.writeFile(path.join(blog, 'model', '모델', '모델-설정.md'), 'x');
  assert.deepEqual(readSource(blog), { linked: true, name: '내 블로그', thumbnailNote: '썸네일은 이렇게', modelDir: path.join(blog, 'model', '모델'), error: '' });

  // 블로그 폴더 밖·깨진 파일
  await put({ model: '../../' });
  assert.equal(readSource(blog).modelDir, '');
  assert.match(readSource(blog).error, /안이어야/);
  await put('{깨짐');
  assert.match(readSource(blog).error, /형식 오류/);

  await put({ name: '내 블로그' });
  assert.deepEqual(await findSources([tmp]), [{ dir: blog, name: '내 블로그' }]);
  assert.deepEqual(await findSources([path.join(tmp, '없음')]), []);
  assert.deepEqual(await findSources([tmp], { depth: 1 }), []);

  // 임시저장 표시: 다른 값은 그대로, 지우면 사라진다
  await fs.writeFile(path.join(blog, 'meta.json'), '\uFEFF{"title":"글","tags":["가"]}');
  const meta = async () => JSON.parse(await fs.readFile(path.join(blog, 'meta.json'), 'utf8'));
  await setDraftMark(blog, { at: '2026-12-27T00:00:00.000Z', account: '나' });
  assert.deepEqual(await meta(), { title: '글', tags: ['가'], draft: { at: '2026-12-27T00:00:00.000Z', account: '나' } });
  await setDraftMark(blog, null);
  assert.deepEqual(await meta(), { title: '글', tags: ['가'] });

  // 글이 없는 폴더는 완성으로 보지 않는다
  const post = path.join(tmp, 'post');
  await fs.mkdir(post);
  const file = (name, body) => fs.writeFile(path.join(post, name), body);
  assert.match(await unfinishedPost(path.join(tmp, '없음')), /HTML 파일이 없/);
  await file('조사메모-미완성.txt', '메모');
  assert.match(await unfinishedPost(post), /HTML 파일이 없/);
  await file('글.html', '<html><head><title>제목</title></head><body> </body></html>');
  assert.match(await unfinishedPost(post), /비어/);
  await file('글.html', '<html><body><p>본문</p></body></html>');
  assert.match(await unfinishedPost(post), /meta\.json이 없/);
  await file('meta.json', '{깨짐');
  assert.match(await unfinishedPost(post), /형식 오류/);
  await file('meta.json', '{}');
  assert.match(await unfinishedPost(post), /제목이 없/);
  await file('meta.json', '\uFEFF{"title":"글"}');
  assert.equal(await unfinishedPost(post), '');

  // 이 작업이 만든 폴더만: 기록에 없는 폴더(다른 PC에서 동기화된 글)는 고르지 않는다
  assert.equal(ownFolder(['X:/a/20261227-내글', 'X:/a/20261227-남의글'], '... 20261227-내글\\assets'), 'X:/a/20261227-내글');
  assert.equal(ownFolder(['X:/a/20261227-남의글'], '아무 말'), '');
  assert.equal(ownFolder(['X:/a/20261227-가', 'X:/a/20261227-나'], '20261227-가 20261227-나'), '');
  assert.equal(ownFolder([], ''), '');
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}
console.log('source.check ok');
