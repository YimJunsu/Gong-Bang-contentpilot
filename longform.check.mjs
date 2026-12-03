import assert from 'node:assert/strict';
import * as lf from './longform.mjs';
import { composeChapter, runLongform } from './longform-run.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  LENGTHS, lengthKey, VOICES, voiceKey, charCount, splitSentences, endingOf, numberCount, rhythm, toneReport,
  topicPrompt, outlinePrompt, chapterPrompt, fixPrompt, polishPrompt, scenesPrompt, metaPrompt, NATURAL_RULES,
  validateOutline, fallbackScenes, validateScenes, buildScenes, imagePrompt, sceneFile, wrapCaption, buildAss,
  mmss, descriptionText, DISCLAIMER, progressText, emptyStatus
} from './longform.mjs';

// 길이표·말투 키
assert.equal(lengthKey('x'), 'normal');
assert.deepEqual([LENGTHS.short.minutes, LENGTHS.normal.minutes, LENGTHS.long.minutes], [6, 10, 15]);
assert.equal(voiceKey('nope'), 'calm');
assert.ok(Object.keys(VOICES).length >= 3);

// 문장 나누기: 숫자 안의 점, 따옴표·물음표, 줄바꿈
assert.deepEqual(splitSentences('가격은 1.5배였다. 정말? 응. "그만하자." 그가 말했다.'), ['가격은 1.5배였다.', '정말?', '응.', '"그만하자."', '그가 말했다.']);
assert.deepEqual(splitSentences('첫 줄이다.\n둘째 줄이다.'), ['첫 줄이다.', '둘째 줄이다.']);
assert.equal(charCount('가 나\n다'), 3);

// 어미 분류(습니다를 먼저 잡아야 평어체 '다'와 섞이지 않는다)
assert.deepEqual(['월급은 265만 원이었다.', '결제 버튼을 눌렀습니다.', '진짜 힘들더라고요.', '그때 진짜 망했거든.', '고민 끝에 결국'].map(endingOf), ['plain', 'formal', 'polite', 'casual', 'other']);
assert.equal(numberCount('265만 원, 12개, 3주, 1,200만 원, 20분'), 5);
assert.equal(numberCount('숫자 없음'), 0);

// ---- 말투 검수: 좋은 담담한 평어체는 통과, AI티·존댓말 섞임·읽기 어려운 표기는 잡는다 ----
const GOOD = '서른일곱 살 바박이는 중소기업 4년 차 대리였다. 세후 월급은 265만 원이었다. 월세 55만 원과 관리비를 내고 교통비와 식비까지 빼면, 한 달 끝에 통장에 남는 돈은 늘 20만 원 안팎이었다. 그날 밤에도 그는 퇴근길 지하철에서 영상을 넘겨 보고 있었다. 화면 속 남자는 하루 20분만 일하면 월 1,200만 원이 들어온다고 했다. 바박이는 영상을 끝까지 봤다. 강의 가격은 390만 원이었다. 선착순 30명, 자정까지라는 문구가 붙어 있었다. 그는 결제 버튼 앞에서 세 번 망설였다. 마지막에는 휴대폰 화면을 끄고 눈을 감았다가, 다시 켜서 카드번호를 눌렀다. 12개월 할부였다. 첫 달 납입금은 32만 5천 원이었다.';
const good = toneReport(GOOD, 'calm');
assert.deepEqual(good.problems, [], `좋은 글이 걸렸다: ${good.problems.join(' / ')}`);
assert.ok(good.ok && good.ratio.plain > 0.9 && good.numberDensity > 20);

const BAD = '또한 바박이는 VIP 강의(390만 원)를 결제했습니다. 게다가 그는 절망감에 휩싸였습니다. 이처럼 단순한 실수가 아니라 인생의 위기였습니다. 마치 깊은 늪에 빠진 것처럼 무거운 침묵이 흘렀습니다. 따라서 그는 이 사건을 통해 많은 것을 깨달았습니다. 그는 후회했습니다. 그는 울었습니다. 그는 떠났습니다.';
const bad = toneReport(BAD, 'calm');
assert.equal(bad.ok, false);
const ids = bad.issues.map((i) => i.id);
for (const id of ['connective', 'translationese', 'contrast', 'emotion', 'cliche', 'tts']) assert.ok(ids.includes(id), `놓친 항목: ${id}`);
assert.ok(bad.problems.some((p) => /~습니다 문장이/.test(p)), '평어체인데 존댓말이 많으면 잡는다');
assert.ok(bad.problems.some((p) => /같은 말로 세 문장/.test(p)), '같은 시작 반복');

