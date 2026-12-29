import assert from 'node:assert/strict';
import { normalizeWeekdays, todayKeywords, normalizeQuery, toCandidates, sortCandidates, normalizePicks, reviewPack, qaMaterial, qaNotes, packEmpty, shopNotes, shopTopic, parseRss, relatedCandidates, relatedNotes, metaOf, productNo, MAX_PICKS, MAX_KEYWORDS } from './shopconnect.mjs';

// 요일표: 7칸, 문자열·배열 모두, 중복·빈 값 제거, 칸마다 상한
const wd = normalizeWeekdays(['', '가방, 모자 ,가방', ['  지갑 ', '', '지갑'], undefined, 'x'.repeat(99)]);
assert.equal(wd.length, 7);
assert.deepEqual(wd[0], []);
assert.deepEqual(wd[1], ['가방', '모자']);
assert.deepEqual(wd[2], ['지갑']);
assert.deepEqual(wd[3], []);
assert.equal(wd[4][0].length, 40);
assert.deepEqual(normalizeWeekdays(null), [[], [], [], [], [], [], []]);
assert.equal(normalizeWeekdays([Array.from({ length: 20 }, (_, i) => `k${i}`)])[0].length, MAX_KEYWORDS);
// 2026-12-21은 월요일, 2026-12-20은 일요일
assert.deepEqual(todayKeywords(wd, new Date(2026, 11, 21)), ['가방', '모자']);
assert.deepEqual(todayKeywords(wd, new Date(2026, 11, 20)), []);

assert.equal(normalizeQuery('  겨울   모자 '), '겨울 모자');
assert.throws(() => normalizeQuery('   '), /키워드/);

// 후보: 판매 중·제휴 켜짐·https 상품 주소만, 랭킹 순서 유지, 발급 링크는 naver.me만
const raw = [
  { id: 11, enabled: true, productStatus: 'SALE', productName: '볼캡 A', storeName: '바잘', brandStore: true, salePrice: 39000, discountedSalePrice: 29250, discountedRate: 25, commissionRate: 5, representativeProductImageUrl: 'https://img/a.jpg', otherProductImageUrls: ['https://img/a2.jpg', 'http://bad', 'https://img/a3.jpg', 'https://img/a4.jpg'], productUrl: 'https://smartstore.naver.com/main/products/1', shortenUrl: 'https://naver.me/abc', reviewInfo: { totalReviewCount: 2645, averageReviewScore: 4.75 } },
  { id: 12, enabled: true, productStatus: 'SALE', productName: '볼캡 B', storeName: 'S', salePrice: 10000, productUrl: 'https://smartstore.naver.com/main/products/2', shortenUrl: null, reviewInfo: { totalReviewCount: 15621, averageReviewScore: 4.72 } },
  { id: 13, enabled: false, productStatus: 'SALE', productName: '꺼짐', productUrl: 'https://x' },
  { id: 14, enabled: true, productStatus: 'OUTOFSTOCK', productName: '품절', productUrl: 'https://x' },
  { id: 15, enabled: true, productName: '이상한 주소', productUrl: 'javascript:alert(1)' },
  { id: 16, enabled: true, productName: '볼캡 C', productUrl: 'https://smartstore.naver.com/main/products/3', shortenUrl: 'https://evil.com/x', reviewInfo: { totalReviewCount: 10, averageReviewScore: 4.9 } }
];
const cands = toCandidates(raw);
assert.deepEqual(cands.map((c) => c.id), ['11', '12', '16']);
assert.deepEqual(cands[0], { id: '11', rank: 1, name: '볼캡 A', store: '바잘', brandStore: true, price: 39000, salePrice: 29250, discount: 25, commission: 5, image: 'https://img/a.jpg', images: ['https://img/a.jpg', 'https://img/a2.jpg', 'https://img/a3.jpg'], productUrl: 'https://smartstore.naver.com/main/products/1', link: 'https://naver.me/abc', rating: 4.75, reviews: 2645 });
assert.equal(cands[1].salePrice, 10000); // 할인가 없으면 판매가
assert.equal(cands[2].link, ''); // naver.me가 아닌 링크는 버린다
assert.deepEqual(toCandidates(null), []);

assert.deepEqual(sortCandidates(cands, 'rank').map((c) => c.id), ['11', '12', '16']);
assert.deepEqual(sortCandidates(cands, 'reviews').map((c) => c.id), ['12', '11', '16']);
assert.deepEqual(sortCandidates(cands, 'rating').map((c) => c.id), ['16', '11', '12']);
assert.deepEqual(cands.map((c) => c.id), ['11', '12', '16']); // 원본은 그대로

