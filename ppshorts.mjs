// 빠박이 쇼츠(세로 '움직이는 만화') 순수 로직: 대본 프롬프트·대본 검사·조연 목소리·장면 효과 고르기·자막(ASS)·업로드 문구.
// 파일·네트워크를 만지지 않는다(검사: ppshorts.check.mjs). 렌더는 ppshorts-render.mjs.
// 2026-12-06 사용자와 카리나 산타 직캠 두 편을 만들며 정한 것: 커뮤니티 썰 말투 + 첫 줄 후킹, 첫 대사 '좋소 직장인 30대 빠박이씨.',
// 타입캐스트 목소리(빠박이는 롱폼과 같은 목소리), 자막 카페24 써라운드, 위 제목은 배경 없는 지마켓 산스로 처음 2초만.

export const W = 1080, H = 1920, FPS = 30, TAIL = 0.3;
export const DEFAULT_INTRO = '좋소 직장인 30대 빠박이씨.';
export const TONES = ['normal', 'emphasis', 'angry', 'whisper', 'excited'];

// 조연 목소리(타입캐스트 ssfm-v31). AI는 종류만 고르고 실제 목소리는 여기서 정한다(무료 요금제·사용자가 들어 본 것 위주)
export const SIDE_VOICES = {
  man_old: { id: 'tc_6aab6f5e4f1a4a2270903ff5', name: '헤파이스토스', rate: '+0%', desc: '50~60대 남자(부장·아버지)' },
  man_mid: { id: 'tc_6a0e85a97f7750959b970d5d', name: '대진', rate: '+5%', desc: '30~40대 남자(동료·친구)' },
  man_young: { id: 'tc_6a3350f8e5a50a4abe948fa8', name: '도윤', rate: '+8%', desc: '20대 남자(신입·후배)' },
  woman_mid: { id: 'tc_6a21054564d676539427427e', name: '혜진', rate: '+8%', desc: '30~40대 여자(아내·팀장)' },
  woman_young: { id: 'tc_6aab6f4f07622ec83b7ec21a', name: '나윤', rate: '+8%', desc: '20대 여자(신입·후배)' },
  woman_old: { id: 'tc_60ad0841061ee28740ec2e1c', name: '순이', rate: '+0%', desc: '60대 이상 여자(어머니·할머니)' },
  child: { id: 'tc_6699eb3849dfac016c29444c', name: '시우', rate: '+5%', desc: '아이' }
};

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function scriptPrompt({ topic, memo = '', intro = DEFAULT_INTRO, hero }) {
  return [
    `너는 유튜브 쇼츠·인스타 릴스용 30~45초짜리 '움직이는 만화' 대본을 쓴다. 주인공은 고정 캐릭터 ${hero.name}${hero.persona ? `(${hero.persona})` : ''}.`,
    `주제/상황: ${clean(topic, 300)}`,
    memo ? `요청: ${clean(memo, 300)}` : '',
    '',
    '[말투 — 가장 중요]',
    '- 진짜 커뮤니티 썰·일상 대화처럼 쓴다. AI가 쓴 티가 나는 문어체·설명조·교훈·"~했다"로 끝나는 내레이션 연속 금지.',
    '- 주인공 대사는 반말 썰체("~함", "~임", "~냐", "근데", "아니", "진짜"). 상대역은 그 사람다운 말투(부장=짧고 권위적, 아내=잔소리 등).',
    `- 첫 장면 대사는 반드시 "${clean(intro, 40)}"로 시작하고, 바로 뒤에 결과를 먼저 던지는 후킹 한 문장(예: "~하다가 ~한테 걸림. 근데 결말이 레전드임.").`,
    '- 중간에 자극적이고 따라 하고 싶은 한 줄 대사(웃긴 반박·팩폭)를 1~2개 넣는다. 반전 한 번.',
    '- 마지막 장면은 댓글이 달리게 끝낸다(질문·"나만 그럼?"·여운 있는 한 마디).',
    '- 욕설·혐오·실존 인물 비방 금지. 대사 하나는 45자 이내, 문장 1~2개.',
    '',
    '[장면]',
    '- 8~10개 장면, 장면마다 말하는 사람 1명(who)과 대사 1개.',
    `- tone은 ${TONES.join('|')} 중 하나(감정 연기).`,
    '- 대사 속 가장 중요한 말 하나를 *별표*로 감싼다(자막 노란 강조).',
    '- emotion·camera·image는 영어로, 그림 생성용: emotion=주인공 표정·몸짓(과장된 만화 표정), camera=샷, image=장소·상황·다른 인물 행동.',
    '- 실존 인물(연예인 등)은 절대 그리지 않는다. 휴대폰·모니터 화면은 카메라 반대쪽을 향하고 색 빛만 보인다. 글자·로고 없음. 폭력은 만화식 슬랩스틱(피·부상 없음).',
    '- 누군가 영상·방송을 보는 이야기면 그 화면 속 장면을 1.5~2초 끼워 넣을 수 있다: "insert": {"scene": 장면 번호(0부터), "prompt": 영어 그림 설명 — 반드시 이름 없는 가상 인물, 얼굴이 안 보이는 뒷모습/실루엣, 실존 인물 닮음 금지, 같은 무대·옷으로 이어지는 동작 3가지를 poses 배열로}. 필요 없으면 null.',
    '',
    '[등장인물]',
    `- cast에는 ${hero.name}를 빼고 조연만. 각 조연: look(영어 외형, "simplified friendly 3D cartoon face in the SAME style as the main character, clearly cartoon-like, never a real person" 포함), voice(${Object.entries(SIDE_VOICES).map(([k, v]) => `${k}=${v.desc}`).join(', ')} 중 하나).`,
    '',
    '[업로드 — 유입이 잘 되게]',
    '- topTitle: 영상 맨 처음 2초에 뜨는 위 제목 2줄(각 14자 이내, 둘째 줄 핵심을 *별표*).',
    '- youtubeTitle: 45자 이내, 앞부분에 검색 키워드(인물·화제), 궁금하게, 끝에 #shorts. 낚시·없는 내용 금지.',
    '- description: 3~5줄. 1줄=무슨 상황인지 + 핵심 대사, 2줄=반전·끝까지 보게 하는 말, 댓글 유도 한 줄, 마지막 줄은 "요즘 화제인 ○○을 소재로 만든 ○○ 공감 코미디 애니메이션입니다." 처럼 AI 검색이 이해하기 쉬운 설명 한 문장.',
    '- hashtags: 유튜브용 8~10개(#shorts 포함, 한국어 검색어 위주, 띄어쓰기 없이).',
    '- igCaption: 인스타 캡션 4~6줄(첫 줄 후킹, 이모지 조금, 댓글·태그 유도). igHashtags: 5개.',
    '- cover: 인스타 표지 문구 10자 이내.',
    '',
    'JSON 하나만 답한다(설명 없이):',
    '{"title":"한 줄 요약","topTitle":["",""],"cast":{"부장":{"look":"...","voice":"man_old"}},"scenes":[{"who":"' + hero.name + '","tone":"normal","text":"...","emotion":"...","camera":"...","image":"..."}],"insert":null,"youtubeTitle":"","description":"","hashtags":[],"igCaption":"","igHashtags":[],"cover":""}'
  ].filter((x) => x !== '').join('\n');
}