// 문장 길이가 기계처럼 고르거나 85자를 넘는 문장이 많으면 잡는다
const FLAT = Array.from({ length: 10 }, (_, i) => `바박이는 오늘도 ${i + 3}만 원을 썼다.`).join(' ');
assert.ok(toneReport(FLAT, 'calm').problems.some((p) => /너무 고르다/.test(p)));
const LONG = Array.from({ length: 8 }, () => '바박이는 그날 새벽 세 시까지 잠들지 못한 채 침대에 누워 천장만 바라보다가 결국 일어나 노트북을 켜고 같은 영상을 처음부터 다시 틀었고 그러고도 한참을 화면 앞에서 꼼짝하지 않았으며 아침이 되어서야 출근 준비를 시작했다.').join(' ');
assert.ok(toneReport(LONG, 'calm').problems.some((p) => /85자가 넘는/.test(p)));
assert.ok(rhythm(splitSentences(GOOD)).cv > 0.3);

// 한국어답게: 이름으로 문장을 연달아 시작·같은 끝말 반복·짧은 문장 연타·아웃트로 누락을 잡는다
const NAME = Array.from({ length: 8 }, (_, i) => `바박이는 ${i + 2}번째 서류에 도장을 찍으며 한숨을 쉬었고 책상 위의 커피는 이미 식어 있었다.`).join(' ');
assert.ok(toneReport(NAME, 'calm', { subject: '바박이', strictRhythm: false }).problems.some((p) => /"바박이는" 식으로 시작/.test(p)));
assert.ok(!toneReport(GOOD, 'calm', { subject: '바박이' }).problems.some((p) => /시작한다/.test(p)), '좋은 글은 이름 반복에 안 걸린다');
const SAME2 = '월급이 들어왔다. 카드값이 빠져나갔다. 통장이 비었다. 다시 월급을 기다렸다. 월세가 나갔다. 잔고가 줄었다.'; // 끝말 "았다/갔다/었다…"
assert.ok(toneReport('결제를 했다. 확인을 했다. 전화를 했다. 메모를 했다. 퇴근을 했다. 잠을 청했다.', 'calm', { strictRhythm: false, minNumbersPer1000: 0 }).problems.some((p) => /같은 끝말/.test(p)));
assert.ok(!toneReport(SAME2, 'calm', { strictRhythm: false, minNumbersPer1000: 0 }).problems.some((p) => /같은 끝말/.test(p)), '끝말이 다르면 안 걸린다');
assert.ok(toneReport('월급이 들어왔다. 카드값이 빠졌다. 통장이 비었다. 잔고가 줄었다. 한숨이 나왔다. 그날 밤 그는 한참을 걸어서 집으로 돌아가며 오래 생각했다.', 'calm', { strictRhythm: false, minNumbersPer1000: 0 }).problems.some((p) => /짧은 문장이 \d개 연달아/.test(p)));
const NOOUTRO = `${GOOD} 그렇게 바박이는 강의 결제를 되돌리지 못했다.`;
assert.ok(toneReport(NOOUTRO, 'calm', { needOutro: true }).problems.some((p) => /아웃트로/.test(p)));
assert.ok(!toneReport(`${GOOD} 비슷한 광고를 본 적이 있다면 댓글로 이야기를 남겨 주길 바란다.`, 'calm', { needOutro: true }).problems.some((p) => /아웃트로/.test(p)));

// 말투마다 기준이 다르다
const RADIO = '그해 겨울 저는 대리 4년 차였습니다. 월급은 265만 원이었고, 통장에는 늘 20만 원 안팎만 남았어요. 어느 날 밤 지하철에서 영상 하나를 봤습니다. 하루 20분이면 월 1,200만 원이라고 했습니다. 강의는 390만 원이었는데, 저는 결국 결제를 눌렀더라고요. 12개월 할부였습니다. 그 버튼이 이렇게 오래 남을 줄은 몰랐습니다.';
assert.equal(toneReport(RADIO, 'radio', { strictRhythm: false }).ok, true, toneReport(RADIO, 'radio', { strictRhythm: false }).problems.join(' / '));
assert.equal(toneReport(RADIO, 'calm', { strictRhythm: false }).ok, false, '라디오체 글은 평어체 기준에서는 걸린다');
const FRIEND = '야 들어봐 내가 대리 4년 차였을 때 월급이 265만 원이었거든. 월세 55만 원 내고 나면 남는 게 없었잖아. 그날 밤에 지하철에서 영상을 봤는데 하루 20분이면 월 1,200만 원이래. 그래서 390만 원짜리 강의를 질렀어. 12개월 할부로 질렀지. 진짜 그게 시작이었거든.';
assert.equal(toneReport(FRIEND, 'friend', { strictRhythm: false }).ok, true, toneReport(FRIEND, 'friend', { strictRhythm: false }).problems.join(' / '));

