// node keys.check.mjs — API 키 보관함 자체 검사
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keyStore, cleanKey, publicView, hint } from './keys.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'keys-'));
try {
  const k = keyStore(dir);
  assert.equal(k.get('typecast'), '');
  assert.equal(k.set('typecast', '  abcd1234wxyz  '), true);
  assert.equal(k.get('typecast'), 'abcd1234wxyz');
  const view = publicView(k.all());
  assert.equal(view.typecast.saved, true); assert.equal(view.typecast.hint, '끝 wxyz');
  assert.ok(!JSON.stringify(view).includes('abcd1234'), '화면용 모양에 키 값이 없어야 한다');
  assert.equal(view.google.saved, false);
  assert.equal(k.set('typecast', ''), true, '빈 값 저장으로는 안 지운다'); assert.equal(k.get('typecast'), 'abcd1234wxyz');
  assert.equal(k.remove('typecast'), true); assert.equal(k.get('typecast'), ''); assert.equal(k.remove('typecast'), false);
  // 다시 켠 것처럼 새 보관함으로 읽어도 남아 있다 + 파일이 깨지면 백업에서 읽는다
  k.set('elevenlabs', 'el-keep'); k.set('typecast', 'tc-keep');
  assert.equal(keyStore(dir).get('elevenlabs'), 'el-keep');
  writeFileSync(path.join(dir, 'keys.json'), '{깨짐');
  assert.equal(keyStore(dir).get('elevenlabs'), 'el-keep', '백업에서 읽기');
  k.remove('elevenlabs'); k.remove('typecast'); rmSync(path.join(dir, 'keys.json')); rmSync(path.join(dir, 'keys.bak.json'));
  assert.throws(() => cleanKey('nope', 'x')); assert.throws(() => cleanKey('typecast', 'ab cd')); assert.throws(() => cleanKey('typecast', 'x'.repeat(301)));
  // 예전 config.tts 키 옮기기: 보관함에 이미 있으면 덮지 않는다
  k.set('google', 'keep-me');
  const tts = { provider: 'edge', elevenApiKey: 'el-1', googleApiKey: 'g-old', voice: 'v' };
  assert.equal(k.migrate(tts), true);
  assert.deepEqual(tts, { provider: 'edge', voice: 'v' });
  assert.equal(k.get('elevenlabs'), 'el-1'); assert.equal(k.get('google'), 'keep-me');
  assert.equal(k.migrate({ provider: 'edge' }), false);
  assert.ok(JSON.parse(readFileSync(path.join(dir, 'keys.json'), 'utf8')).elevenlabs);
  assert.equal(hint(''), '');
  console.log('keys.check ok');
} finally { rmSync(dir, { recursive: true, force: true }); }
