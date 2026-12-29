// localhost:5999 — 관리 페이지 + 작업 API. 무거운 일(AI·브라우저)은 전부 백그라운드 작업으로 돈다.
import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAI, lastJson } from './ai.mjs';
import * as naver from './naver.mjs';
import next from 'next';
import { renderShort, FONT_CHOICES, typecastBody } from './video.mjs';
import { keyStore, publicView, LEGACY_FIELDS, KEY_DEFS } from './keys.mjs';
import { TITLE_STYLES } from './title-styles.mjs';
// 사용자가 고른 글꼴·스타일만 남긴다(모르는 값은 버리고 탭 기본값을 쓴다)
const fontPick = (input) => (FONT_CHOICES[input.titleFont] ? { titleFont: input.titleFont } : {});
import { lengthRange, lookFor, SHORT_FOLDERS, UPLOAD_TXT, uploadText, uploadTitle, voiceCredit } from './shorts-kinds.mjs';
import { fetchShortents, updateStore, similarPost } from './shortents.mjs';
import { notify } from './notify.mjs';
import * as visits from './visits.mjs';
import { pathToFileURL } from 'node:url';
// 네이버 화면을 다루는 답방 코드는 부를 때마다 새로 읽는다(고쳐도 서버 재시작 없이 반영 — 재시작하면 로그인이 풀릴 수 있어서)
const nvVisits = () => import(`${pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'naver-visits.mjs')).href}?v=${Date.now()}`);
const onPage = async (profile, name, ...args) => { const mod = await nvVisits(); return naver.usePage(config, profile, (page) => mod[name](page, ...args)); };
import { ssulPrompt, validateReel, validateImages } from './reel.mjs';
import { createCampaignService } from './campaigns.mjs';
import { youtubeUrl, extract, EXTRACT_FORMATS } from './ytdl.mjs';
import { networkSettings } from './network.mjs';
import * as autopost from './autopost.mjs';
import * as products from './products.mjs';
import * as shop from './shopconnect.mjs';
import * as lf from './longform.mjs';
import { runLongform } from './longform-run.mjs';
import * as pps from './ppshorts.mjs';
import { runPpShort } from './ppshorts-render.mjs';
import { readSource, findSources, driveBases, setDraftMark, ownFolder, unfinishedPost, DEFAULT_THUMB } from './source.mjs';
import { readHistory, mergeHistory, writeHistory, similarPosts, historyNotes } from './history.mjs';
import { createReadStream } from 'node:fs';
import { spawn } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, 'data');
const LOGS = path.join(DATA, 'logs');
mkdirSync(LOGS, { recursive: true });
// 임시 파일(첨부·상품 사진·AI 중간 파일)은 블로그 폴더가 아니라 여기에 — 블로그 폴더는 구글 드라이브일 수 있다(2026-12-27)
const WORK = path.join(DATA, 'work');
const AI_WORK = path.join(WORK, 'ai');
mkdirSync(AI_WORK, { recursive: true });

const CONFIG_FILE = path.join(HERE, 'config.json');
// 맨 앞 BOM(U+FEFF)을 떼고 파싱한다. 메모장·PowerShell로 저장한 파일 앞에 붙는다 (2026-10-16 meta.json 실측)
const parseJson = (text) => JSON.parse(String(text).replace(/^\uFEFF/, ''));
if (!existsSync(CONFIG_FILE)) writeFileSync(CONFIG_FILE, readFileSync(path.join(HERE, 'config.example.json')));
// 새로 생긴 설정 키(tts 등)는 예시 파일 기본값으로 채운다
let config = { ...parseJson(readFileSync(path.join(HERE, 'config.example.json'), 'utf8')), ...parseJson(readFileSync(CONFIG_FILE, 'utf8')) };
const saveConfig = () => writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
// API 키는 data/keys.json에만(keys.mjs). 예전에 config.tts에 넣었던 키는 켤 때 옮긴다
const keys = keyStore(DATA);
if (config.tts && keys.migrate(config.tts)) saveConfig();

const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(path.join(DATA, file), 'utf8')); } catch { return fallback; } };
const writeJson = (file, value) => writeFileSync(path.join(DATA, file), JSON.stringify(value, null, 2));
const state = readJson('state.json', { drafted: {} });
state.accounts ||= {}; // 계정 id → 마지막 세션 확인 결과
const saveState = () => writeJson('state.json', state);
const campaigns = createCampaignService(path.join(DATA, 'campaigns.json'), {
  kakaoKey: () => keys.get('kakao'), // 체험단 지도: 주소 → 좌표(없으면 Nominatim)
  // 2026-12-06 사용자 결정: robots·약관이 막은 사이트도 모은다(로컬 전용). config.json에 "campaignsAllSites": false 로 끈다
  allowRestricted: () => config.campaignsAllSites !== false,
  onAlert: (message) => { if (config.notify !== false) notify('체험단 수집 확인', message, `http://localhost:${config.port}/campaigns`); }
});

// ---- 계정: 네이버(여러 개, 계정마다 크롬 프로필 폴더) · 인스타그램 · 스레드 ----
// 비밀번호·쿠키는 저장하지 않는다. 네이버 로그인은 사람이 직접 하고 크롬 프로필에 남는다. 인스타·스레드는 아직 이름·아이디만 적어 둔다.
const SERVICES = { naver: '네이버', instagram: '인스타그램', threads: '스레드' };
// 예전 버전(계정 하나, data/chrome-profile, config.blogId)을 첫 네이버 계정으로 옮긴다 — 다시 로그인하지 않아도 된다
if (!Array.isArray(config.accounts)) {
  config.accounts = [];
  if (existsSync(path.join(DATA, 'chrome-profile')) || config.blogId) {
    config.accounts.push({ id: 'naver-1', service: 'naver', name: config.blogId || '네이버 1', blogId: config.blogId || '', profile: 'chrome-profile' });
    config.defaultNaver = 'naver-1';
    if (state.session) state.accounts['naver-1'] = state.session;
  }
  delete config.blogId; delete state.session;
  saveConfig(); saveState();
}
const naverAccounts = () => config.accounts.filter((a) => a.service === 'naver');
const defaultNaverOf = () => naverAccounts().find((a) => a.id === config.defaultNaver) || naverAccounts()[0] || null;
// 고른 계정, 안 골랐으면 기본 계정. 고른 계정이 지워졌으면 다른 블로그에 저장하지 않게 멈춘다
function naverAccount(id) {
  const account = id ? naverAccounts().find((a) => a.id === id) : defaultNaverOf();
  if (id && !account) throw new Error('고른 네이버 계정이 없습니다. 설정 → 계정 관리를 확인하세요.');
  if (!account) throw new Error('네이버 계정이 없습니다. 설정 → 계정 관리에서 추가하세요.');
  return account;
}
// 작업 폴더: 네이버 계정에 folder가 있으면 그 폴더, 없으면 설정의 기본 작업 폴더(config.blogRoot).
// '기본' 계정을 바꾸면 대시보드·글 목록·추천·숏폼이 그 계정 폴더를 본다. 다른 계정 글은 그 계정 폴더에 그대로 있다.
// 고른 계정(없으면 기본 계정, 계정이 하나도 없으면 null). 고른 계정이 지워졌으면 멈춘다
function naverAccountOrNone(id) {
  if (!id) return defaultNaverOf();
  const account = naverAccounts().find((a) => a.id === id);
  if (!account) throw new Error('고른 네이버 계정이 없습니다. 설정 → 계정 관리를 확인하세요.');
  return account;
}
const rootOf = (account) => account?.folder || config.blogRoot || '';
const curRoot = () => rootOf(defaultNaverOf());
const allRoots = () => [...new Set([config.blogRoot, ...naverAccounts().map((a) => a.folder)].filter(Boolean))];
const rootOk = (root) => Boolean(root) && existsSync(root);
// 로그인이 필요 없는 화면 읽기용 프로필: 기본 계정 것을 쓰고, 계정이 없으면 따로 하나 둔다
const readerProfile = () => defaultNaverOf()?.profile || 'profiles/reader';
let loginFor = null; // 로그인 창이 열려 있는 계정 id — 화면을 새로 열어도 '로그인하는 중'을 보여 주려고
const defaultSession = () => { const a = defaultNaverOf(); return a ? state.accounts[a.id] || null : null; };
async function checkSession(account) {
  const s = { ...(await naver.session(config, account.profile)), checkedAt: new Date().toISOString() };
  state.accounts[account.id] = s;
  // 로그인한 계정의 '내 블로그'로 가서 읽은 주소가 맞는 값이다 → 비었거나 다르면 고친다(예전에 잘못 저장된 아이디로 임시저장이 실패했었다)
  if (s.blogId && account.blogId !== s.blogId) { account.blogId = s.blogId; saveConfig(); }
  saveState();
  return s;
}
const jobs = readJson('jobs.json', []).map((j) => (j.status === 'running' ? { ...j, status: 'failed', error: '서버 재시작으로 중단됨' } : j));
const saveJobs = () => writeJson('jobs.json', jobs.slice(0, 200));

const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const today = () => new Date().toLocaleDateString('sv-SE');

// ---- 작업 ----
function removeJob(job) {
  jobs.splice(jobs.indexOf(job), 1);
  rmSync(path.join(LOGS, `${job.id}.log`), { force: true });
  saveJobs();
}

function startJob(type, input, work) {
  const job = { id: `${stamp()}-${Math.random().toString(36).slice(2, 6)}`, type, input, status: 'running', startedAt: new Date().toISOString() };
  jobs.unshift(job); saveJobs();
  const logFile = path.join(LOGS, `${job.id}.log`);
  const log = (line) => appendFileSync(logFile, `[${new Date().toLocaleTimeString('ko-KR')}] ${line}\n`);
  const wait = work(job, log)
    .then((result) => Object.assign(job, { status: 'done', result }))
    .catch((error) => { log(`오류: ${error.message}`); Object.assign(job, { status: 'failed', error: error.message }); })
    .finally(() => { job.endedAt = new Date().toISOString(); saveJobs(); announce(job); });
  Object.defineProperty(job, 'wait', { value: wait }); // 다른 작업이 끝날 때까지 기다릴 때(쇼츠 자동화). 저장되는 JSON에는 안 들어간다
  return job;
}

// 끝난 작업을 Windows 알림으로 알린다 (설정에서 끌 수 있다). 누르면 작업 로그가 열린다
const JOB_NAMES = { extract: 'mp3·mp4 추출', autopost: '글 자동화', products: '오늘의 상품', shopsearch: '쇼핑 커넥트 검색', shopconnect: '쇼핑 커넥트 글',longform: '롱폼', ppshort: '빠박이 쇼츠', write: '글 생성', draft: '임시저장', discover: '수집·추천', reel: '썰 숏폼 생성', render: '숏폼 렌더링', visit: '답방 준비' };
function announce(job) {
  if (config.notify === false || !JOB_NAMES[job.type]) return;
  const what = job.input.topic || job.input.query || path.basename(job.input.postDir || job.input.dir || '') || '';
  const minutes = Math.max(1, Math.round((Date.parse(job.endedAt) - Date.parse(job.startedAt)) / 60000));
  const title = `${JOB_NAMES[job.type]} ${job.status === 'done' ? '완료' : '실패'}${what ? ` · ${what}` : ''}`;
  const body = job.status === 'done'
    ? (job.type === 'discover' ? `추천 주제 ${job.result?.picks ?? 0}개 · ` : job.type === 'shopsearch' ? `후보 ${job.result?.count ?? 0}개 · ` : ['autopost', 'products', 'shopconnect'].includes(job.type) ? `임시저장 ${job.result?.made?.length ?? 0}편 · ` : '') + `${minutes}분 걸림. 눌러서 결과 보기`
    : String(job.error || '').slice(0, 120);
  notify(title, body, `http://localhost:${config.port}/?tab=${job.type === 'discover' ? 'home' : job.type === 'autopost' ? 'autoposts' : job.type === 'products' ? 'products' : ['shopsearch', 'shopconnect'].includes(job.type) ? 'shopconnect' :job.type === 'longform' ? 'longform' : job.type === 'ppshort' ? 'ppshorts' : 'jobs'}`);
}

const POST_RE = /^POST_DIR=(.+)$/m;
const jobLogText = (job) => fs.readFile(path.join(LOGS, `${job.id}.log`), 'utf8').catch(() => '');
// AI가 POST_DIR을 안 적었을 때: 이 작업이 도는 동안 생긴 글 폴더 중 작업 기록에 나온 것
async function newestPostSince(since, root, job) {
  const born = [];
  for (const { dir } of await scanPosts(root)) {
    const st = await fs.stat(dir).catch(() => null);
    if (st && st.birthtimeMs >= since) born.push(dir);
  }
  return ownFolder(born, await jobLogText(job)) || null;
}

// 다시 생성할 때 원래 작업하던 글 폴더: 결과 폴더 → 고치던 폴더 → (실패한 작업) 그 작업이 도는 동안 생긴 날짜 폴더
// 같은 시간에 글 여러 편이 돌아 이 작업 로그에 가장 많이 나온 폴더를 고른다(동률이거나 안 나오면 새 폴더 — 다른 PC에서 동기화된 글을 덮어쓰지 않게).
async function postDirOf(job, root) {
  for (const dir of [job.result?.postDir, job.input.reviseDir]) if (dir && insideRoot(dir) && existsSync(dir)) return dir;
  if (job.type !== 'write' || !rootOk(root)) return '';
  const from = Date.parse(job.startedAt) - 5000, to = Date.parse(job.endedAt || new Date().toISOString()) + 5000;
  const born = [];
  const look = async (dir, depth) => {
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || /^[_.]/.test(e.name)) continue;
      const full = path.join(dir, e.name);
      if (/^\d{8}-/.test(e.name)) { const t = (await fs.stat(full)).birthtimeMs; if (t >= from && t <= to) born.push(full); }
      else if (depth < 2) await look(full, depth + 1);
    }
  };
  await look(root, 1);
  return born.length ? ownFolder(born, await jobLogText(job)) : '';
}

const hasRules = (root) => existsSync(path.join(root, 'AGENTS.md'));
// 블로그 작업 폴더가 없으면 AI가 엉뚱한 곳에 글을 쓰고 '게시물 폴더를 찾지 못했습니다'로 끝난다 → 시작 전에 막는다
function needRoot(root = curRoot()) {
  if (!rootOk(root)) throw new Error('블로그 작업 폴더가 지정되지 않았거나 없습니다. 설정 → 기본 작업 폴더(또는 계정 관리의 계정별 작업 폴더)를 먼저 지정하세요.');
  return root;
}
// 훅(후킹): 궁금하게 만들되 바로 답한다. 규칙 파일이 없는 블로그와 숏폼 대본에 쓴다(있으면 블로그 규칙이 우선)
const HOOK_RULES = [
  '- 제목: 짧은 메인 키워드를 앞에 두고 훅 1~2개(숫자·반전·타깃 콕·이득/손해·질문·첫 반응)를 붙인다. "정리·총정리·안내"로 끝나는 목차형 제목은 쓰지 않는다.',
  '- 도입 첫 문장: 결과 먼저 / 오해 깨기 / 구체적 숫자 / 막힌 장면 중 하나로 시작한다. "오늘은 ~을 알아보겠습니다" 같은 정형구는 쓰지 않는다.',
  '- 소제목: 일부(절반 이하)는 독자의 질문이나 의외의 사실로 쓰고, 그 바로 다음 문장에서 답한다. 섹션 끝에 다음이 궁금해지는 한 줄을 글당 1~2번 둘 수 있다.',
  '- 훅의 숫자·반전은 본문에서 사실로 확인돼야 한다. "충격·경악·99%가 모르는" 같은 근거 없는 과장, 답을 끝까지 미루는 예고는 쓰지 않는다.'
];
// 규칙 파일이 없는 블로그용 기본 형식. 글 목록이 읽을 수 있게 meta.json만은 꼭 남긴다
const DEFAULT_FORMAT = [
  '이 폴더에는 작성 규칙(AGENTS.md)이 없다. 다음 기본 형식으로 쓴다:',
  '- 폴더: <이 폴더>/<분류 폴더(지정됐으면)>/<YYYYMMDD>-<짧은 주제>/',
  '- 파일: <주제>.html(네이버 블로그에 붙일 본문, 제목은 <title>과 <h1>), assets/ (이미지는 webp), meta.json',
  '- meta.json: {"title","category_name","main_keyword","tags":[],"thumbnail":"assets 안 파일명","images":[],"created_at":"YYYY-MM-DD"}',
  '- 1인칭 블로그 말투, 소제목(h2) 3~5개, 공백 제외 1,200~2,000자, 마지막에 해시태그 10~20개. 확인 안 된 사실은 쓰지 않는다.',
  ...HOOK_RULES
].join('\n');

// 사용자 첨부는 역할이 둘이다: files = 내가 찍은 사진·영상(본문에 그대로), refs = 참고 자료(사실 확인용, 이미지는 새로 만든다)
const quote = (text) => `"""\n${text}\n"""`;

