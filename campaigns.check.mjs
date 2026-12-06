// node campaigns.check.mjs — 공개 목록 파싱, 조회, 저장, 차단 자체 검사 (외부 요청 없음)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseDinner, parseGangnam, parseDailyview, parseSeoulouba, parseCometoplay, parseLocation, addressCandidates, normalizeCampaign, allowedByRobots, safeDetailUrl, queryCampaigns, createCampaignService } from './campaigns.mjs';

const now = Date.parse('2026-11-04T09:00:00Z');
const dinnerHtml = `<div class="qz-dq-card campaign qz-button fluid">
<a class="qz-dq-card__link" href="/taste/123"><img src="https://img.example/a.webp" alt="[서울 강남] 커피 &amp; 케이크"></a>
<div class="qz-dq-card__badge-row"><strong>카페</strong></div>
<p class="qz-caption-kr color-placeholder ellipsis w-500">2인 디저트 제공</p>
<p class="dday"><strong><span>3</span>일 남음</strong></p><p class="apply_badge">신청 0 / 5</p></div>
<div class="qz-dq-card campaign"><a href="/taste/124"><img alt="[릴스] 다른 캠페인"></a><i class="qz_b_reels"></i><p>2일 남음 신청 10 / 2</p></div>`;
const gangnamHtml = `<li class='list_item' data-product='77'><div class='imgArea'><a href='/cp/?id=77'><img src='//img.example/t.jpg'></a></div>
<div class='textArea'><dl><em class='blog'>Blog</em><em class='type'>방문형</em><em class='day_c'>오늘 마감</em>
<dt class='tit'><a href='/cp/?id=77'>[서울 송파] 파스타</a></dt><dd class='sub_tit'>식사권 5만원</dd></dl>
<span class='numb'><b>신청 1,234</b> / 모집 10</span></div></li>
<li class='list_item' data-product='78'><em class='instagram'>Instagram</em><dt class='tit'><a href='/cp/?id=78'>인스타 전용</a></dt></li>`;
const dinner = parseDinner(dinnerHtml);
assert.equal(dinner.length, 1, '릴스 전용은 제외한다');
assert.equal(parseDinner(dinnerHtml.split('<div class="qz-dq-card campaign">')[0] + '<footer><i class="qz_b_clip"></i></footer>').length, 1, '페이지 바닥의 아이콘은 공고 채널 판단에 쓰지 않는다');
const a = normalizeCampaign('dinnerqueen', dinner[0], now);
assert.equal(a.title, '[서울 강남] 커피 & 케이크');
assert.deepEqual(a.region, { sido: '서울', sigungu: '강남구', raw: '서울 강남' });
assert.equal(a.applicantCount, 0, '신청 0을 미공개와 구분한다');
assert.equal(a.category, 'CAFE');
assert.equal(a.applyEndAt, '2026-11-07T14:59:59.999Z');
const gangnam = parseGangnam(gangnamHtml);
assert.equal(gangnam.length, 1);
const b = normalizeCampaign('gangnam', gangnam[0], now);
assert.equal(b.recruitCount, 10);
assert.equal(b.applicantCount, 1234);
assert.equal(b.thumbnailUrl, 'https://img.example/t.jpg');
assert.equal(b.applyEndAt, '2026-11-04T14:59:59.999Z');
assert.equal(normalizeCampaign('dinnerqueen', parseDinner(dinnerHtml.replace('<span>3</span>일 남음', '선정중'))[0], now).status, 'CLOSED', '선정 단계의 공고는 모집 중으로 표시하지 않는다');
assert.equal(normalizeCampaign('dinnerqueen', { ...dinner[0], regionRaw: '강남역' }, now).region.sigungu, '강남구');
assert.equal(normalizeCampaign('dinnerqueen', { ...dinner[0], regionRaw: '경기 성남', title: '[경기 성남] 식당' }, now).region.sigungu, '성남시');
assert.equal(normalizeCampaign('dinnerqueen', { ...dinner[0], regionRaw: '대구 달서' }, now).region.sigungu, '달서구');
assert.equal(normalizeCampaign('dinnerqueen', { ...dinner[0], regionRaw: '부산 기장' }, now).region.sigungu, '기장군');
assert.equal(normalizeCampaign('dinnerqueen', { ...dinner[0], regionRaw: '경기 광주' }, now).region.sigungu, '광주시');
assert.equal(normalizeCampaign('dinnerqueen', { ...dinner[0], regionRaw: '경기 양평' }, now).region.sigungu, '양평군');
assert.equal(normalizeCampaign('dinnerqueen', { ...dinner[0], type: 'DELIVERY' }, now).region.sido, null);
assert.equal(normalizeCampaign('dinnerqueen', { ...dinner[0], dDay: null }, now).applyEndAt, null, '마감 미공개를 임의로 정하지 않는다');