// ---- 프롬프트: 핵심 규칙이 들어 있다 ----
const hero = { name: '바박이', persona: '평범하고 잘 속는 직장인', look: 'a chubby bald office worker with a small neat mustache' };
const outline = validateOutline({ title: 't', logline: 'l', cast: [{ name: '최 과장', role: '사수', look: 'a stern man in his 50s, gray hair, glasses' }, { name: '' }], chapters: [{ title: '월급 265만 원, 새벽 광고', beats: '유혹', chars: 450 }, { title: '390만 원 결제', beats: '결제', chars: 450 }] }, 2);
assert.equal(outline.cast.length, 1);
outline.topic = '부업 강의에 속은 직장인';
const first = chapterPrompt({ outline, index: 0, voice: 'calm', hero, memo: '조금 더 건조하게' });
assert.ok(first.includes(NATURAL_RULES) && first.includes('훅') && first.includes('조금 더 건조하게') && first.includes('이 챕터가 첫 챕터다') && first.includes('바박이'));
assert.ok(first.includes('~습니다·~요 금지'), '평어체 지시');
const lastP = chapterPrompt({ outline, index: 1, voice: 'calm', hero, summaries: ['유혹에 넘어감'], facts: ['월급 265만 원'] });
assert.ok(lastP.includes('아웃트로') && lastP.includes('유혹에 넘어감') && lastP.includes('월급 265만 원') && !lastP.includes('이 챕터가 첫 챕터다'));
assert.ok(chapterPrompt({ outline, index: 0, voice: 'radio', hero }).includes('라디오'));
assert.ok(fixPrompt({ text: 'x', problems: ['접속부사'], voice: 'calm' }).includes('- 접속부사'));
assert.ok(outlinePrompt({ topic: 't', length: 'normal', voice: 'calm', hero }).includes('챕터 7개') || outlinePrompt({ topic: 't', length: 'normal', voice: 'calm', hero }).includes('정확히 7개'));
assert.ok(topicPrompt({ chip: 'side', avoid: ['지난 주제'] }).includes('부업·재테크 실패담') && topicPrompt({ custom: '내 주제' }).includes('내 주제'));
assert.ok(metaPrompt({ topic: 't', outline, chapterTitles: ['a'] }).includes('thumb_lines'));
assert.throws(() => validateOutline({ chapters: [{ title: 'a', beats: 'b' }] }, 2), /2개가 아닙니다/);
assert.throws(() => validateOutline({ chapters: [{ title: '', beats: 'b' }, { title: 'a', beats: 'b' }] }, 2), /비었습니다/);

// 낭독 편집 프롬프트: 점검표·마지막 챕터 아웃트로·사실 불변 지시가 들어 있다
const pol = polishPrompt({ text: '본문', voice: 'calm', last: true, hero });
assert.ok(pol.includes('소리 내어 읽어') && pol.includes('아웃트로') && pol.includes('새로운 사실을 만들지 않는다') && pol.includes('<본문>') && pol.includes(NATURAL_RULES));
assert.ok(!polishPrompt({ text: 'x', voice: 'calm', last: false, hero }).includes('6) 마지막 아웃트로'));
assert.ok(chapterPrompt({ outline, index: 1, voice: 'calm', hero }).includes('어색한 직역투'), '아웃트로 예시 모양과 금지 표현');