// 실제 이미지(외부 이미지) 규칙. 생성 이미지가 신뢰를 못 주는 곳(실제 제품·장소·화면·인물)에 쓴다.
// '출처만 남기면 된다'가 아니다 — 한국 저작권법 제28조(인용)·제37조(출처 명시)와 퍼블리시티권을 기준으로 안전한 것만 허용한다.
// 블로그 폴더 규칙(AGENTS.md)에 이미지 규칙이 따로 있으면 그쪽이 우선이다.
// 내 사진을 주면 auto(내 사진 중심), 안 주면 real(공식 사진·캡처 먼저) — 작업 입력에 imageMode가 따로 있으면 그것
const IMAGE_MODES = {
  auto: '이미지: 내 사진을 중심으로 규칙대로 만든다. 생성 이미지로는 독자가 믿기 어려운 곳(실제 제품·메뉴·장소·공식 화면)은 아래 "실제 이미지 규칙"에 맞는 실제 이미지를 쓸 수 있다.',
  // {썸네일}은 블로그 폴더 gongbang.json의 thumbnailNote, 없으면 DEFAULT_THUMB
  real: '이미지: 내 사진이 없으니 실제 이미지 우선. {썸네일}(공식 이미지는 장면을 맞추는 참고로만), 본문 이미지는 공식 배포 이미지 → 공식 화면·공식 영상 장면 캡처 순으로 먼저 찾는다. 웹 검색으로 공식 홈페이지·공식몰·뉴스룸·공식 유튜브를 직접 찾아도 된다. 맞는 것이 없을 때만 생성한다.',
  generated: '이미지: 외부 이미지를 쓰지 않는다. 내 사진과 생성 이미지만 쓴다.'
};
const IMAGE_RULES = [
  '실제 이미지 규칙:',
  '- 쓸 수 있는 것: ① 공식 배포 이미지 — 기업·기관 뉴스룸/보도자료 사진, 소속사·방송사 보도용 사진, 공식 홈페이지·공식몰의 제품·메뉴·매장 이미지, 공공누리(출처표시) 자료 ② 인용 — 글의 내용을 설명·비평하는 데 꼭 필요한 화면(공식 앱·사이트 화면, 소개하는 공식 채널 영상의 썸네일·장면). 본문이 주이고 이미지는 보조여야 하며, 외부 인용 이미지는 글당 3장 이하(공식 영상 자체를 소개하는 글은 그 영상 장면 6장까지, 장면마다 본문 설명 2~3줄).',
  '- 쓰지 않는 것: 통신사·언론사 사진(연합뉴스·뉴스1·뉴시스·게티이미지·AP 등 기자 크레딧이나 워터마크가 있는 사진 — 출처를 적어도 무단 사용이다), 공식 계정이라도 개인 SNS(인스타그램 등) 게시물 사진, 공식 배포가 아닌 연예인·인물 사진(팬·파파라치 사진, 다른 블로그·커뮤니티에서 퍼온 사진), 스톡 사이트 워터마크 이미지, 출처를 알 수 없는 이미지. 실존 인물 얼굴은 썸네일에 쓰지 않는다(퍼블리시티권).',
  '- 정확성: 이미지 속 인물·상품·장면이 본문이 말하는 바로 그것이어야 한다(다른 상품·다른 회차·다른 사람 금지). 직접 열어 확인하고, 인물 이름은 공식 자료로 확인될 때만 캡션에 쓴다. 영상 장면은 본문 순서대로 놓고 캡션에 장면과 시점을 적는다.',
  '- 쓰는 방법: 원본 주소에서 직접 내려받아 assets에 넣고 규칙대로 webp로 바꾼다. 워터마크·로고를 지우거나 내용을 바꾸지 않는다(필요한 부분만 잘라 내기·축소는 된다).',
  '- 출처 표기(필수): 그 이미지의 figcaption 끝에 짧게 "사진: ○○ 공식 홈페이지", "출처: ○○ 뉴스룸", "출처: 유튜브 ○○ 채널" 처럼 적는다. 블로그 규칙이 HTML에 출처 영역을 두지 말라고 해도, 외부 이미지 캡션의 한 줄 출처는 예외로 둔다(법적 의무).',
  '- 검증 메모에 "이미지 출처" 표(파일명 · 원본 주소 · 실린 페이지 · 사용 근거: 공식 배포/인용)를 남기고, meta.json에 "image_sources": [{"file","url","page","basis"}]를 넣는다.',
  '- 판단이 애매하면 쓰지 말고 생성 이미지로 대신한다.'
].join('\n');
// 설정에서 '공식 유튜브 영상 장면 캡처'를 켰을 때만 AI에게 캡처 방법을 알려 준다(서버 /api/youtube/frames)
const captureHelp = (postHint) => [
  '공식 유튜브 영상 장면 캡처(설정에서 켜짐): 글에 공식 채널 영상의 장면이 필요하면 PowerShell에서 아래를 실행한다. 서버가 그 시점의 플레이어 화면만 PNG로 assets에 저장한다(영상 파일은 받지 않는다).',
  `  curl.exe -s -X POST -H "x-bh: 1" "http://127.0.0.1:${config.port}/api/youtube/frames?url=<영상 주소를 URL 인코딩>&t=12:30,33:10&dir=<URL 인코딩한 ${postHint}\\assets>"`,
  '  응답 JSON: { channel, title, frames: [{ at, file }] }. 채널명으로 공식 채널(본인·소속사·방송사·브랜드 공식 채널)인지 확인하고, 아니면 쓰지 않고 파일을 지운다.',
  '  시점은 영상 설명·챕터·댓글의 타임스탬프나 본문이 말하는 장면으로 고른다. 한 영상에서 6장 이하. 저장한 뒤 이미지를 직접 열어 본문 내용과 정확히 맞는지 확인하고, 안 맞으면 지운다. 캡션: "장면 설명 · 12분 30초" 다음 줄 "사진: ○○ 공식 유튜브 영상 화면". 규칙대로 webp로 바꾼다.'
].join('\n');
// 링크 카드·동영상: 임시저장할 때 주소를 에디터에 붙여넣어 네이버 카드·영상으로 바꾼다(vendor/driver.js PASTE_LINK)
const EMBED_HELP = [
  '링크 카드·동영상(네이버 에디터에 진짜 카드·영상으로 들어간다):',
  '- 링크 카드: <div class="oglink" data-url="https://공식몰·공식 페이지 주소"><a href="같은 주소">사이트 이름</a></div> — 글당 1~2개(공식몰·신청 페이지, 같은 묶음의 내 다른 글).',
  '- 동영상: <div class="embed" data-url="https://www.youtube.com/watch?v=영상ID"></div> — 글이 그 공식 영상을 소개할 때 1개. 영상 장면 캡처와 함께 써도 된다.',
  '- 블로그 규칙에 링크 개수 제한이 있으면 그것을 따른다.'
].join('\n');
const parseTime = (v) => {
  const parts = String(v).trim().split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return parts.reduce((sum, n) => sum * 60 + n, 0);
};
const youtubeId = (url) => String(url).match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/)?.[1] || '';
// reviseDir = 작업 로그의 '다시 생성 → 지금 글 고치기': 처음부터 쓰지 않고 그 폴더의 글을 고친다. feedback = 다시 생성할 때 적은 의견
// thumbNotes = 글 생성하기의 '썸네일 요청사항'. 비면 주제에 맞게 블로그 썸네일 규칙대로 정한다
function writePrompt({ root, topic, category, notes, thumbNotes, shopconnect, files = [], refs = [], linkTexts = [], sourceUrl, sourceText, feedback, reviseDir, rewrite, imageMode, written = '' }) {
  const mode = IMAGE_MODES[imageMode] ? imageMode : files.length ? 'auto' : 'real';
  const candidates = mode === 'generated' ? [] : linkTexts.filter((l) => l.images?.length);
  return [
    hasRules(root)
      ? '이 폴더의 AGENTS.md와 거기서 읽으라고 한 규칙 파일을 모두 읽고, 그대로 따라 블로그 글 1편을 끝까지 완성하라.'
      : `블로그 글 1편을 끝까지 완성하라.\n${DEFAULT_FORMAT}`,
    reviseDir && rewrite ? `이미 쓴 글 폴더가 있다: ${reviseDir}\n같은 주제로 처음부터 다시 쓰되, 새 폴더를 만들지 말고 이 폴더에 덮어쓴다. HTML·meta.json·검증 메모는 새로 쓰고, 기존 이미지는 새 글에 맞으면 다시 써도 된다. 새 글에서 쓰지 않는 이미지 파일(assets 안 webp 등)은 지운다. 중복 확인에서 이 폴더 자신은 중복으로 보지 않는다.` : '',
    reviseDir && !rewrite ? `이미 쓴 글이 있다: ${reviseDir}\n처음부터 다시 쓰지 말고, 아래 수정 요청을 반영해 이 폴더의 글(HTML·meta.json·검증 메모)을 고쳐 완성하라. 요청과 관계없는 문단과 이미지는 그대로 둔다(바꿔야 할 때만 새로 만든다). 규칙과 검증기는 그대로 지킨다.` : '',
    feedback ? `수정 요청(이번에 꼭 반영한다):\n${feedback}` : '',
    `주제: ${topic}`,
    category ? `분류 폴더: ${category}` : '분류: 규칙에 따라 판단 (기존 분류 폴더 중 맞는 곳). 리뷰(직접 경험) 분류는 그 상품·메뉴·장소를 직접 겪은 사진·설명이 있을 때만 쓴다. 사진이 있어도 방법·예절·날씨·일정·가격·소식처럼 정보를 알려 주는 글이면 정보 분류다. 정한 분류와 이유 한 줄을 검증 메모에 남긴다.',
    notes ? `요청사항(그대로 따른다):\n${notes}` : '',
    // 쇼핑 커넥트 글: 블로그 썸네일 규칙(마스코트·굵은 글자 등)을 쓰지 않는다 — 이 문장이 없으면 블로그 규칙으로 돌아가 오덕이 썸네일이 나왔다(2026-12-19 가디건 글)
    shopconnect?.link
      ? '썸네일(대표 사진): 요청사항의 썸네일 지시만 따른다(모델 룩북 사진 + 짧은 글귀 하나, 얇은 고딕·작게). 블로그 썸네일 규칙의 마스코트·캐릭터, 굵은 글자, 노란색·외곽선·배지·말풍선·효과선은 이 글에 쓰지 않는다. 다 만든 뒤 썸네일을 열어 마스코트나 굵은 노란 글자가 있으면 다시 만든다.'
    : String(thumbNotes || '').trim()
      ? `썸네일(대표 사진) 요청(블로그 썸네일 규칙 안에서 그대로 반영한다. 장면·소품·표정·글자를 요청대로 하고, 요청에 없는 부분만 규칙대로 정한다):\n${String(thumbNotes).trim()}`
      : reviseDir && !rewrite ? '' : '썸네일(대표 사진): 따로 요청이 없다. 주제와 본문 핵심에 맞는 장면·글자를 블로그 썸네일 규칙대로 정한다.', // 고쳐 쓰기면 기존 썸네일 유지
    files.length ? `내 사진·영상(내가 직접 찍은 것 — 직접 열어 보고 본문에 실제 사진으로 넣는다. 규칙대로 webp로 바꿔 assets에 둔다):\n${files.map((f) => `- ${f}`).join('\n')}` : '',
    refs.length ? `참고 자료(PDF·HTML·캡처 등 — 직접 열어 사실·숫자·일정을 확인하는 용도. 문장을 베끼지 않는다. 쓸 만한 이미지는 그대로 넣지 말고 규칙의 이미지 스타일로 새로 만든다):\n${refs.map((f) => `- ${f}`).join('\n')}` : '',
    ...linkTexts.map((l) => `참고 링크 ${l.url} — 공식 정보로 우선한다. 요청사항이 이 페이지의 이미지를 쓰라고 하면 이미지를 내려받아 assets에 넣고 출처는 검증 메모에 남긴다. 페이지 텍스트:\n${l.text ? quote(l.text) : '(서버가 읽지 못함 — 가능하면 직접 열어 확인한다)'}`),
    sourceText ? `참고 화면(네이버 숏텐츠 요약, ${sourceUrl}) 텍스트 — 주제의 맥락 파악용이다. 문장을 베끼지 말고, 사실은 원문·공식 자료로 다시 확인한다:\n"""\n${sourceText}\n"""` : '',
    '',
    IMAGE_MODES[mode].replace('{썸네일}', () => readSource(root).thumbnailNote || DEFAULT_THUMB),
    mode === 'generated' ? '' : IMAGE_RULES,
    mode !== 'generated' && config.videoCapture ? captureHelp(reviseDir || '<게시물 폴더>') : '',
    EMBED_HELP,
    candidates.length ? `참고 링크에서 찾은 이미지 후보(실제 이미지 규칙에 맞는 것만, 글과 장면이 맞을 때만 쓴다. 맞는 게 없으면 안 써도 된다):\n${candidates.map((l) => `[${l.url}]\n${l.images.map((im) => `- ${im.src} (${im.note})`).join('\n')}`).join('\n')}` : '',
    '',
    written,
    '- 비대화형 백그라운드 실행이다. 질문하지 말고 스스로 판단해 끝까지 진행한다.',
    `- 중간 작업 파일(내려받은 원본·미리보기·스크립트)은 블로그 폴더의 tmp가 아니라 ${AI_WORK} 아래 이 글 전용 폴더에 둔다. 블로그 폴더에는 완성된 글 파일만 남긴다.`,
    reviseDir ? `- 폴더를 새로 만들지 않는다. POST_DIR은 ${reviseDir} 그대로다.` : '',
    '- 이미지 생성이 가능하면 규칙대로 생성한다. 불가능하면 이미지-재생성-프롬프트.txt를 남긴다.',
    '- 썸네일 등 이미지 속 글자는 이미지 생성으로 장면과 함께 만든다. 코드(PIL 등)로 글자를 얹지 않는다. 글자가 틀리면 다시 생성한다.',
    '- 규칙에 검증기(검사 스크립트)가 있으면 실행해 오류가 없을 때까지 고친다.',
    '- 조사 메모나 임시 폴더에서 멈추지 않는다. 확인 안 되는 내용은 빼고 본문·이미지·meta.json까지 완성한다. 그래도 완성할 수 없으면 POST_DIR 대신 `FAIL: 이유` 한 줄을 출력한다.',
    '- 완성했으면 맨 마지막 줄에 정확히 `POST_DIR=<게시물 폴더 절대경로>` 한 줄을 출력한다.'
  ].filter((line) => line !== '').join('\n');
}

