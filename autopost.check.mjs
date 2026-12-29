import assert from 'node:assert/strict';
import { emptyStore, normalizeSchedule, dueSchedules, markDone, runKey, checkRoom, recordPost, clampManual, candidates, pickPrompt, normalizePicks, rememberPicks, clampDaily, dateOf, FAIL_LIMIT } from './autopost.mjs';

const at = (ymd, hm) => new Date(`${ymd}T${hm}:00`); // 이 PC 시각
const WED = '2026-12-02'; // 수요일(getDay 3)

// 스케줄 검사·정리
const s = normalizeSchedule({ time: '09:00', days: [3, 1, 1, 9], sources: ['hot', 'x'], count: 7, categories: [' A ', 'A', ''], account: 'naver-1' }, 'ap-1');
assert.deepEqual(s, { id: 'ap-1', enabled: true, time: '09:00', days: [1, 3], account: 'naver-1', categories: ['A'], sources: ['hot'], count: 3 });
assert.throws(() => normalizeSchedule({ time: '9:00', days: [1], sources: ['hot'] }), /시각/);
assert.throws(() => normalizeSchedule({ time: '09:00', days: [], sources: ['hot'] }), /요일/);
assert.throws(() => normalizeSchedule({ time: '09:00', days: [1], sources: [] }), /출처/);
assert.equal(normalizeSchedule({ time: '09:00', days: [1], sources: ['hot'], count: 0 }).count, 1);

// 실행할 시각 판정: 시각이 막 지났을 때만, 요일이 맞을 때만, 같은 시각 두 번은 안 됨, 꺼진 건 안 됨
const store = emptyStore();
store.schedules = [s, normalizeSchedule({ time: '21:00', days: [3], sources: ['shortents'], enabled: false }, 'ap-2')];
assert.equal(dueSchedules(store, at(WED, '08:59')).length, 0, '시각 전');
assert.equal(dueSchedules(store, at(WED, '09:00')).length, 1, '정각');
assert.equal(dueSchedules(store, at(WED, '09:01')).length, 1, '1분 늦은 타이머');
assert.equal(dueSchedules(store, at(WED, '09:02')).length, 0, '놓친 시각은 따라잡지 않음');
assert.equal(dueSchedules(store, at('2026-12-03', '09:00')).length, 0, '목요일은 요일 아님');
assert.equal(dueSchedules(store, at(WED, '21:00')).length, 0, '꺼진 스케줄');
const [due] = dueSchedules(store, at(WED, '09:00'));
assert.equal(due.key, runKey(s, at(WED, '09:00')));
markDone(store, due.key, WED);
assert.equal(dueSchedules(store, at(WED, '09:01')).length, 0, '같은 시각 중복 실행 방지');
markDone(store, 'old|2026-11-30|09:00', '2026-11-30');
markDone(store, 'new|2026-12-02|10:00', WED);
assert.ok(!('old|2026-11-30|09:00' in store.done), '지난 날 기록 정리');

// 하루 상한·연속 실패
const st = emptyStore();
assert.deepEqual(checkRoom(st, { date: WED, account: 'a', max: 2 }), { ok: true, room: 2 });
recordPost(st, WED, 'a', 'ok');
assert.equal(checkRoom(st, { date: WED, account: 'a', max: 2 }).room, 1);
assert.equal(checkRoom(st, { date: WED, account: 'b', max: 2 }).room, 2, '계정마다 따로 센다');
recordPost(st, WED, 'a', 'half'); // 글은 썼으니 편 수에 센다
assert.equal(checkRoom(st, { date: WED, account: 'a', max: 2 }).ok, false);
assert.deepEqual([clampManual(0), clampManual('x'), clampManual(3), clampManual(99)], [1, 1, 3, 5], '수동 편 수는 1~5');
assert.equal(clampDaily(99), 5); assert.equal(clampDaily('x'), 2); assert.equal(clampDaily(0), 2);
assert.equal(st.fails, 1, 'half는 실패로 센다');
recordPost(st, WED, 'a', 'ok');
assert.equal(st.fails, 0, '성공하면 연속 실패 0');
for (let i = 1; i < FAIL_LIMIT; i++) assert.equal(recordPost(st, WED, 'b', 'failed').stopped, false);
assert.equal(recordPost(st, WED, 'b', 'failed').stopped, true, `${FAIL_LIMIT}번째 실패에서 멈춤`);
assert.equal(checkRoom(st, { date: WED, account: 'b', max: 5 }).ok, false);
assert.match(checkRoom(st, { date: WED, account: 'b', max: 5 }).why, /내일 0시/);
assert.equal(checkRoom(st, { date: '2026-12-03', account: 'b', max: 5 }).ok, true, '다음 날 풀림');
assert.equal(todayKeys(st), WED, '지난 날 편 수 기록은 버림');
function todayKeys(x) { return Object.keys(x.counts).join(','); }

