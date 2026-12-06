import assert from 'node:assert/strict';
import { isCoupangUrl, normalizeItems, productNotes, productTopic, MAX_ITEMS, MAX_SHOTS, NOTICE } from './products.mjs';

// 쿠팡 주소 판별: 쿠팡 본 주소·짧은 주소·하위 도메인만
for (const ok of ['https://link.coupang.com/a/hVp8gsd1Q4', 'https://www.coupang.com/vp/products/9063209719', 'http://coupang.com/x', 'https://coupa.ng/abc', ' https://m.coupang.com/vm/products/1 ']) assert.ok(isCoupangUrl(ok), ok);
for (const bad of ['', 'abc', 'https://evilcoupang.com/a', 'https://coupang.com.evil.kr/a', 'https://example.com/?u=coupang.com', 'ftp://coupang.com/a', 'javascript:alert(1)', 'https://coupa.ng.evil.com']) assert.ok(!isCoupangUrl(bad), bad);

// 줄 검증·정리
const rows = normalizeItems([{ url: ' https://link.coupang.com/a/x1 ', note: '  네이비가 차분해요 ', option: '네이비/M', tried: 1, files: ['C:/a.png', '', 5] }, { url: 'https://coupa.ng/y2' }]);
assert.deepEqual(rows[0], { url: 'https://link.coupang.com/a/x1', note: '네이비가 차분해요', option: '네이비/M', tried: true, files: ['C:/a.png'] });
assert.deepEqual(rows[1], { url: 'https://coupa.ng/y2', note: '', option: '', tried: false, files: [] });
assert.equal(normalizeItems([{ url: 'https://coupa.ng/y', note: 'x'.repeat(999) }])[0].note.length, 300);
assert.throws(() => normalizeItems([]), /한 줄 이상/);
assert.throws(() => normalizeItems('x'), /한 줄 이상/);
assert.throws(() => normalizeItems(Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ url: `https://coupa.ng/${i}` }))), /개까지/);
assert.throws(() => normalizeItems([{ url: 'https://coupa.ng/a' }, { url: '' }]), /2번째 줄: 쿠팡 링크/);
assert.throws(() => normalizeItems([{ url: 'https://example.com/a' }]), /1번째 줄: 쿠팡 주소/);
assert.throws(() => normalizeItems([{ url: 'https://coupa.ng/a' }, { url: 'https://coupa.ng/a' }]), /2번째 줄: 같은 링크/);
assert.throws(() => normalizeItems([{ url: 'https://coupa.ng/a', files: Array(MAX_SHOTS + 1).fill('f.png') }]), /캡처는 4장/);

// 프롬프트 지시: 링크·고지·링크 카드·상품명 규칙은 항상, 직접 써 봤는지에 따라 소감 취급이 갈린다
const tried = productNotes({ ...rows[0] });
assert.ok(tried.includes('https://link.coupang.com/a/x1') && tried.includes(NOTICE), '링크·고지 문구');
assert.ok(tried.includes('<div class="oglink" data-url="https://link.coupang.com/a/x1">'), '링크 카드');
assert.ok(tried.includes('FAIL: 상품 정보를 읽지 못함'), '못 읽으면 지어내지 않고 실패');
assert.ok(tried.includes('다른 구매자의 후기') && tried.includes('C:/a.png') === false, '캡처가 있으면 후기 화면은 본문에 싣지 않는다(경로는 write 작업이 따로 넘긴다)');
assert.ok(tried.includes('내가 직접 써 본 경험') && tried.includes('"네이비가 차분해요"') && tried.includes('네이비/M'));
assert.ok(!tried.includes('내돈내산'), '직접 써 본 경우엔 경험 부정 지시가 없다');
const untried = productNotes(rows[1]);
assert.ok(untried.includes('직접 써 보지 않은 상품') && untried.includes('내돈내산') && untried.includes('후기에서는'), '안 써 봤으면 경험 단정 금지');
assert.ok(untried.includes('첨부한 캡처는 없다') && untried.includes('한줄 소감은 없다'));
assert.ok(!untried.includes('내가 직접 써 본 경험'));
assert.ok(productNotes({ ...rows[1], tried: true }).includes('소감은 없으므로'), '직접 써 봤는데 소감이 없으면 체감을 지어내지 않는다');
assert.ok(productTopic(rows[0]).includes(rows[0].url));
// 블로그 종속 문구가 없다(분류 A/B/C·특정 모델 이름을 박지 않는다)
assert.ok(!/소연|오덕|\bB\b|\bA\b|분류 ?[ABC]/.test(tried + untried), '블로그 비종속');

console.log('products.check ok');