// ---- 영상 결과물: 블로그 작업 폴더(오덕이 등)가 아니라 이 저장소 output\ (git 제외, 2026-12-06 사용자 결정) ----
// output\쇼츠썰|쇼츠걸그룹|쇼츠웃긴동영상\<날짜>-<제목>, output\빠박이\롱폼|숏폼\<날짜>-<제목>. 블로그 폴더는 글쓰기 전용
const OUTPUT = path.join(HERE, 'output');
// 쇼핑 커넥트 착용·사용 모델(실사 기준 사진 + 모델-설정.md)은 블로그 폴더 것을 쓴다(gongbang.json의 model, 2026-12-27 사용자 결정).
// 없으면 블로그 규칙의 착용 모델 기준을 따른다
function modelDirOf(root) {
  const source = readSource(root);
  if (source.error) throw new Error(source.error);
  return source.modelDir;
}
const SHORTS = () => OUTPUT;
const inShorts = (dir) => { const rel = path.relative(SHORTS(), path.resolve(dir)); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); };
const ttsOptions = () => ({ ...(config.tts || {}), typecastApiKey: keys.get('typecast'), elevenApiKey: keys.get('elevenlabs'), googleApiKey: keys.get('google'), chromePath: config.chromePath });
// 숏폼 폴더: output\<분류>\<날짜>-<제목>. 처음엔 주제로 만들고, 대본이 나오면 업로드 제목으로 이름을 바꾼다
const folderTitle = (v) => String(v || '').replace(/[\\/:*?"<>|#%*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 50).replace(/[. ]+$/, '') || '숏폼';
const freeDir = (base) => { let dir = base; for (let n = 2; existsSync(dir); n += 1) dir = `${base}-${n}`; return dir; };
const newShortDir = (kind, title) => freeDir(path.join(SHORTS(), SHORT_FOLDERS[kind] || '기타', `${today().replace(/-/g, '')}-${folderTitle(title)}`));
const writeUploadTxt = (dir, script) => fs.writeFile(path.join(dir, UPLOAD_TXT), uploadText(script, voiceCredit(ttsOptions().provider)));
// 대본이 정해진 뒤: 업로드 txt를 쓰고, 새로 만든 폴더면 업로드 제목으로 이름을 바꾼다(실패하면 원래 이름 그대로)
async function settleShortDir(job, dir, script, log) {
  let out = dir;
  if (!job.input.dir) {
    const want = path.join(path.dirname(dir), `${path.basename(dir).slice(0, 9)}${folderTitle(uploadTitle(script))}`);
    if (want !== dir && !existsSync(want)) {
      try { await fs.rename(dir, want); out = want; log(`폴더 이름: ${path.basename(want)}`); } catch (e) { log(`폴더 이름 바꾸기 건너뜀(${e.code || e.message})`); }
    }
  }
  job.result = { ...(job.result || {}), dir: out }; saveJobs();
  await writeUploadTxt(out, script);
  return out;
}

// mp3·mp4 추출기: data/downloads/<작업 id>/영상제목.mp3|mp4. 한 편 = 폴더 하나(휴지통으로 지우기 쉽게)
const DOWNLOADS = path.join(DATA, 'downloads');
const extractDir = (id) => (/^[\w-]+$/.test(String(id || '')) ? path.join(DOWNLOADS, id) : null);
async function extractList() {
  const names = await fs.readdir(DOWNLOADS).catch(() => []);
  const list = [];
  for (const id of names) {
    const meta = await fs.readFile(path.join(DOWNLOADS, id, 'meta.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (!meta?.file) continue;
    const stat = await fs.stat(path.join(DOWNLOADS, id, meta.file)).catch(() => null);
    if (stat) list.push({ id, ...meta, size: stat.size });
  }
  return list.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
const MEDIA_TYPE = { mp3: 'audio/mpeg', mp4: 'video/mp4' };

// 빈 칸으로 만들 때 AI에게 주는 요즘 화제: 저장된 핫 키워드(주제별 위 3개) + 숏텐츠 제목
function trendHints() {
  const hot = readJson('hotkeywords.json', {});
  const short = readJson('shortents.json', {});
  const keywords = (hot.categories || []).flatMap((c) => (c.items || []).slice(0, 3).map((k) => `${c.category}: ${k.query}`)).slice(0, 60);
  const shortTitles = (short.current || []).map((id) => short.items?.[id]?.title).filter(Boolean).slice(0, 30);
  return [...keywords, ...shortTitles];
}

// ---- 글 자동화: 스케줄·기록은 data/autopost.json (config가 아니라서 설정 화면이 오래된 값으로 덮어쓰지 못한다) ----
// 읽고 고쳐 바로 저장하는 짧은 동기 구간에서만 쓴다(await를 사이에 끼우지 않는다)
const loadAuto = () => ({ ...autopost.emptyStore(), ...readJson('autopost.json', {}) });
const saveAuto = (a) => writeJson('autopost.json', a);
const autoRunning = () => jobs.some((j) => j.type === 'autopost' && j.status === 'running');
const addSkip = (a, s, why) => { a.skips = [{ at: new Date().toISOString(), id: s.id, time: s.time, why }, ...(a.skips || [])].slice(0, 20); console.log(`글 자동화 건너뜀 ${s.time}: ${why}`); };
// 자동으로 쓴 글 표시(meta.json auto:true). 검증기는 필수 키만 보므로 키가 더 있어도 통과한다
async function markAuto(dir) {
  const meta = await readMeta(dir);
  if (meta) await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ ...meta, auto: true }, null, 2));
}
// ---- 롱폼(10분 안팎 가로 영상): 영상은 output\빠박이\롱폼\<날짜>-<제목> ----
// 고정 주인공 빠박이는 특정 블로그가 아니라 공방 공용이라 **이 저장소의 characters/babaki/**(hero.json + ref.png + 빠박이-설정.md)에 둔다.
// 오덕이(블로그 마스코트)와는 별개의 캐릭터다. 설계: docs/superpowers/specs/2026-12-03-롱폼-design.md
const LONGFORM = () => path.join(OUTPUT, '빠박이', '롱폼');
const heroDir = () => path.join(HERE, 'characters', 'babaki');
async function readHero() {
  const meta = await fs.readFile(path.join(heroDir(), 'hero.json'), 'utf8').then(parseJson).catch(() => null);
  const refFile = path.join(heroDir(), 'ref.png');
  return meta?.name && existsSync(refFile) ? { ...meta, refFile } : null;
}
// 롱폼 폴더 바로 아래의 영상 폴더만(그 밖은 거절)
const inLongform = (dir) => { const rel = path.relative(LONGFORM(), path.resolve(String(dir || ''))); return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel) && !rel.includes(path.sep); };
// 롱폼 목소리: 썰 숏폼 설정(config.tts)과 따로 고른다 — 기본 Edge 인준, 타입캐스트는 키(설정 → API 키, data/keys.json)와 목소리(config.longform)
const longformTts = () => {
  const lc = config.longform || {};
  const typecast = lc.provider === 'typecast';
  return { ...ttsOptions(), provider: typecast ? 'typecast' : 'edge', voice: lc.voice || 'ko-KR-InJoonNeural', rate: typecast ? (lc.typecastRate || '+10%') : (lc.rate || '+12%'),
    typecastApiKey: keys.get('typecast'), typecastVoiceId: lc.typecastVoiceId || '', typecastModel: lc.typecastModel || 'ssfm-v31' };
};
const typecastGet = async (p) => {
  const key = keys.get('typecast');
  if (!key) throw new Error('타입캐스트 API 키가 없습니다. 설정 → API 키에서 넣어 주세요');
  const res = await fetch(`https://api.typecast.ai${p}`, { headers: { 'X-API-KEY': key } });
  if (!res.ok) throw new Error(res.status === 401 ? '타입캐스트 API 키가 맞지 않습니다' : `타입캐스트 ${res.status}`);
  return res.json();
};
const longformRunning = () => jobs.some((j) => j.type === 'longform' && j.status === 'running');
function startAutopost(input) {
  if (autoRunning()) throw new Error('글 자동화가 이미 돌고 있습니다');
  const account = naverAccount(input.account || '');
  needRoot(rootOf(account));
  return startJob('autopost', { ...input, account: account.id }, jobTypes.autopost);
}

// ---- 빠박이 쇼츠(세로 움직이는 만화): output\빠박이\숏폼\<날짜>-<제목>. 대본·렌더는 ppshorts.mjs / ppshorts-render.mjs ----
const PPSHORTS = () => path.join(OUTPUT, '빠박이', '숏폼');
const inPpShorts = (dir) => { const rel = path.relative(PPSHORTS(), path.resolve(String(dir || ''))); return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel) && !rel.includes(path.sep); };
const ppshortRunning = () => jobs.some((j) => j.type === 'ppshort' && j.status === 'running');
// 빠박이 목소리 = 롱폼과 같은 타입캐스트 목소리(설정이 없으면 2026-12-06 사용자가 고른 영걸)
const ppHeroVoice = () => { const lc = config.longform || {}; return lc.provider === 'typecast' && lc.typecastVoiceId ? { typecastVoiceId: lc.typecastVoiceId, typecastName: lc.typecastVoiceName || '', typecastRate: lc.typecastRate || '+10%' } : { typecastVoiceId: 'tc_657139d23be20e08b0e92bae', typecastName: '영걸', typecastRate: '+10%' }; };
const jobTypes = {
  async extract(job, log) {
    const { url, format } = job.input;
    const dir = path.join(DOWNLOADS, job.id);
    await fs.mkdir(dir, { recursive: true });
    log(`${format} 받는 중 · ${url}`);
    const file = await extract(config, url, format, dir, log);
    const meta = { url, format, title: path.basename(file, path.extname(file)), file: path.basename(file), at: new Date().toISOString() };
    await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
    log(`저장: ${file}`);
    return { id: job.id, title: meta.title };
  },
  // 썰: 대본 → 장면 그림(codex) → 확대·슬라이드 전환 영상. 주제가 비면 요즘 화제에서 AI가 고른다
  async reel(job, log) {
    const kind = 'ssul';
    const topic = String(job.input.topic || '').trim();
    let dir = newShortDir(kind, topic || '썰');
    await fs.mkdir(path.join(dir, 'media'), { recursive: true });
    job.result = { dir }; saveJobs();
    const hints = topic || job.input.source ? [] : trendHints();
    if (!topic) log(job.input.source ? '붙여 넣은 글로 주제를 정합니다' : `주제가 비어 요즘 화제 ${hints.length}개에서 AI가 고릅니다`);
    log('Codex로 썰 대본과 장면 설명 작성 중');
    const seconds = lengthRange(kind, job.input.length);
    const prompt = ssulPrompt({ ...job.input, topic, seconds, hints });
    const output = await runAI(config, 'codex', prompt, { cwd: dir, log });
    let script = parseJson(await fs.readFile(path.join(dir, 'script.json'), 'utf8').catch(() => 'null'));
    if (!script) script = lastJson(output);
    validateReel(script, '');
    script.look = lookFor(kind, '', jobs.filter((j) => j.type === 'reel').length);
    Object.assign(script, { kind, ...(topic ? {} : { topic: uploadTitle(script) }), ...fontPick(job.input), ...(TITLE_STYLES[job.input.titleStyle] ? { titleStyle: job.input.titleStyle } : {}) });
    script.scenes.forEach((scene, i) => { scene.media = `media/scene-${String(i + 1).padStart(2, '0')}.png`; });
    await fs.writeFile(path.join(dir, 'script.json'), JSON.stringify(script, null, 2));
    dir = await settleShortDir(job, dir, script, log);
    log(`Codex 이미지 생성 · ${script.scenes.length}장`);
    const imagePrompt = [
      '내장 image_gen.imagegen 도구를 이용해 아래 장면마다 서로 다른 이미지를 각각 한 장 생성한다.',
      '각 이미지는 글자나 로고 없는 세로(9:16) 실사 사진이다. 그림·만화·웹툰·일러스트·3D 렌더처럼 보이면 안 된다(2026-11-22 사용자: 애니메이션 그림체는 촌스럽다). 실제 카메라로 찍은 질감·자연광·피부와 물건의 실제 질감, 장면끼리 같은 색감을 유지한다.',
      '도구가 생성한 실제 이미지 파일을 지정된 media 경로에 PNG로 복사한다. 대체 이미지, 코드로 그린 그림, 빈 파일을 쓰지 않는다.',
      '현재 작업 폴더 밖의 파일은 수정하지 않는다. 도구를 사용할 수 없거나 생성에 실패하면 실패를 보고하고 중단한다. script.json은 수정하지 않는다.',
      ...script.scenes.map((scene) => `${scene.media}: ${scene.image_prompt}`)
    ].join('\n');
    await runAI(config, 'codex', imagePrompt, { cwd: dir, log });
    await validateImages(dir, script.scenes);
    log('이미지 확인 완료 · 음성과 영상 합성 중');
    return { dir, video: await renderShort(dir, script, { tts: ttsOptions(), log }) };
  },
  async render(job, log) {
    if (!inShorts(job.input.dir)) throw new Error('숏폼 폴더가 아닙니다');
    const script = parseJson(await fs.readFile(path.join(job.input.dir, 'script.json'), 'utf8'));
    await writeUploadTxt(job.input.dir, script);
    if (script.layout === 'clip' || script.kind === 'character') throw new Error('예전 숏폼 형식은 지워졌습니다(썰만 다시 렌더링할 수 있습니다)');
    return { dir: job.input.dir, video: await renderShort(job.input.dir, script, { tts: ttsOptions(), log }) };
  },
  // 글 자동화: 핫 키워드·숏텐츠에서 AI가 주제를 골라 → 글 쓰기 → 임시저장을 한 편씩 차례로. 발행은 하지 않는다(사람이)
  // 설계: docs/superpowers/specs/2026-12-01-글-자동화-design.md
  async autopost(job, log) {
    const { sources, categories = [], count = 1 } = job.input;
    const account = naverAccount(job.input.account || '');
    const root = needRoot(rootOf(account));
    const engine = job.input.engine || config.engine;
    const date = autopost.dateOf();
    job.result = { made: [], failed: [] }; saveJobs();
    // 한 편의 결과를 기록한다(하루 편 수·연속 실패). 연속 실패 한도에 닿아 오늘 멈추면 true
    const record = (outcome) => {
      const a = loadAuto(); const { stopped } = autopost.recordPost(a, date, account.id, outcome); saveAuto(a);
      if (stopped) { log(`연속 ${autopost.FAIL_LIMIT}번 실패 — 오늘 스케줄을 멈춥니다(내일 0시에 풀림)`); if (config.notify !== false) notify('글 자동화 멈춤', `연속 ${autopost.FAIL_LIMIT}번 실패해서 오늘 스케줄을 멈췄습니다`, `http://localhost:${config.port}/?tab=autoposts`); }
      return stopped;
    };
    if (!state.accounts[account.id]?.loggedIn) log('주의: 네이버 로그인이 확인되지 않았습니다 — 글은 쓰지만 임시저장이 실패할 수 있습니다');
    let picks;
    try {
      // 후보를 최신으로. 핫 키워드는 6시간 안에 받은 것이면 그대로 쓴다(받을 때마다 브라우저가 열린다)
      if (sources.includes('shortents')) await refreshShortents().catch((e) => log(`숏텐츠를 새로 받지 못함: ${e.message} — 저장된 것을 씁니다`));
      if (sources.includes('hot') && defaultSession()?.loggedIn && Date.now() - (Date.parse(readJson('hotkeywords.json', {}).fetchedAt || 0) || 0) > HOT_EVERY) {
        await refreshHot().catch((e) => log(`핫 키워드를 새로 받지 못함: ${e.message} — 저장된 것을 씁니다`));
      }
      const cands = autopost.candidates({ hot: readJson('hotkeywords.json', null), shortents: readJson('shortents.json', null) }, sources);
      if (!cands.length) throw new Error('주제 후보가 없습니다. 핫 키워드(네이버 로그인 필요)나 숏텐츠가 비어 있습니다');
      log(`후보 ${cands.length}개 (${sources.map((s) => autopost.SOURCES[s]).join('·')})`);
      await syncHistory(root, account, log);
      const posts = await listPosts(root);
      const past = pastPosts(root, posts, account).map((p) => p.title); // 폴더를 지운 글
      const titles = posts.map((p) => p.title);
      const known = categoriesOf(posts).filter((c) => c.id);
      const a = loadAuto();
      log(`${engine}로 주제 고르는 중`);
      const raw = lastJson(await runAI(config, engine, autopost.pickPrompt({ cands, titles: [...titles, ...past], avoid: a.picked, cats: categories.length ? known.filter((c) => categories.includes(c.id)) : known, count, hasRules: hasRules(root) }), { cwd: root, log: () => {} }));
      picks = autopost.normalizePicks(raw, { cands, allowed: categories, known: known.map((c) => c.id), titles, past, avoid: a.picked, used: a.used, limit: count });
      if (!picks.length) throw new Error('쓸 만한 주제를 고르지 못했습니다(이미 쓴 글과 겹치거나 AI 답이 맞지 않음)');
    } catch (e) { record('failed'); throw e; }
    for (const [i, pick] of picks.entries()) {
      const a = loadAuto(); autopost.rememberPicks(a, [pick], date); saveAuto(a); // 실패해도 같은 후보를 또 고르지 않는다
      log(`[${i + 1}/${picks.length}] ${pick.topic}${pick.why ? ` — ${pick.why}` : ''}`);
      const notes = pick.source === 'hot'
        ? `네이버 어드바이저 주제별 인기유입검색어 ${pick.label} — 이 검색어로 들어오는 사람이 찾는 내용을 정확히 담아라`
        : `네이버 숏텐츠 [${pick.shortentsCategory}] 주제`;
      const child = startJob('write', { topic: pick.topic, category: pick.category, notes, engine, files: [], draft: true, account: account.id, auto: true,
        ...(pick.source === 'hot' ? { hotKeyword: pick.hotKeyword } : { shortentsId: pick.shortentsId, sourceUrl: pick.sourceUrl }) }, jobTypes.write);
      await child.wait;
      const postDir = child.result?.postDir && existsSync(child.result.postDir) ? child.result.postDir : '';
      if (postDir) await markAuto(postDir).catch((e) => log(`  자동 표시를 못 남김: ${e.message}`));
      const outcome = child.status === 'done' ? 'ok' : postDir ? 'half' : 'failed';
      const row = { topic: pick.topic, job: child.id, ...(postDir ? { postDir } : {}), ...(child.error ? { why: child.error } : {}) };
      (outcome === 'ok' ? job.result.made : job.result.failed).push(row); saveJobs();
      log(`  ${outcome === 'ok' ? '임시저장까지 완료' : outcome === 'half' ? `글은 썼지만 임시저장 실패: ${child.error}` : `실패: ${child.error}`}`);
      if (record(outcome)) break;
    }
    if (!job.result.made.length) throw new Error('임시저장까지 끝낸 글이 없습니다. 작업 로그를 확인하세요');
    return job.result;
  },
  // 롱폼: 주제(비우면 AI가) → 뼈대 → 대본(챕터별 말투 검수) → 장면 → 그림 → 음성 → 영상. 실패하면 같은 폴더로 이어서 만들 수 있다(input.dir)
  // 빠박이 쇼츠: 상황(주제) → 대본(커뮤니티 썰 말투) → 그림 → 타입캐스트 목소리 → 움직이는 만화. 실패하면 같은 폴더로 이어서(input.dir)
  async ppshort(job, log) {
    const hero = await readHero();
    if (!hero) throw new Error('고정 주인공이 없습니다. 빠박이 → 롱폼에서 먼저 주인공을 등록하세요');
    if (!keys.get('typecast')) throw new Error('타입캐스트 API 키가 없습니다. 설정 → API 키에서 넣어 주세요');
    await fs.mkdir(PPSHORTS(), { recursive: true });
    const resume = job.input.dir && inPpShorts(job.input.dir) && existsSync(path.join(job.input.dir, 'input.json')) ? job.input.dir : '';
    let dir = resume, input;
    if (resume) input = parseJson(await fs.readFile(path.join(dir, 'input.json'), 'utf8'));
    else {
      input = { topic: String(job.input.topic || '').trim().slice(0, 300), memo: String(job.input.memo || '').trim().slice(0, 300), intro: String(job.input.intro ?? pps.DEFAULT_INTRO).trim().slice(0, 40) };
      dir = freeDir(path.join(PPSHORTS(), `${today().replace(/-/g, '')}-${folderTitle(input.topic)}`));
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'input.json'), JSON.stringify(input, null, 2));
    }
    log(input.topic);
    job.result = { dir, topic: input.topic, stage: 'script', done: 0, total: 1 }; saveJobs();
    const out = await runPpShort({ dir, input, hero, config, runAI, lastJson, heroVoice: ppHeroVoice(), typecastKey: keys.get('typecast'), credit: voiceCredit('typecast'), log,
      progress: (stage, done, total) => { job.result = { ...job.result, stage, done, total }; saveJobs(); } });
    job.result = { ...job.result, ...out, stage: 'done' }; saveJobs();
    log(`완료: ${out.title} (${out.seconds}초)`);
    return job.result;
  },
  async longform(job, log) {
    const hero = await readHero();
    if (!hero) throw new Error('고정 주인공이 없습니다. 롱폼 화면에서 먼저 주인공을 등록하세요');
    const lc = config.longform || {};
    const tts = longformTts();
    await fs.mkdir(LONGFORM(), { recursive: true });
    job.result = { made: [], dir: '' }; saveJobs();
    const resume = job.input.dir && inLongform(job.input.dir) && existsSync(path.join(job.input.dir, 'input.json')) ? job.input.dir : '';
    const count = resume ? 1 : Math.min(lf.MANUAL_MAX_EPISODES, Math.max(1, Number(job.input.count) || 1));
    for (let n = 0; n < count; n += 1) {
      let dir = resume, input;
      if (resume) input = await fs.readFile(path.join(dir, 'input.json'), 'utf8').then(parseJson);
      else {
        input = { chip: job.input.chip || '', length: lf.lengthKey(job.input.length), voice: lf.voiceKey(job.input.voice), memo: String(job.input.memo || '').slice(0, 300), topic: String(job.input.topic || '').trim() };
        if (!input.topic) {
          log(`[${n + 1}/${count}] 주제 고르는 중`);
          const avoid = [...(await fs.readdir(LONGFORM()).catch(() => [])).map((d) => d.slice(9)), ...job.result.made.map((m) => m.topic)];
          // 가끔 AI 답이 비거나 JSON이 아니게 끝난다(2026-12-06 서버에서 1번, 같은 조건 재현은 정상) → 답 끝부분을 로그에 남기고 2번까지 다시
          for (let t = 1; t <= 3 && !input.topic; t += 1) {
            let out = '';
            try { out = await runAI(config, 'codex', lf.topicPrompt({ chip: input.chip, avoid, hints: trendHints() }), { cwd: LONGFORM(), log: () => {} }); } catch (e) { out = `오류: ${e.message}`; }
            input.topic = String(lastJson(out)?.topic || '').trim();
            if (!input.topic) log(`  주제를 못 받음(${t}/3): ${String(out || '(빈 답)').trim().slice(-200)}`);
          }
          if (!input.topic) throw new Error('주제를 정하지 못했습니다(작업 로그에 AI 답이 남아 있습니다)');
        }
        dir = freeDir(path.join(LONGFORM(), `${today().replace(/-/g, '')}-${folderTitle(input.topic)}`));
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, 'input.json'), JSON.stringify(input, null, 2));
      }
      log(`[${n + 1}/${count}] ${input.topic}`);
      job.result = { ...job.result, dir, topic: input.topic }; saveJobs();
      const out = await runLongform({ dir, input, hero, config, runAI, lastJson, tts, log,
        progress: (st) => {
          // 목소리는 음성 단계에 들어갈 때의 설정으로(그림까지 40분 넘게 걸리는 동안 목소리를 바꿀 수 있게). ctx.tts를 그 자리에서 고친다
          if (st.stage === 'voice' && st.done === 0) { Object.assign(tts, longformTts()); log(`목소리: ${tts.provider === 'typecast' ? `타입캐스트 ${(config.longform || {}).typecastVoiceName || tts.typecastVoiceId} (${tts.rate})` : `Edge 인준 (${tts.rate})`}`); }
          job.result = { ...job.result, stage: st.stage, done: st.done, total: st.total, warnings: (st.warnings || []).length }; saveJobs();
        } });
      job.result.made.push({ dir, topic: input.topic, title: out.title, seconds: out.seconds }); saveJobs();
    }
    return job.result;
  },
  // 오늘의 상품: 쿠팡 링크 + 한줄 소감 줄을 차례로 write 작업으로 돌린다(앞 줄이 실패해도 다음 줄은 진행). 임시저장까지, 발행은 사람이
  // 설계: docs/superpowers/specs/2026-12-01-오늘의상품-design.md
  async products(job, log) {
    const account = naverAccount(job.input.account || '');
    needRoot(rootOf(account));
    const engine = job.input.engine || config.engine;
    const items = job.input.items;
    job.result = { made: [], failed: [] }; saveJobs();
    for (const [i, item] of items.entries()) {
      log(`[${i + 1}/${items.length}] ${item.url}`);
      // 쿠팡 링크는 links로 넘기지 않는다 — 서버의 화면 읽기는 쿠팡에서 Access Denied로 막혀 쓸모없는 글자만 들어간다. 글 쓰는 AI가 직접 열게 요청사항에 적는다
      const child = startJob('write', { topic: products.productTopic(item), category: job.input.category || '', notes: products.productNotes(item), engine, files: item.files, draft: true, account: account.id, product: true }, jobTypes.write);
      await child.wait;
      const postDir = child.result?.postDir && existsSync(child.result.postDir) ? child.result.postDir : '';
      const title = postDir ? (await readMeta(postDir))?.title || '' : '';
      const row = { url: item.url, job: child.id, ...(title ? { title } : {}), ...(postDir ? { postDir } : {}), ...(child.error ? { why: child.error } : {}) };
      (child.status === 'done' ? job.result.made : job.result.failed).push(row); saveJobs();
      log(`  ${child.status === 'done' ? `임시저장까지 완료${title ? `: ${title}` : ''}` : postDir ? `글은 썼지만 임시저장 실패: ${child.error}` : `실패: ${child.error}`}`);
    }
    if (!job.result.made.length) throw new Error('임시저장까지 끝낸 글이 없습니다. 작업 로그를 확인하세요');
    return job.result;
  },
  // 쇼핑 커넥트 검색: 키워드로 브랜드 커넥트 상품 후보를 받아 data/shopconnect.json에 둔다(화면이 보여 주고 사용자가 고른다)
  // 설계: docs/superpowers/specs/2026-12-17-쇼핑커넥트-design.md
  async shopsearch(job, log) {
    const account = naverAccount(job.input.account || '');
    log(`브랜드 커넥트 상품 검색: ${job.input.query} · ${account.name}`);
    const { channel, items } = await naver.shopSearch(config, account.profile, job.input.query);
    const list = shop.toCandidates(items);
    const store = readJson('shopconnect.json', {});
    store.channels = { ...(store.channels || {}), [account.id]: channel };
    store.last = { query: job.input.query, account: account.id, at: new Date().toISOString(), items: list };
    writeJson('shopconnect.json', store);
    log(`후보 ${list.length}개 (받은 상품 ${items.length}개)`);
    return { count: list.length };
  },
  // 쇼핑 커넥트 글: 고른 상품마다 링크 발급 → 리뷰 모음·상품 사진 → write 작업(임시저장까지). 앞 상품이 실패해도 다음 상품은 진행
  async shopconnect(job, log) {
    const account = naverAccount(job.input.account || '');
    const modelDir = modelDirOf(needRoot(rootOf(account))); // 연결 파일이 잘못됐으면 링크를 발급하기 전에 멈춘다
    const engine = job.input.engine || config.engine;
    const picks = job.input.picks;
    job.result = { made: [], failed: [] }; saveJobs();
    // 함께 보면 좋은 글 후보: 블로그 RSS(발행된 글 최근 50편, 로그인 불필요). 못 읽으면 그 칸 없이 쓴다
    const posts = await blogRss(account);
    log(posts.length ? `함께 보면 좋은 글 후보: 발행 글 ${posts.length}편(블로그 RSS)` : '함께 보면 좋은 글: 블로그 RSS를 읽지 못해 생략');
    for (const [i, item] of picks.entries()) {
      log(`[${i + 1}/${picks.length}] ${item.name}`);
      const fail = (why, extra = {}) => { job.result.failed.push({ id: item.id, name: item.name, why, ...extra }); saveJobs(); log(`  실패: ${why}`); };
      let link = item.link;
      if (link) log(`  이미 발급된 링크: ${link}`);
      else {
        // 링크 없이 쓴 글은 수수료가 안 생긴다 → 발급 못 하면 그 상품은 건너뛴다
        try { link = await naver.shopIssueLink(config, account.profile, item); log(`  링크 발급: ${link}`); } catch (e) { fail(`링크 발급 실패: ${e.message}`); continue; }
      }
      const dir = path.join(WORK, `shop-${stamp()}-${i + 1}`);
      await fs.mkdir(dir, { recursive: true });
      const raw = await naver.shopReviews(config, account.profile, item.productUrl).catch((e) => { log(`  리뷰를 읽지 못함: ${e.message}`); return {}; });
      const pack = shop.reviewPack(raw);
      const empty = shop.packEmpty(pack);
      const packFile = path.join(dir, 'review-pack.json');
      if (!empty) await fs.writeFile(packFile, JSON.stringify({ product: { name: item.name, store: item.store, url: item.productUrl }, ...pack }, null, 2));
      log(empty ? '  리뷰 자료를 받지 못함 — 글 쓰는 AI가 상품 페이지를 직접 봅니다' : `  리뷰 ${pack.reviews.length}개 · 요약 태그 ${pack.tags.length}개 · 평가 ${pack.evaluations.length}개`);
      // 판매처 상품 사진(네이버 쇼핑 이미지 서버만)
      const images = [];
      for (const [n, src] of item.images.entries()) {
        if (!/^https:\/\/[\w.-]+\.pstatic\.net\//.test(src)) continue;
        const res = await fetch(src).catch(() => null);
        const type = res?.ok ? res.headers.get('content-type') || '' : '';
        if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 15_000_000) continue;
        const file = path.join(dir, `product-${n + 1}.${type.split('/')[1].replace('jpeg', 'jpg')}`);
        await fs.writeFile(file, buf);
        images.push(file);
      }
      log(`  상품 사진 ${images.length}장`);
      // 판매처 상세페이지 이미지(다른 색상 컷 등) — 상품 사진과 같은 서버에서만, 장당 15MB까지
      const details = [];
      for (const [n, src] of (raw.details || []).entries()) {
        if (details.length >= 12 || !/^https:\/\/[\w.-]+\.pstatic\.net\//.test(src) || item.images.some((u) => u.split('?')[0] === src)) continue;
        const res = await fetch(src).catch(() => null);
        const type = res?.ok ? res.headers.get('content-type') || '' : '';
        if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 15_000_000) continue;
        const file = path.join(dir, `detail-${String(n + 1).padStart(2, '0')}.${type.split('/')[1].replace('jpeg', 'jpg')}`);
        await fs.writeFile(file, buf);
        details.push(file);
      }
      log(`  상세페이지 이미지 ${details.length}장`);
      if (raw.detailsFrom?.length) await fs.writeFile(path.join(dir, 'detail-from.json'), JSON.stringify(raw.detailsFrom, null, 2)); // 이미지가 페이지 어디서 왔는지
      const child = startJob('write', { topic: shop.shopTopic(item), category: job.input.category || '', notes: shop.shopNotes({ ...item, link }, { packFile, pack, images, details, empty, label: config.shopconnect?.label || shop.LABEL, modelDir, related: shop.relatedCandidates(posts, { ...item, query: job.input.query || '' }) }), engine, files: [], draft: true, account: account.id, shopconnect: shop.metaOf({ ...item, link }) }, jobTypes.write);
      await child.wait;
      const postDir = child.result?.postDir && existsSync(child.result.postDir) ? child.result.postDir : '';
      const title = postDir ? (await readMeta(postDir))?.title || '' : '';
      const row = { id: item.id, name: item.name, link, job: child.id, ...(title ? { title } : {}), ...(postDir ? { postDir } : {}), ...(child.error ? { why: child.error } : {}) };
      (child.status === 'done' ? job.result.made : job.result.failed).push(row); saveJobs();
      log(`  ${child.status === 'done' ? `임시저장까지 완료${title ? `: ${title}` : ''}` : postDir ? `글은 썼지만 임시저장 실패: ${child.error}` : `실패: ${child.error}`}`);
    }
    if (!job.result.made.length) throw new Error('임시저장까지 끝낸 글이 없습니다. 작업 로그를 확인하세요');
    return job.result;
  },
  async write(job, log) {
    const since = Date.now() - 5000;
    const engine = job.input.engine || config.engine;
    if (job.input.shortentsId) await linkShortents(job.input.shortentsId, job.id);
    if (job.input.hotKeyword) await linkHot(job.input.hotKeyword, job.id);
    const root = needRoot(rootOf(naverAccountOrNone(job.input.account)));
    const inPlace = Boolean(job.input.reviseDir) && existsSync(job.input.reviseDir);
    const revising = inPlace && !job.input.rewrite; // 고쳐 쓰기는 자료를 다시 읽지 않는다. 같은 폴더에 처음부터 다시 쓰기는 다시 읽는다
    if (inPlace) log(`${revising ? '고쳐 쓰기' : '같은 폴더에 처음부터 다시 쓰기'}: ${job.input.reviseDir}`);
    let sourceText = '';
    if (job.input.sourceUrl && !revising) {
      log('숏텐츠 요약 화면 읽는 중');
      sourceText = (await naver.scrape(config, readerProfile(), job.input.sourceUrl, 2500).catch((e) => { log(`  읽지 못함: ${e.message} — 주제만으로 씁니다`); return { text: '' }; })).text.slice(0, 8000);
    }
    // 참고 링크: 페이지 글자를 읽어 넘긴다 (최대 5개, 각 6,000자). 못 읽으면 주소만 넘겨 AI가 직접 열게 한다
    const linkTexts = [];
    for (const url of revising ? [] : (job.input.links || []).slice(0, 5)) {
      log(`참고 링크 읽는 중: ${url}`);
      const wantImages = job.input.imageMode !== 'generated';
      const page = await naver.scrape(config, readerProfile(), url, 2000, { withImages: wantImages }).catch((e) => { log(`  읽지 못함: ${e.message}`); return null; });
      // 유튜브: 영상 장면 캡처는 서버가 하지 않는다(영상 내려받기는 유튜브 약관 위반) → 공식 썸네일만 후보로. 장면이 필요하면 직접 캡처해 '내 사진'으로 넣는다.
      // 화면의 다른 이미지(댓글 첨부 등)는 남이 올린 것이라 후보에서 뺀다
      const yt = wantImages && youtubeId(url);
      const images = yt ? [] : page?.images || [];
      if (yt) images.unshift({ src: `https://i.ytimg.com/vi/${yt}/maxresdefault.jpg`, note: `유튜브 영상 썸네일 · ${page?.title || ''}`.slice(0, 100) });
      if (images.length) log(`  이미지 후보 ${images.length}개`);
      linkTexts.push({ url, text: page?.text?.replace(/\n{3,}/g, '\n\n').slice(0, 6000) || '', images });
    }
    // 이미 쓴 글: 폴더를 지웠어도 글기록.json과 블로그 RSS로 찾는다. 고쳐 쓰기·다시 쓰기는 자기 자신과 겹치므로 보지 않는다
    let written = '';
    if (!inPlace) {
      const account = naverAccountOrNone(job.input.account) || defaultNaverOf();
      await syncHistory(root, account, log);
      const now = await listPosts(root);
      const similar = similarPosts(job.input.topic.replace(/^쇼핑 커넥트 상품 글: /, ''), [...now.map((p) => ({ ...p, date: p.created, link: linkOf(root, p) })), ...pastPosts(root, now, account)]);
      if (similar.length) log(`비슷한 기존 글 ${similar.length}편: ${similar.slice(0, 3).map((p) => p.title).join(' / ')}`);
      written = historyNotes(similar, { stop: !job.input.shopconnect && !job.input.product });
    }
    log(`${engine} 실행 · 주제: ${job.input.topic}`);
    const output = await runAI(config, engine, writePrompt({ ...job.input, reviseDir: inPlace ? job.input.reviseDir : '', root, sourceText, linkTexts, written }), { cwd: root, log });
    // 상품 정보를 못 읽었을 때처럼 AI가 글을 만들지 않고 이유만 돌려준 경우(FAIL: …) — 엉뚱한 새 폴더를 글로 착각하지 않게 바로 실패로 한다
    const refusal = !POST_RE.test(output) && output.match(/^FAIL:\s*(.+)$/m);
    if (refusal) throw new Error(refusal[1].trim());
    const postDir = output.match(POST_RE)?.[1]?.trim().replace(/^`|`$/g, '') || (inPlace ? job.input.reviseDir : await newestPostSince(since, root, job));
    if (!postDir || !existsSync(postDir)) throw new Error('게시물 폴더를 찾지 못했습니다');
    // 폴더가 있어도 글이 없으면 실패다. 완료로 두면 빈 결과를 모르고 지나친다(2026-12-29 후쿠오카 약국 쇼핑)
    const unfinished = insideRoot(postDir) ? await unfinishedPost(postDir) : '블로그 작업 폴더 밖에 만들었습니다';
    if (unfinished) throw new Error(`글이 완성되지 않았습니다: ${unfinished}. 작업 로그 끝에서 AI가 멈춘 이유를 확인하세요`);
    log(`게시물 폴더: ${postDir}`);
    if (inPlace) {
      // AI가 meta.json을 새로 쓰며 표시를 지웠을 수도 있어 둘 다 확인해 지운다
      const had = state.drafted[postDir] || (await readMeta(postDir))?.draft;
      if (had) { await clearDraftMark(postDir); log('글이 바뀌어 임시저장 표시를 지웠습니다 — 다시 임시저장하세요'); }
    }
    job.result = { postDir }; saveJobs(); // 임시저장이 실패해도 쓴 글 폴더는 남긴다
    // 쇼핑 커넥트 글: 임시저장 때 에디터 '쇼핑커넥트'로 넣을 상품을 meta.json에 남긴다(나중에 다시 임시저장해도 같은 상품)
    if (job.input.shopconnect?.link) {
      const metaFile = path.join(postDir, 'meta.json');
      let meta = null;
      try { meta = JSON.parse((await fs.readFile(metaFile, 'utf8')).replace(/^﻿/, '')); } catch (e) { log(`meta.json을 읽지 못함: ${e.message}`); }
      if (!meta) throw new Error('meta.json이 없어 쇼핑 커넥트 상품 정보를 남기지 못했습니다');
      meta.shopconnect = shop.metaOf(job.input.shopconnect);
      await fs.writeFile(metaFile, JSON.stringify(meta, null, 2));
    }
    await syncHistory(root, naverAccountOrNone(job.input.account) || defaultNaverOf(), log, { rss: false }); // 폴더를 지우기 전에 기록부터
    if (job.input.draft) await draft(postDir, log, job.input.account);
    return { postDir };
  },
  async draft(job, log) { await draft(job.input.postDir, log, job.input.account); return { postDir: job.input.postDir }; },
  async discover(job, log) {
    const out = {};
    log('핫 키워드(어드바이저 주제별 인기유입검색어) 받는 중');
    const hot = await refreshHot().catch((e) => { log(`  받지 못함: ${e.message} — 저장된 것을 씁니다`); return readJson('hotkeywords.json', null); });
    if (hot?.categories?.length) {
      out.reward = hot.categories.map((c) => `[${c.category}] ${c.items.map((k) => `${k.query}${k.change == null ? '(new)' : k.change > 0 ? `(+${k.change})` : ''}`).join(', ')}`).join('\n');
      log(`  ${hot.date} 기준 ${hot.categories.length}개 주제`);
    }
    const st = await refreshShortents().catch(() => readJson('shortents.json', null));
    const now = (st?.current || []).map((id) => st.items[id]).filter(Boolean);
    if (now.length) { out.shortents = now.map((x) => `${x.rank}. [${x.category}] ${x.title}`).join('\n'); log(`숏텐츠 ${now.length}개`); }
    if (!out.reward && !out.shortents) throw new Error('핫 키워드도 숏텐츠도 받지 못했습니다');
    writeJson('discover-raw.json', { at: new Date().toISOString(), ...out });
    const engine = job.input.engine || config.engine;
    log(`${engine}로 추천 정리 중`);
    // 블로그마다 분류·기록 방식이 달라서, 분류 목록과 이미 쓴 글 제목을 직접 넘긴다
    await syncHistory(curRoot(), defaultNaverOf(), log);
    const folderPosts = await listPosts(curRoot());
    const posts = [...folderPosts, ...pastPosts(curRoot(), folderPosts, defaultNaverOf())];
    const cats = categoriesOf(folderPosts).filter((c) => c.id);
    const prompt = [
      '아래는 네이버 크리에이터 어드바이저의 주제별 인기유입검색어(어제 기준, 괄호는 순위 변동·new는 새로 등장)와 숏텐츠 목록이다.',
      '이 폴더에 AGENTS.md가 있으면 블로그 성격과 분류 기준을 참고하라. 규칙에 "주제 기준"이 있으면 그 기준으로 고른다. 아래 "이미 쓴 글"과 겹치는 주제는 빼라.',
      '파일은 수정하지 말고, 결과를 JSON 하나로만 출력하라:',
      `{"reward":[{"keyword":"","note":""}],"shortents":[{"topic":"","note":""}],"picks":[{"topic":"","category":"${cats.length ? cats.map((c) => c.id).join('|') : ''}","main_keyword":"","why":"","angle":""}]}`,
      cats.length ? `category는 다음 분류 폴더 중 하나: ${cats.map((c) => c.name).join(', ')}` : 'category는 빈 문자열로 둔다.',
      'picks는 지금 올리기 좋은 순서로 5~10개. 화면에 없는 숫자를 지어내지 마라.',
      '', '=== 이미 쓴 글 (최근 300편) ===', ...posts.slice(0, 300).map((p) => `- ${p.title}`),
      '', '=== 핫 키워드 ===', out.reward || '(없음)', '', '=== 숏텐츠 ===', out.shortents || '(없음)'
    ].join('\n');
    const parsed = lastJson(await runAI(config, engine, prompt, { cwd: curRoot(), log: () => {} }));
    if (!parsed) throw new Error('AI 결과에서 JSON을 찾지 못했습니다');
    const result = { at: new Date().toISOString(), ...parsed };
    writeJson('discover.json', result);
    log(`추천 ${parsed.picks?.length || 0}개`);
    return { picks: parsed.picks?.length || 0 };
  },
  async scrape(job, log) { log(`읽는 중: ${job.input.url}`); return naver.scrape(config, readerProfile(), job.input.url); },
  // 댓글 답방 준비: 내소식에서 새 댓글 → 서로이웃만 → 그 사람의 최근 글 읽기 → AI가 초안. 보내기는 화면에서 사람이 누른다
  async visit(job, log) {
    const account = naverAccount(job.input.account);
    const store = readJson('visits.json', visits.emptyStore());
    log(`내소식에서 새 댓글 읽는 중 · ${account.name}`);
    const comments = await onPage(account.profile, 'myNewsComments', account.blogId);
    log(`  댓글 ${comments.length}개 중 새 댓글 ${visits.mergeComments(store, comments)}개`);
    // 서로이웃 목록은 하루 한 번만 새로 읽는다(이웃이 많으면 여러 쪽이라 오래 걸린다)
    if (!store.buddies.at || Date.now() - Date.parse(store.buddies.at) > 86400_000) {
      log('서로이웃 목록 읽는 중');
      const ids = await onPage(account.profile, 'mutualBuddies', account.blogId);
      // 0명이면 화면을 못 읽은 것일 수 있어 저장해 두지 않는다(다음에 다시 읽게)
      store.buddies = ids.length ? { at: new Date().toISOString(), ids } : { at: null, ids: [] };
    }
    log(`  서로이웃 ${store.buddies.ids.length}명`);
    const targets = visits.pickTargets(store, { myBlogId: account.blogId, buddyIds: store.buddies.ids });
    writeJson('visits.json', store);
    if (!targets.length) { log('답방할 새 서로이웃 댓글이 없습니다'); return { drafted: 0 }; }
    for (const t of targets) {
      const latest = await visits.latestPost(t.author.blogId).catch((e) => { log(`  ${t.author.name}: 최근 글을 못 찾음 (${e.message})`); return null; });
      if (!latest) { t.status = 'skipped'; t.reason = '최근 글을 찾지 못함'; continue; }
      const page = await naver.scrape(config, readerProfile(), latest.url, 1500).catch(() => null);
      t.target = { ...latest, text: page?.text?.replace(/\n{3,}/g, '\n\n').slice(0, 4000) || '' };
      t.status = 'preparing';
      log(`  ${t.author.name} → ${latest.title}`);
    }
    const ready = targets.filter((t) => t.status === 'preparing');
    writeJson('visits.json', store);
    if (!ready.length) return { drafted: 0 };
    const engine = job.input.engine || config.engine;
    log(`${engine}로 초안 ${ready.length}개 쓰는 중`);
    const parsed = lastJson(await runAI({ ...config, codexEffort: config.codexEffort || 'medium' }, engine, visits.draftPrompt(ready), { cwd: DATA, log: () => {} }));
    if (!parsed) throw new Error('AI 결과에서 초안을 찾지 못했습니다');
    const drafted = visits.applyDrafts(store, parsed);
    for (const t of ready) if (t.status === 'preparing') { t.status = 'skipped'; t.reason = 'AI가 초안을 주지 않음'; }
    store.lastPrepare = new Date().toISOString();
    writeJson('visits.json', store);
    log(`초안 ${drafted}개 준비됨 — 댓글 답방 화면에서 확인하고 보내 주세요`);
    return { drafted };
  }
};