assert.equal(allowedByRobots('User-agent: *\nDisallow: /\nAllow: /$', '/'), true);
assert.equal(allowedByRobots('User-agent: *\nDisallow: /\nAllow: /$', '/campaign/'), false);
assert.equal(allowedByRobots('User-agent: *\nDisallow: /cp/?id=77', '/cp/?id=77'), false);
assert.equal(allowedByRobots('User-agent: *\nDisallow: /cp/?id=77', '/cp/?id=78'), true);
assert.equal(allowedByRobots('User-agent: ContentPilot\nDisallow: /\nUser-agent: *\nAllow: /', '/taste'), false);
assert.equal(allowedByRobots('User-agent: *\nDisallow:', '/taste'), true);
assert.ok(safeDetailUrl(a));
for (const url of ['https://dinnerqueen.net.evil.com/taste/1', 'https://evil.com/', 'javascript:alert(1)', 'https://user:pass@dinnerqueen.net/taste/1', 'http://dinnerqueen.net/taste/1', 'https://dinnerqueen.net:444/taste/1']) {
  assert.throws(() => safeDetailUrl({ ...a, detailUrl: url }), /주소/);
}

const c = { ...a, id: 'dinnerqueen-other', title: '배송 캠페인', type: 'DELIVERY', region: { sido: null, sigungu: null, raw: '' }, point: 5000, applicantCount: null };
const store = { items: { [a.id]: a, [b.id]: b, [c.id]: c }, bookmarks: [a.id], sources: {} };
const q = (s) => queryCampaigns(store, new URLSearchParams(s), now);
assert.equal(q('').totalElements, 3);
assert.equal(q('sido=서울&sigungu=강남구').totalElements, 1);
assert.equal(q('q=커피&category=CAFE&source=dinnerqueen').totalElements, 1);
assert.equal(q('endWithin=0').totalElements, 1, '오늘 마감은 한국 날짜 기준이다');
assert.equal(q('hasPoint=true').content[0].id, c.id);
assert.equal(q('bookmarked=true').totalElements, 1);
assert.equal(q('sort=competition').content.at(-1).id, c.id, '경쟁률 미공개는 뒤로 보낸다');
assert.equal(q('sort=recruit').content[0].id, b.id);
assert.equal(q('size=1&page=1').content.length, 1);
assert.equal(q('page=Infinity&size=-1').page, 0);
assert.equal(queryCampaigns(store, new URLSearchParams(), now + 7 * 86400_000).totalElements, 0);
assert.equal(queryCampaigns(store, new URLSearchParams('includeClosed=true'), now + 7 * 86400_000).totalElements, 3);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campaign-check-'));
const file = path.join(dir, 'campaigns.json');
let mode = 'ok';
let clock = now;
const calls = [];
const fetcher = async (url) => {
  calls.push(url);
  if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
  if (mode === 'blocked') return new Response('blocked', { status: 429 });
  if (url.includes('/policy')) return new Response('<p>서비스 이용약관</p>');
  // 첫 페이지에는 한 건, 다음 페이지에는 명시적인 빈 목록이 온다.
  return new Response(url.includes('taste_list') ? JSON.stringify({ layout: '', has_next: false }) : dinnerHtml);
};
try {
  const service = createCampaignService(file, { fetcher, pause: async () => {}, now: () => clock });
  await service.refresh('dinnerqueen');
  assert.equal(service.list(new URLSearchParams()).totalElements, 1);
  const firstSeen = service.list(new URLSearchParams()).content[0].firstSeenAt;
  service.bookmark(a.id, true);
  clock += 180_000;
  await service.refresh('dinnerqueen');
  assert.equal(service.list(new URLSearchParams()).totalElements, 1, '중복 공고는 갱신한다');
  assert.equal(service.list(new URLSearchParams()).content[0].firstSeenAt, firstSeen);
  assert.equal(service.list(new URLSearchParams()).content[0].bookmarked, true);
  const restored = createCampaignService(file, { fetcher, pause: async () => {}, now: () => clock });
  assert.equal(restored.list(new URLSearchParams('bookmarked=true')).totalElements, 1, '재시작 후 즐겨찾기 유지');
  const before = calls.length;
  await service.refresh('seoulouba');
  assert.equal(calls.length, before, '수집 금지 사이트는 요청하지 않는다');
  mode = 'blocked'; clock += 180_000;
  await service.refresh('dinnerqueen');
  assert.equal(service.sources().find(s => s.id === 'dinnerqueen').enabled, false, '429 즉시 수집 중지');
  assert.equal(service.list(new URLSearchParams()).totalElements, 1, '차단되어도 기존 데이터 유지');
  service.toggle('dinnerqueen', false);
  assert.equal(service.list(new URLSearchParams()).totalElements, 0, '사용자가 비활성화한 출처의 공고는 숨긴다');

  const cancelCalls = [];
  let cancelling;
  cancelling = createCampaignService(path.join(dir, 'cancel.json'), {
    now: () => clock,
    fetcher: async (url) => { cancelCalls.push(url); return new Response('User-agent: *\nAllow: /'); },
    pause: async () => { cancelling.toggle('dinnerqueen', false); }
  });
  await cancelling.refresh('dinnerqueen');
  assert.equal(cancelCalls.length, 1, '요청 대기 중 끄면 다음 요청을 보내지 않는다');

  const queueCalls = [];
  let queued;
  queued = createCampaignService(path.join(dir, 'queued.json'), {
    now: () => clock, pause: async () => {},
    fetcher: async url => {
      queueCalls.push(url);
      if (url.endsWith('/robots.txt')) { queued.toggle('gangnam', false); return new Response('User-agent: *\nAllow: /'); }
      if (url.includes('/policy')) return new Response('서비스 이용약관');
      return new Response(url.includes('taste_list') ? JSON.stringify({ layout: '', has_next: false }) : dinnerHtml);
    }
  });
  await queued.refresh();
  assert.equal(queueCalls.some(url => url.includes('xn--939au0g4vj8sq.net')), false, '대기 중에 끈 출처는 robots 요청도 보내지 않는다');

  mode = 'ok';
  const partialFile = path.join(dir, 'partial.json');
  fs.writeFileSync(partialFile, JSON.stringify({ ...store, logs: [], sources: { dinnerqueen: { lastFetched: 10 } } }));
  const partial = createCampaignService(partialFile, { fetcher, pause: async () => {}, now: () => clock });
  await partial.refresh('dinnerqueen');
  assert.equal(partial.status().logs[0].result, 'PARTIAL');
  assert.equal(partial.list().totalElements, 3, '급감 시 신규 목록으로 기존 공고를 덮어쓰지 않는다');
  assert.equal(partial.list(new URLSearchParams('bookmarked=true')).totalElements, 1, '실패해도 즐겨찾기는 보존한다');

  const goneFile = path.join(dir, 'gone.json');
  fs.writeFileSync(goneFile, JSON.stringify({ ...store, logs: [], sources: {} }));
  const gone = createCampaignService(goneFile, { fetcher, pause: async () => {}, now: () => clock });
  await gone.refresh('dinnerqueen');
  assert.equal(gone.list().totalElements, 3, '한 번 안 보인 공고는 유지한다');
  clock += 25 * 3600_000;
  await gone.refresh('dinnerqueen');
  assert.equal(gone.list().content.some(item => item.id === c.id), false, '전체 목록에서 24시간 이상 사라진 공고는 숨긴다');
  assert.equal(gone.list(new URLSearchParams('includeClosed=true')).content.find(item => item.id === c.id).status, 'GONE');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
// 2026-12-06: 새 사이트 두 곳·위치 읽기·지도/거리 조회
const dvHtml = `<li>
	<div class="box"><div class="thumb"><a href="review_campaign.php?cp_id=11"><img src="./data/campaign/thumb/a.jpg" class="it_img" alt="x"></a></div>
<a href="review_campaign.php?cp_id=11"><div class="it_info"><div class="sns_info"><span class="sns blog">블로그</span></div>
<span class="it_name">[부산 강서구] 양하대교</span><span class="it_description">#명지맛집</span>
<div class="option"><span class="txt_num dday">5일 남음</span><span>신청<b>3</b> / 모집<b>5</b></span></div><div class="option2"><span>방문형</span></div></div></a></div></li>
<li>
	<div class="box"><a href="review_campaign.php?cp_id=12"></a><span class="sns instagram">인스타</span><span class="it_name">인스타</span></div></li>`;
const dv = parseDailyview(dvHtml);
assert.equal(dv.length, 1, '데일리뷰: 블로그 공고만');
const dvc = normalizeCampaign('dailyview', dv[0], now);
assert.deepEqual([dvc.type, dvc.region.sigungu, dvc.recruitCount, dvc.applicantCount, dvc.category, dvc.detailUrl], ['VISIT', '강서구', 5, 3, 'FOOD', 'https://dailyview.kr/review_campaign.php?cp_id=11']);
const ctHtml = `<li>
		<div class="thumb"><a href="item.php?it_id=21&category_id=001"><img src="./data/list/thumb/t.jpg" alt="" class="it_img"></a></div>
<a href="item.php?it_id=21&category_id=001"><div class="it_info"><span class="it_name">[서울 구로] 한식뷔페</span><span class="it_description">#한식뷔페</span></div>
<div class="option_re"><span class="txt_num">D-day 3</span><i class="blog"></i><span class="peo_cnt"> 신청 <b>11</b> 명  / 모집 <b>10</b> 명</span></div></a></li>`;
const ct = normalizeCampaign('cometoplay', parseCometoplay(ctHtml, 'VISIT')[0], now);
assert.deepEqual([ct.type, ct.region.sigungu, ct.recruitCount, ct.applicantCount, ct.detailUrl], ['VISIT', '구로구', 10, 11, 'https://www.cometoplay.kr/item.php?it_id=21']);
assert.equal(parseCometoplay(ctHtml.replace('[서울 구로] 한식뷔페', '[서울 구로] ★미방문형 기자단★'), 'VISIT')[0].type, 'REPORTER');
assert.throws(() => safeDetailUrl({ sourceId: 'dailyview', detailUrl: 'https://dailyview.kr/admin/x.php' }));
assert.deepEqual(parseLocation('dinnerqueen', '<span>방문 위치</span>: <!-- 옛 주소 --> 경기 김포시 풍무동 943 </p> new naver.maps.LatLng(37.607, 126.723);'), { lat: 37.607, lng: 126.723, address: '경기 김포시 풍무동 943' });
assert.deepEqual(parseLocation('gangnam', 'var loca = "서울 강동구 둔촌동 170-1 1층";'), { address: '서울 강동구 둔촌동 170-1 1층' });
assert.deepEqual(parseLocation('dailyview', 'var cp_lat = "37.48"; var cp_lng = "126.78";'), { lat: 37.48, lng: 126.78 });
assert.equal(parseLocation('dailyview', 'var cp_lat = "0"; var cp_lng = "0";'), null, '한국 밖 좌표는 버린다');
{
  const so = parseSeoulouba(`<li class="campaign_content"><a href="https://www.seoulouba.co.kr/campaign/?c=438589" class="tum_img"><img src="https://www.seoulouba.co.kr/t.jpg"></a>
<img src="https://www.seoulouba.co.kr/theme/souba3/img/thum_ch_blog.png" alt="네이버블로그"><div class="icon_tag"><span>방문형</span></div>
<strong class="s_campaign_title">[사당] 바른자세힐링센터</strong><div class="t_basic"><span>체형교정 1회</span></div>
<div class="d_day"><span>
D-3</span></div><div class="recruit"><span>신청 4 <span class="span_gray">/ 모집 5</span></span></div></li>
<li class="campaign_content"><a href="https://www.seoulouba.co.kr/campaign/?c=1"></a><img src="/thum_ch_insta.png"></li>`);
  assert.equal(so.length, 1, '서울오빠: 블로그 공고만');
  const sc = normalizeCampaign('seoulouba', so[0], now);
  assert.deepEqual([sc.type, sc.region.raw, sc.recruitCount, sc.applicantCount, sc.reward, sc.detailUrl], ['VISIT', '사당', 5, 4, '체형교정 1회', 'https://www.seoulouba.co.kr/campaign/?c=438589']);
  assert.deepEqual(parseLocation('seoulouba', "center: new kakao.maps.LatLng(33.450701, 126.570667); var lat = '37.4755'; var lon = '126.9810';"), { lat: 37.4755, lng: 126.981 }, '지도 기본 중심(제주)이 아니라 가게 좌표');
}
assert.deepEqual(addressCandidates('서울 강동구 둔촌동 170-1 1층 1080호'), ['서울 강동구 둔촌동 170-1', '서울 강동구 둔촌동']);
{
  const near = { ...dvc, id: 'dailyview-near', location: { lat: 37.50, lng: 127.00, exact: true } };
  const far = { ...ct, id: 'cometoplay-far', region: { sido: '부산', sigungu: '해운대구', raw: '' } };
  const ship = { ...ct, id: 'cometoplay-ship', type: 'DELIVERY', region: { sido: null, sigungu: null, raw: '' } };
  const st = { items: { [near.id]: near, [far.id]: far, [ship.id]: ship }, sources: {}, bookmarks: [], geo: { '부산 해운대구': { lat: 35.16, lng: 129.16 } } };
  const byDist = queryCampaigns(st, new URLSearchParams('sort=distance&lat=37.5&lng=127.0'), now).content;
  assert.deepEqual(byDist.map(c => c.id), ['dailyview-near', 'cometoplay-far', 'cometoplay-ship'], '가까운 순, 위치 없는 배송형은 맨 뒤');
  assert.equal(byDist[0].distanceKm, 0);
  const m = queryCampaigns(st, new URLSearchParams('map=true'), now);
  assert.deepEqual(m.points.map(p => [p.id, p.exact]), [['cometoplay-far', false], ['dailyview-near', true]].sort((a, b) => m.points.findIndex(p => p.id === a[0]) - m.points.findIndex(p => p.id === b[0])));
  assert.equal(m.off.DELIVERY, 1, '배송형은 지도 밖 개수로');
}
console.log('campaigns.check ok');
