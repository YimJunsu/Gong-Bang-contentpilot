// 쇼핑 커넥트: 키워드(직접 또는 요일별) → 브랜드 커넥트 상품 후보 → 고른 상품마다 링크 발급·리뷰 모음·글쓰기 지시.
// 파일·네트워크를 만지지 않는다(검사: shopconnect.check.mjs). 브라우저 쪽은 naver.mjs shopSearch·shopIssueLink·shopReviews
// 설계: docs/superpowers/specs/2026-12-17-쇼핑커넥트-design.md

export const MAX_PICKS = 5; // 한 번에 글로 만들 상품
export const MAX_KEYWORDS = 10; // 요일마다 키워드
export const SHOW = 30; // 화면에 보여 줄 후보
export const DAYS = ['일', '월', '화', '수', '목', '금', '토']; // Date.getDay() 순서
export const NOTICE = '※ 이 포스팅은 네이버 쇼핑 커넥트 활동의 일환으로, 판매 발생 시 수수료를 제공받습니다.';

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// 요일표: 7칸(일~토) 배열, 칸마다 키워드 목록. 문자열("가방, 모자")도 받는다
export function normalizeWeekdays(raw) {
  const src = Array.isArray(raw) ? raw : [];
  return DAYS.map((_, i) => {
    const v = src[i];
    const list = Array.isArray(v) ? v : String(v ?? '').split(/[,\n]/);
    return [...new Set(list.map((k) => clean(k, 40)).filter(Boolean))].slice(0, MAX_KEYWORDS);
  });
}
export const todayKeywords = (weekdays, date = new Date()) => normalizeWeekdays(weekdays)[date.getDay()];

export function normalizeQuery(v) {
  const q = clean(v, 40);
  if (!q) throw new Error('검색할 키워드를 넣어 주세요');
  return q;
}