// ---- 숏텐츠: 자동 조회(기본 30분) + 저장 ----
const SHORTENTS_FILE = path.join(DATA, 'shortents.json');
let shortentsBusy = null;
function refreshShortents() {
  // 동시에 두 번 부르면 한 번만 받는다
  shortentsBusy ||= fetchShortents()
    .then(async (items) => {
      const st = await updateStore(SHORTENTS_FILE, items);
      if (items.errors?.length) { st.lastError = `일부 분류를 받지 못함: ${items.errors.join(', ')}`; writeJson('shortents.json', st); }
      return st;
    })
    .catch((error) => { const st = readJson('shortents.json', { items: {} }); st.lastError = error.message; writeJson('shortents.json', st); throw error; })
    .finally(() => { shortentsBusy = null; });
  return shortentsBusy;
}
async function linkShortents(id, jobId) {
  const st = readJson('shortents.json', null);
  if (st?.items?.[id]) { st.items[id].jobId = jobId; writeJson('shortents.json', st); }
}
const shortentsMinutes = () => Math.max(0, Number(config.shortentsIntervalMin ?? 30) || 0);
let shortentsTimer = null;
function scheduleShortents() {
  clearTimeout(shortentsTimer);
  const minutes = shortentsMinutes();
  if (!minutes) return; // 0 = 자동 조회 끔
  const last = Date.parse(readJson('shortents.json', {}).lastFetch || 0) || 0;
  const wait = Math.max(5_000, last + minutes * 60_000 - Date.now()); // 서버를 켰을 때 오래됐으면 곧바로
  shortentsTimer = setTimeout(() => { refreshShortents().catch(() => {}).finally(scheduleShortents); }, wait);
}
scheduleShortents();

