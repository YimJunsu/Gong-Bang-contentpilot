// node ppshorts.check.mjs — 빠박이 쇼츠 순수 로직 자체 검사
import assert from 'node:assert/strict';
import * as pp from './ppshorts.mjs';

const hero = { name: '빠박이', persona: '푸근한 아저씨', look: 'bald man' };
const heroVoice = { typecastVoiceId: 'tc_hero', typecastName: '영걸', typecastRate: '+10%' };

// 프롬프트: 첫 대사·말투 규칙·업로드 항목
const p = pp.scriptPrompt({ topic: '부장한테 걸림', hero });
assert.ok(p.includes(pp.DEFAULT_INTRO) && p.includes('커뮤니티') && p.includes('youtubeTitle') && p.includes('igCaption'));
assert.ok(p.includes('실존 인물'), '실존 인물 금지 규칙');

// 대본 정리: 첫 대사 앞에 소개 붙이기, 조연 목소리, 화면 속 장면, 이상한 값 고치기
const raw = {
  title: 't', topTitle: ['카리나 산타 직캠 보다가', '*부장한테 걸린 썰*'],
  cast: { 부장: { look: 'manager', voice: 'man_old' }, 빠박이: { look: 'x' } },
  scenes: [
    { who: '빠박이', tone: 'normal', text: '오늘 회사에서 *직캠* 보다 걸림.', emotion: 'grin', camera: 'mid', image: 'office' },
    { who: '빠박이', tone: 'excited', text: '이건 못 참지.', emotion: 'starry eyes', camera: 'close', image: 'glow' },
    { who: '부장', tone: 'angry', text: '야. *뭐 보냐*.', emotion: 'unaware', camera: 'wide', image: 'manager behind' },
    { who: '빠박이', tone: 'weird', text: '엑셀입니다!', emotion: 'panic sweat', camera: 'close', image: '' },
    { who: '손님', tone: 'normal', text: '저도 봐요.', emotion: '', camera: '', image: '' },
    { who: '빠박이', tone: 'whisper', text: '', emotion: '', camera: '', image: '' }
  ],
  insert: { scene: 1, prompt: 'fictional dancer', poses: ['a', 'b', 'c'] },
  youtubeTitle: 'yt #shorts', description: 'd', hashtags: ['#카리나', '직장 인썰', '카리나'], igCaption: 'ig', igHashtags: ['a'], cover: '커버'
};
const s = pp.normalizeScript(raw, { hero, heroVoice });
assert.equal(s.scenes.length, 5, '빈 대사 장면은 뺀다');
assert.ok(s.scenes[0].text.startsWith(pp.DEFAULT_INTRO + ' 오늘'), '첫 대사 소개');
assert.equal(s.scenes[3].tone, 'normal', '모르는 tone은 normal');
assert.equal(s.cast.빠박이.typecastVoiceId, 'tc_hero');
assert.equal(s.cast.부장.typecastVoiceId, pp.SIDE_VOICES.man_old.id);
assert.equal(s.cast.손님.voiceKind, 'man_mid', 'cast에 없는 조연도 목소리를 받는다');
assert.deepEqual(s.scenes[1].insert, { to: 1.8 });
assert.deepEqual(s.upload.hashtags, ['카리나', '직장인썰']);
assert.throws(() => pp.normalizeScript({ scenes: [{ text: 'a' }] }, { hero, heroVoice }), /장면이 너무 적습니다/);
// 이미 소개로 시작하면 두 번 붙이지 않는다
assert.equal(pp.normalizeScript({ ...raw, scenes: [{ ...raw.scenes[0], text: `${pp.DEFAULT_INTRO} 하이` }, ...raw.scenes.slice(1)] }, { hero, heroVoice }).scenes[0].text, `${pp.DEFAULT_INTRO} 하이`);

// 업로드 문구: 유튜브·인스타·안내·출처
const u = pp.uploadText(s, '음성: 타입캐스트(Typecast) https://typecast.ai');
assert.ok(u.includes('[영상 제목]\nyt #shorts') && u.includes('#카리나 #직장인썰 #shorts') && u.includes(pp.DISCLAIMER) && u.includes('🎙 음성: 타입캐스트') && u.includes('[표지 문구(커버)]\n커버'));

// 효과 고르기
assert.ok(pp.plan({ tone: 'angry', who: '부장', emotion: '', image: '' }, '빠박이').fx.has('anger'));
const bonk = pp.plan({ tone: 'angry', who: '아내', emotion: 'stars spinning', image: 'bonk' }, '빠박이');
assert.equal(bonk.sfx, 'bonk'); assert.equal(bonk.shake, 26);

// 자막: 20자 넘는 문장은 나누고 *강조*는 덩어리마다 닫는다
const ch = pp.chunks('오늘 회사에서 *카리나 산타 직캠* 보다가 부장한테 걸림.');
assert.ok(ch.length === 2 && ch.every((c) => (c.match(/\*/g) || []).length % 2 === 0), JSON.stringify(ch));
// 쉼에 경계 붙이기: 0.3~3.0 말함, 3.0~3.5 쉼, 3.5~6.0 말함 → 둘째 문장은 3.5 무렵 시작
const c = pp.cues('첫 문장은 이렇게 길다. 둘째 문장도 길게 간다.', 6.2, [[0.3, 3.0], [3.5, 6.0]]);
assert.equal(c.length, 2); assert.ok(Math.abs(c[1].start - 3.47) < 0.05, JSON.stringify(c)); assert.ok(c[0].start < 0.3);
assert.deepEqual(pp.speechFromSilence([[0, 0.28], [5.0, 5.4]], 7.9), [[0.28, 5.0], [5.4, 7.9]]);
// ASS: 위 제목은 첫 장면에서만 2초, 조연은 이름표
const a0 = pp.ass({ sc: s.scenes[0], first: true, topTitle: s.topTitle, seconds: 5, segs: [[0, 5]], heroName: '빠박이' });
assert.ok(/Dialogue: 1,0:00:00\.00,0:00:02\.00,Top/.test(a0) && a0.includes('Gmarket Sans TTF Bold') && a0.includes('Cafe24 Ssurround Bold'));
const a2 = pp.ass({ sc: s.scenes[2], first: false, topTitle: s.topTitle, seconds: 3, segs: [[0, 3]], heroName: '빠박이' });
assert.ok(!a2.includes(',Top,,') && a2.includes(',Name,,') && a2.includes(' 부장 '));
console.log('ppshorts.check ok');