// AI 답 → 렌더할 수 있는 대본. 고칠 수 있는 건 고치고, 못 쓰면 오류
export function normalizeScript(raw, { hero, intro = DEFAULT_INTRO, heroVoice }) {
  if (!raw || typeof raw !== 'object') throw new Error('대본을 받지 못했습니다');
  const scenes = (Array.isArray(raw.scenes) ? raw.scenes : []).slice(0, 12).map((s) => ({
    who: clean(s?.who, 20) || hero.name,
    tone: TONES.includes(s?.tone) ? s.tone : 'normal',
    text: clean(s?.text, 120),
    emotion: clean(s?.emotion, 300), camera: clean(s?.camera, 120), image: clean(s?.image, 500)
  })).filter((s) => s.text);
  if (scenes.length < 5) throw new Error(`장면이 너무 적습니다(${scenes.length}개)`);
  const introText = clean(intro, 40);
  if (introText && !scenes[0].text.startsWith(introText)) scenes[0].text = `${introText} ${scenes[0].text}`;
  scenes[0].who = hero.name;
  const cast = { [hero.name]: { ...heroVoice } };
  for (const [name, c] of Object.entries(raw.cast && typeof raw.cast === 'object' ? raw.cast : {})) {
    const n = clean(name, 20); if (!n || n === hero.name) continue;
    const v = SIDE_VOICES[c?.voice] || SIDE_VOICES.man_mid;
    cast[n] = { look: clean(c?.look, 400) || 'a supporting character, simplified friendly 3D cartoon face in the SAME style as the main character, clearly cartoon-like, never a real person', voiceKind: SIDE_VOICES[c?.voice] ? c.voice : 'man_mid', typecastVoiceId: v.id, typecastName: v.name, typecastRate: v.rate };
  }
  for (const s of scenes) if (!cast[s.who]) { const v = SIDE_VOICES.man_mid; cast[s.who] = { look: `${s.who}, simplified friendly 3D cartoon face in the SAME style as the main character, clearly cartoon-like, never a real person`, voiceKind: 'man_mid', typecastVoiceId: v.id, typecastName: v.name, typecastRate: v.rate }; }
  const ins = raw.insert && typeof raw.insert === 'object' && Array.isArray(raw.insert.poses) && raw.insert.poses.length >= 2 ? raw.insert : null;
  if (ins) { const k = Math.min(scenes.length - 1, Math.max(0, Number(ins.scene) || 1)); scenes[k].insert = { to: 1.8 }; }
  const tags = (v, n) => [...new Set((Array.isArray(v) ? v : []).map((t) => String(t).replace(/\s+/g, '').replace(/^#*/, '')).filter(Boolean))].slice(0, n);
  const top = (Array.isArray(raw.topTitle) ? raw.topTitle : []).map((x) => clean(x, 20)).filter(Boolean).slice(0, 2);
  return {
    title: clean(raw.title, 80) || clean(raw.youtubeTitle, 80) || scenes[0].text.slice(0, 40),
    topTitle: top.length ? top : [clean(raw.title, 20) || hero.name],
    cast, scenes,
    insert: ins ? { prompt: clean(ins.prompt, 600), poses: ins.poses.slice(0, 3).map((p) => clean(p, 200)) } : null,
    upload: {
      youtubeTitle: clean(raw.youtubeTitle, 100), description: String(raw.description || '').trim().slice(0, 1200), hashtags: tags(raw.hashtags, 12),
      igCaption: String(raw.igCaption || '').trim().slice(0, 1500), igHashtags: tags(raw.igHashtags, 8), cover: clean(raw.cover, 20)
    }
  };
}

export const DISCLAIMER = '※ AI로 만든 창작 애니메이션입니다. 등장인물은 가상 인물이며, 실제 영상이나 실존 인물은 나오지 않습니다.';
export function uploadText(s, credit = '') {
  const u = s.upload || {};
  const yt = u.hashtags?.length ? u.hashtags : ['shorts'];
  const ytTags = [...new Set([...yt, 'shorts'])].map((t) => `#${t}`).join(' ');
  return [
    '==================== 유튜브 쇼츠 ====================', '[영상 제목]', u.youtubeTitle || s.title, '',
    '[영상 설명]', u.description || '', '', DISCLAIMER, ...(credit ? [credit] : []), '', ytTags, '',
    '==================== 인스타 릴스 ====================', '[캡션]', u.igCaption || u.description || '', '',
    '※ AI 창작 애니메이션 · 가상 인물 · 실제 영상/인물 없음', ...(credit ? [credit.replace(/^음성: /, '🎙 음성: ')] : []), '',
    (u.igHashtags || []).map((t) => `#${t}`).join(' '), '',
    '[표지 문구(커버)]', u.cover || (s.topTitle || []).join(' ').replace(/\*/g, '')
  ].join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ---- 그림 프롬프트 ----
export function imagePrompt(s, sc, hero) {
  const others = Object.entries(s.cast).filter(([n, c]) => n !== hero.name && c.look && (sc.who === n || sc.image.includes(n)));
  return [
    `Main character ${hero.name}, exactly as in the attached character sheet: ${hero.look}.`,
    'High-quality 3D animated-film character render inside a photorealistic cinematic environment with dramatic lighting. Supporting characters (if any) are in the SAME stylized 3D character style with simplified friendly faces, clearly cartoon-like, never real people.',
    others.length ? `Supporting characters: ${others.map(([n, c]) => `${n}: ${c.look}`).join('; ')}.` : '',
    `Very readable exaggerated expression of the main character: ${sc.emotion}. Camera: ${sc.camera}.`,
    `Scene: ${sc.image}.`,
    'Any phone or monitor screen never shows a person, a face or text — only soft colored light.',
    'Vertical 9:16 portrait composition (taller than wide), main subject in the middle third, keep the top 20% and bottom 25% less busy for captions. No text, no letters, no logos.'
  ].filter(Boolean).join(' ');
}
export function insertPrompt(ins, pose) {
  return `Stylized 3D animated-film render (same friendly cartoon style), vertical 9:16 portrait. ${ins.prompt} Pose: ${pose}. The person is a generic invented character, NOT any real celebrity or real person, the face is not visible (seen from behind or as a rim-light silhouette). Festive colorful lights. No text, no letters, no logos, no watermark.`;
}

// ---- 장면 성격 → 움직임·효과·효과음 ----
export function plan(sc, heroName) {
  const t = `${sc.emotion} ${sc.image}`.toLowerCase();
  const fx = new Set();
  if (/heart|lovestruck|in love/.test(t)) fx.add('hearts');
  if (/sparkl|starry|bliss/.test(t)) fx.add('sparkles');
  if (/sweat|panic|terror|pale/.test(t)) fx.add('sweat');
  if (/despair|hopeless|tear|soul leaving|pitiful|shiver/.test(t)) fx.add('gloom');
  if (/vein|glar|narrow|ominous/.test(t) || (sc.tone === 'angry' && sc.who !== heroName)) fx.add('anger');
  if (/bonk|stars spinning|swirling/.test(t)) fx.add('bonk');
  if (/glow stick|goofy grin|waving|celebrat/.test(t)) fx.add('party');
  if (/shocked|jaw dropped|mouth wide open/.test(t)) fx.add('shock');
  const lines = ['emphasis', 'angry', 'excited'].includes(sc.tone) || fx.has('bonk') || fx.has('shock');
  const sfx = fx.has('bonk') ? 'bonk' : fx.has('anger') ? 'thud' : fx.has('gloom') ? 'gloom' : (fx.has('hearts') || fx.has('sparkles') || fx.has('party')) ? 'sparkle' : lines ? 'whoosh' : '';
  const shake = fx.has('bonk') ? 26 : sc.tone === 'angry' ? 14 : sc.tone === 'emphasis' ? 9 : fx.has('shock') ? 12 : 0;
  return { fx, lines, sfx, shake };
}

// ---- 자막 ----
export const assTime = (s) => { const cs = Math.max(0, Math.round(s * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs % 360000 / 6000)).padStart(2, '0')}:${String(Math.floor(cs % 6000 / 100)).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
export const hl = (t) => t.replace(/\*([^*]+)\*/g, '{\\c&H0000E5FF&}$1{\\c}').replace(/\*/g, '');
const plainLen = (x) => x.replace(/\*/g, '').length;
export function wrap(t, max = 11) {
  if (plainLen(t) <= max) return t;
  const w = t.split(' '); let best = 1, gap = Infinity;
  for (let i = 1; i < w.length; i++) { const d = Math.abs(plainLen(w.slice(0, i).join(' ')) - plainLen(w.slice(i).join(' '))); if (d < gap) { gap = d; best = i; } }
  return `${w.slice(0, best).join(' ')}\\N${w.slice(best).join(' ')}`;
}
// 긴 문장은 단어 경계에서 20자 안쪽 덩어리로(화면 두 줄). *강조*가 덩어리를 넘으면 닫고 다시 연다
export function chunks(sentence, max = 20) {
  if (plainLen(sentence) <= max) return [sentence];
  const n = Math.ceil(plainLen(sentence) / max), target = plainLen(sentence) / n, out = [];
  let cur = [];
  for (const w of sentence.split(' ')) { if (cur.length && plainLen([...cur, w].join(' ')) > target + 3 && out.length < n - 1) { out.push(cur.join(' ')); cur = []; } cur.push(w); }
  out.push(cur.join(' '));
  let open = false;
  return out.map((c) => { const s = (open ? '*' : '') + c; open = (s.match(/\*/g) || []).length % 2 === 1; return open ? s + '*' : s; });
}
// 무음 감지 결과 → 말하는 구간
export function speechFromSilence(sil, dur) {
  const segs = []; let t = 0;
  for (const [a, b] of sil) { if (a - t > 0.05) segs.push([t, a]); t = b; }
  if (dur - t > 0.05) segs.push([t, dur]);
  return segs.length ? segs : [[0, dur]];
}
// 글자 수 비례를 '말하는 시간'에만 펼친 뒤, 가까운 쉼(무음)에 경계를 붙인다(타입캐스트는 글자 시각을 안 준다)
export function cues(text, seconds, segs = [[0, seconds]]) {
  const parts = text.split(/(?<=[.!?…])\s+(?=\S)/).map((x) => x.trim()).filter(Boolean).flatMap((p) => chunks(p));
  const len = (x) => x.replace(/[*\s.,!?…~]/g, '').length || 1, total = parts.reduce((a, x) => a + len(x), 0);
  const speech = segs.reduce((a, [s, e]) => a + e - s, 0);
  const at = (frac) => { let need = frac * speech; for (const [s, e] of segs) { if (need <= e - s) return s + need; need -= e - s; } return segs.at(-1)[1]; };
  const gaps = segs.slice(1).map(([s], k) => ({ end: segs[k][1], start: s }));
  let acc = 0; const bounds = [];
  for (let k = 0; k < parts.length - 1; k++) {
    acc += len(parts[k]); const b = at(acc / total);
    const g = gaps.filter((x) => !x.used).sort((x, y) => Math.abs((x.end + x.start) / 2 - b) - Math.abs((y.end + y.start) / 2 - b))[0];
    if (g && Math.abs((g.end + g.start) / 2 - b) < 0.7 && (!bounds.length || g.start > bounds.at(-1).start)) { g.used = true; bounds.push({ end: g.end, start: g.start }); } else bounds.push({ end: b, start: b });
  }
  const first = Math.max(0, segs[0][0] - 0.05), last = segs.at(-1)[1];
  return parts.map((p, k) => ({ start: k ? bounds[k - 1].start - 0.03 : first, end: k < parts.length - 1 ? bounds[k].start - 0.03 : last + 0.15, text: p }));
}
// 템플릿: 위 제목 = 지마켓 산스(배경 없음, 굵은 테두리, 강조 노랑)로 첫 장면 처음 2초만 / 자막 = 카페24 써라운드, 조연은 하늘색 + 이름표
export const FONT_FILES = ['BlackHanSans-Regular.ttf', 'GmarketSansTTFBold.ttf', 'Cafe24Ssurround-v2.0.ttf'];
export function ass({ sc, first, topTitle, seconds, segs, heroName }) {
  const me = sc.who === heroName, style = me ? 'Cap' : 'Cap2';
  const pop = '{\\fscx70\\fscy70\\t(0,110,\\fscx106\\fscy106)\\t(110,180,\\fscx100\\fscy100)}';
  const ev = [];
  for (const c of cues(sc.text, seconds, segs)) {
    const w = wrap(c.text), end = assTime(Math.min(c.end, seconds + TAIL));
    ev.push(`Dialogue: 0,${assTime(c.start)},${end},${style},,0,0,0,,${pop}${hl(w)}`);
    if (!me) ev.push(`Dialogue: 0,${assTime(c.start)},${end},Name,,0,0,0,,{\\an2\\pos(${W / 2},${H - 520 - (w.includes('\\N') ? 2 : 1) * 98 - 16})}${pop} ${sc.who} `);
  }
  if (first) ev.unshift(`Dialogue: 1,${assTime(0)},${assTime(Math.min(2, seconds))},Top,,0,0,0,,{\\fad(150,300)}${topTitle.map(hl).join('\\N')}`);
  return ['[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', '', '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Cap,Cafe24 Ssurround Bold,78,&H00FFFFFF,&H00FFFFFF,&H00000000,&H90000000,0,0,0,0,100,100,0,0,1,9,4,2,60,60,520,1',
    'Style: Cap2,Cafe24 Ssurround Bold,78,&H0078C8FF,&H00FFFFFF,&H00000000,&H90000000,0,0,0,0,100,100,0,0,1,9,4,2,60,60,520,1',
    'Style: Name,Cafe24 Ssurround Bold,52,&H00FFFFFF,&H00FFFFFF,&H00222222,&H00222222,0,0,0,0,100,100,0,0,3,10,0,2,0,0,0,1',
    'Style: Top,Gmarket Sans TTF Bold,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&H99000000,0,0,0,0,100,100,0,0,1,9,4,8,60,60,200,1',
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', ...ev, ''].join('\n');
}

export const STAGES = ['script', 'images', 'voice', 'render', 'done'];
export const STAGE_NAMES = { script: '대본', images: '그림', voice: '목소리', render: '영상', done: '완료' };