// ---- 핫 키워드: 어드바이저 주제별 인기유입검색어. 하루 단위 데이터라 6시간마다 한 번 받는다(로그인돼 있을 때만) ----
let hotBusy = null;
function refreshHot() {
  hotBusy ||= Promise.resolve().then(() => naver.hotKeywords(config, naverAccount().profile))
    .then((fresh) => {
      const old = readJson('hotkeywords.json', {});
      const st = { ...fresh, fetchedAt: new Date().toISOString(), jobs: old.jobs || {}, lastError: null };
      writeJson('hotkeywords.json', st);
      return st;
    })
    .catch((error) => { writeJson('hotkeywords.json', { ...readJson('hotkeywords.json', {}), lastError: error.message }); throw error; })
    .finally(() => { hotBusy = null; });
  return hotBusy;
}
async function linkHot(query, jobId) {
  const st = readJson('hotkeywords.json', null);
  if (st) { st.jobs = { ...st.jobs, [query]: jobId }; writeJson('hotkeywords.json', st); }
}
const HOT_EVERY = 6 * 3600_000;
// 사이드바의 로그인 표시가 오래된 값이 되지 않게, 기본 계정 세션을 3시간마다(서버를 켰을 때도) 조용히 확인한다
const SESSION_EVERY = 3 * 3600_000;
async function keepFresh() {
  const account = defaultNaverOf();
  if (account && !loginFor) {
    const checked = Date.parse(state.accounts[account.id]?.checkedAt || 0) || 0;
    if (Date.now() - checked > SESSION_EVERY) await checkSession(account).catch(() => {});
  }
  const last = Date.parse(readJson('hotkeywords.json', {}).fetchedAt || 0) || 0;
  if (defaultSession()?.loggedIn && Date.now() - last > HOT_EVERY) refreshHot().catch(() => {});
}
setTimeout(keepFresh, 15_000);
setInterval(keepFresh, 10 * 60_000);
// RSS는 최근 50편만 준다 → 글을 안 쓰는 날에도 6시간마다 기록해 빠지는 글이 없게
const historyTick = () => syncHistory(curRoot(), defaultNaverOf());
setTimeout(historyTick, 10_000).unref();
setInterval(historyTick, 6 * 3600_000).unref();

async function draft(postDir, log, accountId) {
  const account = naverAccount(accountId);
  log(`임시저장 시작 · ${account.name}${account.blogId ? ` (${account.blogId})` : ''}`);
  const result = await naver.saveDraft(config, account, postDir, log);
  const at = new Date().toISOString();
  // 표시는 글 폴더에 남긴다(다른 PC에서도 보이게). 못 쓰면 이 PC에라도 남긴다
  try { await setDraftMark(postDir, { at, account: account.name }); delete state.drafted[postDir]; }
  catch (e) { log(`  글 폴더에 임시저장 표시를 남기지 못해 이 PC에만 남깁니다: ${e.message}`); state.drafted[postDir] = { at, account: account.name, ...result, logs: undefined }; }
  saveState();
}
async function clearDraftMark(postDir) {
  await setDraftMark(postDir, null).catch(() => {}); // meta.json이 없으면 지울 표시도 없다
  delete state.drafted[postDir]; saveState();
}

// ---- 글 목록 ----
const IMAGE_TYPES = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' };
const inside = (root, target) => { const rel = path.relative(path.resolve(root), path.resolve(target)); return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel); };
// 기본 작업 폴더와 계정별 작업 폴더 중 하나의 안쪽인지
const insideRoot = (target) => allRoots().some((root) => inside(root, target));
const PREVIEW_TYPES = { ...IMAGE_TYPES, '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf' };

// 블로그마다 폴더 구조가 다르다 → 분류를 정해 두지 않고 찾는다.
// meta.json이 있는 폴더 = 글 하나. 블로그 폴더 바로 아래(분류 없음) 또는 한 단계 아래(그 폴더 이름이 분류)까지 본다.
// 오덕이는 A/B/C, 다른 블로그는 맛집/여행 같은 폴더가 그대로 분류가 된다.
const SKIP_DIRS = new Set(['shorts', 'tmp', 'node_modules', 'output', 'assets', 'docs', 'model', 'sticker']);
const skipDir = (name) => name.startsWith('.') || name.startsWith('_') || SKIP_DIRS.has(name.toLowerCase());
const readMeta = (dir) => fs.readFile(path.join(dir, 'meta.json'), 'utf8').then(parseJson).catch(() => null);
const dirsIn = async (dir) => (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory() && !skipDir(d.name)).map((d) => d.name);

async function scanPosts(root = curRoot()) {
  const found = [];
  if (!rootOk(root)) return found;
  for (const top of await dirsIn(root)) {
    const topDir = path.join(root, top);
    const meta = await readMeta(topDir);
    if (meta) { found.push({ dir: topDir, cat: '', meta }); continue; }
    for (const name of await dirsIn(topDir)) {
      const dir = path.join(topDir, name);
      const m = await readMeta(dir);
      if (m) found.push({ dir, cat: top, meta: m });
    }
  }
  return found;
}

async function listPosts(root = curRoot()) {
  const posts = [];
  for (const { dir, cat, meta } of await scanPosts(root)) {
    const name = path.basename(dir);
    const stat = await fs.stat(dir).catch(() => null);
    const datePrefix = name.match(/^(\d{4})(\d{2})(\d{2})/);
    let thumb = meta.thumbnail ? path.join(dir, 'assets', meta.thumbnail) : null;
    if (!thumb) { // meta에 없으면 assets 안 첫 이미지
      const first = (await fs.readdir(path.join(dir, 'assets')).catch(() => [])).find((f) => IMAGE_TYPES[path.extname(f).toLowerCase()]);
      if (first) thumb = path.join(dir, 'assets', first);
    }
    posts.push({
      path: dir, cat, name, title: meta.title || name, keyword: meta.main_keyword || '', catName: meta.category_name || '',
      created: meta.created_at || (datePrefix ? `${datePrefix[1]}-${datePrefix[2]}-${datePrefix[3]}` : stat?.birthtime.toISOString().slice(0, 10)),
      tags: (meta.tags || []).length, images: (meta.images || []).length, thumb,
      drafted: meta.draft?.at || state.drafted[dir]?.at || null
    });
  }
  return posts.sort((a, b) => String(b.created).localeCompare(String(a.created)) || b.name.localeCompare(a.name));
}

// ---- 글 기록(글기록.json): 글 폴더를 지워도 남는다. 규칙·판정은 history.mjs ----
const blogIdOf = (account) => account?.blogId || config.blogId || '';
// 발행된 글 최근 50편(로그인 불필요). 못 읽으면 빈 목록
async function blogRss(account) {
  const blogId = blogIdOf(account);
  if (!blogId) return [];
  return fetch(`https://rss.blog.naver.com/${encodeURIComponent(blogId)}.xml`, { signal: AbortSignal.timeout(15000) })
    .then((r) => (r.ok ? r.text() : '')).then(shop.parseRss).catch(() => []);
}
const folderKey = (root, dir) => path.relative(root, dir).replace(/\\/g, '/');
// 폴더와 RSS에서 본 글을 기록에 더한다. 기록을 못 써도 글쓰기는 계속한다
let historyLine = Promise.resolve();
function syncHistory(root, account, log = () => {}, { rss = true } = {}) {
  historyLine = historyLine.then(async () => {
    if (!rootOk(root)) return;
    const blog = blogIdOf(account);
    const published = rss ? await blogRss(account) : [];
    const found = await scanPosts(root);
    const old = readHistory(root); // 읽고 쓰는 사이를 짧게 — 다른 PC가 같은 파일을 쓸 수 있다
    const next = mergeHistory(old, [
      ...found.map(({ dir, cat, meta }) => ({ title: meta.title, keyword: meta.main_keyword, category: cat, folder: folderKey(root, dir), date: meta.created_at, productNo: meta.shopconnect?.productNo })),
      ...published.map((p) => ({ title: p.title, link: p.link, date: p.date, blog }))
    ]);
    if (JSON.stringify(next) === JSON.stringify(old)) return;
    await writeHistory(root, next);
    if (next.length > old.length) log(`글 기록 ${next.length}편(새로 ${next.length - old.length}편)`);
  }).catch((e) => { log(`글 기록을 갱신하지 못함: ${e.message}`); console.error('글 기록:', e.message); });
  return historyLine;
}
const historyOf = (root) => { try { return rootOk(root) ? readHistory(root) : []; } catch { return []; } };
// 기록에는 있지만 지금 폴더에는 없는 글(같은 폴더를 쓰는 다른 블로그 글은 뺀다)
function pastPosts(root, posts, account) {
  const blog = blogIdOf(account);
  const have = new Set(posts.map((p) => folderKey(root, p.path)));
  return historyOf(root).filter((p) => !have.has(p.folder) && (!p.blog || !blog || p.blog === blog));
}
const linkOf = (root, post) => historyOf(root).find((p) => p.folder === folderKey(root, post.path))?.link || '';
// 숏텐츠·핫 키워드의 '비슷한 글이 있어요' 표시용
async function knownPosts(root = curRoot(), account = defaultNaverOf()) {
  const posts = await listPosts(root);
  return [...posts, ...pastPosts(root, posts, account).map((p) => ({ title: p.title, path: '' }))];
}

// 분류 = 글이 들어 있는 폴더. 이름은 글 meta의 분류명 중 가장 많은 것, 없으면 폴더 이름
function categoriesOf(posts) {
  const map = new Map();
  for (const p of posts) {
    const c = map.get(p.cat) || { id: p.cat, count: 0, names: {} };
    c.count += 1;
    if (p.catName) c.names[p.catName] = (c.names[p.catName] || 0) + 1;
    map.set(p.cat, c);
  }
  return [...map.values()].map((c) => {
    const best = Object.entries(c.names).sort((a, b) => b[1] - a[1])[0]?.[0];
    // 화면에는 사람이 붙인 분류명만 보인다. 폴더 이름(오덕이의 A·B·C 같은 기호)은 분류명이 없을 때만 쓴다
    return { id: c.id, name: c.id ? best || c.id : '분류 없음', count: c.count };
  }).sort((a, b) => a.id.localeCompare(b.id, 'ko'));
}

