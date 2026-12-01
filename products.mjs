// 오늘의 상품: 쿠팡 링크 + 한줄 소감으로 상품 후기 글을 쓸 때의 입력 검증·글쓰기 지시. 파일·네트워크를 만지지 않는다(검사: products.check.mjs)
// 설계: docs/superpowers/specs/2026-12-01-오늘의상품-design.md

export const MAX_ITEMS = 10; // 한 번에 넣을 수 있는 상품 줄
export const MAX_SHOTS = 4; // 줄마다 붙여넣을 캡처
export const NOTICE = '※ 이 포스팅은 쿠팡 파트너스 활동의 일환으로,\n이에 따른 일정액의 수수료를 제공받습니다.';

// 쿠팡 주소만(coupang.com과 그 하위 도메인, 짧은 주소 coupa.ng). 'evilcoupang.com' 같은 닮은 주소는 거른다
export function isCoupangUrl(value) {
  try {
    const u = new URL(String(value).trim());
    return /^https?:$/.test(u.protocol) && (u.hostname === 'coupa.ng' || u.hostname === 'coupang.com' || u.hostname.endsWith('.coupang.com'));
  } catch { return false; }
}

// 화면에서 온 줄을 검사해 깨끗하게 만든다. 잘못되면 몇 번째 줄인지 알려 주며 멈춘다
export function normalizeItems(raw) {
  const list = Array.isArray(raw) ? raw : [];
  if (!list.length) throw new Error('상품을 한 줄 이상 넣어 주세요');
  if (list.length > MAX_ITEMS) throw new Error(`한 번에 ${MAX_ITEMS}개까지 넣을 수 있습니다`);
  const seen = new Set();
  return list.map((r, i) => {
    const n = `${i + 1}번째 줄`;
    const url = String(r?.url || '').trim();
    if (!url) throw new Error(`${n}: 쿠팡 링크를 넣어 주세요`);
    if (!isCoupangUrl(url)) throw new Error(`${n}: 쿠팡 주소(coupang.com, link.coupang.com, coupa.ng)만 넣을 수 있습니다`);
    if (seen.has(url)) throw new Error(`${n}: 같은 링크가 위에 또 있습니다`);
    seen.add(url);
    const files = Array.isArray(r.files) ? r.files.filter((f) => typeof f === 'string' && f) : [];
    if (files.length > MAX_SHOTS) throw new Error(`${n}: 캡처는 ${MAX_SHOTS}장까지 붙일 수 있습니다`);
    return { url, note: String(r.note || '').trim().slice(0, 300), option: String(r.option || '').trim().slice(0, 60), tried: Boolean(r.tried), files };
  });
}

// write 작업의 주제. 상품명은 AI가 상품 페이지에서 정한다
export const productTopic = (item) => `쿠팡 상품 후기: ${item.url}`;

// write 작업의 요청사항(notes)으로 넘기는 상품 후기 지시. 블로그 분류·경로를 가정하지 않는다
export function productNotes(item) {
  const { url, note, option, tried, files } = item;
  const lines = [
    '[쿠팡 파트너스 상품 후기 글]',
    `- 상품 링크: ${url} — 이 링크를 직접 열어 상품명·가격·옵션·구성·대표 이미지를 확인한다. 열리지 않으면(접근 거부 등) 첨부한 캡처만으로 쓴다. 링크도 캡처도 읽지 못하면 내용을 지어내지 말고, 글을 만들지 말고, POST_DIR 대신 "FAIL: 상품 정보를 읽지 못함" 한 줄만 출력한다.`,
    '- 글의 주제와 제목은 상품 페이지에서 확인한 정확한 상품명으로 정한다.',
    files.length
      ? '- 첨부한 사진은 쿠팡 상품·후기 화면 캡처다. 직접 열어 상품·옵션·가격을 읽는다. 본문 사진은 상품 대표 화면(상품 사진)만 쓰고, 다른 구매자의 후기·닉네임·별점 화면은 본문에 싣지 않는다. 후기에서 반복되는 체감은 블로그 규칙의 후기 체감 반영 기준대로만 쓴다.'
      : '- 첨부한 캡처는 없다. 상품 페이지에서 읽은 정보만 쓴다.',
    '- 의류·신발·가방·모자 같은 패션 상품이면 이 폴더 규칙에 착용 모델(착용샷) 기준이 있을 때 그대로 따라 착용샷을 만든다. 없으면 생략한다.',
    `- 글 맨 첫 줄(썸네일 아래 첫 문단)에 아래 고지 문구를 그대로 넣는다(규칙에 고지 위치가 따로 있으면 규칙을 따른다):\n${NOTICE}`,
    `- 글 끝(마무리 문구 뒤, 해시태그 앞)에 이 상품 링크 카드를 1개 넣는다: <div class="oglink" data-url="${url}"><a href="${url}">상품명 | 쿠팡</a></div>`,
    '- 제휴 표시 해시태그(#쿠팡파트너스 등)는 넣지 않는다.'
  ];
  if (option) lines.push(`선택한 옵션(색·사이즈): ${option}`);
  if (tried) {
    lines.push(note ? `한줄 소감(내가 직접 써 본 경험이다 — 1순위로 반영하고 1인칭으로 쓴다): "${note}"` : '직접 써 본 상품이다. 다만 따로 적은 소감은 없으므로 체감·평가는 지어내지 않는다.');
  } else {
    lines.push(
      note ? `한줄 소감(직접 써 본 것은 아니다 — 후기와 상품 정보를 보고 느낀 점이다): "${note}"` : '한줄 소감은 없다.',
      '직접 써 보지 않은 상품이다. "내돈내산", "제 돈으로 샀다", "입어 봤다"처럼 직접 경험한 것처럼 쓰지 않는다(블로그 규칙에 직접 경험 전제가 있어도 이 지시를 따른다). 착용감·사이즈·두께 같은 체감은 후기에서 반복해 나온 것만 "후기에서는 ~라는 반응이 많았어요"처럼 쓴다.'
    );
  }
  return lines.join('\n');
}
