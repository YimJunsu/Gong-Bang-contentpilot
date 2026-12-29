// 글 자동화: 스케줄 판정·하루 상한·연속 실패·주제 후보 고르기의 순수 로직. 파일·네트워크를 만지지 않는다(검사: autopost.check.mjs)
import { similarPost } from './shortents.mjs';

export const SOURCES = { hot: '핫 키워드', shortents: '숏텐츠' };
export const FAIL_LIMIT = 3; // 연속 실패가 이만큼이면 그날 스케줄을 멈춘다
export const MAX_COUNT = 3; // 스케줄 한 번에 쓰는 편 수 상한
export const MANUAL_MAX = 5; // '지금 쓰기' 버튼에서 한 번에 고를 수 있는 편 수
export const DAILY_DEFAULT = 2;
export const DAILY_MAX = 5;
const WINDOW_MIN = 2; // 정해진 시각에서 이 분 안에 시계가 돌면 실행한다. 그 뒤에 켜졌다면 따라잡지 않고 건너뛴다(타이머가 조금 늦어도 놓치지 않게 1분보다 약간 넉넉히)

export const emptyStore = () => ({ schedules: [], dailyMax: DAILY_DEFAULT, counts: {}, fails: 0, stoppedOn: '', done: {}, used: {}, picked: [], skips: [] });

export const dateOf = (d = new Date()) => d.toLocaleDateString('sv-SE'); // 이 PC 날짜(YYYY-MM-DD)
export const clampManual = (n) => Math.min(MANUAL_MAX, Math.max(1, Math.round(Number(n)) || 1));
export const clampDaily = (n) => Math.min(DAILY_MAX, Math.max(1, Math.round(Number(n)) || DAILY_DEFAULT));

