// 롱폼(10분 안팎 가로 영상) 순수 로직: 길이표·말투 사양·말투(자연스러움) 검수·프롬프트·장면 나누기·자막(ASS)·그림 프롬프트.
// 파일·네트워크를 만지지 않는다(검사: longform.check.mjs). 설계: docs/superpowers/specs/2026-12-03-롱폼-design.md

// ---- 길이·주제·말투 ----
// chars = 공백 제외 글자 수. 분당 약 295자 기준: 목소리 InJoon, 속도 +12%에서 잰 값(2026-12-03 시험에서 +0%는 분당 269자였다). 실제 길이는 meta.json seconds로 확인한다
export const LENGTHS = {
  short: { name: '짧게', minutes: 6, chars: 1800, chapters: 5, scenes: [20, 30] },
  normal: { name: '보통', minutes: 10, chars: 3000, chapters: 7, scenes: [35, 50] },
  long: { name: '길게', minutes: 15, chars: 4500, chapters: 9, scenes: [55, 75] },
  mini: { name: '시험(화면에 안 나옴)', minutes: 1, chars: 450, chapters: 2, scenes: [2, 4] } // 끝까지 돌아가는지 확인용(3장면 안팎 1분 영상)
};
export const lengthKey = (k) => (LENGTHS[k] ? k : 'normal');
export const TOPICS = { job: '직장인 썰', side: '부업·재테크 실패담', scam: '사기·손절 썰', boss: '회사 빌런', shop: '자영업', love: '연애·결혼', family: '가족' };
export const MANUAL_MAX_EPISODES = 3;

// 말투. rule = 대본 프롬프트에 넣는 말투 지시, profile = 검수 기준(어미 비율)
export const VOICES = {
  calm: {
    name: '담담한 3인칭 평어체', desc: '다큐 나레이션처럼 담담하게, ~였다·~했다',
    rule: '담담한 3인칭 관찰자 평어체다. 문장은 ~였다/~했다/~됐다/~않았다로 끝낸다(~습니다·~요 금지). 소설 낭독이 아니라 다큐 나레이션처럼 사실·숫자·행동을 짧게 쌓는다. 화자가 끼어들어 평가하거나 교훈을 말하지 않는다(교훈은 마지막 챕터 끝 한 줄만).',
    profile: { plain: [0.6, 1], formal: [0, 0.15], polite: [0, 0.15] }
  },
  radio: {
    name: '라디오 사연', desc: '차분한 존댓말 낭독, ~였습니다·~더라고요',
    rule: '라디오 사연을 읽어 주듯 차분한 존댓말이다. ~였습니다/~했습니다를 중심으로 ~더라고요/~했어요를 섞는다. 반말(~다로 끝나는 평어)은 쓰지 않는다. 장면 묘사를 조금 넣고 마지막은 여운을 남긴다.',
    profile: { formalPolite: [0.7, 1], plain: [0, 0.2] }
  },
  friend: {
    name: '친구한테 썰 풀듯', desc: '반말 구어, 야 들어봐 / ~했거든 / ~잖아',
    rule: '술자리에서 친구한테 썰을 푸는 반말 구어다(~했거든/~했어/~잖아/~더라). "야 들어봐", "근데 여기서 반전" 같은 추임새를 아주 가끔 쓴다. ~습니다·~요는 쓰지 않는다. 욕설은 쓰지 않는다.',
    profile: { casual: [0.45, 1], formal: [0, 0.1], polite: [0, 0.15] }
  }
};
export const voiceKey = (k) => (VOICES[k] ? k : 'calm');