// ---- 장면 나누기: AI 결과는 믿지 않고 검증, 나레이션은 원문 그대로 ----
const S = ['하나였다.', '둘이었다.', '셋이었다.', '넷이었다.', '다섯이었다.'];
assert.ok(validateScenes({ scenes: [{ from: 1, to: 2 }, { from: 3, to: 5 }] }, 5));
assert.equal(validateScenes({ scenes: [{ from: 1, to: 2 }, { from: 4, to: 5 }] }, 5), null, '빈틈');
assert.equal(validateScenes({ scenes: [{ from: 1, to: 3 }, { from: 3, to: 5 }] }, 5), null, '겹침');
assert.equal(validateScenes({ scenes: [{ from: 1, to: 2 }] }, 5), null, '끝까지 안 감');
assert.equal(validateScenes({ scenes: [{ from: 1, to: 5 }] }, 5), null, '장면이 너무 김(4문장 초과)');
assert.equal(validateScenes(null, 5), null);
const sc = buildScenes(S, [{ from: 1, to: 2, image_prompt: 'desk', characters: ['바박이'], emotion: 'sad', camera: 'wide', tone: 'emphasis', emphasis: '둘이었다' }, { from: 3, to: 5, tone: 'bad', camera: 'zzz', emphasis: '없는 말' }], 2);
assert.deepEqual(sc[0].lines, ['하나였다.', '둘이었다.']);
assert.equal(sc[0].tone, 'emphasis'); assert.equal(sc[0].emphasis, '둘이었다'); assert.equal(sc[0].camera, 'wide');
assert.equal(sc[1].tone, 'normal'); assert.equal(sc[1].emphasis, '', '나레이션에 없는 강조어는 버린다'); assert.ok(sc[1].camera && sc[1].image_prompt, '빠진 값은 기본값');
const fb = buildScenes(S, [{ from: 9, to: 9 }]);
assert.equal(fb.flatMap((x) => x.lines).join('|'), S.join('|'), 'AI 나누기가 틀려도 문장은 하나도 빠지지 않는다');
assert.deepEqual(fallbackScenes(Array(6).fill('가'.repeat(50))), [{ from: 1, to: 2 }, { from: 3, to: 4 }, { from: 5, to: 6 }]);

// ---- 그림 프롬프트: 주인공 외형·조연은 등장할 때만 ----
const ip = imagePrompt({ image_prompt: 'in a small office', characters: ['바박이', '최 과장'], emotion: 'sweating', camera: 'medium' }, hero, outline.cast);
assert.ok(ip.includes('Main character 바박이') && ip.includes('최 과장 (a stern man') && ip.includes('No text, no letters, no logos') && ip.includes('Camera: medium'));
assert.ok(!imagePrompt({ image_prompt: 'x', characters: ['바박이'], emotion: 'e', camera: 'wide' }, hero, outline.cast).includes('최 과장'));
assert.equal(sceneFile(0), '001.png'); assert.equal(sceneFile(41, 'wav'), '042.wav');

// ---- 자막(ASS) ----
assert.equal(wrapCaption('짧은 자막'), '짧은 자막');
assert.equal(wrapCaption('이 자막은 스무 글자를 넘기 때문에 두 줄로 나뉜다'), '이 자막은 스무 글자를\\N넘기 때문에 두 줄로 나뉜다');
const ass = buildAss([{ start: 0, end: 1.234, text: '월급 *265만 원*이었다' }, { start: 2, end: 2, text: '길이 0' }, { start: 3, end: 4, text: '{evil}\\N' }]);
assert.ok(ass.includes('Dialogue: 0,0:00:00.00,0:00:01.23,Cap,,0,0,0,,월급 {\\c&H0000F5FF&}265만 원{\\c&H00FFFFFF&}이었다'));
assert.equal(ass.split('Dialogue:').length - 1, 2, '길이 0인 자막은 뺀다');
assert.ok(!ass.includes('{evil}') && ass.includes('PlayResX: 1920') && ass.includes('Black Han Sans'));

// ---- 설명란·진행 ----
assert.equal(mmss(0), '0:00'); assert.equal(mmss(125.9), '2:05');
const desc = descriptionText({ summary: '요약', chapters: [{ title: 'A' }, { title: 'B' }], starts: [5, 63], hashtags: ['썰', '#부업', '썰'] });
assert.ok(desc.includes('0:00 A') && desc.includes('1:03 B') && desc.includes(DISCLAIMER) && desc.includes('#썰 #부업'), '첫 타임스탬프는 0:00');
assert.equal(progressText({ stage: 'images', done: 3, total: 40 }), '그림 3/40');
assert.equal(emptyStatus().stage, 'topic');

