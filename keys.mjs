// API 키 보관(2026-12-06 사용자 요청: 설정에 키 칸 + 로컬 파일 저장).
// 키는 data/keys.json(git 제외)에만 두고, 화면에는 값 대신 '저장됨 · 끝 4자리'만 보낸다. 로그·오류 문구에도 키를 넣지 않는다.
import { readFileSync, writeFileSync, renameSync, copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';

export const KEY_DEFS = {
  typecast: { name: '타입캐스트', use: '빠박이 롱폼·쇼츠 목소리', url: 'https://typecast.ai/developers', note: '무료 요금제는 월 15,000자. 무료로 만든 음성은 상업적 이용 불가·출처 표기 필요' },
  elevenlabs: { name: 'ElevenLabs', use: '썰 숏폼 목소리(감정 연기)', url: 'https://elevenlabs.io/app/settings/api-keys', note: '무료 요금제는 상업적 이용 불가·출처 표기 필요' },
  google: { name: 'Google Cloud TTS', use: '썰 숏폼 목소리', url: 'https://console.cloud.google.com/apis/credentials', note: '' },
  kakao: { name: '카카오 REST API 키', use: '체험단 지도: 강남맛집 주소를 정확한 위치로 바꾸기', url: 'https://developers.kakao.com/console/app', note: '선택. 없으면 무료 OpenStreetMap으로 동네 단위 위치만 찾습니다. 내 애플리케이션 → 앱 키의 REST API 키, 제품 설정에서 카카오맵 사용 켜기(무료 사용량 안에서 충분)' }
};
// config.tts에 예전부터 들어 있던 키 이름 → 보관함 id
export const LEGACY_FIELDS = { typecastApiKey: 'typecast', elevenApiKey: 'elevenlabs', googleApiKey: 'google' };

export function cleanKey(id, value) {
  if (!KEY_DEFS[id]) throw new Error('알 수 없는 키');
  const v = String(value ?? '').trim();
  if (v.length > 300) throw new Error('키가 너무 깁니다');
  if (/\s/.test(v)) throw new Error('키에 띄어쓰기·줄바꿈이 들어 있습니다. 복사한 키를 다시 붙여 넣으세요');
  return v;
}
export const hint = (v) => (v ? `끝 ${String(v).slice(-4)}` : '');
// 화면에 보내는 모양: 값은 절대 보내지 않는다
export const publicView = (store) => Object.fromEntries(Object.entries(KEY_DEFS).map(([id, d]) => [id, { ...d, saved: Boolean(store[id]), hint: hint(store[id]) }]));

export function keyStore(dataDir) {
  const file = path.join(dataDir, 'keys.json');
  const bak = path.join(dataDir, 'keys.bak.json');
  // 서버를 다시 켜도 키가 남아야 한다(2026-12-06 사용자 요구): 파일이 깨졌으면 백업에서 읽고, 쓸 때는 임시 파일 → 이름 바꾸기로 반쯤 쓴 파일이 안 남게
  const parse = (f) => { const o = JSON.parse(readFileSync(f, 'utf8')); if (!o || typeof o !== 'object') throw new Error('bad'); return o; };
  const read = () => { if (!existsSync(file)) { try { return parse(bak); } catch { return {}; } } try { return parse(file); } catch { try { return parse(bak); } catch { throw new Error('키 파일(data/keys.json)을 읽지 못했습니다. 파일을 확인해 주세요'); } } };
  const write = (o) => { if (existsSync(file)) { try { parse(file); copyFileSync(file, bak); } catch { /* 깨진 파일은 백업하지 않는다 */ } } writeFileSync(file + '.tmp', JSON.stringify(o, null, 2)); renameSync(file + '.tmp', file); };
  return {
    get: (id) => read()[id] || '',
    all: read,
    // 빈 값으로는 지우지 않는다(실수로 빈 칸 저장 → 키가 사라지는 일 막기). 지우기는 remove로만
    set(id, value) { const v = cleanKey(id, value); if (!v) return Boolean(read()[id]); const o = read(); o[id] = v; write(o); return true; },
    remove(id) { cleanKey(id, ''); const o = read(); if (!(id in o)) return false; delete o[id]; write(o); return true; },
    // config.tts 안의 예전 키를 보관함으로 옮기고 config에서는 지운다. 옮긴 게 있으면 true
    migrate(tts = {}) {
      const o = read(); let moved = false;
      for (const [field, id] of Object.entries(LEGACY_FIELDS)) if (tts[field]) { if (!o[id]) o[id] = String(tts[field]).trim(); delete tts[field]; moved = true; }
      if (moved) write(o);
      return moved;
    }
  };
}
