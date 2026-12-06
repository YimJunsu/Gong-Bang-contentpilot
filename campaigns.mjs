// 공개 목록 메타데이터만 모은다. 화면 조회와 외부 요청은 분리한다.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export const SOURCES = [
  { id: 'dinnerqueen', name: '디너의여왕', baseUrl: 'https://dinnerqueen.net', listPath: '/taste', termsPath: '/policy?ver=service', available: true },
  { id: 'gangnam', name: '강남맛집', baseUrl: 'https://강남맛집.net', listPath: '/cp/', termsPath: '/doc/use.html', available: true },
  // 2026-12-06 추가: robots 전체 허용, 이용약관에 자동 수집 제한 문구 없음(수집 때마다 다시 확인)
  { id: 'dailyview', name: '데일리뷰', baseUrl: 'https://dailyview.kr', listPath: '/review_campaign_list.php', termsPath: '/agreement.php?code=agreement', available: true },
  { id: 'cometoplay', name: '놀러와체험단', baseUrl: 'https://www.cometoplay.kr', listPath: '/item_list.php', termsPath: '/agreement.php', available: true },
  // restricted: robots·약관이 자동 수집을 제한하는 곳. 2026-12-06 사용자 결정("로컬로만 쓰니 다 해도 돼")으로 config.campaignsAllSites(기본 켬)일 때만 robots·약관 검사 없이 모은다.
  // 로그인·CAPTCHA·403/429 차단·User-Agent 위장은 여전히 하지 않는다(차단 신호가 오면 그 사이트를 멈춤)
  { id: 'seoulouba', name: '서울오빠', baseUrl: 'https://www.seoulouba.co.kr', listPath: '/campaign/', available: false, restricted: true, reason: 'robots.txt에서 공고 경로 수집을 제한합니다. 원본 사이트에서 확인하세요.' },
  { id: 'revu', name: '레뷰', baseUrl: 'https://www.revu.net', available: false, reason: '공개 목록·운영정책 확인 전입니다. 원본 사이트에서 확인하세요.' },
  { id: 'reviewnote', name: '리뷰노트', baseUrl: 'https://www.reviewnote.co.kr', available: false, reason: '자동 수집 요청에는 공고를 거의 보여 주지 않습니다(브라우저 위장은 하지 않음). 원본 사이트에서 확인하세요.' },
  { id: '4blog', name: '포블로그', baseUrl: 'https://4blog.net', available: false, reason: '이용약관에서 자동화 도구를 이용한 무단 수집을 금지합니다. 원본 사이트에서 확인하세요.' },
  { id: 'mrblog', name: '미블', baseUrl: 'https://www.mrblog.net', available: false, reason: '공고 목록이 로그인해야 보입니다. 원본 사이트에서 확인하세요.' },
  { id: 'chvu', name: '체험뷰', baseUrl: 'https://chvu.co.kr', available: false, reason: 'robots.txt에서 공고 경로 수집을 제한합니다. 원본 사이트에서 확인하세요.' },
  { id: 'reviewplace', name: '리뷰플레이스', baseUrl: 'https://www.reviewplace.co.kr', available: false, reason: 'robots.txt에서 공고 경로 수집을 제한합니다. 원본 사이트에서 확인하세요.' }
];
// 한 번 수집할 때 목록 페이지 상한(사이트·목록마다). 예전 30 → 모든 공고가 들어오도록 넓힘. 끝 페이지를 만나면 그 전에 멈춘다
export const MAX_PAGES = 120;
// 한 번 수집할 때 사이트마다 상세 페이지(위치)를 읽는 최대 수. 요청 간격 2~5초라 약 10분
export const DETAIL_LIMIT = 180;
export const CATEGORIES = { FOOD: '맛집', CAFE: '카페', BEAUTY: '뷰티', LIFE: '생활', TRAVEL: '여행', KIDS: '육아', PET: '반려', DIGITAL: '디지털', ETC: '기타' };
export const TYPES = { VISIT: '방문', DELIVERY: '배송', REPORTER: '기자단', ETC: '기타' };
export const SIDOS = ['서울', '경기', '인천', '강원', '충북', '충남', '대전', '세종', '전북', '전남', '광주', '경북', '경남', '대구', '울산', '부산', '제주'];
const SIDO_ALIASES = { 충청북도: '충북', 충청남도: '충남', 전라북도: '전북', 전북특별자치도: '전북', 전라남도: '전남', 경상북도: '경북', 경상남도: '경남', 강원특별자치도: '강원', 제주특별자치도: '제주' };
const SEOUL_GUS = '강남 강동 강북 강서 관악 광진 구로 금천 노원 도봉 동대문 동작 마포 서대문 서초 성동 성북 송파 양천 영등포 용산 은평 종로 중 중랑'.split(' ');
const METRO_GUS = { 서울: SEOUL_GUS.join(' '), 인천: '중 동 미추홀 연수 남동 부평 계양 서 영종 제물포 검단', 대구: '중 동 서 남 북 수성 달서', 대전: '동 중 서 유성 대덕', 광주: '동 서 남 북 광산', 울산: '중 남 동 북', 부산: '중 서 동 영도 부산진 동래 남 북 해운대 사하 금정 강서 연제 수영 사상' };
const GUNS = {
  경기: '가평 양평 연천', 인천: '강화 옹진', 부산: '기장', 대구: '달성 군위', 울산: '울주',
  강원: '홍천 횡성 영월 평창 정선 철원 화천 양구 인제 고성 양양', 충북: '보은 옥천 영동 증평 진천 괴산 음성 단양',
  충남: '금산 부여 서천 청양 홍성 예산 태안', 전북: '완주 진안 무주 장수 임실 순창 고창 부안',
  전남: '담양 곡성 구례 고흥 보성 화순 장흥 강진 해남 영암 무안 함평 영광 장성 완도 진도 신안',
  경북: '의성 청송 영양 영덕 청도 고령 성주 칠곡 예천 봉화 울진 울릉', 경남: '의령 함안 창녕 고성 남해 하동 산청 함양 거창 합천'
};
const CITIES = '수원 성남 고양 용인 부천 안산 안양 남양주 화성 평택 의정부 시흥 파주 광명 김포 군포 이천 양주 오산 구리 안성 포천 의왕 하남 과천 춘천 원주 강릉 동해 태백 속초 삼척 청주 충주 제천 천안 공주 보령 아산 서산 논산 계룡 당진 전주 군산 익산 정읍 남원 김제 목포 여수 순천 나주 광양 포항 경주 김천 안동 구미 영주 영천 상주 문경 경산 창원 진주 통영 사천 김해 밀양 거제 양산 서귀포'.split(' ');
const STATIONS = { 강남역: ['서울', '강남구'], 역삼역: ['서울', '강남구'], 선릉역: ['서울', '강남구'], 홍대입구역: ['서울', '마포구'], 합정역: ['서울', '마포구'], 잠실역: ['서울', '송파구'], 건대입구역: ['서울', '광진구'] };
const EVERY = 180 * 60_000;
const USER_AGENT = 'ContentPilot/0.2 (+https://github.com/YimJunsu/Gong-Bang-contentpilot)';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const clean = (html = '') => String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ').replace(/&#(x[\da-f]+|\d+);/gi, (_, n) => {
  const code = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}).replace(/&(?:amp|quot|apos|lt|gt|nbsp);/g, (s) => ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' })[s]).replace(/\s+/g, ' ').trim();
const attr = (html, name) => clean(html.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'))?.[1] || '');
const elementText = (html, tag, cls) => clean(html.match(new RegExp(`<${tag}\\b[^>]*class=["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1] || '');
const number = (s) => s == null || s === '' ? null : Number(String(s).replace(/,/g, ''));
const daysLeft = (text) => /오늘|D\s*-?\s*day|D\s*-\s*0/i.test(text) ? 0 : number(text.match(/(\d+)\s*일\s*(?:남음|남았)/)?.[1] ?? text.match(/D\s*-\s*(\d+)/i)?.[1]);
const isClosed = (text) => /선정\s*중|모집\s*종료|신청\s*마감|모집\s*마감|종료된/.test(text) && !/오늘|D\s*-\s*0/i.test(text);
const webUrl = (value, base) => { try { const u = new URL(value, base); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; } catch { return ''; } };
const kstDay = (now) => new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
const dDay = (end, now) => end ? Math.round((Date.parse(`${kstDay(Date.parse(end))}T00:00:00+09:00`) - Date.parse(`${kstDay(now)}T00:00:00+09:00`)) / 86400_000) : null;

export function parseDinner(html) {
  const blocks = String(html).replace(/<!--[\s\S]*?-->/g, '').split(/<div\b[^>]*class=["']qz-dq-card campaign\b[^"']*["'][^>]*>/i).slice(1);
  return blocks.flatMap((tail) => {
    let depth = 1, end = tail.length;
    for (const tag of tail.matchAll(/<\/?div\b[^>]*>/gi)) {
      depth += tag[0][1] === '/' ? -1 : 1;
      if (!depth) { end = tag.index; break; }
    }
    const block = tail.slice(0, end);
    const link = block.match(/<a\b[^>]*href=["'](?:https:\/\/dinnerqueen\.net)?\/taste\/(\d+)["'][^>]*>/i);
    if (!link || /qz_b_(?:reels|clip|insta|youtube)|\[(?:릴스|클립|인스타|유튜브)\]/i.test(block)) return [];
    const text = clean(block);
    const counts = text.match(/신청\s*([\d,]+)\s*\/\s*(?:모집\s*)?([\d,]+)/);
    const title = attr(block.match(/<img\b[^>]*>/i)?.[0] || '', 'alt') || attr(link[0], 'title').replace(/\s*신청하기$/, '');
    return [{ externalId: link[1], title, detailUrl: `/taste/${link[1]}`, thumbnailUrl: attr(block.match(/<img\b[^>]*>/i)?.[0] || '', 'src'),
      type: /기자단/.test(text) ? 'REPORTER' : /qz_b_pandora_box|>\s*배송\s*</.test(block) ? 'DELIVERY' : 'VISIT',
      categoryRaw: elementText(block, 'div', 'qz-dq-card__badge-row'), reward: elementText(block, 'p', 'color-placeholder'),
      recruitCount: number(counts?.[2]), applicantCount: number(counts?.[1]), dDay: daysLeft(elementText(block, 'p', 'dday')), closed: isClosed(elementText(block, 'p', 'dday')),
      point: number(text.match(/([\d,]+)\s*(?:P|포인트)\b/i)?.[1]) || 0 }];
  });
}

export function parseGangnam(html) {
  return [...String(html).matchAll(/<li\b[^>]*class=["'][^"']*\blist_item\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi)].flatMap(([block]) => {
    if (!/<em\b[^>]*class=["']blog["']/i.test(block)) return [];
    const id = block.match(/\/cp\/\?id=(\d+)/)?.[1];
    if (!id) return [];
    const text = clean(block);
    const counts = text.match(/신청\s*([\d,]+)\s*\/\s*모집\s*([\d,]+)/);
    const typeText = elementText(block, 'em', 'type');
    return [{ externalId: id, title: elementText(block, 'dt', 'tit'), detailUrl: `/cp/?id=${id}`, thumbnailUrl: attr(block.match(/<img\b[^>]*>/i)?.[0] || '', 'src'),
      type: /배송/.test(typeText) ? 'DELIVERY' : /기자단/.test(typeText) ? 'REPORTER' : /방문|포장/.test(typeText) ? 'VISIT' : 'ETC',
      categoryRaw: '', reward: elementText(block, 'dd', 'sub_tit'), recruitCount: number(counts?.[2]), applicantCount: number(counts?.[1]),
      dDay: daysLeft(elementText(block, 'em', 'day_c') || elementText(block, 'span', 'dday')), closed: isClosed(elementText(block, 'em', 'day_c') || elementText(block, 'span', 'dday')), point: number(text.match(/([\d,]+)\s*(?:P|포인트)\b/i)?.[1]) || 0 }];
  });
}

const typeOf = (text) => /배송|구매평/.test(text) ? 'DELIVERY' : /기자단/.test(text) ? 'REPORTER' : /방문|포장/.test(text) ? 'VISIT' : 'ETC';
const counts = (text) => text.match(/신청\s*([\d,]+)\s*명?\s*\/\s*모집\s*([\d,]+)/);

// 데일리뷰: review_campaign_list.php 카드(li > .box)
export function parseDailyview(html) {
  return String(html).split(/<li>\s*<div class="box">/i).slice(1).flatMap((block) => {
    block = block.split(/<\/li>/i)[0];
    const id = block.match(/review_campaign\.php\?cp_id=(\d+)/)?.[1];
    if (!id || !/class="sns blog"/.test(block)) return [];
    const text = clean(block);
    const c = counts(text);
    const dday = elementText(block, 'span', 'dday');
    return [{ externalId: id, title: elementText(block, 'span', 'it_name'), detailUrl: `/review_campaign.php?cp_id=${id}`,
      thumbnailUrl: attr(block.match(/<img\b[^>]*>/i)?.[0] || '', 'src'), type: typeOf(elementText(block, 'div', 'option2') || text),
      categoryRaw: elementText(block, 'span', 'it_description'), reward: elementText(block, 'span', 'it_description'),
      recruitCount: number(c?.[2]), applicantCount: number(c?.[1]), dDay: daysLeft(dday), closed: isClosed(dday), point: number(text.match(/([\d,]+)\s*(?:P|포인트)\b/i)?.[1]) || 0 }];
  });
}

// 서울오빠: /campaign/ 첫 화면과 더보기(list.ajax.php)가 같은 카드(li.campaign_content)
export function parseSeoulouba(html) {
  return String(html).split(/<li\s+class="campaign_content">/i).slice(1).flatMap((block) => {
    block = block.split(/<\/li>/i)[0];
    const id = block.match(/\/campaign\/\?c=(\d+)/)?.[1];
    if (!id || !/thum_ch_blog\.png/.test(block)) return [];
    const text = clean(block);
    const title = elementText(block, 'strong', 's_campaign_title');
    const c = counts(text);
    const dday = elementText(block, 'div', 'd_day');
    // 제목 앞 [..]이 채널·유형 표시면 지역으로 쓰지 않는다
    const tag = title.match(/^\[([^\]]+)\]/)?.[1] || '';
    const regionRaw = /블로그|클립|릴스|유튜브|인스타|배송|기자단|체험형|구매/.test(tag) ? '' : tag.replace(/\//g, ' ');
    return [{ externalId: id, title, detailUrl: `/campaign/?c=${id}`, thumbnailUrl: attr(block.match(/<img\b[^>]*>/i)?.[0] || '', 'src'),
      type: typeOf(`${elementText(block, 'div', 'icon_tag')} ${tag}`), regionRaw,
      categoryRaw: '', reward: elementText(block, 'div', 't_basic'), recruitCount: number(c?.[2]), applicantCount: number(c?.[1]),
      dDay: /D-day\s*$/i.test(dday) ? 0 : daysLeft(dday), closed: isClosed(dday), point: number(text.match(/([\d,]+)\s*(?:P|포인트)\b/i)?.[1]) || 0 }];
  });
}

// 놀러와체험단: item_list.php 카드. 목록(category_id)이 곧 유형(001 지역=방문, 002 배송, 004 기자단)
export function parseCometoplay(html, listType = 'VISIT') {
  return String(html).split(/<li>\s*<div class="thumb">/i).slice(1).flatMap((block) => {
    block = block.split(/<\/li>/i)[0];
    const id = block.match(/item\.php\?it_id=(\d+)/)?.[1];
    if (!id || !/<i class="blog"><\/i>/.test(block)) return [];
    const text = clean(block);
    const c = counts(text);
    const title = elementText(block, 'span', 'it_name');
    const dday = text.match(/D-day\s*(\d+)/i);
    return [{ externalId: id, title, detailUrl: `/item.php?it_id=${id}`, thumbnailUrl: attr(block.match(/<img\b[^>]*class="it_img"[^>]*>|<img\b[^>]*>/i)?.[0] || '', 'src'),
      type: /미방문/.test(title) ? 'REPORTER' : listType, categoryRaw: elementText(block, 'span', 'it_description'), reward: elementText(block, 'span', 'it_description'),
      recruitCount: number(c?.[2]), applicantCount: number(c?.[1]), dDay: dday ? Number(dday[1]) : daysLeft(text), closed: isClosed(text), point: 0 }];
  });
}

// 상세 페이지에서 가게 위치만 읽는다(좌표가 있으면 좌표, 없으면 주소 글자). 다른 정보는 저장하지 않는다
export function parseLocation(sourceId, html) {
  const s = String(html);
  const ok = (lat, lng) => lat > 32 && lat < 39.5 && lng > 124 && lng < 132; // 한국 안
  const pick = (m) => m && ok(Number(m[1]), Number(m[2])) ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
  if (sourceId === 'dinnerqueen') {
    const address = clean(s.match(/방문 위치<\/span>\s*:([\s\S]*?)<\/p>/)?.[1] || '');
    const at = pick(s.match(/naver\.maps\.LatLng\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/));
    return at || address ? { ...at, address } : null;
  }
  if (sourceId === 'gangnam') { const address = clean(s.match(/var\s+loca\s*=\s*"([^"]{4,200})"/)?.[1] || ''); return address ? { address } : null; }
  if (sourceId === 'seoulouba') return pick(s.match(/var\s+lat\s*=\s*'([\d.]+)';\s*var\s+lon\s*=\s*'([\d.]+)'/));
  if (sourceId === 'dailyview') return pick(s.match(/cp_lat\s*=\s*"([\d.]+)"[\s\S]{0,80}?cp_lng\s*=\s*"([\d.]+)"/));
  if (sourceId === 'cometoplay') {
    const part = s.split(/업체주소<\/li>/)[1] || '';
    const address = clean(part.match(/<li\s+class="info">([\s\S]*?)<div\b/)?.[1] || '');
    const at = pick(part.match(/LatLng\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/));
    return at || address ? { ...at, address } : null;
  }
  return null;
}

// 지오코딩용 주소 다듬기: 층·호·괄호를 떼고, 정확한 주소 → 동/길 → 시군구 순서로 시도할 후보
export function addressCandidates(address) {
  const base = String(address || '').replace(/\([^)]*\)/g, ' ').replace(/,.*$/, '').replace(/\s+/g, ' ').trim();
  const parts = base.split(' ');
  const numAt = parts.findIndex((p, i) => i >= 2 && /^(?:산\s*)?\d+(?:-\d+)?$/.test(p));
  const exact = numAt > 0 ? parts.slice(0, numAt + 1).join(' ') : '';
  const areaAt = parts.findIndex((p, i) => i >= 1 && /(?:동|읍|면|리|로|길|가)$/.test(p) && !/[시군구]$/.test(p));
  const area = areaAt > 0 ? parts.slice(0, areaAt + 1).join(' ') : '';
  return [...new Set([exact, area].filter(Boolean))];
}

function regionOf(raw, type) {
  if (type === 'DELIVERY') return { sido: null, sigungu: null, raw: raw || '' };
  const text = String(raw || '').trim();
  const station = STATIONS[text];
  if (station) return { sido: station[0], sigungu: station[1], raw: text };
  const replaced = Object.entries(SIDO_ALIASES).reduce((s, [from, to]) => s.replace(from, to), text).replace(/특별자치시|특별시|광역시|특별자치도/g, '');
  const sido = SIDOS.find((s) => new RegExp(`(?:^|[\\s/])${s}(?:도|시)?(?:$|[\\s/])`).test(replaced)) || null;
  const parts = replaced.replace(/\//g, ' ').split(/\s+/).filter(Boolean);
  let sigungu = parts.slice(sido ? 1 : 0).find((s) => /[시군구]$/.test(s)) || null;
  if (!sigungu && sido) { const gu = (METRO_GUS[sido] || '').split(' ').find((s) => s && parts.slice(1).includes(s)); if (gu) sigungu = `${gu}구`; }
  if (!sigungu && sido) { const gun = (GUNS[sido] || '').split(' ').find((s) => s && parts.slice(1).includes(s)); if (gun) sigungu = `${gun}군`; }
  if (!sigungu) { const city = [...CITIES, ...(sido === '경기' ? ['광주', '여주'] : []), ...(sido === '제주' ? ['제주'] : [])].find((s) => parts.slice(sido ? 1 : 0).includes(s)); if (city) sigungu = `${city}시`; }
  return { sido, sigungu, raw: text };
}
function categoryOf(text, fallback = 'ETC') {
  for (const [id, pattern] of [
    ['CAFE', /카페|커피|디저트|베이커리|휘낭시에/], ['BEAUTY', /뷰티|헤어|미용|네일|피부|왁싱|화장품|에스테틱/],
    ['TRAVEL', /여행|숙박|펜션|호텔|리조트|캠핑/], ['KIDS', /육아|유아|아기|키즈/], ['PET', /반려|강아지|고양이|펫|사료/],
    ['DIGITAL', /디지털|가전|키보드|이어폰|닌텐도/], ['LIFE', /생활|청소|세제|도서|공연|운동|필라테스/], ['FOOD', /맛집|식품|식사|파스타|고기|치킨|횟집|칼국수|식당|과메기|음식|한식|중식|일식|양식|뷔페|갈비|삼겹|국밥|족발|보쌈|초밥|스시|라멘|피자|버거|분식|떡볶이|쌀국수|술집|포차|이자카야|와인바|오마카세|곱창|막창|해산물|횟집|회덮밥/]
  ]) if (pattern.test(text)) return id;
  return fallback;
}
export function normalizeCampaign(sourceId, raw, now = Date.now()) {
  const source = SOURCES.find((s) => s.id === sourceId);
  if (!source) throw new Error('사이트가 없습니다');
  const title = clean(raw.title).slice(0, 300);
  const type = TYPES[raw.type] ? raw.type : 'ETC';
  const regionRaw = raw.regionRaw ?? title.match(/^\[([^\]]+)\]/)?.[1] ?? '';
  let applyEndAt = null;
  if (raw.applyEndAt && Number.isFinite(Date.parse(raw.applyEndAt))) applyEndAt = new Date(raw.applyEndAt).toISOString();
  else if (raw.dDay != null && Number.isFinite(Number(raw.dDay))) applyEndAt = new Date(Date.parse(`${kstDay(now)}T23:59:59.999+09:00`) + Number(raw.dDay) * 86400_000).toISOString();
  const detailUrl = webUrl(raw.detailUrl, source.baseUrl);
  const campaign = { id: `${sourceId}-${raw.externalId || hash(detailUrl).slice(0, 24)}`, externalId: String(raw.externalId || hash(detailUrl)), sourceId,
    title, detailUrl, thumbnailUrl: raw.thumbnailUrl ? webUrl(raw.thumbnailUrl, source.baseUrl) : '', channel: 'BLOG', type,
    category: categoryOf(`${raw.categoryRaw || ''} ${title} ${clean(raw.reward)}`, sourceId === 'dinnerqueen' && type === 'VISIT' ? 'FOOD' : 'ETC'),
    region: regionOf(regionRaw, type), reward: clean(raw.reward).slice(0, 300), point: Math.max(0, Number(raw.point) || 0),
    recruitCount: number(raw.recruitCount), applicantCount: number(raw.applicantCount), applyEndAt,
    status: raw.closed || (applyEndAt && Date.parse(applyEndAt) < now) ? 'CLOSED' : 'OPEN' };
  if (!title) throw new Error('제목이 없는 공고입니다');
  safeDetailUrl(campaign);
  campaign.contentHash = hash(JSON.stringify(campaign));
  return campaign;
}

export function safeDetailUrl(campaign) {
  const source = SOURCES.find((s) => s.id === campaign.sourceId);
  try {
    const u = new URL(campaign.detailUrl);
    if (!source || u.protocol !== 'https:' || u.host !== new URL(source.baseUrl).host || u.username || u.password) throw new Error();
    if (source.id === 'dinnerqueen' && !/^\/taste\/\d+$/.test(u.pathname)) throw new Error();
    if (source.id === 'gangnam' && !(u.pathname === '/cp/' && /^\d+$/.test(u.searchParams.get('id') || ''))) throw new Error();
    if (source.id === 'seoulouba' && !(u.pathname === '/campaign/' && /^\d+$/.test(u.searchParams.get('c') || ''))) throw new Error();
    if (source.id === 'dailyview' && !(u.pathname === '/review_campaign.php' && /^\d+$/.test(u.searchParams.get('cp_id') || ''))) throw new Error();
    if (source.id === 'cometoplay' && !(u.pathname === '/item.php' && /^\d+$/.test(u.searchParams.get('it_id') || ''))) throw new Error();
    return u.href;
  } catch { throw new Error('원본 주소를 확인할 수 없습니다'); }
}

// 가장 구체적인 User-agent 그룹, 가장 긴 경로 규칙, 동률이면 Allow를 따른다.
export function allowedByRobots(text, pathname) {
  const groups = [];
  let group = null;
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.replace(/#.*$/, '').trim().match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === 'user-agent') {
      if (!group || group.rules.length) { group = { agents: [], rules: [] }; groups.push(group); }
      group.agents.push(value.toLowerCase());
    } else if (group && ['allow', 'disallow'].includes(key) && value) group.rules.push({ allow: key === 'allow', path: value });
  }
  const score = (g) => Math.max(-1, ...g.agents.map((a) => a === '*' ? 0 : 'contentpilot'.includes(a) ? a.length : -1));
  const best = Math.max(-1, ...groups.map(score));
  const rules = groups.filter((g) => best >= 0 && score(g) === best).flatMap((g) => g.rules).filter((r) => {
    const pattern = r.path.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    try { return new RegExp(`^${pattern}`).test(pathname); } catch { return false; }
  }).sort((a, b) => b.path.replace(/[*$]/g, '').length - a.path.replace(/[*$]/g, '').length || Number(b.allow) - Number(a.allow));
  return !rules.length || rules[0].allow;
}

const values = (params, key) => (params.get(key) || '').split(',').filter(Boolean);
const boundedInt = (value, fallback, min, max) => value != null && value !== '' && Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Math.floor(Number(value)))) : fallback;
const visibleItems = (store) => Object.values(store.items).filter((c) => !store.sources[c.sourceId]?.hidden);
export const regionKey = (c) => c.type !== 'DELIVERY' && c.region?.sido ? [c.region.sido, c.region.sigungu].filter(Boolean).join(' ') : null;
// 지도 위치: 가게 좌표가 있으면 그것, 없으면 시·군·구 가운데(대략 위치)
export function coordOf(store, c) {
  if (c.type === 'DELIVERY') return null;
  if (Number.isFinite(c.location?.lat)) return { lat: c.location.lat, lng: c.location.lng, exact: c.location.exact !== false };
  const g = store.geo?.[regionKey(c)];
  return g ? { lat: g.lat, lng: g.lng, exact: false } : null;
}
export function distanceKm(a, b) {
  const r = (d) => d * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
export function queryCampaigns(store, params = new URLSearchParams(), now = Date.now()) {
  const q = (params.get('q') || '').trim().slice(0, 200).toLocaleLowerCase('ko');
  const closed = params.get('includeClosed') === 'true';
  const endWithin = params.has('endWithin') ? boundedInt(params.get('endWithin'), null, 0, 365) : null;
  const lat = Number(params.get('lat')), lng = Number(params.get('lng'));
  const here = params.get('lat') && params.get('lng') && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  const items = visibleItems(store).map((c) => {
    const source = SOURCES.find((s) => s.id === c.sourceId);
    const status = c.status === 'GONE' ? 'GONE' : c.applyEndAt && Date.parse(c.applyEndAt) < now ? 'CLOSED' : c.status;
    const at = coordOf(store, c);
    return { ...c, status, source: { id: source.id, name: source.name }, dDay: dDay(c.applyEndAt, now), at,
      distanceKm: here && at ? Math.round(distanceKm(here, at) * 10) / 10 : null,
      competition: c.recruitCount > 0 && c.applicantCount != null ? c.applicantCount / c.recruitCount : null,
      bookmarked: store.bookmarks.includes(c.id), goUrl: `/api/campaigns/${c.id}/go` };
  }).filter((c) => (closed || c.status === 'OPEN') && (!q || `${c.title} ${c.reward} ${c.region.raw}`.toLocaleLowerCase('ko').includes(q))
    && (!params.get('channel') || params.get('channel') === c.channel)
    && ['source', 'type', 'category', 'sido', 'sigungu'].every((k) => {
      const selected = values(params, k);
      return !selected.length || selected.includes(k === 'source' ? c.sourceId : ['sido', 'sigungu'].includes(k) ? c.region[k] : c[k]);
    }) && (endWithin == null || (c.dDay != null && c.dDay >= 0 && c.dDay <= endWithin))
    && (params.get('hasPoint') !== 'true' || c.point > 0) && (params.get('bookmarked') !== 'true' || c.bookmarked));
  const sort = params.get('sort');
  const date = (s, fallback) => s && Number.isFinite(Date.parse(s)) ? Date.parse(s) : fallback;
  items.sort((a, b) => {
    let diff;
    if (sort === 'distance') diff = (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
    else if (sort === 'latest') diff = date(b.firstSeenAt, 0) - date(a.firstSeenAt, 0);
    else if (sort === 'competition') diff = (a.competition ?? Infinity) - (b.competition ?? Infinity);
    else if (sort === 'recruit') diff = (b.recruitCount ?? -1) - (a.recruitCount ?? -1);
    else diff = date(a.applyEndAt, Infinity) - date(b.applyEndAt, Infinity);
    return (Number.isNaN(diff) ? 0 : diff) || a.id.localeCompare(b.id);
  });
  const lastUpdatedAt = Object.values(store.sources).map((s) => s.lastSuccessAt).filter(Boolean).sort().at(-1) || null;
  if (params.get('map') === 'true') {
    // 지도용: 위치가 있는 방문형 공고 전부를 짧은 모양으로. 배송형·기자단·위치 미확인은 개수만
    const points = [], off = { DELIVERY: 0, REPORTER: 0, noLocation: 0 };
    for (const c of items) {
      if (c.type === 'DELIVERY' || c.type === 'REPORTER') { off[c.type]++; continue; }
      if (!c.at) { off.noLocation++; continue; }
      points.push({ id: c.id, lat: c.at.lat, lng: c.at.lng, exact: c.at.exact, title: c.title, reward: c.reward, source: c.source.name, category: c.category,
        type: c.type, dDay: c.dDay, status: c.status, thumbnailUrl: c.thumbnailUrl, recruitCount: c.recruitCount, applicantCount: c.applicantCount,
        point: c.point, address: c.location?.address || '', region: [c.region.sido, c.region.sigungu].filter(Boolean).join(' '), goUrl: c.goUrl, bookmarked: c.bookmarked });
    }
    return { points, off, totalElements: items.length, lastUpdatedAt };
  }
  const page = boundedInt(params.get('page'), 0, 0, 1_000_000), size = boundedInt(params.get('size'), 24, 1, 100);
  return { content: items.slice(page * size, (page + 1) * size), page, size, totalElements: items.length, lastUpdatedAt };
}

export function createCampaignService(file, { fetcher = fetch, geoFetcher = fetcher, kakaoKey = () => '', allowRestricted = () => false, pause = sleep, now = Date.now, onAlert = () => {} } = {}) {
  let store;
  try { store = JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error(`체험단 저장 파일을 읽지 못했습니다: ${error.message}`); }
  store ||= { items: {}, sources: {}, bookmarks: [], logs: [] };
  for (const c of Object.values(store.items)) {
    if (c.region?.raw && !c.region.sigungu) c.region = regionOf(c.region.raw, c.type);
  }
  let busy = null;
  let activeSource = null;
  const cache = new Map();
  const save = () => {
    cache.clear();
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(store));
    renameSync(`${file}.tmp`, file);
  };
  const usable = (s) => s.restricted && allowRestricted() ? { ...s, available: true } : s;
  const sources = () => SOURCES.map((base) => {
    const s = usable(base);
    const st = store.sources[s.id] || {};
    return { ...s, ...st, enabled: s.available && st.enabled !== false, busy: activeSource === s.id,
      count: Object.values(store.items).filter((c) => c.sourceId === s.id && c.status === 'OPEN' && (!c.applyEndAt || Date.parse(c.applyEndAt) >= now())).length,
      delayed: Boolean(st.lastError) || (st.lastSuccessAt && now() - Date.parse(st.lastSuccessAt) > EVERY * 2),
      reason: (s.available ? '' : s.reason) || st.lastError || '', checkedAt: st.robotsCheckedAt || '2026-11-04', intervalMin: 180 };
  });
  const sourceState = (id) => store.sources[id] ||= {};
  const live = (c, t) => c.status === 'OPEN' && !(c.applyEndAt && Date.parse(c.applyEndAt) < t);
  // 상세 페이지에서 가게 위치를 읽는다. 방문형만, 새 공고부터, 한 번에 DETAIL_LIMIT개. 실패한 공고는 3일 뒤 다시
  async function locate(source, request, checkEnabled) {
    const t = now();
    const todo = Object.values(store.items).filter((c) => c.sourceId === source.id && c.type === 'VISIT' && live(c, t) && !c.location
      && !(c.locTriedAt && t - Date.parse(c.locTriedAt) < 3 * 86400_000))
      .sort((a, b) => String(b.firstSeenAt).localeCompare(String(a.firstSeenAt))).slice(0, DETAIL_LIMIT);
    let n = 0, i = 0;
    for (const c of todo) {
      checkEnabled();
      const u = new URL(safeDetailUrl(c));
      try {
        const loc = parseLocation(source.id, await request(u.pathname + u.search));
        if (loc) { c.location = Number.isFinite(loc.lat) ? { ...loc, exact: true } : { address: loc.address }; n++; }
      } catch (error) { if (error.stop || error.cancelled) throw error; }
      c.locTriedAt = new Date(now()).toISOString();
      if (++i % 20 === 0) save();
    }
    return n;
  }
  // 주소 → 좌표. 카카오 키가 있으면 카카오 로컬 API, 없으면 OpenStreetMap Nominatim(초당 1번 이하, 결과는 저장해 다시 묻지 않음)
  async function geocode(query, key) {
    const url = key ? `https://dapi.kakao.com/v2/local/search/address.json?size=1&query=${encodeURIComponent(query)}`
      : `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=kr&accept-language=ko&q=${encodeURIComponent(query)}`;
    const res = await geoFetcher(url, { headers: key ? { Authorization: `KakaoAK ${key}` } : { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) { const e = new Error(key ? `카카오 주소 변환 HTTP ${res.status}${res.status === 401 ? ' (키 확인)' : ''}` : `Nominatim HTTP ${res.status}`); e.stop = true; throw e; }
    const body = await res.json();
    const hit = key ? body.documents?.[0] && { lat: Number(body.documents[0].y), lng: Number(body.documents[0].x) } : body?.[0] && { lat: Number(body[0].lat), lng: Number(body[0].lon) };
    return hit && hit.lat > 32 && hit.lat < 39.5 && hit.lng > 124 && hit.lng < 132 ? hit : null;
  }
  let geoState = null;
  async function geocodeAll() {
    store.geo ||= {};
    const key = kakaoKey() || '';
    const budget = key ? 2000 : 300;
    let used = 0;
    geoState = { at: new Date(now()).toISOString(), used: 0, error: null, engine: key ? 'kakao' : 'nominatim' };
    const engine = geoState.engine;
    // 못 찾은 주소는 엔진별로 기억한다(나중에 카카오 키를 넣으면 다시 물어본다)
    const miss = ((store.geoMiss ||= {})[engine] ||= {});
    const ask = async (q) => {
      if (store.geo[q]) return store.geo[q];
      if (miss[q]) return null;
      if (used >= budget) return undefined;
      used++; geoState.used = used;
      await pause(key ? 100 : 1100);
      const hit = await geocode(q, key);
      if (hit) store.geo[q] = hit; else miss[q] = 1;
      return hit;
    };
    const t = now();
    const items = Object.values(store.items).filter((c) => c.type !== 'DELIVERY' && live(c, t));
    try {
      // 1) 시·군·구 가운데(위치를 아직 못 읽은 공고의 대략 위치)
      for (const k of [...new Set(items.map(regionKey).filter(Boolean))]) if (await ask(k) === undefined) return;
      // 2) 주소만 있는 공고(강남맛집 등)
      for (const c of items.filter((c) => c.location?.address && c.location.geoTried !== engine && (!Number.isFinite(c.location.lat) || c.location.exact === false))) {
        const cands = addressCandidates(c.location.address);
        let done = true;
        for (const [i, q] of cands.entries()) {
          const hit = await ask(q);
          if (hit === undefined) { done = false; break; }
          if (hit) { Object.assign(c.location, hit, { exact: i === 0 && /\d/.test(q) }); break; }
        }
        if (!done) return;
        c.location.geoTried = engine;
      }
    } catch (error) { geoState.error = error.message; } finally { geoState.used = used; save(); }
  }
  async function collect(source) {
    const st = sourceState(source.id);
    const startedAt = new Date(now()).toISOString();
    st.lastAttemptAt = startedAt;
    activeSource = source.id;
    const log = { sourceId: source.id, startedAt, fetched: 0, inserted: 0, updated: 0, result: 'FAIL' };
    let lastRequest = null;
    let robots = '';
    const stop = (message) => { const e = new Error(message); e.stop = true; return e; };
    const checkEnabled = () => {
      if (st.enabled === false) { const e = new Error('사용자가 수집을 중지했습니다'); e.cancelled = true; throw e; }
    };
    async function request(relative, options = {}, isRobots = false) {
      const url = new URL(relative, source.baseUrl);
      if (url.origin !== new URL(source.baseUrl).origin) throw stop('수집 주소의 도메인이 다릅니다');
      if (!isRobots && !source.restricted && !allowedByRobots(robots, url.pathname + url.search)) throw stop('robots.txt에서 수집을 제한한 경로입니다');
      for (let attempt = 0; attempt < 3; attempt++) {
        checkEnabled();
        if (lastRequest != null) await pause(Math.max(0, 2000 + Math.random() * 3000 - (now() - lastRequest)));
        checkEnabled();
        lastRequest = now();
        try {
          const res = await fetcher(url.href, { ...options, headers: { 'User-Agent': USER_AGENT, ...(options.headers || {}) }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
          if ([401, 403, 429].includes(res.status)) throw stop(`HTTP ${res.status}: 사이트에서 접근을 제한하여 수집을 중지했습니다`);
          if (isRobots && res.status === 404) return '';
          if (!res.ok) throw new Error(`HTTP ${res.status}: 목록을 읽지 못했습니다`);
          // 본문 읽기도 fetch에 전달한 15초 신호의 적용을 받는다.
          const text = await res.text();
          if (text.length > 5_000_000) throw new Error('목록 응답이 너무 큽니다');
          // 폼용 reCAPTCHA 스크립트만 불러오는 평범한 페이지(데일리뷰)는 차단이 아니다. 실제 확인 화면 표시만 본다.
          if (/cf-chl-|g-recaptcha|h-captcha|id=["']captcha|접근이 차단|비정상적인 접근|자동입력 방지/i.test(text.replace(/<script\b[^>]*\bsrc=[^>]*>\s*<\/script>/gi, ''))) throw stop('사이트의 접근 제한 안내를 확인하여 수집을 중지했습니다');
          return text;
        } catch (error) {
          if (error.stop || attempt === 2) throw error;
          await pause(2000 * 2 ** attempt);
        }
      }
    }
    try {
      if (source.restricted && !source.available) throw new Error('제한 사이트 수집이 꺼져 있습니다');
      // 제한 사이트(사용자가 허용)는 robots·약관 검사를 건너뛴다
      if (!source.restricted) robots = await request('/robots.txt', {}, true);
      st.robotsCheckedAt = new Date(now()).toISOString();
      if (!source.restricted && !allowedByRobots(robots, source.listPath)) throw stop('robots.txt에서 목록 수집을 제한합니다');
      const terms = source.restricted ? '' : clean(await request(source.termsPath));
      if (/자동화된\s*(?:수단|방식).{0,160}(?:수집.{0,60}(?:제한|금지)|하여서는\s*안)/.test(terms) || /(?:크롤링|스크래핑).{0,200}(?:금지|하여서는\s*안)/.test(terms) || /자동화\s*(?:도구|프로그램).{0,40}(?:무단\s*)?수집/.test(terms)) throw stop('이용약관에서 자동 수집을 제한합니다');
      st.termsCheckedAt = new Date(now()).toISOString();
      const found = new Map();
      // 목록 묶음: 대부분 하나, 놀러와체험단은 유형별 목록 셋
      const lists = source.id === 'cometoplay' ? [['001', 'VISIT'], ['002', 'DELIVERY'], ['004', 'REPORTER']] : [[null, null]];
      let complete = true;
      for (const [listId, listType] of lists) {
        let listComplete = false;
        for (let page = 1; page <= MAX_PAGES; page++) {
          checkEnabled();
          let html, hasNext = true;
          if (source.id === 'dinnerqueen') {
            if (page === 1) html = await request('/taste?order=new&sns%5B%5D=blog');
            else {
              const response = JSON.parse(await request(`/taste/taste_list?ct=&area1=${encodeURIComponent('전국')}&area2=${encodeURIComponent('전체')}&page=${page}&order=new&sns%5B%5D=blog`, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' } }));
              html = response.layout;
              hasNext = Boolean(response.has_next);
              if (typeof html !== 'string') throw new Error('목록 응답 구조가 변경되었습니다');
            }
          } else if (source.id === 'gangnam') html = await request(page === 1 ? '/cp/?sst=wr_datetime&sod=desc&channel=blog' : `/theme/go/_list_cmp_tpl.php?sst=wr_datetime&sod=desc&channel=blog&rpage=${page - 1}&row_num=28`);
          else if (source.id === 'seoulouba') html = page === 1 ? await request('/campaign/')
            : await request('/campaign/ajax/list.ajax.php', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' },
              body: new URLSearchParams({ cat: '', qq: '', q: '', q1: '', q2: '', ar1: '', ar2: '', sort: '', pt: '', page: String(page), more: String(192 + (page - 2) * 36), rows: '36' }).toString() });
          else if (source.id === 'dailyview') html =await request(`/review_campaign_list.php?category_id=&cp_media=blog&orderby=${encodeURIComponent('cp_id desc')}&page=${page}`);
          else html = await request(`/item_list.php?category_id=${listId}&sst=&sod=&page=${page}`);
          const raw = source.id === 'dinnerqueen' ? parseDinner(html) : source.id === 'gangnam' ? parseGangnam(html) : source.id === 'dailyview' ? parseDailyview(html) : source.id === 'seoulouba' ? parseSeoulouba(html) : parseCometoplay(html, listType);
          if (!raw.length) {
            if (page === 1 && lists.length === 1) throw new Error('공고를 찾지 못했습니다. 목록 구조를 확인해야 합니다');
            // 새로 넣은 두 사이트는 끝 페이지 다음이 빈 목록으로 온다
            if (page === 1 || !hasNext || ['dailyview', 'cometoplay', 'seoulouba'].includes(source.id) || /조회된 캠페인이 없습니다|검색 결과가 없습니다/.test(html) || !html.trim()) { listComplete = true; break; }
            throw new Error('빈 목록의 종료 여부를 확인하지 못했습니다');
          }
          let added = 0;
          for (const item of raw) {
            let c;
            // 제목 없는 공고 등 한 건이 이상해도 나머지는 받는다(예전 30쪽 밖에서 디너의여왕 수집이 통째로 실패하던 원인)
            try { c = normalizeCampaign(source.id, item, now()); } catch { log.skipped = (log.skipped || 0) + 1; added++; continue; }
            if (!found.has(c.id)) added++;
            found.set(c.id, c);
          }
          if (!hasNext) { listComplete = true; break; }
          if (!added) break; // 목록 반복 시 중단. 전체 조회로 간주하지 않는다.
        }
        complete &&= listComplete;
      }
      if (!found.size) throw new Error('공고를 찾지 못했습니다. 목록 구조를 확인해야 합니다');
      log.fetched = found.size;
      if (st.lastFetched > 0 && found.size < st.lastFetched * 0.3) {
        log.result = 'PARTIAL';
        throw new Error('직전보다 공고가 70% 이상 줄어 기존 데이터를 보존했습니다');
      }
      const seenAt = new Date(now()).toISOString();
      for (const item of found.values()) {
        const old = store.items[item.id];
        if (old) log.updated += old.contentHash !== item.contentHash ? 1 : 0;
        else log.inserted++;
        store.items[item.id] = { ...old, ...item, firstSeenAt: old?.firstSeenAt || seenAt, lastSeenAt: seenAt, missingSince: null };
      }
      // 페이지 상한(MAX_PAGES)에 걸린 부분 스캔은 GONE 판정에서 제외한다.
      if (complete) for (const c of Object.values(store.items)) {
        if (c.sourceId !== source.id || found.has(c.id)) continue;
        c.missingSince ||= seenAt;
        if (now() - Date.parse(c.missingSince) >= 86400_000) c.status = 'GONE';
      }
      Object.assign(st, { lastSuccessAt: seenAt, lastFetched: found.size, lastError: null, failures: 0, complete, pageLimit: !complete });
      log.result = 'SUCCESS';
      save(); // 목록은 위치 읽기 전에 먼저 보이게
      log.located = await locate(source, request, checkEnabled);
    } catch (error) {
      if (!error.cancelled) { st.lastError = error.message; st.failures = (st.failures || 0) + 1; }
      else log.result = 'PARTIAL';
      if (error.stop) st.enabled = false;
      log.error = error.message;
      if (!error.cancelled && st.failures === 3) { try { onAlert(`${source.name}: 3회 연속 수집하지 못했습니다. 체험단 정보 조회에서 상태를 확인하세요.`); } catch { /* 알림 실패가 저장을 막지 않게 한다 */ } }
    } finally {
      log.finishedAt = new Date(now()).toISOString();
      store.logs.unshift(log);
      store.logs = store.logs.slice(0, 100);
      activeSource = null;
      save();
    }
  }
  function refresh(id, dueOnly = false) {
    if (id && !SOURCES.some(s => s.id === id)) throw new Error('사이트가 없습니다');
    if (busy) return busy;
    const selected = sources().filter((s) => (!id || s.id === id) && s.enabled && (!s.lastAttemptAt || now() - Date.parse(s.lastAttemptAt) >= (dueOnly ? EVERY : 60_000)));
    busy = (async () => {
      // 시·군·구 가운데 위치가 비어 있으면 목록보다 먼저 채운다(첫 실행에도 지도에 대략 핀이 바로 보이게)
      if (selected.length && !Object.keys(store.geo || {}).length) { activeSource = 'geo'; try { await geocodeAll(); } finally { activeSource = null; } }
      for (const source of selected) if (sourceState(source.id).enabled !== false) await collect(source);
      if (selected.length) { activeSource = 'geo'; try { await geocodeAll(); } finally { activeSource = null; } }
    })().finally(() => { busy = null; });
    return busy;
  }
  return {
    sources, refresh,
    get busy() { return Boolean(busy); },
    list: (params = new URLSearchParams()) => {
      const key = params.toString(), cached = cache.get(key);
      if (!cached || now() - cached.at >= 30_000) {
        if (cache.size >= 128) cache.clear();
        cache.set(key, { at: now(), value: queryCampaigns(store, params, now()) });
      }
      return { ...cache.get(key).value, busy: Boolean(busy) };
    },
    filters: () => {
      const items = visibleItems(store).filter((c) => c.status === 'OPEN' && (!c.applyEndAt || Date.parse(c.applyEndAt) >= now()));
      return { sources: sources(), categories: Object.entries(CATEGORIES).map(([id, name]) => ({ id, name, count: items.filter(c => c.category === id).length })),
        regions: SIDOS.map((name) => ({ name, count: items.filter(c => c.region.sido === name).length,
          districts: [...new Set(items.filter(c => c.region.sido === name).map(c => c.region.sigungu).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko')) })), types: TYPES };
    },
    status: () => {
      const t = now(), m = { exact: 0, approx: 0, none: 0 };
      for (const c of visibleItems(store)) {
        if (c.type !== 'VISIT' || !live(c, t)) continue;
        const at = coordOf(store, c);
        m[!at ? 'none' : at.exact ? 'exact' : 'approx']++;
      }
      return { sources: sources(), logs: store.logs.slice(0, 30), busy: Boolean(busy), intervalMin: 180, map: { ...m, geocoding: activeSource === 'geo', geo: geoState, kakao: Boolean(kakaoKey()) } };
    },
    toggle(id, enabled) {
      const source = SOURCES.find((s) => s.id === id);
      if (!source || !usable(source).available) throw new Error('현재 수집을 지원하지 않는 사이트입니다');
      if (typeof enabled !== 'boolean') throw new Error('수집 설정을 확인하세요');
      Object.assign(sourceState(id), { enabled, hidden: !enabled });
      save();
      return { ok: true };
    },
    bookmark(id, enabled) {
      if (!store.items[id]) throw new Error('공고가 없습니다');
      store.bookmarks = store.bookmarks.filter((x) => x !== id);
      if (enabled) store.bookmarks.push(id);
      save();
      return { bookmarked: enabled };
    },
    go(id) {
      const c = store.items[id];
      if (!c || store.sources[c.sourceId]?.hidden) return null;
      const url = safeDetailUrl(c);
      c.clicks = (c.clicks || 0) + 1;
      save();
      return url;
    }
  };
}