// ---- 문장·글자 ----
export const charCount = (t) => String(t || '').replace(/\s+/g, '').length;
// 한국어 문장 나누기: . ? ! … 뒤(따옴표·괄호 닫기 포함)에서 끊는다. "1.5배"처럼 숫자 사이 점은 끊지 않는다
export function splitSentences(text) {
  return String(text || '').replace(/\r/g, '').split(/\n+/).flatMap((p) => p.split(/(?<=[.!?…]["'”’)]*)\s+/)).map((s) => s.trim()).filter(Boolean);
}

// ---- 말투 검수 ----
const FORMAL = /(습니다|ㅂ니다|입니다|습니까|ㅂ니까)["'”’.!?…\s]*$/;
const POLITE = /(어요|아요|에요|예요|해요|죠|네요|거든요|잖아요|더라고요|는데요|래요|지요|세요)["'”’.!?…\s]*$/;
const CASUAL = /(어|아|야|지|거든|잖아|더라|네|걸|래|데|냐|니|함|임|음)["'”’.!?…\s]*$/;
const PLAIN = /다["'”’.!?…\s]*$/;
export function endingOf(sentence) {
  const s = String(sentence).trim();
  if (FORMAL.test(s)) return 'formal';
  if (POLITE.test(s)) return 'polite';
  if (PLAIN.test(s)) return 'plain';
  if (CASUAL.test(s)) return 'casual';
  return 'other';
}
const UNIT = '(?:만|천|억|원|%|퍼센트|개|박스|시간|분|초|명|일|달|개월|주|년|번|배|kg|km|시|살|평|곳|장|대|건|회)';
export const numberCount = (t) => (String(t).match(new RegExp(`\\d[\\d,.]*\\s?${UNIT}`, 'g')) || []).length;

// AI가 쓴 티가 나는 표현(번역투·접속부사 남발·감정 직접 서술·상투적 과장). per1000 = 글자 1천 자당 허용 횟수(0이면 하나라도 안 됨)
const AI_PATTERNS = [
  { id: 'connective', label: '접속부사로 문장 시작(또한·게다가·한편·따라서…) — 시간 표지(그날, 사흘 뒤)로 잇기', re: /(?:^|[.!?…]["'”’]?\s+)(또한|게다가|더불어|뿐만 아니라|한편|따라서|그러므로|이처럼|이러한|이에 따라|결론적으로|요컨대|무엇보다|특히)[,\s]/g, per1000: 0.6 },
  { id: 'translationese', label: '번역투(~에 대해·~라는 사실·~를 통해·~에 의해·~에도 불구하고·~할 필요가 있다)', re: /에 대해서?|라는 사실|라고 할 수 있|것으로 보였|것으로 보인|에 의해|[를을] 통해|에도 불구하고|로 하여금|하는 것이 중요|할 필요가 있|에 있어서|로서의/g, per1000: 0.6 },
  { id: 'contrast', label: '대조 구문(단순한 ~가 아니라 ~, ~라기보다)', re: /단순(?:한|히)[^.!?]{0,25}(?:가|이) 아니|라기보다/g, per1000: 0 },
  { id: 'emotion', label: '감정을 직접 설명(절망감에 휩싸였다 등) — 행동·숫자·장면으로 보여 주기', re: /(?:절망감|충격|좌절감|분노|불안감|허탈감|막막함|두려움|후회|배신감)(?:에|을|이|가)?\s?(?:휩싸|밀려|느꼈|느끼|몰려|사로잡)/g, per1000: 0.8 },
  { id: 'cliche', label: '상투적 과장(깊은 한숨·무거운 침묵·마치 ~처럼)', re: /깊은 한숨|무거운 침묵|한 줄기 빛|마치 [^.!?]{1,14}(?:처럼|듯)|머릿속이 하얘/g, per1000: 0.8 },
  { id: 'tts', label: '소리 내어 읽기 어려운 표기(괄호·주소·영문 약어)', re: /[()（）]|https?:|[A-Za-z]{2,}/g, per1000: 0 }
];

// 문장 길이가 읽기 편한지(너무 고르면 기계 같고, 너무 길면 숨이 찬다)
export function rhythm(sentences) {
  const lens = sentences.map((s) => s.length);
  const n = lens.length || 1;
  const mean = lens.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  return { mean, cv: mean ? sd / mean : 0, longShare: lens.filter((l) => l > 85).length / n, shortShare: lens.filter((l) => l <= 18).length / n };
}

// 대본 한 덩어리(챕터 또는 전체)를 검수한다. 통과하지 못한 항목은 problems(다시 쓸 때 피드백으로 넣는 문장)에 담는다
// subject = 주인공 이름(문장 첫머리 반복 검사), needOutro = 마지막 챕터(구독·댓글 유도 한 문장이 있어야 한다)
export function toneReport(text, voice = 'calm', { minNumbersPer1000 = 8, strictRhythm = true, subject = '', needOutro = false } = {}) {
  const sentences = splitSentences(text);
  const chars = charCount(text);
  const counts = { plain: 0, formal: 0, polite: 0, casual: 0, other: 0 };
  for (const s of sentences) counts[endingOf(s)] += 1;
  const n = sentences.length || 1;
  const ratio = Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v / n]));
  ratio.formalPolite = ratio.formal + ratio.polite;
  const profile = VOICES[voiceKey(voice)].profile;
  const problems = [];
  const labels = { plain: '~다 평어체 문장', formal: '~습니다 문장', polite: '~요 문장', casual: '반말 구어 문장', formalPolite: '존댓말(~습니다·~요) 문장' };
  for (const [k, [lo, hi]] of Object.entries(profile)) {
    const v = ratio[k];
    if (v < lo) problems.push(`${labels[k]}이 ${Math.round(v * 100)}%라 말투가 흔들린다. ${Math.round(lo * 100)}% 이상으로 맞춘다.`);
    if (v > hi) problems.push(`${labels[k]}이 ${Math.round(v * 100)}%로 너무 많다. ${Math.round(hi * 100)}% 이하로 줄인다.`);
  }
  const issues = [];
  for (const p of AI_PATTERNS) {
    const found = [...String(text).matchAll(p.re)].map((m) => m[0].trim());
    if (found.length > Math.floor(p.per1000 * Math.max(1, chars / 1000))) {
      issues.push({ id: p.id, count: found.length, examples: [...new Set(found)].slice(0, 3) });
      problems.push(`${p.label}: ${found.length}곳(예: ${[...new Set(found)].slice(0, 3).join(' / ')}). 모두 자연스러운 말로 고친다.`);
    }
  }
  // 같은 말로 연달아 시작하는 문장(반복 시작)
  let run = 1, repeat = 0;
  for (let i = 1; i < sentences.length; i += 1) {
    run = sentences[i].split(' ')[0] === sentences[i - 1].split(' ')[0] ? run + 1 : 1;
    if (run === 3) repeat += 1;
  }
  if (repeat) problems.push('같은 말로 세 문장 이상 연달아 시작한다. 문장 첫머리를 다양하게 바꾼다.');
  // 한국어는 주어를 자주 생략한다: 이름으로 문장을 연달아 시작하면 보고서·번역투처럼 들린다
  if (subject && sentences.length >= 6) {
    const esc = subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const start = new RegExp(`^["'“‘]?${esc}(?:는|은|가|이|의|도|를|을|에게|한테|와|과)`);
    const share = sentences.filter((s) => start.test(s)).length / n;
    if (share > 0.3) problems.push(`문장의 ${Math.round(share * 100)}%가 "${subject}는" 식으로 시작한다. 이름을 반복하지 말고 주어를 생략하거나 행동·상황·시간으로 문장을 시작한다(30% 이하).`);
  }
  // 같은 끝말(~했다)로 4문장 이상 연달아 끝나면 단조롭다 / 아주 짧은 문장이 4개 이상 연달아면 끊겨 들린다
  const tail = (s) => s.replace(/["'”’.!?…\s]+$/, '').slice(-2);
  let same = 1, short = 1, maxSame = 1, maxShort = 1;
  for (let i = 1; i < sentences.length; i += 1) {
    same = tail(sentences[i]) === tail(sentences[i - 1]) ? same + 1 : 1; maxSame = Math.max(maxSame, same);
    short = sentences[i].length <= 18 && sentences[i - 1].length <= 18 ? short + 1 : 1; maxShort = Math.max(maxShort, short);
  }
  if (maxSame >= 5) problems.push(`같은 끝말("~${tail(sentences.find((s, i) => i && tail(s) === tail(sentences[i - 1])) || '')}")로 ${maxSame}문장 연달아 끝난다. 끝말을 바꾼다(~였다/~않았다/명사로 끊기/대사 등).`);
  if (maxShort >= 4) problems.push(`18자 이하 짧은 문장이 ${maxShort}개 연달아 이어져 뚝뚝 끊긴다. 일부를 이어 붙여 호흡을 만든다.`);
  if (needOutro && !/구독|댓글|좋아요|알림/.test(sentences.slice(-2).join(' '))) problems.push('마지막에 시청자에게 건네는 아웃트로 한 문장(구독·댓글·좋아요 중 하나를 언급)이 없다. 교훈 한 줄 뒤에 담백하게 한 문장 덧붙인다.');
  const r = rhythm(sentences);
  if (strictRhythm && sentences.length >= 6) {
    if (r.mean < 22 || r.mean > 62) problems.push(`문장 평균 길이가 ${Math.round(r.mean)}자다. 35~55자 안팎으로 맞춘다.`);
    if (r.cv < 0.3) {
      // 추상적인 "섞어라"는 AI가 못 지킨다 → 지금 개수와 목표 개수를 숫자로 준다
      const shortNow = sentences.filter((s) => s.length <= 18).length, longNow = sentences.filter((s) => s.length >= 50).length;
      const goal = Math.max(2, Math.ceil(sentences.length * 0.15));
      problems.push(`문장 길이가 너무 고르다(기계처럼 들린다). 지금 18자 이하 문장 ${shortNow}개, 50자 이상 문장 ${longNow}개다. 18자 이하의 아주 짧은 문장(예: "금액은 그대로였다.")을 ${goal}개 이상, 50자 이상의 긴 문장을 ${goal}개 이상 되게 문장을 끊거나 이어 붙인다.`);
    }
    if (r.longShare > 0.08) problems.push('85자가 넘는 긴 문장이 많다. 한 번에 읽히게 둘로 나눈다.');
  }
  const numbers = numberCount(text);
  const density = chars ? numbers / (chars / 1000) : 0; // 실제 글자 수 기준(허용 횟수 계산과 달리 1천 자 미만도 그대로)
  if (minNumbersPer1000 && numbers < Math.ceil((chars / 1000) * minNumbersPer1000)) {
    problems.push(`금액·기간·개수 같은 구체적인 숫자가 부족하다(${numbers}개). 사실처럼 느껴지게 숫자를 넣는다.`);
  }
  return { chars, sentences: sentences.length, avgLen: Math.round(r.mean), cv: Number(r.cv.toFixed(2)), ratio, numberDensity: Number(density.toFixed(1)), issues, problems, ok: problems.length === 0 };
}

// ---- 프롬프트 ----
const FORBIDDEN = '실존 인물·실제 회사·특정 강의/상품/브랜드의 실명, 혐오 표현, 과도한 선정성, 투자·의료 조언처럼 단정하는 말, 범죄·자해 미화';
export const NATURAL_RULES = [
  '- 소리 내어 읽었을 때 한 번에 읽히는 길이로 쓴다: 문장 평균 35~55자, 가끔 20자 이하 짧은 문장(박자), 최대 85자. 길고 짧은 문장을 섞는다.',
  '- 감정을 설명하지 말고 행동·숫자·장면으로 보여 준다("절망했다" 대신 "통장 잔고를 세 번 다시 확인했다").',
  '- 접속부사(또한·게다가·한편·따라서·이처럼)로 문장을 잇지 않는다. 시간 표지(그날 밤, 사흘 뒤, 3주째)와 행동의 순서로 잇는다.',
  '- 번역투·문어체 금지: ~에 대해, ~라는 사실, ~를 통해, ~에 의해, ~에도 불구하고, ~할 필요가 있다, ~할 수 있었다 남발.',
  '- 대조 구문("단순한 ~가 아니라 ~였다"), 형용사 세 개 나열, 상투적 비유("마치 ~처럼"), "깊은 한숨"·"무거운 침묵" 같은 표현을 쓰지 않는다.',
  '- 금액·기간·개수는 구체적인 숫자로 쓴다(예: 265만 원, 3주, 32박스). 숫자는 이야기 전체에서 서로 어긋나지 않게 한다.',
  '- 숫자·단위는 한글로 읽히는 표기만 쓴다(265만 원, 12개, 3주). 괄호, 영문 약어, 주소, 이모지, 특수기호는 쓰지 않는다(음성으로 읽는다).',
  '- 사실만 나열하는 보고서체가 되지 않게 챕터마다 장면 디테일(시간·소리·물건·몸짓)을 2~3개 넣는다.',
  '- 한국어는 주어를 자주 생략한다. 주인공 이름으로 문장을 연달아 시작하지 않고(전체의 30% 이하), 행동·상황·시간으로 시작한다. 같은 끝말(~했다)로 4문장 이상 연달아 끝내지 않는다.',
  '- 인물의 대사는 챕터당 1~2개, 짧게 큰따옴표로 넣는다(인물이 실제로 한 말). 설명·평가·감탄은 화자가 하지 않는다.',
  `- 금지: ${FORBIDDEN}.`
].join('\n');

const memoLine = (memo) => (String(memo || '').trim() ? `말투 메모(사용자 요청, 가장 우선): ${String(memo).trim().slice(0, 300)}` : '');
const heroLine = (hero) => `고정 주인공: ${hero.name} — ${hero.persona || '평범한 직장인'}. 이야기의 주인공은 항상 ${hero.name}이다. 조연(사수·동료·가족 등)은 이야기마다 새로 만든다(최대 3명).`;
const jsonOnly = '결과는 JSON 하나만 마지막에 출력한다. 파일을 만들거나 수정하지 않는다. 질문하지 않는다.';

export function topicPrompt({ chip = '', custom = '', avoid = [], hints = [] }) {
  return [
    '유튜브 롱폼(약 10분) "썰" 영상의 주제를 정한다.',
    custom ? `사용자가 정한 주제: ${custom} (이 주제를 다듬어 한 줄로)` : `분야: ${TOPICS[chip] || '직장인·부업·돈 이야기'}. 조회수가 잘 나올 만한 자극적이되 선정적이지 않은 주제 후보 5개를 만든 뒤 가장 좋은 하나를 고른다.`,
    !custom && hints.length ? `요즘 화제(참고만, 지어내지 않는다): ${hints.slice(0, 30).join(' / ')}` : '',
    avoid.length ? `이미 만든 주제(겹치지 않게): ${avoid.slice(0, 20).join(' / ')}` : '',
    `금지: ${FORBIDDEN}.`,
    '형식: {"topic":"주제 한 줄(구체적인 숫자·상황 포함)","why":"왜 먹힐지 한 줄"}',
    jsonOnly
  ].filter(Boolean).join('\n');
}

export function outlinePrompt({ topic, length, voice, hero, memo }) {
  const L = LENGTHS[lengthKey(length)];
  return [
    `유튜브 롱폼 썰 영상의 뼈대를 짠다. 주제: ${topic}`,
    heroLine(hero),
    `길이: 약 ${L.minutes}분 = 본문 약 ${L.chars}자, 챕터 ${L.chapters}개.`,
    `말투: ${VOICES[voiceKey(voice)].name}.`,
    memoLine(memo),
    '구조: 훅(결과부터 던진다) → 평범한 일상·배경 → 계기와 유혹 → 점점 깊어지는 전개(구체적인 숫자·디테일) → 위기·반전 → 결말 → 교훈 한 줄 → 아웃트로 한 문장(구독·댓글 유도). 챕터에 나눠 담는다.',
    '챕터 제목은 설명란 타임스탬프로도 쓰므로 구체적인 숫자·상황이 든 한 줄로 쓴다(예: "월급 265만 원, 새벽에 뜬 월 1,200만 원 광고").',
    '조연은 최대 3명, 직함형 가명(예: 최 과장). 외형은 영어 한 줄(나이·머리·옷)로 적는다.',
    `형식: {"title":"영상 제목 후보","logline":"한 줄 요약","cast":[{"name":"","role":"","look":"영어 외형"}],"chapters":[{"title":"","beats":"이 챕터에서 일어나는 일(2~3문장)","chars":${Math.round(L.chars / L.chapters)}}]}`,
    `chapters는 정확히 ${L.chapters}개.`,
    jsonOnly
  ].filter(Boolean).join('\n');
}

export function chapterPrompt({ outline, index, voice, hero, memo, summaries = [], facts = [] }) {
  const ch = outline.chapters[index];
  const last = index === outline.chapters.length - 1;
  const v = VOICES[voiceKey(voice)];
  return [
    `유튜브 롱폼 썰 영상의 대본 ${index + 1}/${outline.chapters.length}번째 챕터를 쓴다. 영상 전체 주제: ${outline.topic}`,
    heroLine(hero),
    outline.cast?.length ? `조연: ${outline.cast.map((c) => `${c.name}(${c.role})`).join(', ')}` : '',
    `말투: ${v.name} — ${v.rule}`,
    memoLine(memo),
    '말투를 자연스럽게 쓰는 규칙(가장 중요):', NATURAL_RULES,
    summaries.length ? `앞 챕터 요약(이어서 쓴다, 반복하지 않는다):\n${summaries.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : '이 챕터가 첫 챕터다.',
    facts.length ? `이미 정해진 사실(숫자·이름은 이와 어긋나지 않게): ${facts.join(' / ')}` : '',
    `이번 챕터 제목: ${ch.title}`, `이번 챕터에서 일어나는 일: ${ch.beats}`,
    index === 0 ? '첫 문장부터 결과나 반전을 던지는 훅이어야 한다(인사말·소개로 시작하지 않는다).' : '',
    last ? '마지막은 결말 → 교훈 한 줄 → 아웃트로 한 문장 순서로 끝낸다. 교훈은 훈계조("~해야 했다")가 아니라 담담한 한 줄이다. 아웃트로는 화자가 시청자에게 직접 건네는 담백하고 자연스러운 한 문장이며 구독·댓글·좋아요 중 하나를 꼭 언급한다(빠뜨리지 않는다). 모양 참고(그대로 쓰지 말고 이야기에 맞게 바꾼다): "비슷한 광고에 흔들려 본 적이 있다면 댓글로 이야기를 남겨 주길 바란다." / "이런 이야기가 남 일 같지 않다면 구독하고 다음 이야기도 들어 보길 바란다." — "구독으로 ~함께하면 좋겠다"처럼 어색한 직역투는 쓰지 않는다.' : '챕터 끝에서 다음 일을 암시하며 자연스럽게 끊는다(교훈·결론을 말하지 않는다).',
    `분량: 약 ${ch.chars}자(공백 제외, ±15%).`,
    '형식: {"text":"챕터 본문(문단 구분 없이 문장들을 이어서)","summary":"이 챕터 요약 한 줄","facts":["이 챕터에서 정해진 숫자·이름 몇 개"]}',
    jsonOnly
  ].filter(Boolean).join('\n');
}

export function fixPrompt({ text, problems, voice, memo }) {
  return [
    '아래 대본 챕터를 고친다. 사건·숫자·이름·순서는 그대로 두고, 아래 문제만 자연스러운 말로 고친다. 새로운 사실을 만들지 않는다.',
    `말투: ${VOICES[voiceKey(voice)].name} — ${VOICES[voiceKey(voice)].rule}`,
    memoLine(memo),
    '고칠 문제:', ...problems.map((p) => `- ${p}`),
    '고친 뒤에도 지킬 규칙:', NATURAL_RULES,
    '<본문>', text, '</본문>',
    '형식: {"text":"고친 챕터 본문"}',
    jsonOnly
  ].filter(Boolean).join('\n');
}

// 낭독 편집: 쓴 글을 소리 내어 읽는 편집자가 어색한 곳만 고친다. 사실·숫자·이름·순서는 그대로
export function polishPrompt({ text, voice, memo, last, hero }) {
  return [
    '아래는 유튜브 롱폼 썰 영상 대본의 한 챕터다. 너는 이 글을 소리 내어 읽어 보며 어색한 곳만 고치는 한국어 편집자다. 사건·숫자·이름·순서는 바꾸지 않고, 새로운 사실을 만들지 않는다.',
    `말투: ${VOICES[voiceKey(voice)].name} — ${VOICES[voiceKey(voice)].rule}`,
    memoLine(memo),
    '점검표(해당하는 곳만 고친다):',
    '1) 소리 내어 읽다 숨이 걸리는 긴 문장 → 쉼표 위치를 바꾸거나 둘로 나눈다.',
    '2) 앞뒤 문장이 갑자기 튀는 곳 → 시간·행동을 잇는 한마디(그날 밤, 사흘 뒤, 그 사이)로 연결한다.',
    '3) 같은 말·같은 틀이 챕터 안에서 세 번 이상 반복(예: ~기로 했다, ~을 확인한 뒤, 빠박이는 ~) → 다른 표현이나 주어 생략으로 바꾼다.',
    '4) 서류 요약처럼 건조한 문장 → 구체적인 행동·소리·물건 한 가지를 넣어 장면이 보이게 한다(과장하지 않는다).',
    '5) 직역투·어색한 조사·호응이 맞지 않는 문장을 자연스러운 한국어로 바로잡는다.',
    last ? '6) 마지막 아웃트로가 어색하면 이야기에 맞는 담백한 한 문장(구독·댓글·좋아요 중 하나 언급)으로 다시 쓴다. 교훈은 훈계조가 아니어야 한다.' : '',
    '분량은 ±10% 안에서 유지한다. 고친 뒤에도 지킬 규칙:', NATURAL_RULES,
    '<본문>', text, '</본문>',
    '형식: {"text":"고친 챕터 본문","changes":["고친 곳 요약(3개 이내)"]}',
    jsonOnly
  ].filter(Boolean).join('\n');
}

export function scenesPrompt({ chapterTitle, sentences, hero, cast, range, voice }) {
  return [
    `아래는 롱폼 영상 한 챕터의 나레이션 문장(번호 붙음)이다. 이를 장면으로 나눈다. 챕터: ${chapterTitle}`,
    `한 장면 = 연속한 문장 1~3개(낭독 약 10~20초, 60~110자). 이 챕터의 장면 수는 ${range[0]}~${range[1]}개 안에서 문장 수에 맞게 정한다.`,
    '나레이션 문장은 수정하지 않는다. 문장 번호 범위(from~to)와 장면 정보만 정한다. 모든 문장이 빠짐없이 순서대로 한 장면에 들어가야 한다.',
    `주인공은 ${hero.name}이고 조연: ${(cast || []).map((c) => c.name).join(', ') || '없음'}.`,
    '장면 정보: image_prompt(영어, 이 장면에 보이는 것만: 장소·행동·소품. 화풍·캐릭터 외형 설명은 쓰지 않는다. 글자·로고 금지), characters(보이는 인물 이름 배열), emotion(영어 한두 단어, 주인공 표정), camera(close-up / medium / wide / over-the-shoulder / top-down 중 하나, 연속 장면에서 같은 구도를 반복하지 않는다), tone(normal / emphasis / whisper 중 하나, 대부분 normal, 숫자 반전 문장은 emphasis, 쓸쓸한 문장은 whisper), emphasis(자막에서 노란색으로 강조할 핵심 단어·숫자를 나레이션에서 그대로 복사, 없으면 빈 문자열).',
    '문장:', ...sentences.map((s, i) => `${i + 1}. ${s}`),
    '형식: {"scenes":[{"from":1,"to":2,"image_prompt":"","characters":[""],"emotion":"","camera":"","tone":"normal","emphasis":""}]}',
    jsonOnly
  ].join('\n');
}

export function metaPrompt({ topic, outline, chapterTitles }) {
  return [
    `유튜브 롱폼 썰 영상의 제목·썸네일 문구·설명을 만든다. 주제: ${topic}. 줄거리: ${outline.logline || ''}`,
    `챕터: ${chapterTitles.join(' / ')}`,
    '제목 후보 3개: 45자 안팎, 앞 단어부터 궁금하게, 구체적인 숫자 포함, 낚시·과장·특정인 저격 금지. 가장 좋은 하나의 번호(0~2)를 pick으로.',
    '썸네일 문구: 두 줄, 각 줄 10자 이내(예: "리딩방의 현실"). 짧고 세게. badge는 썸네일 왼쪽 위 빨간 배지 한 줄(18자 이내, 숫자 포함 가능).',
    '설명: 요약 2~3줄(챕터 제목을 그대로 쓰지 않는다), 해시태그 3~5개(# 없이 단어만).',
    '형식: {"titles":["","",""],"pick":0,"thumb_lines":["",""],"badge":"","summary":"","hashtags":[""]}',
    jsonOnly
  ].join('\n');
}

// ---- 검증·장면 나누기 ----
export function validateOutline(raw, n) {
  if (!raw || !Array.isArray(raw.chapters) || raw.chapters.length !== n) throw new Error(`뼈대의 챕터가 ${n}개가 아닙니다`);
  for (const c of raw.chapters) if (!String(c?.title || '').trim() || !String(c?.beats || '').trim()) throw new Error('뼈대의 챕터 제목·내용이 비었습니다');
  return {
    title: String(raw.title || '').trim(), logline: String(raw.logline || '').trim(),
    cast: (Array.isArray(raw.cast) ? raw.cast : []).filter((c) => c?.name).slice(0, 3).map((c) => ({ name: String(c.name).trim(), role: String(c.role || '').trim(), look: String(c.look || '').trim() })),
    chapters: raw.chapters.map((c) => ({ title: String(c.title).trim(), beats: String(c.beats).trim(), chars: Number(c.chars) || 400 }))
  };
}

// 글자 수로만 나누는 대체 방식(AI가 준 장면 나누기가 맞지 않을 때)
export function fallbackScenes(sentences, target = 85) {
  const scenes = [];
  let from = 1, len = 0;
  sentences.forEach((s, i) => {
    len += s.length;
    if (len >= target || i === sentences.length - 1) { scenes.push({ from, to: i + 1 }); from = i + 2; len = 0; }
  });
  return scenes;
}

// AI의 장면 나누기를 믿지 않고 검증한다: 번호가 1부터 끝까지 빈틈·겹침 없이 이어져야 하고, 장면이 너무 길면(4문장 초과) 거른다.
// 못 쓰면 null → 호출한 쪽이 fallbackScenes로 나누고 시각 정보는 기본값을 쓴다
export function validateScenes(raw, sentenceCount) {
  const list = Array.isArray(raw?.scenes) ? raw.scenes : null;
  if (!list?.length) return null;
  let expect = 1;
  for (const s of list) {
    const from = Number(s.from), to = Number(s.to);
    if (from !== expect || !Number.isInteger(to) || to < from || to - from > 3) return null;
    expect = to + 1;
  }
  return expect === sentenceCount + 1 ? list : null;
}
const TONES_OK = ['normal', 'emphasis', 'whisper'];
const CAMERAS = ['close-up', 'medium', 'wide', 'over-the-shoulder', 'top-down'];
// 나레이션 문장 + 장면 나누기 → 장면 목록. 나레이션은 원문 그대로 붙인다(AI가 고치지 못한다)
export function buildScenes(sentences, directions, chapter = 0) {
  const ranges = validateScenes({ scenes: directions }, sentences.length) ? directions : fallbackScenes(sentences).map((r) => ({ ...r }));
  return ranges.map((d, i) => {
    const lines = sentences.slice(Number(d.from) - 1, Number(d.to));
    const narration = lines.join(' ');
    const emphasis = String(d.emphasis || '').trim();
    return {
      chapter, lines,
      image_prompt: String(d.image_prompt || '').trim() || 'the main character in a quiet everyday moment',
      characters: Array.isArray(d.characters) ? d.characters.map(String) : [],
      emotion: String(d.emotion || 'tired').trim(),
      camera: CAMERAS.includes(d.camera) ? d.camera : CAMERAS[(i + chapter) % CAMERAS.length],
      tone: TONES_OK.includes(d.tone) ? d.tone : 'normal',
      emphasis: emphasis && narration.includes(emphasis) ? emphasis : ''
    };
  });
}

// ---- 그림 ----
export const STYLE_SKELETON = 'High-quality 3D animated-film character render inside a photorealistic cinematic environment with dramatic lighting. Supporting characters (if any) are in the SAME stylized 3D character style with simplified friendly faces, clearly cartoon-like, never real people.';
export function imagePrompt(scene, hero, cast = []) {
  const present = scene.characters || [];
  const looks = cast.filter((c) => present.includes(c.name) && c.look).map((c) => `${c.name} (${c.look})`);
  return [
    `Main character ${hero.name}, exactly as in the attached character sheet: ${hero.look}.`,
    STYLE_SKELETON,
    looks.length ? `Supporting characters in this scene: ${looks.join('; ')}.` : '',
    `Very readable exaggerated expression of the main character: ${scene.emotion}. Camera: ${scene.camera}.`,
    `Scene: ${scene.image_prompt}.`,
    'Landscape 16:9. No text, no letters, no logos.'
  ].filter(Boolean).join(' ');
}
export const sceneFile = (i, ext = 'png') => `${String(i + 1).padStart(3, '0')}.${ext}`;

// ---- 자막(ASS) ----
const assTime = (sec) => {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
const assEscape = (t) => String(t).replace(/\\/g, '＼').replace(/[{}]/g, '');
// 한 줄 20자를 넘으면 가운데 공백에서 두 줄로
export function wrapCaption(text, max = 20) {
  const t = String(text).replace(/\*/g, '').trim();
  if (t.length <= max) return text;
  const words = text.split(' ');
  if (words.length < 2) return text;
  let best = 1, gap = Infinity;
  for (let i = 1; i < words.length; i += 1) {
    const d = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
    if (d < gap) { gap = d; best = i; }
  }
  return `${words.slice(0, best).join(' ')}\\N${words.slice(best).join(' ')}`;
}
// cues: [{start,end,text}] (초). text 안의 *강조*는 노란색
export function buildAss(cues, { font = 'Black Han Sans', size = 64, w = 1920, h = 1080 } = {}) {
  const body = cues.filter((c) => c.end > c.start && String(c.text).trim()).map((c) => {
    const t = wrapCaption(assEscape(c.text)).replace(/\*([^*]+)\*/g, '{\\c&H0000F5FF&}$1{\\c&H00FFFFFF&}').replace(/\*/g, '');
    return `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Cap,,0,0,0,,${t}`;
  });
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${w}`, `PlayResY: ${h}`, 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Cap,${font},${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,6,2,2,120,120,64,1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', ...body, ''
  ].join('\n');
}

// ---- 설명란·진행 ----
export const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export const DISCLAIMER = '※ 이 영상은 실제 사례를 참고해 재구성한 창작 스토리텔링 콘텐츠이며, 등장하는 인물·회사·금액은 실제와 무관합니다.';
// starts: 챕터별 시작 시각(초). 첫 줄은 반드시 0:00
export function descriptionText({ summary = '', chapters = [], starts = [], hashtags = [], credit = '' }) {
  const stamps = chapters.map((c, i) => `${mmss(i === 0 ? 0 : starts[i] || 0)} ${c.title || c}`);
  const tags = [...new Set(hashtags.map((t) => String(t).replace(/\s+/g, '').replace(/^#*/, '')).filter(Boolean))].slice(0, 5).map((t) => `#${t}`);
  return [summary.trim(), '', ...stamps, '', DISCLAIMER, ...(credit ? [credit] : []), '', tags.join(' ')].join('\n').trim() + '\n';
}
export const STAGES = ['topic', 'outline', 'script', 'scenes', 'images', 'voice', 'clips', 'join', 'meta'];
export const STAGE_NAMES = { topic: '주제', outline: '뼈대', script: '대본', scenes: '장면', images: '그림', voice: '음성', clips: '영상', join: '합치기', meta: '제목·썸네일' };
export const emptyStatus = () => ({ stage: 'topic', done: 0, total: 0, warnings: [], startedAt: new Date().toISOString() });
export const progressText = (st) => `${STAGE_NAMES[st?.stage] || ''}${st?.total ? ` ${st.done}/${st.total}` : ''}`.trim();