// 고르기
const picks = normalizePicks([{ id: '12', memo: ' 출근길 ' }, { id: 11 }], cands);
assert.deepEqual(picks.map((p) => [p.id, p.memo]), [['12', '출근길'], ['11', '']]);
assert.equal(picks[0].name, '볼캡 B');
assert.throws(() => normalizePicks([], cands), /골라/);
assert.throws(() => normalizePicks([{ id: '99' }], cands), /검색 결과에 없/);
assert.throws(() => normalizePicks([{ id: '11' }, { id: '11' }], cands), /두 번/);
assert.throws(() => normalizePicks(Array.from({ length: MAX_PICKS + 1 }, () => ({ id: '11' })), cands), /개까지/);

// 리뷰 묶음: 작성자·답글 버림, 같은 리뷰 한 번, 상한
const pack = reviewPack({
  summary: { productReviewInfo: { reviewCount: 100, averageReviewScore: 4.7, score5ReviewCount: 80, score4ReviewCount: 15, score1ReviewCount: 5 },
    reviewEvaluations: [{ reviewEvaluationName: '사이즈', reviewEvaluationValues: [{ reviewEvaluationValueName: '정사이즈예요', percent: 59 }, { reviewEvaluationValueName: '생각보다 커요', percent: 40 }] }, { reviewEvaluationName: '빈 것', reviewEvaluationValues: [] }] },
  tags: [{ representTagName: '깔끔해요' }, { representTagName: '' }, { representTagName: '편해요' }],
  pages: [{ contents: [
    { id: 1, reviewScore: 5, reviewType: 'AFTER_USE', productOptionContent: '색상: 네이비', reviewContent: '처음엔  뻣뻣\n했는데 부드러워져요', maskedWriterId: 'dhdu****', reviewComments: [{ commentContent: '감사' }] },
    { id: 1, reviewScore: 5, reviewContent: '중복' },
    { id: 2, reviewScore: 3, reviewContent: '' }
  ] }, { contents: [{ id: 3, reviewScore: 4, reviewContent: '무난해요' }] }]
}, 30);
assert.equal(pack.rating, 4.7);
assert.deepEqual(pack.scores, ['5점 80개', '4점 15개', '3점 0개', '2점 0개', '1점 5개']);
assert.deepEqual(pack.evaluations, [{ name: '사이즈', values: ['정사이즈예요 59%', '생각보다 커요 40%'] }]);
assert.deepEqual(pack.tags, ['깔끔해요', '편해요']);
assert.deepEqual(pack.reviews, [{ score: 5, option: '색상: 네이비', afterUse: true, text: '처음엔 뻣뻣 했는데 부드러워져요' }, { score: 4, option: '', afterUse: false, text: '무난해요' }]);
assert.ok(!JSON.stringify(pack).includes('dhdu'));
assert.equal(reviewPack({ pages: [{ contents: [{ id: 1, reviewContent: 'a' }, { id: 2, reviewContent: 'b' }] }] }, 1).reviews.length, 1);
assert.ok(packEmpty(reviewPack()));

// Q&A 근거: 주제별로 후기 문장을 뽑고(별점 낮은 후기부터), 옵션 값도 모은다
const qa = { reviews: [
  { score: 5, option: '컬러: 블랙 / 사이즈: M(55~66)', text: '배송 빨라요. 기장이 길어서 무릎 기장으로 바꿨어요!' },
  { score: 3, option: '컬러: 베이지 / 사이즈: XL(77~88)', text: '가슴이 벌어지니 옷핀으로 고정해야 하네요.' },
  { score: 5, option: '', text: '예뻐요' }
] };
const material = qaMaterial(qa);
assert.deepEqual(material.topics.map((x) => x.name), ['키·기장', '불편·주의']);
assert.ok(material.topics[0].quotes[0].includes('무릎 기장') && !material.topics[0].quotes[0].includes('배송'));
assert.deepEqual(material.options.find((o) => o.name === '사이즈').values, ['XL(77~88)', 'M(55~66)']);
assert.ok(qaMaterial({ reviews: [5, 1].map((score) => ({ score, option: '', text: '색상이 달라요' })) }).topics[0].quotes[0].startsWith('1점'));
assert.equal(qaNotes(null), '');
assert.equal(qaNotes({ reviews: [] }), '');
assert.ok(!packEmpty(pack));