// 화면에서 온 스케줄 값을 검사해 깨끗하게 만든다. 잘못되면 사람이 읽을 수 있는 메시지로 멈춘다
export function normalizeSchedule(raw, id) {
  const time = String(raw?.time || '').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('시각은 09:00처럼 24시간 형식으로 넣어 주세요');
  const days = [...new Set((Array.isArray(raw.days) ? raw.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (!days.length) throw new Error('요일을 하나 이상 골라 주세요');
  const sources = (Array.isArray(raw.sources) ? raw.sources : []).filter((s) => SOURCES[s]);
  if (!sources.length) throw new Error('주제 출처(핫 키워드·숏텐츠)를 하나 이상 골라 주세요');
  const categories = [...new Set((Array.isArray(raw.categories) ? raw.categories : []).map((c) => String(c).trim()).filter(Boolean))].slice(0, 20);
  const count = Math.min(MAX_COUNT, Math.max(1, Math.round(Number(raw.count)) || 1));
  return { id: id || raw.id || `ap-${Math.random().toString(36).slice(2, 8)}`, enabled: raw.enabled !== false, time, days, account: String(raw.account || ''), categories, sources, count };
}

const minutesOf = (d) => d.getHours() * 60 + d.getMinutes();
export const runKey = (s, now) => `${s.id}|${dateOf(now)}|${s.time}`;

// 지금 실행할 스케줄: 켜져 있고, 오늘 요일이고, 시각이 막 지났고(WINDOW_MIN), 오늘 그 시각에 아직 안 돌린 것
export function dueSchedules(store, now = new Date()) {
  const out = [];
  for (const s of store.schedules || []) {
    if (!s.enabled || !s.days.includes(now.getDay())) continue;
    const [h, m] = s.time.split(':').map(Number);
    const late = minutesOf(now) - (h * 60 + m);
    const key = runKey(s, now);
    if (late >= 0 && late < WINDOW_MIN && !store.done[key]) out.push({ schedule: s, key });
  }
  return out;
}
export function markDone(store, key, date) {
  store.done[key] = date;
  for (const k of Object.keys(store.done)) if (store.done[k] !== date) delete store.done[k]; // 오늘 것만 남긴다
}

export const isStopped = (store, date) => store.stoppedOn === date;
export const todayCount = (store, date, account) => store.counts?.[date]?.[account || ''] || 0;

// 스케줄 실행 전 확인: 멈춤·하루 상한. room = 오늘 더 쓸 수 있는 편 수
export function checkRoom(store, { date, account, max }) {
  if (isStopped(store, date)) return { ok: false, room: 0, why: `연속 ${FAIL_LIMIT}번 실패해서 오늘은 멈췄습니다. 내일 0시에 풀립니다` };
  const room = clampDaily(max) - todayCount(store, date, account);
  return room > 0 ? { ok: true, room } : { ok: false, room: 0, why: `오늘 하루 상한(${clampDaily(max)}편)에 도달했습니다` };
}

// 글 한 편의 결과를 기록한다. 'ok' 임시저장까지 성공 / 'half' 글은 썼지만 임시저장 실패 / 'failed' 글을 못 씀.
// 글이 만들어졌으면(ok·half) 오늘 편 수에 센다. ok면 연속 실패를 0으로, 아니면 하나 늘리고 한도에 닿으면 오늘 멈춘다
export function recordPost(store, date, account, outcome) {
  const key = account || '';
  const today = store.counts?.[date] || {};
  store.counts = { [date]: today }; // 지난 날 기록은 버린다
  if (outcome === 'ok' || outcome === 'half') today[key] = (today[key] || 0) + 1;
  if (outcome === 'ok') { store.fails = 0; return { stopped: false }; }
  store.fails = (store.fails || 0) + 1;
  if (store.fails >= FAIL_LIMIT) { store.stoppedOn = date; return { stopped: true }; }
  return { stopped: false };
}

// ---- 주제 후보 ----
const HOT_PER_CAT = 8, HOT_MAX = 60, SHORT_MAX = 40;
const squash = (q) => String(q).replace(/\s+/g, '').toLowerCase(); // '독감 증상'과 '독감증상'을 같은 키워드로
// 핫 키워드(hotkeywords.json)·숏텐츠(shortents.json)를 번호 붙은 후보로. AI는 번호(ref)만 돌려주고, 연결할 정보는 서버가 이 표에서 찾는다
export function candidates({ hot, shortents }, sources) {
  const out = [];
  if (sources.includes('hot')) {
    // 순위 한 줄씩 주제를 돌아가며 뽑고(앞쪽 주제만 차지하지 않게), 같은 키워드가 여러 주제에 있으면 하나로 합친다
    // (예: '스타벅스 헬로키티'가 5개 주제에 있으면 후보 1개 + "5개 주제에서 동시 등장"). 합친 만큼 다른 키워드가 후보에 더 들어온다
    const merged = new Map();
    for (let r = 0; r < HOT_PER_CAT; r++) for (const c of hot?.categories || []) {
      const k = c.items?.[r];
      if (!k?.query) continue;
      const same = merged.get(squash(k.query));
      if (same) { if (!same.cats.includes(c.category)) same.cats.push(c.category); continue; }
      if (merged.size < HOT_MAX) merged.set(squash(k.query), { query: k.query, change: k.change, cats: [c.category] });
    }
    let n = 0;
    for (const m of merged.values()) {
      n += 1;
      const change = m.change == null ? '새로 등장' : m.change > 0 ? `${m.change}계단 상승` : '';
      const note = [change, m.cats.length > 1 ? `${m.cats.length}개 주제에서 동시 등장` : ''].filter(Boolean).join(', ');
      out.push({ ref: `H${n}`, source: 'hot', key: `hot:${m.query}`, topic: m.query, label: `[${m.cats.join('·')}] ${m.query}${note ? ` (${note})` : ''}`, hotKeyword: m.query });
    }
  }
  if (sources.includes('shortents')) {
    let n = 0;
    for (const id of shortents?.current || []) {
      const x = shortents.items?.[id];
      if (!x?.title || n >= SHORT_MAX) continue;
      n += 1;
      out.push({ ref: `S${n}`, source: 'shortents', key: `shortents:${x.gdid || id}`, topic: x.title, label: `[${x.category}] ${x.title}`, shortentsId: x.gdid || id, sourceUrl: x.linkUrl || '', shortentsCategory: x.category });
    }
  }
  return out;
}

export function pickPrompt({ cands, titles, avoid, cats, count, hasRules }) {
  const extra = count + 3; // 걸러질 것을 감안해 더 받는다
  return [
    '아래 후보는 지금 네이버에서 뜨는 핫 키워드와 숏텐츠다. 이 블로그에 지금 올리면 좋은 글 주제를 순서대로 골라라.',
    hasRules ? '이 폴더의 AGENTS.md가 있으면 블로그 성격과 분류 기준을 참고하라.' : '',
    hasRules ? '규칙에 "주제 기준"이 있으면 아래 기준보다 먼저 따른다. 기준에 맞는 후보가 모자라면 picks를 적게 내도 된다.' : '',
    '고르는 기준: 검색하는 사람이 많고 정보를 줄 수 있는 주제, 공식 자료(공식몰·뉴스룸·공식 영상·보도)를 찾을 수 있는 주제.',
    '빼는 기준: 사생활·루머·열애·사건사고·정치·논란 인물 주제, 공식 자료가 없을 것 같은 주제, 아래 "이미 쓴 글"·"최근에 고른 주제"와 겹치는 주제.',
    '파일은 만들거나 수정하지 말고, 결과를 JSON 하나로만 출력하라:',
    `{"picks":[{"ref":"H3","topic":"글 주제 한 줄","category":"${cats.length ? cats.map((c) => c.id).join('|') : ''}","why":"고른 이유 한 줄"}]}`,
    cats.length ? `category는 다음 분류 중 하나만: ${cats.map((c) => `${c.id}(${c.name})`).join(', ')}` : 'category는 빈 문자열로 둔다.',
    `picks는 좋은 순서로 ${extra}개. ref는 아래 후보의 번호 그대로. 후보에 없는 주제나 숫자를 지어내지 마라.`,
    '', '=== 이미 쓴 글 (최근 300편) ===', ...titles.slice(0, 300).map((t) => `- ${t}`),
    '', '=== 최근에 고른 주제 ===', ...(avoid.length ? avoid.slice(0, 40).map((t) => `- ${t}`) : ['(없음)']),
    '', '=== 후보 ===', ...cands.map((c) => `${c.ref}. ${c.label}`)
  ].join('\n');
}

// AI가 준 JSON을 믿지 않고 걸러낸다. 후보 번호가 맞고, 허용 분류 안이고, 이미 쓴 글·최근 주제·이미 쓴 후보와 겹치지 않는 것만 limit개
// past: 폴더를 지운 예전 글 제목. 계속 쌓이므로 낱말 하나만 겹친 것은 막지 않는다('후쿠오카' 글 하나 때문에 후쿠오카 주제가 전부 막히지 않게)
// allowed: 스케줄이 정한 분류(비면 제한 없음) / known: 이 블로그에 있는 분류 id
export function normalizePicks(raw, { cands, allowed = [], known = [], titles = [], past = [], avoid = [], used = {}, limit = 1 }) {
  const byRef = new Map(cands.map((c) => [c.ref, c]));
  const asPosts = (list) => list.map((title) => ({ title, path: '' }));
  const picks = [];
  for (const p of Array.isArray(raw?.picks) ? raw.picks : []) {
    const cand = byRef.get(String(p?.ref || '').trim());
    if (!cand || used[cand.key] || picks.some((x) => x.ref === cand.ref)) continue;
    const topic = String(p.topic || cand.topic).replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!topic) continue;
    let category = String(p.category ?? '').trim();
    if (allowed.length) { if (allowed.length === 1) category = allowed[0]; else if (!allowed.includes(category)) continue; }
    else if (!known.includes(category)) category = '';
    if (similarPost(topic, asPosts(titles)) || similarPost(topic, asPosts(avoid)) || similarPost(topic, asPosts(picks.map((x) => x.topic)))) continue;
    if (past.some((title) => similarPost(topic, asPosts([title]))?.shared >= 2)) continue;
    picks.push({ ...cand, topic, category, why: String(p.why || '').slice(0, 200) });
    if (picks.length >= limit) break;
  }
  return picks;
}

// 고른 후보를 다음에 또 고르지 않게 기록하고(30일), 최근 주제 목록을 갱신한다
export function rememberPicks(store, picks, date) {
  store.used ||= {};
  for (const p of picks) store.used[p.key] = date;
  const cut = dateOf(new Date(Date.parse(date) - 30 * 86400_000));
  for (const [k, d] of Object.entries(store.used)) if (d < cut) delete store.used[k];
  store.picked = [...picks.map((p) => p.topic), ...(store.picked || [])].slice(0, 40);
}
