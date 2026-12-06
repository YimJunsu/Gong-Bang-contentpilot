// 숏폼 종류와 길이. 화면(app/page.jsx)과 서버(server.mjs·reel.mjs)가 같이 쓴다.
// 2026-11-30: 썰만 남기고 나머지(연예인·웃긴 영상·정보·내 자료·캐릭터·자동 만들기)는 지움 — 사용자가 다시 설계
// lengths = 짧게/보통/길게의 [최소초, 최대초]
export const SHORT_KINDS = {
  ssul: { name: '썰', job: 'reel', lengths: { short: [30, 45], normal: [45, 60], long: [60, 90] } }
};
// 꾸미기(무대 assets/stage.html의 body.look-<id>). 썰은 실사 사진 한 가지(2026-11-22).
// 예전 셋(ssul-read·note·toon)은 저장된 대본을 다시 렌더할 때만 쓴다
export const LOOKS = { ssul: ['ssul-photo'] };
export const ALL_LOOKS = ['ssul-photo', 'ssul-read', 'ssul-note', 'ssul-toon'];
// 대본에 맞는 look이 없으면 종류의 것 중 하나(seed로 고르게 돌림)
export function lookFor(kind, want, seed = Date.now()) {
  const list = LOOKS[kind] || [];
  if (list.includes(want)) return want;
  return list.length ? list[Math.abs(Math.floor(seed)) % list.length] : '';
}
export const LENGTH_NAMES = { short: '짧게', normal: '보통', long: '길게' };

export function lengthRange(kind, length = 'normal') {
  const k = SHORT_KINDS[kind] || SHORT_KINDS.ssul;
  return k.lengths[length] || k.lengths.normal;
}
export const lengthText = (kind, length) => { const [a, b] = lengthRange(kind, length); return `${a}~${b}초`; };

// 저장 폴더: shorts\<분류>\<날짜>-<업로드 제목>
export const SHORT_FOLDERS = { ssul: '쇼츠썰' }; // output\<분류> (걸그룹·웃긴 동영상은 다시 설계 후: 쇼츠걸그룹·쇼츠웃긴동영상)

// 업로드용 제목·설명·해시태그(영상 폴더의 txt 파일). AI 대본 프롬프트마다 이 규칙을 붙인다
export const UPLOAD_TXT = '업로드-제목·설명.txt';
export const UPLOAD_RULE = '- 업로드용(script.json에 같이 넣는다): "uploadTitle"은 유튜브 영상 제목 45자 이내 — 앞 단어부터 궁금하게 + 사람들이 검색할 핵심 키워드(인물·주제) 1~2개, 화면 제목을 그대로 베끼지 않고, 낚시·없는 내용 금지. "description"은 2~4줄 — 무슨 영상인지 한 줄 + 보는 포인트 + 댓글 유도 한 줄. "hashtags"는 5~8개 — #Shorts 하나 + 한국어 검색어 위주, 띄어쓰기 없이.';
export const uploadTitle = (s = {}) => String(s.uploadTitle || (s.title || []).join(' ') || s.topic || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
export const hashtagsOf = (s = {}) => [...new Set((Array.isArray(s.hashtags) ? s.hashtags : []).map((t) => String(t).replace(/\s+/g, '').replace(/^#*/, '')).filter(Boolean).map((t) => `#${t}`))];
// 무료 요금제 음성은 출처 표기가 필요하다(2026-12-06 사용자 결정: 빠박이=타입캐스트, 썰=ElevenLabs, 둘 다 무료+출처). Edge·Google은 표기 없음
export const VOICE_CREDIT = { typecast: '음성: 타입캐스트(Typecast) https://typecast.ai', elevenlabs: 'Voice: ElevenLabs https://elevenlabs.io' };
export const voiceCredit = (provider) => VOICE_CREDIT[provider] || '';
export function uploadText(s = {}, credit = '') {
  return [
    '[영상 제목]', uploadTitle(s), '',
    '[영상 설명]', [String(s.description || '').trim(), credit && !String(s.description || '').includes(credit) ? credit : ''].filter(Boolean).join('\n\n'), '',
    '[해시태그]', hashtagsOf(s).join(' '),
    ...(s.sound ? ['', '[추천 사운드]', String(s.sound).trim()] : [])
  ].join('\n').trim() + '\n';
}