// 글쓰기 지시
const item = { ...picks[1] };
const notes = shopNotes(item, { packFile: 'C:/tmp/review-pack.json', images: ['C:/tmp/1.jpg'] });
assert.ok(!notes.includes('수수료를 제공')); // 대가성 문구는 네이버가 자동으로(본문에 쓰지 않음)
assert.ok(notes.includes('대가성·제휴 문구') && notes.includes('쇼핑 커넥트 상품 카드'));
assert.ok(notes.includes('부드러울 것 같아요') && notes.includes('제목(필수') && notes.includes('데이트룩 추천') && notes.includes('마스코트'));
assert.ok(notes.includes('모델 폴더가 없어')); // modelDir 없으면 블로그 규칙으로
const withModel = shopNotes(item, { images: ['C:/tmp/1.jpg'], modelDir: 'D:/blog/model/me' });
assert.ok(withModel.includes('D:/blog/model/me') && withModel.includes('모델-설정.md') && withModel.includes('코디 예시'));
assert.ok(notes.includes('"오늘의 상품"') && notes.includes('가운데 정렬') && notes.includes('재활용 금지') && withModel.includes('장면 고정표'));
assert.ok(notes.includes('LOOK 1') && notes.includes('<blockquote class="quote line">') && notes.includes('Q&A') && notes.includes('댓글로 취향') && notes.includes('짧은 글귀') && withModel.includes('거울샷'));
assert.ok(shopNotes(item, { label: '내 라벨' }).includes('"내 라벨"'));
assert.ok(notes.includes('<div class="oglink" data-url="https://naver.me/abc">'));
assert.ok(notes.includes('C:/tmp/review-pack.json'));
assert.ok(shopNotes(item, { packFile: 'x', pack: qa }).includes('옷핀으로 고정'));
assert.ok(!notes.includes('답 하나 2줄')); // 예전에 '2~3줄'과 어긋나 AI가 짧게 썼다
assert.ok(notes.includes('C:/tmp/1.jpg'));
assert.ok(notes.includes('29,250원') && notes.includes('25% 할인'));
assert.ok(notes.includes('내돈내산'));
assert.ok(!notes.includes('장면 요청')); // 메모 없으면 줄 없음
assert.ok(!/소연|오덕|A\/|B\//.test(notes)); // 블로그 비종속
assert.ok(shopNotes({ ...item, memo: '카페에서' }, { empty: true }).includes('리뷰 자료를 모으지 못했다'));
assert.ok(shopNotes({ ...item, memo: '카페에서' }, {}).includes('장면 요청: 카페에서'));
assert.ok(notes.includes('같은 사진은 글 전체에서 한 번만'));
assert.ok(notes.includes('상품 모양 고정') && notes.includes('no hood') && notes.includes('"shopconnect": {"id":"11"'));
assert.equal(shopTopic(item), '쇼핑 커넥트 상품 글: 볼캡 A');

// 임시저장 때 쓸 상품 정보(meta.shopconnect)
assert.equal(productNo('https://smartstore.naver.com/main/products/12650067288?x=1'), '12650067288');
assert.equal(productNo('https://x'), '');
assert.deepEqual(metaOf({ ...item, link: 'https://naver.me/abc' }), { id: '11', name: '볼캡 A', link: 'https://naver.me/abc', productNo: '1' });

console.log('shopconnect.check ok');

// 함께 보면 좋은 글: RSS 읽기 → 후보(같은 상품 글 제외) → 지시
const rss = '<rss><channel><item><category><![CDATA[상품]]></category><title><![CDATA[블루보넷 쁘띠 목도리, 후기 633개]]></title><link><![CDATA[https://blog.naver.com/me/111?fromRss=true]]></link><guid>https://blog.naver.com/me/111</guid><tag><![CDATA[목도리,머플러]]></tag></item>'
  + '<item><category><![CDATA[이슈]]></category><title><![CDATA[지지율 31%]]></title><guid>https://blog.naver.com/me/222</guid></item>'
  + '<item><category><![CDATA[상품]]></category><title><![CDATA[캐시미어 니트 &amp; 코트]]></title><guid>https://blog.naver.com/me/333</guid><tag><![CDATA[니트]]></tag></item>'
  + '<item><title>나쁜 주소</title><guid>https://evil.example/1</guid></item></channel></rss>';
const posts = parseRss(rss);
assert.deepEqual(posts.map((p) => p.link), ['https://blog.naver.com/me/111', 'https://blog.naver.com/me/222', 'https://blog.naver.com/me/333']);
assert.equal(posts[2].title, '캐시미어 니트 & 코트');
assert.equal(parseRss(rss.replace('<guid>', '<pubDate>Fri, 25 Dec 2026 23:30:00 +0000</pubDate><guid>'))[0].date, '2026-12-26'); // 한국 날짜
const rel = relatedCandidates(posts, { name: '미니 캐시미어 쁘띠 목도리', store: '블루보넷bluebonnet' });
assert.deepEqual(rel.map((p) => p.link), ['https://blog.naver.com/me/333', 'https://blog.naver.com/me/222']); // 같은 상품 글 빠짐, 겹치는 낱말 순
assert.equal(relatedNotes([]), '');
const rn = shopNotes(item, { related: rel });
assert.ok(rn.includes('함께 보면 좋은 글') && rn.includes('<div class="oglink" data-url="https://blog.naver.com/me/333">'));
assert.ok(!shopNotes(item, {}).includes('blog.naver.com/me'));
console.log('related ok');