// ---- HTTP ----
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'Content-Type': type });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const body = async (req) => { const parts = []; for await (const c of req) parts.push(c); return Buffer.concat(parts); };
const jsonBody = async (req) => JSON.parse((await body(req)).toString() || '{}');

// 영구 삭제 대신 휴지통으로. 경로는 환경 변수로 넘긴다 — 명령줄에 끼워 넣지 않아 특수문자가 있어도 안전하다
const toRecycleBin = (target) => new Promise((resolve, reject) => {
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:BH_TARGET, 'OnlyErrorDialogs', 'SendToRecycleBin')"],
  { env: { ...process.env, BH_TARGET: target }, windowsHide: true });
  let err = '';
  ps.stderr.on('data', (c) => { err += c; });
  ps.on('error', reject);
  ps.on('close', (code) => (code === 0 && !existsSync(target) ? resolve() : reject(new Error(`휴지통으로 옮기지 못했습니다 ${err.trim().split('\n')[0] || ''}`))));
});

const routes = {
  'GET /api/campaigns': async (req, res, url) => campaigns.list(url.searchParams),
  'GET /api/campaigns/filters': async () => campaigns.filters(),
  'GET /api/admin/sources': async () => campaigns.status(),
  'POST /api/campaigns/refresh': async () => { campaigns.refresh().catch((e) => console.error('체험단 저장 오류:', e.message)); return { busy: true }; },
  'GET /api/state': async () => {
    const root = curRoot();
    return {
      config, session: defaultSession(), accounts: state.accounts, loggingIn: loginFor, discover: readJson('discover.json', null), today: today(),
      rootOk: rootOk(root), root, hasRules: rootOk(root) && hasRules(root), categories: rootOk(root) ? categoriesOf(await listPosts(root)) : [], source: readSource(root)
    };
  },
  // 구글 드라이브에서 gongbang.json이 든 블로그 폴더 찾기(설정 화면)
  'GET /api/sources': async () => { const bases = driveBases(); return { drive: bases.length > 0, items: await findSources(bases) }; },
  // 네이버 계정 세션 확인 / 로그인 창. id가 없으면 기본 계정
  'POST /api/session': async (req) => checkSession(naverAccount((await jsonBody(req)).id)),
  'POST /api/login': async (req) => {
    const account = naverAccount((await jsonBody(req)).id);
    loginFor = account.id;
    try {
      const result = await naver.login(config, account.profile);
      return { ...result, session: await checkSession(account) };
    } finally { loginFor = null; }
  },
  // 계정 추가·수정. 네이버는 계정마다 새 크롬 프로필 폴더를 받는다(로그인은 로그인 창에서 따로)
  'POST /api/accounts': async (req) => {
    const input = await jsonBody(req);
    const name = String(input.name || '').trim().slice(0, 30);
    const blogId = String(input.blogId || '').trim();
    const handle = String(input.handle || '').trim().replace(/^@/, '');
    const folder = String(input.folder || '').trim().replace(/[\\/]+$/, '');
    if (folder && (!path.isAbsolute(folder) || !existsSync(folder))) throw new Error(`작업 폴더를 찾을 수 없습니다: ${folder}`);
    if (!name) throw new Error('계정 이름을 적어 주세요');
    if (!/^[\w-]*$/.test(blogId)) throw new Error('블로그 아이디는 영문·숫자·-·_만 씁니다');
    if (!/^[\w.]*$/.test(handle)) throw new Error('아이디는 영문·숫자·.·_만 씁니다 (@는 빼도 됩니다)');
    let account = config.accounts.find((a) => a.id === input.id);
    if (!account) {
      if (!SERVICES[input.service]) throw new Error('알 수 없는 서비스입니다');
      let n = 1;
      while (config.accounts.some((a) => a.id === `${input.service}-${n}`)) n += 1;
      account = { id: `${input.service}-${n}`, service: input.service };
      if (account.service === 'naver') account.profile = `profiles/${account.id}`;
      config.accounts.push(account);
    }
    account.name = name;
    if (account.service === 'naver') Object.assign(account, { blogId, folder }); else account.handle = handle;
    if (account.service === 'naver' && naverAccounts().length === 1) config.defaultNaver = account.id;
    saveConfig();
    return config.accounts;
  },
  'POST /api/accounts/default': async (req) => {
    config.defaultNaver = naverAccount((await jsonBody(req)).id).id;
    saveConfig();
    return { defaultNaver: config.defaultNaver };
  },
  // 계정 삭제: 네이버는 그 계정의 크롬 프로필(로그인 기록)까지 휴지통으로 보낸다
  'POST /api/accounts/delete': async (req) => {
    const { id } = await jsonBody(req);
    const account = config.accounts.find((a) => a.id === id);
    if (!account) throw new Error('계정이 없습니다');
    if (account.profile) {
      await naver.forget(account.profile);
      const dir = naver.profileDir(account.profile);
      if (existsSync(dir)) await toRecycleBin(dir);
    }
    config.accounts = config.accounts.filter((a) => a !== account);
    if (config.defaultNaver === id) config.defaultNaver = naverAccounts()[0]?.id || '';
    delete state.accounts[id];
    saveConfig(); saveState();
    return config.accounts;
  },
  // 계정은 위 /api/accounts로만 바꾼다
  'POST /api/config': async (req) => { const { accounts, defaultNaver, ...rest } = await jsonBody(req); if (rest.tts) for (const k of Object.keys(LEGACY_FIELDS)) delete rest.tts[k]; /* 키는 /api/keys로만 */ config = { ...config, ...rest }; saveConfig(); scheduleShortents(); return config; },
  // 숏텐츠 목록: 지금 목록 먼저(순위순), 그다음 최근에 보였던 것. 비슷한 글·글쓰기 작업 상태를 붙인다
  'GET /api/shortents': async () => {
    const st = readJson('shortents.json', { items: {} });
    const posts = await knownPosts();
    const current = new Set(st.current || []);
    const items = Object.values(st.items || {}).map((x) => {
      const job = x.jobId ? jobs.find((j) => j.id === x.jobId) : null;
      return {
        ...x, isCurrent: current.has(x.gdid), isNew: x.firstSeen === st.lastFetch && st.lastFetch !== st.firstFetch,
        similar: similarPost(x.title, posts),
        job: job ? { id: job.id, status: job.status, postDir: job.result?.postDir || null } : null
      };
    }).sort((a, b) => (b.isCurrent - a.isCurrent) || (a.isCurrent ? a.rank - b.rank : Date.parse(b.lastSeen) - Date.parse(a.lastSeen)));
    const minutes = shortentsMinutes();
    return { lastFetch: st.lastFetch || null, lastError: st.lastError || null, intervalMin: minutes, busy: Boolean(shortentsBusy),
      nextFetch: minutes && st.lastFetch ? new Date(Date.parse(st.lastFetch) + minutes * 60_000).toISOString() : null, items };
  },
  // 핫 키워드: 주제별 목록 + 키워드마다 비슷한 글·글쓰기 작업 상태
  // 댓글 답방: 목록(최근 것부터), 보내기(사람이 누름, 하루 상한·간격), 건너뛰기
  'GET /api/visits': async () => {
    const store = readJson('visits.json', visits.emptyStore());
    const running = jobs.find((j) => j.type === 'visit' && j.status === 'running');
    const list = Object.values(store.items).sort((a, b) => String(b.draftedAt || b.foundAt).localeCompare(String(a.draftedAt || a.foundAt)))
      .slice(0, 100).map(({ target, ...it }) => ({ ...it, target: target && { title: target.title, url: target.url } }));
    return { items: list, lastPrepare: store.lastPrepare, buddies: store.buddies.ids.length, busy: Boolean(running), limits: visits.LIMITS };
  },
  'POST /api/visits/send': async (req) => {
    const { id, text } = await jsonBody(req);
    const store = readJson('visits.json', visits.emptyStore());
    const item = store.items[id];
    const block = visits.sendBlock(store, item);
    if (block) throw new Error(block);
    const body = String(text || '').trim();
    if (body.length < 5 || body.length > 300) throw new Error('댓글은 5~300자로 써 주세요');
    const account = naverAccount();
    await onPage(account.profile, 'postComment', item.target.url, body);
    Object.assign(item, { status: 'sent', sentText: body, sentAt: new Date().toISOString(), error: '' });
    writeJson('visits.json', store);
    return { ok: true };
  },
  // 조사용(읽기만): 내소식·이웃 관리·댓글 화면 구조를 data/visit-probe.json에 남긴다. ?post=<답방해 볼 글 주소>
  'POST /api/visits/probe': async (req, res, url) => {
    const account = naverAccount();
    const out = await onPage(account.profile, 'probe', { blogId: account.blogId, postUrl: url.searchParams.get('post') || '' });
    writeJson('visit-probe.json', out);
    return { saved: 'data/visit-probe.json', news: out.news.length, newsDom: out.newsDom.length, buddy: Boolean(out.buddy?.row), comment: Boolean(out.comment?.write) };
  },
  'POST /api/visits/skip': async (req) => {
    const { id } = await jsonBody(req);
    const store = readJson('visits.json', visits.emptyStore());
    if (!store.items[id]) throw new Error('답방 항목이 없습니다');
    Object.assign(store.items[id], { status: 'skipped', reason: '직접 건너뜀' });
    writeJson('visits.json', store);
    return { ok: true };
  },
  'GET /api/hotkeywords': async () => {
    const st = readJson('hotkeywords.json', {});
    const posts = await knownPosts();
    const jobOf = (q) => { const job = st.jobs?.[q] && jobs.find((j) => j.id === st.jobs[q]); return job ? { id: job.id, status: job.status } : null; };
    return {
      date: st.date || null, fetchedAt: st.fetchedAt || null, lastError: st.lastError || null, loggedIn: Boolean(defaultSession()?.loggedIn), busy: Boolean(hotBusy),
      categories: (st.categories || []).map((c) => ({ ...c, items: c.items.map((k) => ({ ...k, similar: similarPost(k.query, posts), job: jobOf(k.query) })) }))
    };
  },
  'POST /api/hotkeywords/refresh': async () => { const st = await refreshHot(); return { date: st.date, count: st.categories.length }; },
  'POST /api/shortents/refresh': async () => { const st = await refreshShortents(); return { lastFetch: st.lastFetch, count: st.current.length }; },
  // 공식 유튜브 영상 장면 캡처: AI가 글을 쓰다가 부른다(설정에서 켰을 때만). 저장은 작업 폴더 안 assets만
  'POST /api/youtube/frames': async (req, res, url) => {
    if (!config.videoCapture) return send(res, 403, { error: '설정 → 이미지에서 "공식 유튜브 영상 장면 캡처"가 꺼져 있습니다' });
    const video = url.searchParams.get('url') || '';
    const id = youtubeId(video);
    if (!id) throw new Error('유튜브 영상 주소가 아닙니다');
    const seconds = [...new Set((url.searchParams.get('t') || '').split(',').map(parseTime).filter((n) => n != null))].slice(0, 6);
    if (!seconds.length) throw new Error('t에 시점을 주세요 (예: 12:30,33:10)');
    const dir = path.resolve(url.searchParams.get('dir') || '');
    if (!insideRoot(dir) || path.basename(dir) !== 'assets') throw new Error('저장 위치는 작업 폴더 안 글 폴더의 assets여야 합니다');
    await fs.mkdir(dir, { recursive: true });
    const meta = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const label = (s) => `${Math.floor(s / 60)}분${String(s % 60).padStart(2, '0')}초`;
    const frames = await naver.youtubeFrames(config, readerProfile(), id, seconds, dir, (s) => `영상화면_${id}_${label(s)}.png`);
    return { channel: meta.author_name || '', title: meta.title || '', video: `https://www.youtube.com/watch?v=${id}`, frames: frames.map((f) => ({ ...f, file: f.file ? path.basename(f.file) : undefined, label: label(f.at) })) };
  },
  // 글 목록·분류: account를 주면 그 계정의 작업 폴더, 없으면 기본 계정 폴더
  'GET /api/posts': async (req, res, url) => listPosts(rootOf(naverAccountOrNone(url.searchParams.get('account')))),
  'GET /api/folder': async (req, res, url) => {
    const root = rootOf(naverAccountOrNone(url.searchParams.get('account')));
    return { root, rootOk: rootOk(root), hasRules: rootOk(root) && hasRules(root), categories: rootOk(root) ? categoriesOf(await listPosts(root)) : [] };
  },
  // 썸네일 등 블로그 폴더 안 이미지만 내준다
  'GET /api/image': async (req, res, url) => {
    const file = path.resolve(url.searchParams.get('path') || '');
    const ext = path.extname(file).toLowerCase();
    if (!insideRoot(file) || !IMAGE_TYPES[ext]) return send(res, 403, { error: 'forbidden' });
    send(res, 200, await fs.readFile(file), IMAGE_TYPES[ext]);
  },
  // 탐색기로 글·영상 폴더 열기 (블로그 폴더 안 또는 이 저장소 output 안만)
  'POST /api/open': async (req) => {
    const target = path.resolve(JSON.parse(await body(req)).path || '');
    if (!(insideRoot(target) || inside(OUTPUT, target)) || !existsSync(target)) throw new Error('블로그 폴더나 output 폴더 안의 경로만 열 수 있습니다');
    spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  },
  // 글 삭제: 글 목록에 있는 글 폴더만, 영구 삭제가 아니라 휴지통으로 보낸다 (실수해도 되살릴 수 있게)
  'POST /api/posts/delete': async (req) => {
    const target = path.resolve(JSON.parse(await body(req)).path || '');
    const isPost = (await Promise.all(allRoots().map((root) => scanPosts(root)))).flat().some((p) => path.resolve(p.dir) === target);
    if (!isPost) throw new Error('글 목록에 있는 글 폴더만 지울 수 있습니다');
    await toRecycleBin(target);
    delete state.drafted[target];
    saveState();
    return { ok: true };
  },
  // 숏폼 제목 글꼴 미리보기용
  // ---- 롱폼 ----
  // 빠박이 쇼츠: 화면 정보(키·목소리·최근 작업)
  'GET /api/ppshorts': async () => {
    const v = ppHeroVoice();
    const runs = jobs.filter((j) => j.type === 'ppshort').slice(0, 6).map((j) => ({ id: j.id, at: j.startedAt, status: j.status, error: j.error || '', topic: j.input.topic || j.result?.topic || '', result: j.result || null }));
    return { hasKey: Boolean(keys.get('typecast')), heroVoice: v.typecastName || v.typecastVoiceId, intro: pps.DEFAULT_INTRO, running: ppshortRunning(), runs, sideVoices: Object.fromEntries(Object.entries(pps.SIDE_VOICES).map(([k, x]) => [k, `${x.name} · ${x.desc}`])) };
  },
  'GET /api/ppshorts/list': async () => {
    const out = [];
    for (const name of await fs.readdir(PPSHORTS()).catch(() => [])) {
      const dir = path.join(PPSHORTS(), name);
      if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) continue;
      const meta = await fs.readFile(path.join(dir, 'meta.json'), 'utf8').then(parseJson).catch(() => null);
      const script = await fs.readFile(path.join(dir, 'script.json'), 'utf8').then(parseJson).catch(() => null);
      const input = await fs.readFile(path.join(dir, 'input.json'), 'utf8').then(parseJson).catch(() => null);
      const upload = await fs.readFile(path.join(dir, '업로드-제목·설명.txt'), 'utf8').catch(() => '');
      const video = await fs.stat(path.join(dir, 'final.mp4')).catch(() => null);
      out.push({ dir, name, meta, topic: input?.topic || script?.title || name.slice(9), title: meta?.title || script?.upload?.youtubeTitle || script?.title || name.slice(9), video: video ? video.mtime : null, upload, uploaded: meta?.uploaded || null });
    }
    return out.sort((a, b) => b.name.localeCompare(a.name));
  },
  'GET /api/ppshorts/file': async (req, res, url) => {
    const dir = url.searchParams.get('dir') || '';
    if (!inPpShorts(dir)) return send(res, 403, { error: 'forbidden' });
    const file = path.join(dir, 'final.mp4');
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) return send(res, 404, { error: 'not found' });
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    const dl = url.searchParams.get('dl') ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(dir) + '.mp4')}` } : {};
    if (!range) { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', ...dl }); return createReadStream(file).pipe(res); }
    const start = Number(range[1] || 0), end = range[2] ? Number(range[2]) : stat.size - 1;
    res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ...dl });
    createReadStream(file, { start, end }).pipe(res);
  },
  'POST /api/ppshorts/uploaded': async (req) => {
    const { dir, uploaded } = await jsonBody(req);
    if (!inPpShorts(dir)) throw new Error('빠박이 쇼츠 폴더가 아닙니다');
    const file = path.join(dir, 'meta.json');
    const meta = parseJson(await fs.readFile(file, 'utf8'));
    if (uploaded) meta.uploaded = { at: new Date().toISOString() }; else delete meta.uploaded;
    await fs.writeFile(file, JSON.stringify(meta, null, 2));
    return { ok: true };
  },
  'POST /api/ppshorts/delete': async (req) => {
    const { dir } = await jsonBody(req);
    if (!inPpShorts(dir) || !existsSync(dir)) throw new Error('빠박이 쇼츠 폴더가 아니거나 이미 없습니다');
    if (jobs.some((j) => j.type === 'ppshort' && j.status === 'running' && j.result?.dir === path.resolve(dir))) throw new Error('지금 만드는 영상은 지울 수 없습니다');
    await toRecycleBin(dir);
    return { ok: true };
  },
  'GET /api/longform': async () => {
    const hero = await readHero();
    const lc = config.longform || {};
    const runs = jobs.filter((j) => j.type === 'longform').slice(0, 8).map((j) => ({ id: j.id, at: j.startedAt, status: j.status, error: j.error || '', count: j.input.count || 1, result: j.result || null }));
    return {
      hasRoot: rootOk(curRoot()), hero: hero && { name: hero.name, persona: hero.persona || '', look: hero.look || '', updatedAt: hero.updatedAt || '' },
      lengths: Object.fromEntries(['short', 'normal', 'long'].map((k) => [k, { name: lf.LENGTHS[k].name, minutes: lf.LENGTHS[k].minutes, chars: lf.LENGTHS[k].chars, scenes: lf.LENGTHS[k].scenes }])),
      topics: lf.TOPICS, voices: Object.entries(lf.VOICES).map(([id, v]) => ({ id, name: v.name, desc: v.desc })),
      ttsVoice: lc.voice || 'ko-KR-InJoonNeural', running: longformRunning(), runs,
      voice: { provider: lc.provider === 'typecast' ? 'typecast' : 'edge', typecastVoiceId: lc.typecastVoiceId || '', typecastVoiceName: lc.typecastVoiceName || '', typecastRate: lc.typecastRate || '+10%', hasTypecastKey: Boolean(keys.get('typecast')) }
    };
  },
  // ---- API 키(설정 → API 키): 값은 보내지 않고 저장 여부·끝 4자리만 ----
  'GET /api/keys': async () => publicView(keys.all()),
  'POST /api/keys': async (req) => { const { id, value, remove } = await jsonBody(req); if (remove) keys.remove(id); else if (!String(value ?? '').trim()) throw new Error('키를 붙여 넣은 뒤 저장해 주세요'); else keys.set(id, value); return publicView(keys.all()); },
  // 키가 맞는지 확인(타입캐스트만: 목소리 목록을 한 번 불러 본다 — 크레딧은 안 든다)
  'POST /api/keys/test': async (req) => {
    const { id } = await jsonBody(req);
    if (!KEY_DEFS[id]) throw new Error('알 수 없는 키');
    if (id === 'elevenlabs') { const key = keys.get('elevenlabs'); if (!key) throw new Error('ElevenLabs API 키가 없습니다'); const r = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } }); const d = await r.json().catch(() => ({})); if (r.status === 401 && d.detail?.status === 'missing_permissions') { const t = await fetch('https://api.elevenlabs.io/v1/text-to-speech/pNInz6obpgDQGcFmaJgB?output_format=mp3_22050_32', { method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ text: '네.', model_id: 'eleven_multilingual_v2' }) }); if (t.ok) return { ok: true, message: '연결됨 — 음성 만들기 가능(이 키는 목소리 목록 읽기 권한은 없음)' }; throw new Error('ElevenLabs 키에 음성 만들기 권한이 없습니다 (' + t.status + ')'); }
      if (r.status === 401) throw new Error('ElevenLabs API 키가 맞지 않습니다'); if (!r.ok) throw new Error('ElevenLabs 연결 실패 (' + r.status + ')'); return { ok: true, message: '연결됨 — 쓸 수 있는 목소리 ' + (d.voices?.length || 0) + '개' }; }
    if (id !== 'typecast') return { ok: true, message: '이 키는 실제로 쓸 때 확인됩니다' };
    const list = await typecastGet('/v3/voices?model=ssfm-v31');
    return { ok: true, message: `연결됨 — 쓸 수 있는 목소리 ${Array.isArray(list) ? list.length : 0}개` };
  },
  // 롱폼 목소리 저장(키는 설정 → API 키)
  'POST /api/longform/voice': async (req) => {
    const { provider, typecastVoiceId = '', typecastVoiceName = '', typecastRate = '+10%' } = await jsonBody(req);
    if (!['edge', 'typecast'].includes(provider)) throw new Error('알 수 없는 음성 서비스');
    if (!/^[+-]?\d{1,2}%$/.test(String(typecastRate))) throw new Error('속도는 +10% 같은 형식으로 적어 주세요');
    if (typecastVoiceId && !/^(tc|uc)_[A-Za-z0-9]+$/.test(typecastVoiceId)) throw new Error('타입캐스트 목소리 ID 형식이 아닙니다');
    if (provider === 'typecast' && !keys.get('typecast')) throw new Error('타입캐스트 API 키가 없습니다. 설정 → API 키에서 먼저 넣어 주세요');
    config.longform = { ...(config.longform || {}), provider, typecastVoiceId, typecastVoiceName: String(typecastVoiceName).slice(0, 40), typecastRate };
    saveConfig();
    return { ok: true };
  },
  // 타입캐스트 한국어 목소리 목록(ssfm-v31). 미리듣기 주소는 타입캐스트가 준 것
  'GET /api/longform/typecast-voices': async () => {
    const list = await typecastGet('/v3/voices?model=ssfm-v31');
    return (Array.isArray(list) ? list : []).map((v) => ({
      id: v.voice_id, name: v.voice_name?.kor || v.voice_name?.eng || v.voice_id, gender: v.gender || '', age: v.age || '',
      emotions: (v.models || []).find((m) => m.version === 'ssfm-v31')?.emotions || [], useCases: v.use_cases || [], preview: v.preview_url || ''
    }));
  },
  // 고른 목소리로 빠박이 대사 한 줄 들어 보기(약 60자 = 60크레딧)
  'GET /api/longform/voice-test': async (req, res, url) => {
    const tts = { ...longformTts(), provider: 'typecast', typecastVoiceId: url.searchParams.get('voice') || longformTts().typecastVoiceId };
    if (!tts.typecastApiKey) return send(res, 400, { error: '타입캐스트 API 키를 먼저 저장하세요' });
    if (!/^(tc|uc)_[A-Za-z0-9]+$/.test(tts.typecastVoiceId)) return send(res, 400, { error: '목소리를 먼저 고르세요' });
    const text = '서른일곱 살 빠박이는 그날도 야근 중이었다. 통장 잔고를 확인한 순간, 손이 덜덜 떨렸다.';
    const r = await fetch('https://api.typecast.ai/v1/text-to-speech', { method: 'POST', headers: { 'content-type': 'application/json', 'X-API-KEY': tts.typecastApiKey }, body: JSON.stringify(typecastBody(text, 'normal', tts)) });
    if (!r.ok) return send(res, r.status === 401 ? 400 : 502, { error: r.status === 401 ? 'API 키가 맞지 않습니다' : r.status === 402 ? '크레딧이 모자랍니다' : `타입캐스트 ${r.status}` });
    res.setHeader('Cache-Control', 'no-store');
    send(res, 200, Buffer.from(await r.arrayBuffer()), 'audio/mpeg');
  },
  'GET /api/longform/hero.png': async (req, res) => {
    const file = path.join(heroDir(), 'ref.png');
    if (!existsSync(file)) return send(res, 404, { error: 'not found' });
    res.setHeader('Cache-Control', 'no-cache');
    send(res, 200, await fs.readFile(file), 'image/png');
  },
  // 주인공 등록·수정: 이름·성격(대본용)·외형(영어, 그림용) + 기준 그림 한 장(캐릭터 시트). 그림은 올린 파일(data\work 안)만 받는다
  'POST /api/longform/hero': async (req) => {
    const { name, persona = '', look = '', refPath = '' } = await jsonBody(req);
    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length > 20) throw new Error('주인공 이름은 1~20자로 적어 주세요');
    if (String(persona).length > 200 || String(look).length > 600) throw new Error('성격은 200자, 외형(영어)은 600자까지입니다');
    if (!String(look).trim()) throw new Error('외형을 영어로 적어 주세요(그림을 그릴 때 매번 이 설명을 씁니다)');
    const dir = heroDir();
    await fs.mkdir(dir, { recursive: true });
    if (refPath) {
      const uploadRoot = await fs.realpath(WORK).catch(() => '');
      const real = await fs.realpath(refPath).catch(() => '');
      if (!/\.(jpe?g|png|webp)$/i.test(refPath) || !real || !uploadRoot || !inside(uploadRoot, real)) throw new Error('올린 기준 그림을 찾을 수 없습니다. 다시 올려 주세요');
      await (await import('sharp')).default(real).png().toFile(path.join(dir, 'ref.png'));
    } else if (!existsSync(path.join(dir, 'ref.png'))) throw new Error('기준 그림(캐릭터 시트)을 올려 주세요');
    await fs.writeFile(path.join(dir, 'hero.json'), JSON.stringify({ name: cleanName, persona: String(persona).trim(), look: String(look).trim(), updatedAt: new Date().toISOString() }, null, 2));
    return { ok: true };
  },
  // 만든 롱폼 목록(영상 폴더마다 meta.json 또는 진행 상태)
  'GET /api/longform/list': async () => {
    const out = [];
    for (const name of await fs.readdir(LONGFORM()).catch(() => [])) {
      const dir = path.join(LONGFORM(), name);
      if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) continue;
      const meta = await fs.readFile(path.join(dir, 'meta.json'), 'utf8').then(parseJson).catch(() => null);
      const status = await fs.readFile(path.join(dir, 'status.json'), 'utf8').then(parseJson).catch(() => null);
      const input = await fs.readFile(path.join(dir, 'input.json'), 'utf8').then(parseJson).catch(() => null);
      const video = await fs.stat(path.join(dir, 'final.mp4')).catch(() => null);
      out.push({ dir, name, meta, status, topic: input?.topic || name.slice(9), video: video ? video.mtime : null, uploaded: meta?.uploaded || null });
    }
    return out.sort((a, b) => b.name.localeCompare(a.name));
  },
  // 영상·썸네일 보기(Range 지원). 롱폼 폴더 안 정해진 파일만
  'GET /api/longform/file': async (req, res, url) => {
    const dir = url.searchParams.get('dir') || '';
    const name = url.searchParams.get('name') || '';
    if (!inLongform(dir) || !['final.mp4', 'thumbnail.png', 'thumbnail.jpg'].includes(name)) return send(res, 403, { error: 'forbidden' });
    const file = path.join(dir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) return send(res, 404, { error: 'not found' });
    const type = name.endsWith('.mp4') ? 'video/mp4' : name.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (!range) { res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' }); return createReadStream(file).pipe(res); }
    const start = Number(range[1] || 0), end = range[2] ? Number(range[2]) : stat.size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
    createReadStream(file, { start, end }).pipe(res);
  },
  // 사람이 유튜브에 올렸다고 표시한다(주소는 선택). uploaded:false면 되돌림
  'POST /api/longform/uploaded': async (req) => {
    const { dir, uploaded, url = '' } = await jsonBody(req);
    if (!inLongform(dir)) throw new Error('롱폼 폴더가 아닙니다');
    if (url && !youtubeUrl(url)) throw new Error('유튜브 주소가 아닙니다');
    const file = path.join(dir, 'meta.json');
    const meta = parseJson(await fs.readFile(file, 'utf8'));
    if (uploaded) meta.uploaded = { url: String(url).trim(), at: new Date().toISOString() }; else delete meta.uploaded;
    await fs.writeFile(file, JSON.stringify(meta, null, 2));
    return { ok: true };
  },
  // 지우기: 영구 삭제가 아니라 휴지통으로. 만드는 중인 폴더는 지우지 않는다
  'POST /api/longform/delete': async (req) => {
    const { dir } = await jsonBody(req);
    if (!inLongform(dir) || !existsSync(dir)) throw new Error('롱폼 폴더가 아니거나 이미 없습니다');
    if (jobs.some((j) => j.type === 'longform' && j.status === 'running' && j.result?.dir === path.resolve(dir))) throw new Error('지금 만드는 영상은 지울 수 없습니다');
    await toRecycleBin(dir);
    return { ok: true };
  },
  // 글 자동화: 스케줄 목록·오늘 편 수·최근 실행(작업 + 건너뜀). 계정마다 고를 수 있는 분류도 함께 준다
  // 쇼핑 커넥트: 요일표(config.shopconnect.weekdays, 일~토 7칸)와 마지막 검색 후보
  'GET /api/shopconnect': async () => {
    const last = readJson('shopconnect.json', {}).last || null;
    const done = new Map(historyOf(rootOf(naverAccountOrNone(last?.account))).filter((p) => p.productNo).map((p) => [p.productNo, p.title]));
    if (last) last.items = (last.items || []).map((x) => ({ ...x, written: done.get(shop.metaOf(x).productNo) || '' })); // 이미 글을 쓴 상품 표시
    return { weekdays: shop.normalizeWeekdays(config.shopconnect?.weekdays), last };
  },
  'POST /api/shopconnect/weekdays': async (req) => {
    const weekdays = shop.normalizeWeekdays(JSON.parse(await body(req)).weekdays);
    config.shopconnect = { ...(config.shopconnect || {}), weekdays };
    saveConfig();
    return { weekdays };
  },
  'GET /api/autoposts': async () => {
    const a = loadAuto(); const date = autopost.dateOf();
    const accounts = [];
    for (const acc of naverAccounts()) {
      const root = rootOf(acc);
      accounts.push({ id: acc.id, name: acc.name, blogId: acc.blogId || '', loggedIn: Boolean(state.accounts[acc.id]?.loggedIn),
        categories: rootOk(root) ? categoriesOf(await listPosts(root)).filter((c) => c.id).map(({ id, name }) => ({ id, name })) : [] });
    }
    const runs = jobs.filter((j) => j.type === 'autopost').slice(0, 10).map((j) => ({ kind: 'job', at: j.startedAt, id: j.id, status: j.status, manual: Boolean(j.input.manual), time: j.input.scheduleTime || '', made: j.result?.made || [], failed: j.result?.failed || [], error: j.error || '' }));
    const skips = (a.skips || []).map((s) => ({ kind: 'skip', ...s }));
    return {
      schedules: a.schedules, dailyMax: a.dailyMax, date, stopped: autopost.isStopped(a, date), fails: a.fails, failLimit: autopost.FAIL_LIMIT,
      counts: a.counts?.[date] || {}, running: autoRunning(), defaultAccount: defaultNaverOf()?.id || '', accounts,
      recent: [...runs, ...skips].sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 12)
    };
  },
  'POST /api/autoposts/save': async (req) => {
    const raw = await jsonBody(req);
    const a = loadAuto();
    const old = a.schedules.find((s) => s.id === raw.id);
    if (raw.id && !old) throw new Error('없는 스케줄입니다');
    if (!old && a.schedules.length >= 20) throw new Error('스케줄은 20개까지 만들 수 있습니다');
    if (raw.account) naverAccountOrNone(raw.account); // 지워진 계정이면 여기서 멈춘다
    const next = autopost.normalizeSchedule(raw, old?.id);
    a.schedules = old ? a.schedules.map((s) => (s.id === old.id ? next : s)) : [...a.schedules, next];
    saveAuto(a);
    return next;
  },
  'POST /api/autoposts/delete': async (req) => {
    const { id } = await jsonBody(req); const a = loadAuto();
    a.schedules = a.schedules.filter((s) => s.id !== id); saveAuto(a);
    return { ok: true };
  },
  'POST /api/autoposts/max': async (req) => { const a = loadAuto(); a.dailyMax = autopost.clampDaily((await jsonBody(req)).dailyMax); saveAuto(a); return { dailyMax: a.dailyMax }; },
  // 지금 실행: id가 있으면 그 스케줄 설정으로, 없으면 기본 계정·전 분류·두 출처·count편(1~5). 사람이 누른 실행은 하루 상한을 무시한다(오늘 편 수에는 센다)
  'POST /api/autoposts/run': async (req) => {
    const { id, count } = await jsonBody(req);
    const s = id ? loadAuto().schedules.find((x) => x.id === id) : null;
    if (id && !s) throw new Error('없는 스케줄입니다');
    return startAutopost(s
      ? { manual: true, scheduleId: s.id, scheduleTime: s.time, account: s.account, sources: s.sources, categories: s.categories, count: s.count }
      : { manual: true, account: '', sources: Object.keys(autopost.SOURCES), categories: [], count: autopost.clampManual(count) });
  },
  'GET /api/shorts': async () => {
    const out = [];
    const dirs = [];
    for (const name of await fs.readdir(SHORTS()).catch(() => [])) {
      if (name === '빠박이') continue; // 빠박이 롱폼·숏폼은 빠박이 → 만든 영상이 따로 읽는다
      const d = path.join(SHORTS(), name);
      if (!(await fs.stat(d).catch(() => null))?.isDirectory()) continue;
      // 예전 폴더(shorts 바로 아래)는 그대로, 분류 폴더면 그 안의 편들
      if (['script.json', 'short.mp4', 'media', 'src'].some((f) => existsSync(path.join(d, f)))) dirs.push(d);
      else for (const sub of await fs.readdir(d).catch(() => [])) dirs.push(path.join(d, sub));
    }
    for (const dir of dirs) {
      const name = path.basename(dir);
      if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) continue;
      const script = await fs.readFile(path.join(dir, 'script.json'), 'utf8').then(parseJson).catch(() => null);
      const video = await fs.stat(path.join(dir, 'short.mp4')).catch(() => null);
      out.push({ dir, name, script, video: video ? video.mtime : null });
    }
    return out.sort((a, b) => b.name.localeCompare(a.name));
  },
  'POST /api/shorts/script': async (req) => {
    const { dir, script } = JSON.parse(await body(req));
    if (!inShorts(dir)) throw new Error('숏폼 폴더가 아닙니다');
    if (!Array.isArray(script?.scenes)) throw new Error('scenes 배열이 필요합니다');
    await fs.writeFile(path.join(dir, 'script.json'), JSON.stringify(script, null, 2));
    await writeUploadTxt(dir, script);
    return { ok: true };
  },
  // 미리보기용 mp4 스트리밍 (Range 지원 — 브라우저 video 태그가 탐색할 수 있게). shorts 폴더 밖은 거절.
  // ---- mp3·mp4 추출기 ----
  'GET /api/extracts': async () => extractList(),
  // 받은 파일 내려받기(?dl=1, 휴대폰도 브라우저 다운로드) 또는 미리 듣기·보기(Range 지원)
  'GET /api/extracts/file': async (req, res, url) => {
    const dir = extractDir(url.searchParams.get('id'));
    const meta = dir && await fs.readFile(path.join(dir, 'meta.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (!meta?.file || path.basename(meta.file) !== meta.file) return send(res, 404, { error: 'not found' });
    const file = path.join(dir, meta.file);
    const { size } = await fs.stat(file);
    const head = { 'Content-Type': MEDIA_TYPE[meta.format] || 'application/octet-stream', 'Accept-Ranges': 'bytes' };
    if (url.searchParams.get('dl')) head['Content-Disposition'] = `attachment; filename="download.${meta.format}"; filename*=UTF-8''${encodeURIComponent(meta.file).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (!range) { res.writeHead(200, { ...head, 'Content-Length': size }); return createReadStream(file).pipe(res); }
    const start = Number(range[1] || 0), end = range[2] ? Number(range[2]) : size - 1;
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    createReadStream(file, { start, end }).pipe(res);
  },
  // 이 PC 탐색기로 저장 폴더 열기(받은 파일 폴더 또는 전체 downloads)
  'POST /api/extracts/open': async (req) => {
    const { id } = await jsonBody(req);
    const target = id ? extractDir(id) : DOWNLOADS;
    if (!target) throw new Error('잘못된 항목입니다');
    await fs.mkdir(DOWNLOADS, { recursive: true });
    if (!existsSync(target)) throw new Error('폴더가 없습니다');
    spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  },
  // 지우기: 영구 삭제가 아니라 휴지통으로
  'POST /api/extracts/delete': async (req) => {
    const target = extractDir((await jsonBody(req)).id);
    if (!target || !existsSync(target)) throw new Error('이미 없습니다');
    await toRecycleBin(target);
    return { ok: true };
  },
  'GET /api/shorts/video': async (req, res, url) => {
    const dir = url.searchParams.get('dir') || '';
    if (!inShorts(dir)) return send(res, 403, { error: 'forbidden' });
    const file = path.join(dir, 'short.mp4');
    const { size } = await fs.stat(file);
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (!range) { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': size, 'Accept-Ranges': 'bytes' }); return createReadStream(file).pipe(res); }
    const start = Number(range[1] || 0), end = range[2] ? Number(range[2]) : size - 1;
    res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
    createReadStream(file, { start, end }).pipe(res);
  },
  // 사람이 유튜브에 올렸다고 표시한다(주소는 선택). uploaded:false면 '올릴 차례'로 되돌림
  'POST /api/shorts/uploaded': async (req) => {
    const { dir, uploaded, url = '' } = await jsonBody(req);
    if (!inShorts(dir)) throw new Error('숏폼 폴더가 아닙니다');
    if (url && !youtubeUrl(url)) throw new Error('유튜브 주소가 아닙니다');
    const file = path.join(dir, 'script.json');
    const script = parseJson(await fs.readFile(file, 'utf8'));
    if (uploaded) script.uploaded = { url: url.trim(), at: new Date().toISOString() }; else delete script.uploaded;
    await fs.writeFile(file, JSON.stringify(script, null, 2));
    return { ok: true };
  },
  'GET /api/jobs': async () => jobs.slice(0, 50),
  // 끝난 작업(완료·실패) 기록을 한꺼번에 지운다. 진행 중은 남긴다
  'POST /api/jobs/clear': async () => { jobs.filter((j) => j.status !== 'running').forEach(removeJob); return { ok: true }; },
  'POST /api/jobs': async (req) => {
    const { type, ...input } = JSON.parse(await body(req));
    if (!jobTypes[type]) throw new Error(`알 수 없는 작업: ${type}`);
    if (type === 'write' && !String(input.topic || '').trim()) throw new Error('주제가 비었습니다');
    if (type === 'extract') {
      if (!youtubeUrl(input.url)) throw new Error('유튜브 영상 주소를 넣어 주세요 (youtube.com/watch, youtu.be, shorts)');
      if (!EXTRACT_FORMATS.includes(input.format)) throw new Error('mp3 또는 mp4를 골라 주세요');
      input.url = String(input.url).trim();
    }
    if (type === 'ppshort') {
      if (ppshortRunning()) throw new Error('빠박이 쇼츠를 이미 만드는 중입니다. 끝난 뒤에 다시 시작하세요');
      if (!(await readHero())) throw new Error('고정 주인공이 없습니다. 빠박이 → 롱폼에서 먼저 주인공을 등록하세요');
      if (!keys.get('typecast')) throw new Error('타입캐스트 API 키가 없습니다. 설정 → API 키에서 넣어 주세요');
      if (input.dir) { if (!(inPpShorts(input.dir) && existsSync(path.join(input.dir, 'input.json')))) throw new Error('이어서 만들 쇼츠 폴더를 찾을 수 없습니다'); }
      else if (!String(input.topic || '').trim()) throw new Error('어떤 상황인지 적어 주세요');
      if (String(input.topic || '').length > 300 || String(input.memo || '').length > 300 || String(input.intro || '').length > 40) throw new Error('상황은 300자, 요청은 300자, 첫 대사는 40자까지입니다');
    }
    if (type === 'longform') {
      if (longformRunning()) throw new Error('롱폼을 이미 만드는 중입니다. 끝난 뒤에 다시 시작하세요');
      if (!(await readHero())) throw new Error('고정 주인공이 없습니다. 롱폼 화면에서 먼저 주인공을 등록하세요');
      if (input.dir && !(inLongform(input.dir) && existsSync(path.join(input.dir, 'input.json')))) throw new Error('이어서 만들 롱폼 폴더를 찾을 수 없습니다');
      if (String(input.topic || '').length > 200 || String(input.memo || '').length > 300) throw new Error('주제는 200자, 말투 메모는 300자까지입니다');
    }
    if (type === 'products') {
      if (jobs.some((j) => j.type === 'products' && j.status === 'running')) throw new Error('오늘의 상품이 이미 돌고 있습니다. 끝난 뒤에 다시 시작하세요');
      input.items = products.normalizeItems(input.items);
      needRoot(rootOf(naverAccountOrNone(input.account)));
      // 캡처는 붙여넣기로 올린 파일(data\work 안의 이미지)만 — AI가 읽는 경로라 그 밖은 막는다
      const uploadRoot = await fs.realpath(WORK).catch(() => '');
      for (const item of input.items) for (const file of item.files) {
        const real = await fs.realpath(file).catch(() => '');
        if (!/\.(jpe?g|png|webp|gif)$/i.test(file) || !real || !uploadRoot || !inside(uploadRoot, real)) throw new Error('붙여넣은 캡처를 찾을 수 없습니다. 다시 붙여넣어 주세요');
      }
    }
    if (type === 'shopsearch' || type === 'shopconnect') {
      if (jobs.some((j) => ['shopsearch', 'shopconnect'].includes(j.type) && j.status === 'running')) throw new Error('쇼핑 커넥트 작업이 이미 돌고 있습니다. 끝난 뒤에 다시 시작하세요');
      if (type === 'shopsearch') { input.query = shop.normalizeQuery(input.query); input.account = naverAccount(input.account || '').id; }
      else {
        // 고른 상품은 마지막 검색 결과에서만, 발급도 그 검색을 한 계정으로
        const last = readJson('shopconnect.json', {}).last;
        if (!last?.items?.length) throw new Error('먼저 상품을 검색해 주세요');
        input.picks = shop.normalizePicks(input.picks, last.items);
        input.account = naverAccount(last.account).id;
        needRoot(rootOf(naverAccount(input.account)));
      }
    }
    if (type === 'write') needRoot(rootOf(naverAccountOrNone(input.account)));
    if (type === 'discover') needRoot();
    if (type === 'visit' && jobs.some((j) => j.type === 'visit' && j.status === 'running')) throw new Error('답방 준비가 이미 진행 중입니다');
    return startJob(type, input, jobTypes[type]);
  },
  // 첨부: 파일 하나를 원본 바이트로 받는다. 저장 위치는 이 PC의 data\work (블로그 폴더가 드라이브여도 첨부가 올라가지 않게)
  'POST /api/upload': async (req, res, url) => {
    const name = path.basename(url.searchParams.get('name') || 'file').replace(/[\\/:*?"<>|]/g, '_');
    const batch = url.searchParams.get('batch') || stamp();
    if (!/^[\w-]+$/.test(batch)) throw new Error('잘못된 묶음 이름입니다');
    const dir = path.join(WORK, batch);
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, name);
    await fs.writeFile(file, await body(req));
    return { path: file };
  }
};

// 화면은 Next(React). /api만 여기서 처리하고 나머지는 Next에 넘긴다 — 포트 하나, 작업 상태는 이 프로세스에 유지.
const dev = process.argv.includes('--dev');
const network = networkSettings(config);
const ui = next({ dev, dir: HERE, hostname: network.hostname, port: config.port, conf: { allowedDevOrigins: network.allowedDevOrigins, experimental: { agentUpgrade: 'security' } } });
const uiHandle = ui.getRequestHandler();
await ui.prepare();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  // AI를 권한 우회로 돌리는 서버다. 다른 사이트가 이 포트로 요청을 쏘지 못하게 막는다:
  // 명시한 LAN IP와 로컬 Host만 허용한다. Origin 검사와 쓰기 헤더 검사를 함께 유지한다.
  if (!network.accepts(req.headers)) return send(res, 403, { error: 'forbidden' });
  if (!url.pathname.startsWith('/api/')) return uiHandle(req, res);
  if (req.method !== 'GET' && req.headers['x-bh'] !== '1') return send(res, 403, { error: 'forbidden' });
  try {
    const campaignAction = url.pathname.match(/^\/api\/campaigns\/([\w-]+)\/(go|bookmark)$/);
    if (campaignAction) {
      const [, id, action] = campaignAction;
      if (action === 'go' && req.method === 'GET') {
        const target = campaigns.go(id);
        if (!target) return send(res, 404, { error: '공고가 없습니다' });
        res.writeHead(302, { Location: target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        return res.end();
      }
      if (action === 'bookmark' && ['POST', 'DELETE'].includes(req.method)) return send(res, 200, campaigns.bookmark(id, req.method === 'POST'));
      return send(res, 405, { error: '지원하지 않는 요청입니다' });
    }
    const sourceAction = url.pathname.match(/^\/api\/admin\/sources\/([\w-]+)(\/run)?$/);
    if (sourceAction && req.method === 'POST') {
      const [, id, run] = sourceAction;
      if (!campaigns.sources().some(s => s.id === id)) return send(res, 404, { error: '사이트가 없습니다' });
      if (run) { campaigns.refresh(id).catch((e) => console.error('체험단 저장 오류:', e.message)); return send(res, 202, { busy: campaigns.busy }); }
      return send(res, 200, campaigns.toggle(id, (await jsonBody(req)).enabled));
    }
    // 글 미리보기: /api/postfile/<글 폴더(base64url)>/<폴더 안 파일>. 폴더만 주면 HTML을 연다.
    // 경로 모양이라 HTML 속 상대 경로(assets/…)가 그대로 풀린다. 작업 폴더 안 글 폴더(meta.json 있음)의 파일만, 스크립트는 막는다
    const postFile = url.pathname.match(/^\/api\/postfile\/([\w-]+)\/(.*)$/);
    if (req.method === 'GET' && postFile) {
      const dir = path.resolve(Buffer.from(postFile[1], 'base64url').toString('utf8'));
      if (!insideRoot(dir) || !existsSync(path.join(dir, 'meta.json'))) return send(res, 403, { error: 'forbidden' });
      let rel = decodeURIComponent(postFile[2]);
      if (!rel) rel = (await fs.readdir(dir)).find((n) => /\.html?$/i.test(n)) || '';
      const file = path.resolve(dir, rel);
      const type = PREVIEW_TYPES[path.extname(file).toLowerCase()];
      if (!rel || !inside(dir, file) || !type || !existsSync(file)) return send(res, 404, { error: 'not found' });
      res.setHeader('Content-Security-Policy', "script-src 'none'; object-src 'none'");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return send(res, 200, await fs.readFile(file), type);
    }
    const jobLog = url.pathname.match(/^\/api\/jobs\/([\w-]+)\/log$/);
    if (req.method === 'GET' && jobLog) {
      return send(res, 200, await fs.readFile(path.join(LOGS, `${jobLog[1]}.log`), 'utf8').catch(() => ''), 'text/plain; charset=utf-8');
    }
    // 작업 하나 지우기 / 다시 하기
    const jobAct = url.pathname.match(/^\/api\/jobs\/([\w-]+)(\/retry)?$/);
    if (jobAct && (req.method === 'DELETE' || (req.method === 'POST' && jobAct[2]))) {
      const job = jobs.find((j) => j.id === jobAct[1]);
      if (!job) return send(res, 404, { error: '작업이 없습니다' });
      if (req.method === 'DELETE') {
        if (job.status === 'running') return send(res, 409, { error: '진행 중인 작업은 지울 수 없습니다' });
        removeJob(job);
        return send(res, 200, { ok: true });
      }
      // mode=render: 숏폼 대본은 두고 영상만 다시 (음성은 저장된 것 재사용) / 그 외: 같은 입력으로 처음부터
      // 글: feedback = 이번에 반영할 의견, how=revise면 만든 글을 고쳐 쓰고 아니면 처음부터. draft = 끝나면 임시저장할지
      const { mode, feedback, how, draft: wantDraft } = JSON.parse((await body(req)).toString() || '{}');
      const dir = job.result?.dir || job.input.dir;
      let input = job.input;
      // 다시 생성은 원래 작업 폴더에서 한다(결과 폴더가 둘 생겨 헷갈리지 않게). 폴더가 없을 때만 새로 만든다
      if (job.type === 'write') {
        const { feedback: _f, reviseDir: _r, rewrite: _w, ...base } = job.input;
        const note = String(feedback || '').trim().slice(0, 4000);
        if (how === 'revise' && !note) return send(res, 400, { error: '고쳐 쓰려면 무엇을 고칠지 적어 주세요' });
        const reviseDir = await postDirOf(job, rootOf(naverAccountOrNone(job.input.account)));
        const rewrite = Boolean(reviseDir) && !(how === 'revise' && job.status === 'done');
        input = { ...base, ...(note ? { feedback: note } : {}), ...(reviseDir ? { reviseDir } : {}), ...(rewrite ? { rewrite } : {}), ...(typeof wantDraft === 'boolean' ? { draft: wantDraft } : {}) };
      }
      if (!jobTypes[job.type]) return send(res, 400, { error: '지워진 기능의 작업이라 다시 실행할 수 없습니다' });
      // 롱폼 '다시 하기' = 처음부터가 아니라 같은 폴더에서 이어서(끝난 단계는 건너뜀)
      if (job.type === 'longform' && job.result?.dir && inLongform(job.result.dir)) input = { ...job.input, dir: job.result.dir };
      if (job.type === 'ppshort' && job.result?.dir && inPpShorts(job.result.dir)) input = { ...job.input, dir: job.result.dir };
      const again = mode === 'render' && dir ? startJob('render', { dir }, jobTypes.render) : startJob(job.type, input, jobTypes[job.type]);
      return send(res, 200, again);
    }
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) return send(res, 404, { error: 'not found' });
    const result = await route(req, res, url);
    if (!res.headersSent) send(res, 200, result ?? {});
  } catch (error) {
    if (!res.headersSent) send(res, 500, { error: error.message });
  }
});
if (dev) server.on('upgrade', (req, socket, head) => {
  if (!network.accepts(req.headers)) return socket.destroy();
  return ui.getUpgradeHandler()(req, socket, head);
});
server.listen(config.port, network.listenHost, () => {
  console.log(`contentpilot: http://localhost:${config.port}${dev ? ' (dev)' : ''}`);
  if (config.lanHost) console.log(`LAN: http://${config.lanHost}:${config.port}`);
});
// PC가 켜진 동안만 실행한다. 한국 시간 06~24시, 출처별 마지막 시도에서 3시간 이후.
function collectCampaignsDue() {
  const hour = new Date(Date.now() + 9 * 3600_000).getUTCHours();
  if (hour >= 6) campaigns.refresh(undefined, true).catch((e) => console.error('체험단 저장 오류:', e.message));
}
setTimeout(collectCampaignsDue, 20_000).unref();
setInterval(collectCampaignsDue, 60_000).unref();