// 현실 풍자 + 의외의 사실: 출처 없는 상식을 대본에 끼워 넣지 않고 챕터별로 배분한다.
assert.equal(typeof lf.validateResearch, 'function', '사실 자료를 검증하는 함수가 있어야 한다');
const research = lf.validateResearch({ insights: [
  { fact: '조건을 바꿨을 때 관측 결과도 달라졌다.', connection: '바박이가 조건을 확인하지 않은 순간', source: { title: '시험용 원문', url: 'https://example.org/paper', quote: '조건 A와 조건 B의 관측 결과가 달랐다.' } },
  { fact: '출처 없는 통계', connection: '반전' },
  { fact: '허용하지 않는 주소', connection: '반전', source: { title: 'x', url: 'javascript:alert(1)', quote: '설명' } }
] });
assert.equal(research.insights.length, 1);
assert.equal(research.insights[0].id, 'insight-1');
assert.deepEqual(lf.validateResearch(null), { insights: [] });
const informed = validateOutline({ ...outline, music: 'dry', chapters: outline.chapters.map((c) => ({ ...c, insight_ids: ['insight-1', 'invented'] })) }, 2, research.insights);
assert.deepEqual(informed.chapters.map((c) => c.insight_ids), [['insight-1'], []], '같은 사실을 두 챕터에서 반복하지 않는다');
assert.equal(informed.insights.length, 1);
const informedFirst = chapterPrompt({ outline: informed, index: 0, hero, voice: 'calm' });
assert.ok(informedFirst.includes('조건을 바꿨을 때') && informedFirst.includes('https://example.org/paper'));
assert.ok(!chapterPrompt({ outline: informed, index: 1, hero, voice: 'calm' }).includes('조건을 바꿨을 때'));
assert.ok(lf.researchPrompt({topic:'조건을 확인하지 않은 바박이'}).includes('직접 열어'));
assert.ok(topicPrompt({ chip: 'side' }).includes('현실 풍자'));
assert.ok(informedFirst.includes('건조한 한마디'));
const badOutro = toneReport(`${GOOD} 남은 굿즈를 어떻게 처분할지 댓글을 남겨 달라고 했다.`, 'calm', {needOutro:true});
assert.ok(badOutro.problems.some((p) => /간접화법/.test(p)), '아웃트로를 이야기 속 대사로 바꾸면 검수에서 잡는다');
const sourced = descriptionText({summary:'요약', insights: research.insights});
assert.ok(sourced.includes('참고 자료') && sourced.includes('https://example.org/paper'));
assert.ok(descriptionText({musicCredit:'시험 곡 · 시험 저작자'}).includes('배경음악\n시험 곡 · 시험 저작자'));
const propPrompt = imagePrompt({image_prompt:'packing toy robots',characters:['바박이'],emotion:'deadpan',camera:'wide'}, hero);
assert.ok(propPrompt.includes('not merchandise depicting') && propPrompt.includes('understated'));
const spaced = GOOD.replace(' ', '  \n\t');
const composed = await composeChapter({ask: async () => ({text:spaced, summary:'요약', facts:[]}), lf, outline, index:0, voice:'calm', hero});
assert.equal(composed.text, GOOD, '대본의 공백·줄바꿈을 정리해야 한다');

// 실제 러너의 조사→뼈대→대본 저장과 이어서 만들기. 외부 AI·그림·음성 호출은 하지 않는다.
for (const withSources of [true, false]) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'babaki-research-'));
  const prompts = [];
  try {
    const ctx = {
      dir, input:{topic:'시험 이야기',length:'mini',voice:'calm'}, hero, config:{}, log:()=>{}, lastJson:JSON.parse,
      runAI: async (_config,_engine,prompt) => {
        prompts.push(prompt);
        if (prompt.includes('현실 풍자 영상의 소재 조사')) return JSON.stringify(withSources ? research : {insights:[]});
        if (prompt.includes('뼈대를 짠다')) return JSON.stringify(informed);
        return JSON.stringify({text:`${GOOD} 비슷한 경험이 있다면 댓글로 이야기를 남겨 주길 바란다.`,summary:'요약',facts:[]});
      },
      progress: (status) => { if (status.stage === 'scenes') throw new Error('검사: 장면 생성 전에 중단'); }
    };
    await assert.rejects(runLongform(ctx), /검사: 장면 생성 전에 중단/);
    const savedResearch = JSON.parse(await fs.readFile(path.join(dir,'research.json'),'utf8'));
    const savedOutline = JSON.parse(await fs.readFile(path.join(dir,'outline.json'),'utf8'));
    assert.equal(savedResearch.insights.length, withSources ? 1 : 0);
    assert.equal(savedOutline.insights.length, withSources ? 1 : 0);
    assert.deepEqual(savedOutline.chapters[0].insight_ids, withSources ? ['insight-1'] : []);
    assert.ok((await fs.readFile(path.join(dir,'script.md'),'utf8')).includes('바박이'));
    const calls = prompts.length;
    await assert.rejects(runLongform(ctx), /검사: 장면 생성 전에 중단/);
    assert.equal(prompts.length,calls,'이어서 만들 때 조사·뼈대·대본을 다시 호출하면 안 된다');
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
console.log('longform.check ok');