// 브랜드 커넥트 search-by-query 응답 한 줄 → 화면·작업에서 쓰는 후보. 판매 중이 아니거나 제휴가 꺼진 상품은 뺀다
// (2026-12-17 정찰: data[].{id, enabled, commissionRate, storeName, brandStore, productName, salePrice, discountedSalePrice,
//  discountedRate, representativeProductImageUrl, otherProductImageUrls, productUrl, productStatus, shortenUrl, reviewInfo})
export function toCandidates(data) {
  return (Array.isArray(data) ? data : [])
    .filter((p) => p && p.id && p.enabled !== false && (p.productStatus || 'SALE') === 'SALE' && /^https:\/\//.test(p.productUrl || ''))
    .map((p, rank) => ({
      id: String(p.id),
      rank: rank + 1,
      name: clean(p.productName, 120),
      store: clean(p.storeName, 40),
      brandStore: Boolean(p.brandStore),
      price: Number(p.salePrice) || 0,
      salePrice: Number(p.discountedSalePrice) || Number(p.salePrice) || 0,
      discount: Number(p.discountedRate) || 0,
      commission: Number(p.commissionRate) || 0,
      image: p.representativeProductImageUrl || '',
      images: [p.representativeProductImageUrl, ...(p.otherProductImageUrls || [])].filter((u) => /^https:\/\//.test(u || '')).slice(0, 3),
      productUrl: p.productUrl,
      link: /^https:\/\/naver\.me\//.test(p.shortenUrl || '') ? p.shortenUrl : '',
      rating: Number(p.reviewInfo?.averageReviewScore) || 0,
      reviews: Number(p.reviewInfo?.totalReviewCount) || 0
    }));
}

// 화면 정렬: 네이버 랭킹(받은 순서) / 리뷰 많은 순 / 별점 순(같으면 리뷰 많은 쪽)
export function sortCandidates(list, by = 'rank') {
  const out = [...list];
  if (by === 'reviews') out.sort((a, b) => b.reviews - a.reviews || a.rank - b.rank);
  else if (by === 'rating') out.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews || a.rank - b.rank);
  else out.sort((a, b) => a.rank - b.rank);
  return out;
}

// 화면에서 고른 상품: 마지막 검색 결과에 있는 것만, 최대 5개, 장면 메모 300자
export function normalizePicks(raw, candidates) {
  const list = Array.isArray(raw) ? raw : [];
  if (!list.length) throw new Error('글로 만들 상품을 골라 주세요');
  if (list.length > MAX_PICKS) throw new Error(`한 번에 ${MAX_PICKS}개까지 고를 수 있습니다`);
  const byId = new Map((candidates || []).map((c) => [c.id, c]));
  const seen = new Set();
  return list.map((p) => {
    const id = String(p?.id ?? '');
    const found = byId.get(id);
    if (!found) throw new Error('고른 상품이 검색 결과에 없습니다. 다시 검색해 주세요');
    if (seen.has(id)) throw new Error('같은 상품을 두 번 골랐습니다');
    seen.add(id);
    return { ...found, memo: clean(p.memo, 300) };
  });
}

// 상품 페이지가 부르는 리뷰 응답 셋 → AI에 넘길 작은 묶음. 작성자·사진·판매자 답글은 버린다
// summary: product-summary 응답, tags: summary-tag 응답, pages: query-pages 응답들
export function reviewPack({ summary, tags, pages } = {}, max = 30) {
  const info = summary?.productReviewInfo || {};
  const evaluations = (summary?.reviewEvaluations || []).map((e) => ({
    name: e.reviewEvaluationName,
    values: (e.reviewEvaluationValues || []).map((v) => `${v.reviewEvaluationValueName} ${v.percent}%`)
  })).filter((e) => e.name && e.values.length);
  const seen = new Set();
  const reviews = [];
  for (const page of pages || []) {
    for (const r of page?.contents || []) {
      const text = clean(r.reviewContent, 600);
      if (!text || seen.has(r.id ?? text)) continue;
      seen.add(r.id ?? text);
      reviews.push({ score: Number(r.reviewScore) || 0, option: clean(r.productOptionContent, 60), afterUse: r.reviewType === 'AFTER_USE', text });
    }
  }
  return {
    rating: Number(info.averageReviewScore) || 0,
    count: Number(info.reviewCount) || 0,
    scores: info.reviewCount ? [5, 4, 3, 2, 1].map((s) => `${s}점 ${info[`score${s}ReviewCount`] || 0}개`) : [],
    evaluations,
    tags: (Array.isArray(tags) ? tags : []).map((t) => t.representTagName).filter(Boolean).slice(0, 20),
    reviews: reviews.slice(0, max)
  };
}
export const packEmpty = (pack) => !pack?.reviews?.length && !pack?.tags?.length && !pack?.evaluations?.length;

export const shopTopic = (item) => `쇼핑 커넥트 상품 글: ${item.name}`;

// write 작업의 요청사항. 블로그 분류·경로·모델 이름을 가정하지 않는다(착용 모델은 폴더 규칙에서)
export function shopNotes(item, { packFile = '', images = [], empty = false } = {}) {
  const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
  const lines = [
    '[네이버 쇼핑 커넥트 상품 글]',
    `- 상품: ${item.name} / 판매처: ${item.store}${item.brandStore ? '(브랜드 스토어)' : ''} / 판매가 ${won(item.salePrice)}${item.discount ? ` (정가 ${won(item.price)}에서 ${item.discount}% 할인, 가격은 바뀔 수 있다고 적는다)` : ''}`,
    `- 리뷰 ${item.reviews.toLocaleString('ko-KR')}개 · 평균 별점 ${item.rating}`,
    `- 상품 페이지: ${item.productUrl}`,
    '- 글의 주제와 제목은 이 정확한 상품명(브랜드·모델)을 기준으로 정한다.',
    empty
      ? `- 리뷰 자료를 모으지 못했다. 상품 페이지를 직접 열어 리뷰를 확인하고, 그것도 못 하면 위 별점·리뷰 수와 상품 정보만으로 쓴다. 착용감·사이즈 같은 체감은 지어내지 않는다.`
      : `- 리뷰 자료: ${packFile} — 직접 열어 읽는다(rating·count·scores=별점 분포, evaluations=사이즈·착용감 같은 평가 비율, tags=리뷰 요약 태그, reviews=리뷰 본문). 여러 리뷰에서 반복되는 장점·아쉬운 점만 "후기에서는 ~라는 반응이 많았어요"처럼 쓰고, 비율·개수는 자료에 있는 숫자만 쓴다. 리뷰 문장을 그대로 길게 옮기지 않는다.`,
    '- 직접 써 본 상품이 아니다. "내돈내산", "제가 써 보니", "입어 봤다"처럼 직접 경험한 것처럼 쓰지 않는다(블로그 규칙에 직접 경험 전제가 있어도 이 지시를 따른다).',
    '- 다른 구매자의 닉네임·아이디·리뷰 사진은 본문에 싣지 않는다.',
    images.length
      ? `- 판매처 공식 상품 사진(서버가 받아 둠):\n${images.map((f) => `  - ${f}`).join('\n')}\n  본문에 상품 사진으로 1~2장까지 그대로 쓸 수 있다(규칙대로 webp로 바꿔 assets에, 캡션 끝에 "사진: ${item.store} 스토어"). 착용·사용 장면 이미지를 만들 때 상품의 모양·색·로고를 이 사진과 똑같이 맞추는 참고로 쓴다.`
      : '- 상품 사진을 받지 못했다. 상품 페이지의 대표 사진을 참고한다.',
    '- 이 폴더 규칙에 착용 모델(착용샷·사용 장면) 기준이 있으면 그대로 따라, 그 모델이 이 상품을 입거나 쓰는 장면 이미지를 만든다. 상품은 위 사진과 같은 디자인이어야 한다. 규칙에 착용 모델이 없으면 생략한다.',
    item.memo ? `- 착용·사용 장면 요청: ${item.memo}` : '',
    `- 글 맨 첫 문단(썸네일 아래)에 아래 문구를 그대로 넣는다(규칙에 고지 위치가 따로 있으면 규칙을 따른다):\n${NOTICE}`,
    `- 글 끝(마무리 문구 뒤, 해시태그 앞)에 이 링크 카드를 1개 넣는다. 주소를 바꾸거나 다른 상품 링크를 넣지 않는다: <div class="oglink" data-url="${item.link}"><a href="${item.link}">${item.name}</a></div>`,
    '- 제휴 표시 해시태그(#쇼핑커넥트 등)는 넣지 않는다.'
  ];
  return lines.filter(Boolean).join('\n');
}