// 글 자동화 시계: 1분마다 시각이 된 스케줄을 확인한다. 서버가 꺼져 있던 시각은 따라잡지 않는다
function autopostTick() {
  const now = new Date();
  const a = loadAuto();
  const due = autopost.dueSchedules(a, now);
  if (!due.length) return;
  const date = autopost.dateOf(now);
  const launches = [];
  for (const { schedule: s, key } of due) {
    autopost.markDone(a, key, date); // 이 시각은 한 번만
    try {
      const account = naverAccount(s.account);
      const room = autopost.checkRoom(a, { date, account: account.id, max: a.dailyMax });
      if (room.ok) launches.push({ s, input: { scheduleId: s.id, scheduleTime: s.time, account: account.id, sources: s.sources, categories: s.categories, count: Math.min(s.count, room.room) } });
      else addSkip(a, s, room.why);
    } catch (e) { addSkip(a, s, e.message); }
  }
  saveAuto(a); // 작업이 시작되면 자기 기록을 읽고 쓰므로, 시작하기 전에 저장해 둔다
  for (const { s, input } of launches) {
    try { startAutopost(input); } catch (e) { const b = loadAuto(); addSkip(b, s, e.message); saveAuto(b); }
  }
}
setInterval(autopostTick, 60_000).unref();