// 주제 후보·고르기
const hot = { categories: [{ category: '연예', items: [{ query: '아이유 콘서트', rank: 1, change: 3 }, { query: '새 드라마', rank: 2, change: null }] }, { category: 'IT', items: [{ query: '아이폰 17 출시일', rank: 1, change: 0 }] }] };
const shortents = { current: ['g1', 'g2'], items: { g1: { title: '편의점 신상 도시락', category: '맛집', gdid: 'g1', linkUrl: 'https://x/1' }, g2: { title: '', gdid: 'g2' } } };
const cands = candidates({ hot, shortents }, ['hot', 'shortents']);
assert.deepEqual(cands.map((c) => c.ref), ['H1', 'H2', 'H3', 'S1']);
assert.match(cands.find((c) => c.topic === '새 드라마').label, /새로 등장/);
assert.equal(cands[3].shortentsId, 'g1');
assert.equal(candidates({ hot, shortents }, ['hot']).length, 3);
// 주제가 많아도 뒤쪽 주제가 잘리지 않는다(30개 주제 × 5개씩 → 주제마다 2개, 60개 상한)
const many = { categories: Array.from({ length: 30 }, (_, i) => ({ category: `주제${i}`, items: Array.from({ length: 5 }, (_, j) => ({ query: `키워드${i}-${j}`, rank: j + 1, change: 0 })) })) };
const manyC = candidates({ hot: many, shortents: null }, ['hot']);
assert.equal(manyC.length, 60);
assert.ok(manyC.some((c) => c.label.startsWith('[주제29]')), '마지막 주제도 들어간다');
// 같은 키워드(띄어쓰기만 다른 것 포함)는 하나로 합치고, 어느 주제에서 나왔는지·몇 곳에서 동시에 떴는지 남긴다
const dup = { categories: [
  { category: '맛집', items: [{ query: '스타벅스 헬로키티', change: 7 }, { query: '아웃백 런치', change: 0 }] },
  { category: '상품리뷰', items: [{ query: '스타벅스헬로키티', change: 2 }] },
  { category: '일상', items: [{ query: '스타벅스 헬로키티', change: null }, { query: '자라 세일', change: 0 }] }
] };
const dupC = candidates({ hot: dup, shortents: null }, ['hot']);
assert.deepEqual(dupC.map((c) => c.topic), ['스타벅스 헬로키티', '아웃백 런치', '자라 세일'], '같은 키워드 합침');
assert.match(dupC[0].label, /\[맛집·상품리뷰·일상\].*7계단 상승, 3개 주제에서 동시 등장/);
assert.equal(candidates({ hot, shortents }, ['shortents']).length, 1);
const prompt = pickPrompt({ cands, titles: ['아이유 팬미팅 후기'], avoid: ['지난 주제'], cats: [{ id: 'A', name: '정보' }], count: 1, hasRules: true });
assert.ok(prompt.includes('H1. [연예] 아이유 콘서트') && prompt.includes('A(정보)') && prompt.includes('아이유 팬미팅 후기') && prompt.includes('지난 주제'));

const raw = { picks: [
  { ref: 'H9', topic: '없는 후보' },
  { ref: 'H1', topic: '아이유 콘서트 예매', category: 'A' }, // 이미 쓴 글과 겹침
  { ref: 'H3', topic: '아이폰 17 출시일 총정리', category: 'Z' }, // 허용 분류 밖
  { ref: 'S1', topic: '편의점 신상 도시락 비교', category: 'A', why: '요즘 화제' },
  { ref: 'S1', topic: '편의점 신상 도시락 비교', category: 'A' }, // 같은 후보 두 번
  { ref: 'H2', topic: '새 드라마 정보', category: 'A' }
] };
const common = { cands, titles: ['아이유 콘서트 예매 후기'], avoid: [], used: {}, limit: 5 };
const picked = normalizePicks(raw, { ...common, allowed: ['A', 'B'], known: ['A', 'B'] });
assert.deepEqual(picked.map((p) => p.ref), ['S1', 'H2'], '없는 번호·겹침·허용 분류 밖·중복 후보 제거');
assert.equal(picked[0].shortentsId, 'g1');
assert.deepEqual(normalizePicks(raw, { ...common, titles: [], past: ['아이유 콘서트 예매 방법', '드라마 촬영지'], allowed: ['A'], known: ['A'] }).map((p) => p.ref), ['H3', 'S1', 'H2'], '지운 글도 막되 낱말 하나 겹침은 통과');
assert.equal(normalizePicks(raw, { ...common, allowed: ['A'], known: ['A'] }).find((p) => p.ref === 'H3')?.category, 'A', '분류가 하나뿐이면 그 분류로');
assert.equal(normalizePicks(raw, { ...common, allowed: [], known: ['A'] }).find((p) => p.ref === 'H3')?.category, '', '제한 없으면 모르는 분류는 비워 둠(글쓰기 AI가 판단)');
assert.equal(normalizePicks(raw, { ...common, allowed: ['A'], known: ['A'], limit: 1 }).length, 1, 'limit');
assert.equal(normalizePicks({ picks: 'x' }, { ...common }).length, 0);
assert.equal(normalizePicks(null, { ...common }).length, 0);
assert.equal(normalizePicks(raw, { ...common, allowed: ['A'], used: { 'shortents:g1': WED } }).some((p) => p.ref === 'S1'), false, '이미 쓴 후보는 다시 안 고름');

// 고른 것 기억
const mem = emptyStore();
rememberPicks(mem, picked, WED);
assert.equal(mem.used['shortents:g1'], WED);
assert.deepEqual(mem.picked, picked.map((p) => p.topic));
mem.used['hot:옛날'] = '2026-10-01';
rememberPicks(mem, [], WED);
assert.ok(!('hot:옛날' in mem.used), '30일 지난 기록 정리');
assert.equal(dateOf(at(WED, '12:00')), WED);

console.log('autopost.check ok');
