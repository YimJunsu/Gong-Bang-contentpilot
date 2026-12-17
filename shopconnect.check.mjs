import assert from 'node:assert/strict';
import { normalizeWeekdays, todayKeywords, normalizeQuery, toCandidates, sortCandidates, normalizePicks, reviewPack, packEmpty, shopNotes, shopTopic, NOTICE, MAX_PICKS, MAX_KEYWORDS } from './shopconnect.mjs';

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
assert.ok(!packEmpty(pack));

// 글쓰기 지시
const item = { ...picks[1] };
const notes = shopNotes(item, { packFile: 'C:/tmp/review-pack.json', images: ['C:/tmp/1.jpg'] });
assert.ok(notes.includes(NOTICE));
assert.ok(notes.includes('<div class="oglink" data-url="https://naver.me/abc">'));
assert.ok(notes.includes('C:/tmp/review-pack.json'));
assert.ok(notes.includes('C:/tmp/1.jpg'));
assert.ok(notes.includes('29,250원') && notes.includes('25% 할인'));
assert.ok(notes.includes('내돈내산'));
assert.ok(!notes.includes('장면 요청')); // 메모 없으면 줄 없음
assert.ok(!/소연|오덕|A\/|B\//.test(notes)); // 블로그 비종속
assert.ok(shopNotes({ ...item, memo: '카페에서' }, { empty: true }).includes('리뷰 자료를 모으지 못했다'));
assert.ok(shopNotes({ ...item, memo: '카페에서' }, {}).includes('장면 요청: 카페에서'));
assert.equal(shopTopic(item), '쇼핑 커넥트 상품 글: 볼캡 A');

console.log('shopconnect.check ok');
