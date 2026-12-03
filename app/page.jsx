'use client';
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Tour, TOURS, TOUR_OF_TAB, TourContext } from './tour';
import { DialogProvider, useDialog } from './dialog';
import { createPortal } from 'react-dom';
import { TITLE_STYLES, TITLE_FONTS, CLIP_STYLES, KIND_DEFAULTS } from '../title-styles.mjs';
import { SHORT_KINDS, AI_GROUPS, aiOfKind, LENGTH_NAMES, lengthText, kindOf, uploadTitle, hashtagsOf } from '../shorts-kinds.mjs';
import Campaigns from './campaigns';

// 서버(server.mjs)는 x-bh 헤더가 없는 POST를 막는다 (다른 사이트발 요청 차단)
async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'x-bh': '1', ...(opts.headers || {}) } });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
const post = (path, data) => api(path, { method: 'POST', body: JSON.stringify(data || {}) });
const when = (iso) => (iso ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

// 아이콘은 Fluent 3D 이모지만 쓴다 (public/emoji, MIT). 장식이라 alt는 비운다
const Emoji = ({ name, size = 22 }) => <img className="emoji" src={`/emoji/${name}.png`} width={size} height={size} alt="" draggable={false} />;

// 메뉴는 하는 일(블로그 / 숏폼) 기준으로 묶는다(2026-11-20 사용자 결정). 맨 아래 묶음(group '')은 구분선 아래
const MENU = [
  { group: null, items: [['home', '홈', 'chart']] },
  { group: '블로그', items: [['topics', '주제 찾기', 'fire'], ['write', '글 쓰기', 'memo'], ['autoposts', '글 자동화', 'robot'], ['products', '오늘의 상품', 'camera'], ['posts', '글 목록', 'books'], ['campaigns', '체험단', 'news'], ['visits', '댓글 답방', 'check']] },
  { group: '숏폼', items: [['shortform', '만들기', 'clapper'], ['autoshorts', '자동 만들기', 'rocket'], ['longform', '롱폼', 'clapper'], ['shortlist', '만든 영상', 'clapper']] },
  { group: '도구', items: [['extract', 'mp3·mp4 추출기', 'clapper']] },
  { group: '', items: [['soon', '곧 나와요', 'sparkles'], ['jobs', '작업 로그', 'clipboard'], ['settings', '설정', 'gear']] }
];
// 예전 메뉴 주소(알림·저장된 탭·투어) → 지금 화면
const OLD_TAB = { reward: 'topics', shortents: 'topics', character: 'shortform', shorts: 'shortform', reel: 'shortform', clip: 'shortform', auto: 'autoposts', insta: 'soon', threads: 'soon' };
const TYPE = { write: '글 생성', draft: '임시저장', discover: '수집·추천', scrape: '화면 읽기', shorts: '숏폼 생성', reel: '릴스·쇼츠 생성', render: '숏폼 렌더링', clip: '클립 숏폼', visit: '답방 준비', poses: '캐릭터 포즈', autoshorts: '쇼츠 자동화', autopost: '글 자동화', products: '오늘의 상품', longform: '롱폼', character: '캐릭터 숏폼', extract: 'mp3·mp4 추출' };
const STATUS = { running: ['hourglass', '진행 중'], done: ['check', '완료'], failed: ['cross', '실패'] };

// 오래 걸리는 일(새로고침·로그인 창·세션 확인)은 다른 화면에 다녀와도 '진행 중'이 남아야 한다.
// 화면은 메뉴를 옮길 때마다 새로 그려지므로, 진행 중 목록은 화면 밖(이 파일)에 두고 끝나면 구독한 화면에 알린다.
const pending = new Set();
const pendingListeners = new Set();
const emitPending = () => pendingListeners.forEach((fn) => fn());
const subscribePending = (fn) => { pendingListeners.add(fn); return () => pendingListeners.delete(fn); };
async function track(key, work) {
  pending.add(key); emitPending();
  try { return await work(); } finally { pending.delete(key); emitPending(); }
}
const usePending = (key) => useSyncExternalStore(subscribePending, () => Boolean(key) && pending.has(key), () => false);

// 같은 이유로, 화면이 직접 받는 목록(핫 키워드·숏텐츠·숏폼)도 마지막 값을 화면 밖에 둔다.
// 다시 들어오면 그 값을 바로 보여 주고 새로 받아 바꾼다 — 메뉴를 옮길 때마다 "불러오는 중"으로 비지 않게 (2026-10-21)
const lastData = new Map();
function useApiData(path) {
  const [data, setData] = useState(() => lastData.get(path) ?? null);
  const load = useCallback(() => api(path).then((d) => { lastData.set(path, d); setData(d); }).catch(() => {}), [path]);
  return [data, load];
}

// 거르기 조건처럼 메뉴를 옮겼다 와도(새로고침해도) 남아야 하는 값. 이 브라우저에만 저장된다
function useSticky(key, initial) {
  const [value, setValue] = useState(() => {
    try { const raw = localStorage.getItem(`sticky-${key}`); return raw == null ? initial : JSON.parse(raw); } catch { return initial; }
  });
  useEffect(() => { try { localStorage.setItem(`sticky-${key}`, JSON.stringify(value)); } catch { /* 저장 못 해도 화면은 동작 */ } }, [key, value]);
  return [value, setValue];
}

// 버튼 하나의 "누르는 동안 잠금 + 오류 알림"
// loading: 누르는 동안 글자 대신 도는 표시 / track: 진행 중 이름 — 주면 다른 화면에 다녀와도 진행 중으로 보인다 / busy: 서버가 알려 준 진행 중
function Action({ run, children, icon, primary, big, danger, loading, track: key, busy: outside }) {
  const [mine, setBusy] = useState(false);
  const tracked = usePending(key);
  const busy = mine || tracked || Boolean(outside);
  const dialog = useDialog();
  const click = async (e) => {
    e.stopPropagation();
    setBusy(true);
    try { await (key ? track(key, run) : run()); } catch (error) { await dialog.alert(error.message, '하지 못했습니다'); } finally { setBusy(false); }
  };
  const cls = ['btn', primary && 'primary', big && 'big', danger && 'danger'].filter(Boolean).join(' ');
  return (
    <button className={`${cls}${busy && loading ? ' is-loading' : ''}`} disabled={busy} onClick={click} aria-busy={busy}>
      <span className="label">{children}</span>{busy && loading && <span className="spin" aria-label="불러오는 중" />}
    </button>
  );
}

function Head({ title, desc, children }) {
  const startTour = useContext(TourContext);
  return (
    <header className="head">
      <div>
        <div className="title-row"><h1>{title}</h1><button className="guide" onClick={() => startTour()}>사용 안내</button></div>
        {desc && <p>{desc}</p>}
      </div>
      {children && <div className="tools" data-tour="head-tools">{children}</div>}
    </header>
  );
}
const Empty = ({ icon = 'folder', title, children }) => (
  <div className="empty"><div><b>{title}</b><span className="muted">{children}</span></div></div>
);
const Status = ({ status }) => { const [icon, text] = STATUS[status] || STATUS.failed; return <span className={`status ${status}`}><Emoji name={icon} size={18} />{text}</span>; };

// 파일 고르기: 여러 번 골라도 앞서 고른 파일에 더해진다(다른 폴더 파일도 함께). 끌어다 놓기도 된다. ×로 하나씩 뺀다
// files·setFiles는 부모가 가진다 — 글 생성하기는 메뉴를 옮겨도 고른 파일이 남는다
const fileKey = (f) => `${f.name}|${f.size}|${f.lastModified}`;
function FilePick({ files, setFiles, accept, hint }) {
  const [over, setOver] = useState(false);
  const add = (list) => setFiles((old = []) => {
    const seen = new Set(old.map(fileKey));
    return [...old, ...[...list].filter((f) => !seen.has(fileKey(f)) && seen.add(fileKey(f)))];
  });
  return (
    <div>
      <label className={`drop${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
        <div>
          <b>{files.length ? `${files.length}개 · 더 추가하기` : '파일 고르기'}</b>
          <div className="muted">{files.length ? '다른 폴더 파일도 계속 더할 수 있습니다. 끌어다 놓아도 됩니다' : hint}</div>
        </div>
        <input type="file" multiple accept={accept} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </label>
      {files.length > 0 && (
        <div className="chips">
          {files.map((f) => (
            <span key={fileKey(f)} className="chip">{f.name}
              <button type="button" aria-label={`${f.name} 빼기`} onClick={() => setFiles((old) => old.filter((x) => x !== f))}>×</button>
            </span>
          ))}
          <button type="button" className="chip-clear" onClick={() => setFiles([])}>모두 빼기</button>
        </div>
      )}
    </div>
  );
}
// account: 그 계정의 작업 폴더(tmp)에 올린다
async function uploadAll(files, onProgress, account = '') {
  const batch = Date.now().toString(36);
  const paths = [];
  for (const f of files || []) {
    onProgress(`올리는 중: ${f.name}`);
    paths.push((await api(`/api/upload?batch=${batch}&account=${encodeURIComponent(account || '')}&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f })).path);
  }
  onProgress('');
  return paths;
}
const Engine = ({ value, onChange }) => (
  <div className="segment" role="group" aria-label="AI 엔진">
    {[['codex', 'codex · 글+이미지'], ['claude', 'claude']].map(([id, name]) => (
      <button key={id} type="button" className={value === id ? 'on' : ''} onClick={() => onChange(id)}>{name}</button>
    ))}
  </div>
);

// 네이버 계정이 둘 이상일 때만 "어느 계정으로 할지" 고르게 한다. 계정마다 작업 폴더·임시저장 블로그가 다를 수 있다
const naverOf = (config) => {
  const list = (config?.accounts || []).filter((a) => a.service === 'naver');
  return { list, def: list.find((a) => a.id === config?.defaultNaver) || list[0] || null };
};
const AccountPick = ({ list, value, onChange }) => (list.length > 1 ? (
  <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="네이버 계정" style={{ width: 'auto' }}>
    {list.map((a) => <option key={a.id} value={a.id}>{a.name}{a.blogId ? ` (${a.blogId})` : ''}</option>)}
  </select>
) : null);
// 계정의 작업 폴더 정보(경로·분류·규칙 유무). 기본 계정이면 이미 받은 값을 쓰고, 다른 계정이면 서버에 묻는다
function useFolder(id, isDefault, fallback, version) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    setInfo(null);
    if (isDefault || !id) return;
    api(`/api/folder?account=${encodeURIComponent(id)}`).then(setInfo).catch(() => {});
  }, [id, isDefault, version]);
  return isDefault ? fallback : info || { categories: [] };
}

// 글 미리보기: 글 폴더의 HTML을 그대로 그려 본다(스크립트는 막힘). PC 폭 / 휴대폰 폭
const b64url = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function PostPreview({ dir, title, onClose }) {
  const ref = useRef(null);
  const [mobile, setMobile] = useState(false);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  // 닫기: close 이벤트를 기다리지 않고 바로 알린다(화면이 가려져 있으면 이벤트가 늦게 온다)
  const close = () => { ref.current?.close(); onClose(); };
  const src = `/api/postfile/${b64url(dir)}/`;
  return (
    <dialog className="modal" ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) close(); }}>
      <div className="modal-body">
        <div className="modal-head">
          <div><b>{title || dir.split(/[\\/]/).pop()}</b><div className="sub">{dir}</div></div>
          <div className="row" style={{ gap: 8 }}>
            <div className="segment" role="group" aria-label="미리보기 폭">
              {[[false, 'PC'], [true, '휴대폰']].map(([m, name]) => <button key={name} type="button" className={mobile === m ? 'on' : ''} onClick={() => setMobile(m)}>{name}</button>)}
            </div>
            <a className="btn" href={src} target="_blank" rel="noreferrer">새 탭에서 열기</a>
            <Action run={() => post('/api/open', { path: dir })}>폴더</Action>
            <button className="btn" onClick={close}>닫기</button>
          </div>
        </div>
        <div className="preview-frame">
          <iframe title="글 미리보기" sandbox="" src={src} style={{ width: mobile ? 390 : '100%' }} />
        </div>
      </div>
    </dialog>
  );
}

export default function Page() {
  const [tab, setTab] = useState('home');
  const [state, setState] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [posts, setPosts] = useState([]);
  const [draft, setDraft] = useState({ topic: '', category: '', notes: '', thumbNotes: '', links: '', photos: [], refFiles: [] });

  const loadState = useCallback(async () => setState(await api('/api/state')), []);
  const loadPosts = useCallback(async () => setPosts(await api('/api/posts')), []);

  useEffect(() => {
    const fromUrl = window.location.pathname === '/campaigns' ? 'campaigns' : new URLSearchParams(window.location.search).get('tab'); // 알림을 누르면 ?tab=jobs 로 열린다
    try { setTab(fromUrl || localStorage.getItem('tab') || 'home'); } catch { setTab(fromUrl || 'home'); }
    loadState().catch(() => {}); loadPosts().catch(() => {});
  }, [loadState, loadPosts]);

  // 작업 목록 폴링. 진행 중 작업 수가 줄면(=하나 끝남) 상태·글 목록을 새로 읽는다
  const running = jobs.filter((j) => j.status === 'running').length;
  const prevRunning = useRef(0);
  const loadJobs = useCallback(() => api('/api/jobs').then(setJobs).catch(() => {}), []);
  useEffect(() => {
    loadJobs();
    const timer = setInterval(loadJobs, 3000);
    return () => clearInterval(timer);
  }, [loadJobs]);
  useEffect(() => {
    if (running < prevRunning.current) { loadState().catch(() => {}); loadPosts().catch(() => {}); }
    prevRunning.current = running;
  }, [running, loadState, loadPosts]);

  // 좁은 화면: 사이드바는 ☰로 여닫는 서랍. 메뉴를 고르면 닫힌다
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtn = useRef(null);
  const go = (id) => {
    setTab(id); setMenuOpen(false);
    if (id === 'campaigns' && window.location.pathname !== '/campaigns') window.history.pushState({}, '', '/campaigns');
    else if (id !== 'campaigns' && window.location.pathname === '/campaigns') window.history.pushState({}, '', `/?tab=${id}`);
    try { localStorage.setItem('tab', id); } catch { /* 무시 */ }
  };
  useEffect(() => {
    const restore = () => setTab(window.location.pathname === '/campaigns' ? 'campaigns' : new URLSearchParams(window.location.search).get('tab') || 'home');
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  // 열리면 고른 메뉴에 포커스·ESC로 닫기, 닫히면 ☰ 버튼으로 포커스를 돌려준다
  useEffect(() => {
    if (!menuOpen) return undefined;
    document.querySelector('.side .nav.on')?.focus();
    const esc = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    const wide = window.matchMedia('(min-width: 861px)'); // 열린 채 창을 넓히면 PC 화면에서 본문이 잠긴 채 남는다
    const shut = () => { if (wide.matches) setMenuOpen(false); };
    window.addEventListener('keydown', esc);
    wide.addEventListener('change', shut);
    return () => { window.removeEventListener('keydown', esc); wide.removeEventListener('change', shut); menuBtn.current?.focus(); };
  }, [menuOpen]);
  const menuTab = OLD_TAB[tab] || tab;
  const tabName = MENU.flatMap((g) => g.items).find(([id]) => id === menuTab)?.[1] || '';
  const [tour, setTour] = useState(null);
  const startTour = useCallback((id) => setTour(id || TOUR_OF_TAB[tab] || 'home'), [tab]);
  const endTour = (finished) => {
    if (tour === 'setup') { try { localStorage.setItem('tour-setup-seen', finished ? 'done' : 'closed'); } catch { /* 무시 */ } }
    setTour(null);
  };
  useEffect(() => {
    if (!state) return;
    let seen = null;
    try { seen = localStorage.getItem('tour-setup-seen'); } catch { /* 무시 */ }
    if (!seen) setTour('setup');
  }, [Boolean(state)]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickTopic = (topic, category = '', source = null) => { setDraft((d) => ({ ...d, topic, category, sourceUrl: source?.linkUrl || '', shortentsId: source?.gdid || '', sourceLabel: source ? `숏텐츠 · ${source.category}` : '' })); go('write'); };
  // stay: 작업 로그로 옮기지 않고 지금 화면에 남는다(숏텐츠·핫 키워드의 '이걸로 글쓰기' — 줄마다 진행 상태가 보인다)
  const startJob = async (body, { stay = false } = {}) => { await post('/api/jobs', body); if (!stay) go('jobs'); };

  const views = {
    home: <Home state={state} posts={posts} running={running} reload={loadState} startJob={startJob} pickTopic={pickTopic} go={go} />,
    topics: <Topics startJob={startJob} pickTopic={pickTopic} engine={state?.config?.engine} go={go} />,
    visits: <Visits />,
    campaigns: <Campaigns api={api} Action={Action} Head={Head} />,
    soon: <Soon />,
    extract: <Extractor jobs={jobs} startJob={startJob} />,
    write: <Write draft={draft} setDraft={setDraft} engine={state?.config?.engine} startJob={startJob} categories={state?.categories || []} hasRules={state?.hasRules} naver={naverOf(state?.config)} rootOk={state?.rootOk} root={state?.root} go={go} />,
    autoposts: <AutoPosts jobs={jobs} go={go} />,
    products: <Products jobs={jobs} naver={naverOf(state?.config)} categories={state?.categories || []} hasRules={state?.hasRules} rootOk={state?.rootOk} root={state?.root} engine={state?.config?.engine} startJob={startJob} go={go} />,
    longform: <Longform jobs={jobs} startJob={startJob} go={go} />,
    autoshorts: <AutoShorts jobs={jobs} startJob={startJob} go={go} config={state?.config} reload={loadState} />,
    shortform: <ShortsHub config={state?.config} reload={loadState} startJob={startJob} jobs={jobs} go={go} />,
    shortlist: <ShortList startJob={startJob} jobs={jobs} go={go} />,
    // 예전 메뉴 주소(알림·저장된 탭)는 지금 화면의 해당 탭으로
    reward: <Topics startJob={startJob} pickTopic={pickTopic} engine={state?.config?.engine} go={go} initialTab="hot" />,
    shortents: <Topics startJob={startJob} pickTopic={pickTopic} engine={state?.config?.engine} go={go} initialTab="shortents" />,
    auto: <AutoPosts jobs={jobs} go={go} />, insta: <Soon />, threads: <Soon />,
    character: <ShortsHub config={state?.config} reload={loadState} startJob={startJob} jobs={jobs} go={go} initialTab="character" />,
    shorts: <ShortsHub config={state?.config} reload={loadState} startJob={startJob} jobs={jobs} go={go} initialTab="material" />,
    reel: <ShortsHub config={state?.config} reload={loadState} startJob={startJob} jobs={jobs} go={go} initialTab="topic" />,
    clip: <ShortsHub config={state?.config} reload={loadState} startJob={startJob} jobs={jobs} go={go} initialTab="celeb" />,
    posts: <Posts posts={posts} startJob={startJob} categories={state?.categories || []} naver={naverOf(state?.config)} reload={() => { loadPosts().catch(() => {}); loadState().catch(() => {}); }} />,
    jobs: <Jobs jobs={jobs} reload={loadJobs} />,
    settings: state && <Settings config={state.config} sessions={state.accounts || {}} loggingIn={state.loggingIn} reload={loadState} />
  };

  return (
    <DialogProvider>
    <TourContext.Provider value={startTour}>
    <div className="shell">
      <header className="topbar" inert={menuOpen}>
        <button ref={menuBtn} className="menu-btn" onClick={() => setMenuOpen(true)} aria-label="메뉴 열기" aria-expanded={menuOpen} data-tour="nav">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><path d="M3 6h16M3 11h16M3 16h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
        <b>{tabName}</b>
        {running > 0 && <button className="btn" onClick={() => go('jobs')}><span className="dot wait" aria-hidden="true" />진행 중 {running}</button>}
      </header>
      {menuOpen && <div className="side-dim" onClick={() => setMenuOpen(false)} />}
      <nav className={`side${menuOpen ? ' open' : ''}`} aria-label="메뉴" data-tour="nav">
        <div className="side-menu">
        <div className="brand">공방-콘텐츠파일럿</div>
        {MENU.map(({ group, items }) => (
          <div key={group ?? 'top'} className={group === '' ? 'nav-foot' : undefined}>
            {group && <div className="group">{group}</div>}
            {items.map(([id, name]) => (
              <button key={id} className={`nav${menuTab === id ? ' on' : ''}`} onClick={() => go(id)} aria-current={menuTab === id ? 'page' : undefined}>
                {name}
                {id === 'jobs' && running > 0 && <span className="count">{running}</span>}
              </button>
            ))}
          </div>
        ))}
        </div>
        <SessionBadge state={state} go={go} />
      </nav>
      <main key={tab} className="page" inert={menuOpen}>{views[tab]}</main>
      {tour && <Tour key={tour} steps={TOURS[tour]} onClose={endTour} go={go} />}
    </div>
    </TourContext.Provider>
    </DialogProvider>
  );
}

// 사이드바 맨 아래: 기본 네이버 계정이 로그인돼 있는지. 누르면 계정 관리로 간다
function SessionBadge({ state, go }) {
  const account = naverOf(state?.config).def;
  const s = state?.session;
  const loggingIn = usePending(account && `login-${account.id}`) || (account && state?.loggingIn === account.id);
  const [cls, text] = !state ? ['', '불러오는 중'] : !account ? ['off', '네이버 계정 없음'] : loggingIn ? ['wait', '로그인하는 중']
    : !s ? ['', '로그인 확인 전'] : s.loggedIn ? ['on', '로그인됨'] : ['off', '로그인 필요'];
  return (
    <button className="side-foot" onClick={() => go('settings')} title={s?.checkedAt ? `${when(s.checkedAt)} 확인 · 눌러서 계정 관리` : '눌러서 계정 관리'}>
      <span className={`dot ${cls}`} aria-hidden="true" />
      <span><b>{text}</b><small>{account ? `네이버 · ${account.name}` : '설정에서 추가'}</small></span>
    </button>
  );
}

// 로그인 창: 사람이 창에서 로그인할 때까지(최대 5분) 기다린다. 대시보드·계정 관리 어디서 눌러도 같은 진행 중 표시를 쓴다
const LOGIN_NOTE = '열린 크롬 창에서 직접 로그인하세요 (최대 5분)';
async function openLogin(id, reload) {
  try {
    const r = await post('/api/login', { id });
    if (r.error) throw new Error(r.error);
  } finally { reload(); }
}
const checkSession = async (id, reload) => { await post('/api/session', { id }); await reload(); };

function Home({ state, posts, running, reload, startJob, pickTopic, go }) {
  const startTour = useContext(TourContext);
  const startSetup = () => startTour('setup');
  const s = state?.session;
  const account = naverOf(state?.config).def;
  const loggingIn = usePending(account && `login-${account.id}`) || (account && state?.loggingIn === account.id);
  const note = loggingIn ? LOGIN_NOTE : '';
  const today = state?.today?.replace(/-/g, '');
  const todayPosts = posts.filter((p) => p.name.startsWith(today));
  const d = state?.discover;
  return (
    <>
      <Head icon="chart" title="오늘의 작업" desc={state?.today ? `${state.today} · 오늘 올릴 주제를 고르고 글과 숏폼을 맡겨 두세요` : ''}>
        <button className="btn" onClick={() => startSetup()}>처음 설정 안내</button>
      </Head>
      {state && !state.rootOk && (
        <p className="note" style={{ marginBottom: 18 }}>블로그 작업 폴더가 없습니다. 설정에서 글을 모아 둘 폴더를 지정하세요. 그 안의 하위 폴더가 그대로 글 분류가 됩니다.</p>
      )}
      <section className="strip" data-tour="home-strip">
        <div>
          <div style={{ flex: 1 }}>
            <div className="label">네이버 로그인{account && ` · ${account.name}`}</div>
            <div className="big">{!account ? '계정 없음' : !s ? '확인 전' : s.loggedIn ? '로그인됨' : '로그인 필요'}</div>
            <div className="muted">{!account ? '설정 → 계정 관리에서 추가하세요' : note || (s?.checkedAt ? `${account.blogId ? `${account.blogId} · ` : ''}${when(s.checkedAt)} 확인` : '세션을 확인해 주세요')}</div>
          </div>
          <div className="row" data-tour="home-login" style={{ gap: 6, flexDirection: 'column', alignItems: 'stretch' }}>
            {account ? (
              <>
                <Action loading track={`session-${account.id}`} run={() => checkSession(account.id, reload)}>세션 확인</Action>
                <Action loading track={`login-${account.id}`} busy={state?.loggingIn === account.id} run={() => openLogin(account.id, reload)}>로그인 창 열기</Action>
              </>
            ) : null}
            <button className="btn" onClick={() => go('settings')}>{account ? '계정 관리' : '계정 추가'}</button>
          </div>
        </div>
        <div>
          <div><div className="label">오늘 만든 글</div><div className="big">{todayPosts.length}편</div><div className="muted">임시저장 {todayPosts.filter((p) => p.drafted).length}편</div></div>
        </div>
        <div>
          <div><div className="label">진행 중 작업</div><div className="big">{running}개</div><div className="muted">{running ? '작업 로그에서 확인' : '쉬는 중'}</div></div>
        </div>
      </section>

      <section className="panel" data-tour="home-picks">
        <h2 className="panel-title">추천 주제
          <span className="tools"><span className="muted">{d ? `${when(d.at)} 수집` : ''}</span>
            <Action primary icon="search" run={() => startJob({ type: 'discover' })}>핫 키워드·숏텐츠 수집하고 추천받기</Action>
          </span>
        </h2>
        {d?.picks?.length ? (
          <table>
            <thead><tr><th style={{ width: 110 }}>분류</th><th>주제</th><th>왜 지금인가</th><th /></tr></thead>
            <tbody>{d.picks.map((p) => (
              <tr key={p.topic}>
                <td>{p.category && <span className="cat">{state?.categories?.find((c) => c.id === p.category)?.name || p.category}</span>}</td>
                <td><div className="title-cell">{p.topic}</div><div className="sub">{p.main_keyword}</div></td>
                <td>{p.why}<div className="sub">{p.angle}</div></td>
                <td><div className="actions"><button className="btn" onClick={() => pickTopic(p.topic, p.category)}>이 주제로 쓰기</button></div></td>
              </tr>
            ))}</tbody>
          </table>
        ) : (
          <Empty icon="sparkles" title="아직 추천이 없습니다">수집 버튼을 누르면 핫 키워드·숏텐츠를 읽고 이미 쓴 주제를 뺀 추천을 만듭니다.</Empty>
        )}
      </section>
    </>
  );
}

// ---- 글 생성하기(한 편): 주제 + 참고 링크 + 요청사항 + 내 사진 / 참고 자료를 넘겨 AI가 한 편을 쓴다 ----
// 내 사진은 '내가 찍은 사진'으로 본문에 쓰고, 참고 자료는 사실 확인용 — 그 안의 이미지는 블로그 스타일로 새로 만든다.
const REQUEST_EXAMPLE = `예)
치이카와 샵에 대한 내용으로 작성, 강조 볼드·인용 추가
PDF 중 참고 이미지 쓸만한 건 우리 스타일로 새로 생성
웨이팅 꿀팁도 같이, 정확성·가독성·SEO·GEO 최대화`;
const THUMB_EXAMPLE = `예)
오덕이랑 치이카와가 손잡고 노는 장면
2줄 글자: 치이카와마켓 / 웨이팅 2시간`;

const linksOf = (text) => [...new Set(String(text || '').split(/\s+/).filter((s) => /^https?:\/\/\S+$/i.test(s)))];

function Write({ draft, setDraft, engine: defaultEngine, startJob, categories, hasRules, naver, rootOk, root, go }) {
  const [engine, setEngine] = useState(defaultEngine || 'codex');
  const [autoDraft, setAutoDraft] = useState(true);
  const [note, setNote] = useState('');
  useEffect(() => { if (defaultEngine) setEngine(defaultEngine); }, [defaultEngine]);
  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const setList = (key) => (next) => setDraft((d) => ({ ...d, [key]: typeof next === 'function' ? next(d[key] || []) : next }));
  const links = linksOf(draft.links);
  // 계정마다 작업 폴더가 다를 수 있다 → 분류·규칙 안내도 고른 계정 폴더 기준
  const account = draft.account || naver.def?.id || '';
  const folder = useFolder(account, account === (naver.def?.id || ''), { categories, rootOk, hasRules, root });
  const pickAccount = (id) => setDraft((d) => ({ ...d, account: id, category: '' }));

  const submit = async () => {
    if (!draft.topic.trim()) throw new Error('주제를 입력하세요');
    const badLines = String(draft.links || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^https?:\/\//i.test(l));
    if (badLines.length) throw new Error(`참고 링크는 http(s)로 시작하는 주소만 한 줄에 하나씩 넣어 주세요: ${badLines[0]}`);
    const photoPaths = await uploadAll(draft.photos, setNote, account);
    const refPaths = await uploadAll(draft.refFiles, setNote, account);
    const { photos: _p, refFiles: _r, ...fields } = draft;
    await startJob({ type: 'write', ...fields, topic: draft.topic.trim(), engine, files: photoPaths, refs: refPaths, links, draft: autoDraft, account });
    setDraft({ topic: '', category: '', notes: '', thumbNotes: '', links: '', photos: [], refFiles: [], account: draft.account }); // 숏텐츠 출처도 함께 비운다
  };

  return (
    <>
      <Head title="글 쓰기" desc="주제와 참고 자료를 주면 블로그 폴더 규칙(AGENTS.md)대로 한 편을 씁니다. 원하면 네이버 임시저장까지 합니다" />
      {folder.rootOk === false && (
        <p className="note" style={{ marginBottom: 18 }}>이 계정의 작업 폴더가 지정되지 않았거나 없어 글을 쓸 수 없습니다. <a href="#" onClick={(e) => { e.preventDefault(); go('settings'); }}>설정</a>에서 기본 작업 폴더나 계정별 작업 폴더(예: D:\BLOG\내블로그)를 지정하세요.</p>
      )}
      {folder.rootOk && folder.hasRules === false && (
        <p className="note" style={{ marginBottom: 18 }}>블로그 폴더에 작성 규칙(AGENTS.md)이 없어 기본 형식으로 씁니다. 말투·분량·폴더 구조를 정해 AGENTS.md에 적어 두면 그대로 따릅니다.</p>
      )}
      <section className="panel">
        <label className="field" data-tour="write-topic"><span>무엇에 대해 쓸까요?</span>
          <input className="topic" value={draft.topic} onChange={set('topic')} placeholder="예: 용산 아이파크몰 치이카와마켓 웨이팅" />
        </label>
        {draft.sourceUrl && (
          <p className="note" style={{ marginTop: -6, marginBottom: 16 }}>
            {draft.sourceLabel} 요약 화면을 참고 자료로 함께 넘깁니다.{' '}
            <a href="#" onClick={(e) => { e.preventDefault(); setDraft((d) => ({ ...d, sourceUrl: '', shortentsId: '', sourceLabel: '' })); }}>빼기</a>
          </p>
        )}
        <div data-tour="write-refs">
          <label className="field"><span>참고 링크</span>
            <textarea value={draft.links || ''} onChange={set('links')} rows={3} placeholder={'공식 페이지·뉴스룸·유튜브 주소를 한 줄에 하나씩\nhttps://korean.visitseoul.net/...'} />
            <small>{links.length ? `${links.length}개 — 서버가 페이지 내용과 쓸 만한 이미지 후보를 함께 넘깁니다(유튜브는 썸네일)` : '페이지 내용을 읽어 사실 확인에 씁니다'}</small>
          </label>
          <label className="field"><span>요청사항</span>
            <textarea value={draft.notes} onChange={set('notes')} rows={6} placeholder={REQUEST_EXAMPLE} />
            <small>강조할 내용, 인용·볼드, 쓸 이미지, 말투 등 — ChatGPT에 쓰던 그대로 적으면 됩니다</small>
          </label>
          <label className="field"><span>썸네일 요청사항</span>
            <textarea value={draft.thumbNotes || ''} onChange={set('thumbNotes')} rows={3} placeholder={THUMB_EXAMPLE} />
            <small>대표 사진(썸네일)의 장면·소품·표정·글자 등. 비워 두면 주제에 맞게 알아서 만듭니다</small>
          </label>
          <div className="grid2">
            <div className="field"><span>내 사진·영상</span><FilePick files={draft.photos || []} setFiles={setList('photos')} accept="image/*,video/*" hint="직접 찍은 사진 — 본문에 '내 사진'으로 들어갑니다. 없으면 공식 사진·영상 캡처를 찾아 씁니다(출처는 사진 아래 한 줄)" /></div>
            <div className="field"><span>참고 자료</span><FilePick files={draft.refFiles || []} setFiles={setList('refFiles')} accept=".pdf,.html,.htm,.txt,.md,.docx,image/*" hint="PDF·HTML·캡처 — 내용 확인용, 이미지는 우리 스타일로 새로 만듭니다" /></div>
          </div>
        </div>
        <div className="grid2" data-tour="write-options">
          <label className="field"><span>카테고리</span>
            <select value={draft.category} onChange={set('category')}>
              <option value="">규칙에 따라 자동</option>{(folder.categories || []).filter((c) => c.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <div className="field"><span>AI 엔진</span><Engine value={engine} onChange={setEngine} /></div>
        </div>

        <div className="row" data-tour="write-start" style={{ marginTop: 6 }}>
          <Action primary big run={submit}>글 생성 시작</Action>
          <label className="check"><input type="checkbox" checked={autoDraft} onChange={(e) => setAutoDraft(e.target.checked)} />다 쓰면 임시저장까지</label>
          {naver.list.length > 1 && <span className="muted">계정</span>}
          <AccountPick list={naver.list} value={account} onChange={pickAccount} />
          <span className="muted">{note || (folder.root ? `저장 폴더: ${folder.root}` : '')}</span>
        </div>
      </section>
    </>
  );
}

// ---- 글 목록: 분류·검색·임시저장 상태·정렬로 거르고, 날짜별로 묶어 본다 ----
const day = (iso) => { const d = new Date(iso); return Number.isNaN(d) ? '날짜 없음' : d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }); };
const openFolder = (p) => post('/api/open', { path: p });

function Posts({ posts: defaultPosts, startJob, categories: defaultCats, reload, naver }) {
  const dialog = useDialog();
  // 계정을 고르면 그 계정 작업 폴더의 글을 보고, 그 계정으로 임시저장한다
  const [account, setAccount] = useState('');
  const acct = account || naver.def?.id || '';
  const isDefault = acct === (naver.def?.id || '');
  const [other, setOther] = useState(null);
  useEffect(() => {
    setOther(null);
    if (!isDefault) api(`/api/posts?account=${encodeURIComponent(acct)}`).then(setOther).catch(() => setOther([]));
  }, [acct, isDefault, defaultPosts]);
  const folder = useFolder(acct, isDefault, { categories: defaultCats }, defaultPosts);
  const posts = isDefault ? defaultPosts : other || [];
  const categories = folder.categories || [];
  const [preview, setPreview] = useState(null);
  const catName = (id) => categories.find((c) => c.id === id)?.name || id;
  const remove = async (p) => {
    const ok = await dialog.confirm({
      title: '글을 삭제할까요?',
      message: `「${p.title}」 폴더(글·이미지·meta.json 전부)를 휴지통으로 옮깁니다. 휴지통에서 되살릴 수 있습니다.`,
      ok: '삭제', danger: true
    });
    if (!ok) return;
    await post('/api/posts/delete', { path: p.path });
    reload();
  };
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [drafted, setDrafted] = useState('');
  const [sort, setSort] = useState('new');
  const tabs = [['all', '전체', posts.length], ...categories.map((c) => [c.id, c.name, c.count])];
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = posts
    .filter((p) => cat === 'all' || p.cat === cat)
    .filter((p) => !drafted || (drafted === 'yes' ? p.drafted : !p.drafted))
    .filter((p) => words.every((w) => `${p.title} ${p.keyword} ${p.name}`.toLowerCase().includes(w)))
    .sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title, 'ko') : sort === 'old' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name)));
  // 날짜순일 때만 날짜 머리줄로 묶는다
  const rows = [];
  let lastDay = null;
  for (const p of shown) {
    const d = day(p.created);
    if (sort !== 'title' && d !== lastDay) { rows.push({ head: d, n: shown.filter((x) => day(x.created) === d).length }); lastDay = d; }
    rows.push(p);
  }

  return (
    <>
      <Head title="글 목록" desc={`작업 폴더의 글 ${posts.length}편. 누르면 미리보기, 아무 글이나 바로 네이버에 임시저장할 수 있습니다`} />
      <section className="panel">
        <div className="toolbar" data-tour="posts-toolbar">
          {categories.length > 1 && (
            <div className="segment" role="group" aria-label="분류">
              {tabs.map(([id, name, n]) => <button key={id || 'none'} type="button" className={cat === id ? 'on' : ''} onClick={() => setCat(id)}>{name} <span className="n">{n}</span></button>)}
            </div>
          )}
          <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·키워드 검색" />
          <select value={drafted} onChange={(e) => setDrafted(e.target.value)} aria-label="임시저장 상태">
            <option value="">임시저장 전체</option><option value="no">아직 안 한 글</option><option value="yes">임시저장한 글</option>
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="정렬">
            <option value="new">최신순</option><option value="old">오래된순</option><option value="title">제목순</option>
          </select>
          {naver.list.length > 1 && <span className="muted" style={{ marginLeft: 'auto' }}>계정</span>}
          <AccountPick list={naver.list} value={acct} onChange={(id) => { setAccount(id); setCat('all'); }} />
        </div>
        {shown.length ? (
          <table className="posts" data-tour="posts-table">
            <tbody>{rows.map((r) => (r.head ? (
              <tr key={`h-${r.head}`} className="grouprow"><td colSpan={4}>{r.head} <span className="muted">{r.n}편</span></td></tr>
            ) : (
              <tr key={r.path} className="click" onClick={() => setPreview(r)} title="눌러서 미리보기">
                <td style={{ width: 76 }}>{r.thumb ? <img className="thumb" src={`/api/image?path=${encodeURIComponent(r.thumb)}`} alt="" loading="lazy" /> : <div className="thumb" />}</td>
                <td>
                  <div className="title-cell">{r.cat && <span className="cat">{catName(r.cat)}</span>}{r.title}</div>
                  <div className="sub">{r.keyword} · 이미지 {r.images}장 · 태그 {r.tags}개</div>
                </td>
                <td style={{ width: 150 }}>{r.drafted ? <span className="status done"><Emoji name="check" size={18} />{when(r.drafted)}</span> : <span className="muted">임시저장 전</span>}</td>
                <td style={{ width: 380 }}>
                  <div className="actions">
                    <Action run={() => setPreview(r)}>미리보기</Action>
                    <Action run={() => openFolder(r.path)}>폴더</Action>
                    <Action primary={!r.drafted} run={() => startJob({ type: 'draft', postDir: r.path, account: acct })}>{r.drafted ? '다시 임시저장' : '임시저장'}</Action>
                    <Action danger run={() => remove(r)}>삭제</Action>
                  </div>
                </td>
              </tr>
            )))}</tbody>
          </table>
        ) : <Empty title={posts.length ? '조건에 맞는 글이 없습니다' : '글이 없습니다'}>{posts.length ? '분류나 검색어를 바꿔 보세요.' : folder.root ? `작업 폴더: ${folder.root}` : '이 계정의 작업 폴더를 설정에서 지정하세요.'}</Empty>}
      </section>
      {preview && <PostPreview dir={preview.path} title={preview.title} onClose={() => setPreview(null)} />}
    </>
  );
}

// ---- 작업 로그: 줄을 누르면 바로 아래에 로그가 열리고, 다시 누르면 닫힌다 ----
// 다시 생성(글): 의견을 적고, 만든 글을 고칠지(빠름) 처음부터 다시 쓸지 고른다. 어느 쪽이든 원래 글 폴더에서 한다(없으면 새로)
function RetryDialog({ job, onClose, onStarted }) {
  const ref = useRef(null);
  const canRevise = job.status === 'done' && Boolean(job.result?.postDir);
  const [how, setHow] = useState(canRevise ? 'revise' : 'new');
  const [feedback, setFeedback] = useState('');
  const [draft, setDraft] = useState(job.input.draft !== false);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const close = () => { ref.current?.close(); onClose(); };
  const start = async () => {
    if (how === 'revise' && !feedback.trim()) throw new Error('무엇을 고칠지 적어 주세요');
    const n = await post(`/api/jobs/${job.id}/retry`, { feedback, how, draft });
    close();
    onStarted(n);
  };
  return (
    <dialog className="modal retry" ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) close(); }}>
      <div className="modal-body">
        <div className="modal-head"><div><b>{job.status === 'failed' ? '재시도' : '다시 생성'}</b><div className="sub">{job.input.topic}</div></div></div>
        {canRevise && (
          <div className="field"><span>어떻게 할까요?</span>
            <div className="segment" role="group" aria-label="다시 생성 방법">
              {[['revise', '지금 글 고치기'], ['new', '처음부터 다시 쓰기']].map(([id, name]) => <button key={id} type="button" className={how === id ? 'on' : ''} onClick={() => setHow(id)}>{name}</button>)}
            </div>
            <small>{how === 'revise' ? '만든 글 폴더를 그대로 두고 적은 의견만 반영해 고칩니다. 처음부터 쓰는 것보다 빠릅니다.' : '같은 주제·자료로 처음부터 다시 씁니다. 새 폴더를 만들지 않고 지금 글 폴더에 덮어씁니다.'}</small>
          </div>
        )}
        {!canRevise && <p className="note" style={{ marginBottom: 12 }}>이 작업이 쓰던 글 폴더가 남아 있으면 그 폴더에서 이어서 다시 쓰고, 없으면 새 폴더를 만듭니다.</p>}
        <label className="field"><span>의견·원하는 점</span>
          <textarea autoFocus rows={6} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={'예)\n제목에 가격을 넣어 줘\n두 번째 소제목은 빼고 웨이팅 팁을 더 자세히\n썸네일은 더 밝게'} />
          <small>{how === 'revise' ? '고칠 점을 적어 주세요(필수)' : '비워 두면 같은 조건으로 다시 씁니다'}</small>
        </label>
        <label className="check"><input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />다 쓰면 임시저장까지{draft && job.input.draft ? ' (네이버 임시저장 글이 하나 더 생깁니다)' : ''}</label>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 18 }}>
          <button className="btn" onClick={close}>취소</button>
          <Action primary run={start}>다시 생성 시작</Action>
        </div>
      </div>
    </dialog>
  );
}

function Jobs({ jobs, reload }) {
  const dialog = useDialog();
  const [open, setOpen] = useState(null);
  const [preview, setPreview] = useState(null);
  const [again, setAgain] = useState(null);
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const [log, setLog] = useState('');
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    setLog('불러오는 중…');
    const read = async () => {
      const el = box.current;
      const atEnd = !el || el.scrollTop + el.clientHeight >= el.scrollHeight - 20;
      setLog((await api(`/api/jobs/${open}/log`).catch(() => '')) || '아직 출력이 없습니다.');
      if (atEnd) requestAnimationFrame(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; });
    };
    read();
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, [open]);

  const after = async (run) => { await run(); await reload(); };
  const retry = (j, mode) => () => after(async () => { const n = await post(`/api/jobs/${j.id}/retry`, { mode }); setOpen(n.id); });
  const remove = (j) => () => after(async () => {
    if (!(await dialog.confirm({ title: '작업 기록을 지울까요?', message: '기록과 로그만 지웁니다. 만든 글·영상 파일은 그대로 둡니다.', ok: '지우기', danger: true }))) return;
    await api(`/api/jobs/${j.id}`, { method: 'DELETE' });
    if (open === j.id) setOpen(null);
  });
  const clear = () => after(async () => {
    if (!(await dialog.confirm({ title: '끝난 기록을 모두 지울까요?', message: '완료·실패한 작업 기록을 지웁니다. 진행 중인 작업은 남습니다.', ok: '모두 지우기', danger: true }))) return;
    await post('/api/jobs/clear'); setOpen(null);
  });

  return (
    <>
      <Head title="작업 로그" desc="백그라운드 작업의 진행과 결과. 줄을 누르면 로그가 열리고, 다시 누르면 닫힙니다">
        <Action danger run={clear}>끝난 기록 모두 지우기</Action>
      </Head>
      <section className="panel" data-tour="jobs-table">
        {jobs.length ? (
          <table>
            <thead><tr><th style={{ width: 110 }}>상태</th><th>작업</th><th style={{ width: 120 }}>시작</th><th /></tr></thead>
            <tbody>{jobs.map((j) => [
              <tr key={j.id} className={`click${open === j.id ? ' on' : ''}`} onClick={() => setOpen(open === j.id ? null : j.id)} aria-expanded={open === j.id}>
                <td><Status status={j.status} /></td>
                <td>
                  <div className="title-cell">{TYPE[j.type] || j.type}{(j.input.topic || j.input.postDir || j.input.dir) && <span style={{ fontWeight: 500 }}> · {j.input.topic || (j.input.postDir || j.input.dir).split(/[\\/]/).pop()}</span>}</div>
                  {(j.result?.postDir || j.result?.dir) && <div className="sub">{j.result.postDir || j.result.dir}</div>}
                  {j.error && <div className="error">{j.error}</div>}
                </td>
                <td className="muted" style={{ whiteSpace: 'nowrap' }}>{when(j.startedAt)}</td>
                <td>
                  {j.status !== 'running' && (
                    <div className="actions">
                      {['shorts', 'render'].includes(j.type) && (j.result?.dir || j.input.dir) && <Action run={retry(j, 'render')}>영상만 다시</Action>}
                      {j.type === 'write' && j.status === 'done' && j.result?.postDir && <button className="btn" onClick={stop(() => setPreview({ dir: j.result.postDir, title: j.input.topic }))}>미리보기</button>}
                      {j.type === 'write' && <button className="btn" onClick={stop(() => setAgain(j))}>{j.status === 'failed' ? '재시도' : '다시 생성'}</button>}
                      {!['render', 'write'].includes(j.type) && <Action run={retry(j)}>{j.status === 'failed' ? '재시도' : '다시 생성'}</Action>}
                      <Action danger run={remove(j)}>삭제</Action>
                    </div>
                  )}
                </td>
              </tr>,
              open === j.id && (
                <tr key={`${j.id}-log`} className="logrow"><td colSpan={4}><pre className="log" ref={box}>{log}</pre></td></tr>
              )
            ])}</tbody>
          </table>
        ) : <Empty title="작업 기록이 없습니다">글이나 숏폼을 시작하면 여기에 진행 상황이 쌓입니다.</Empty>}
      </section>
      {preview && <PostPreview dir={preview.dir} title={preview.title} onClose={() => setPreview(null)} />}
      {again && <RetryDialog job={again} onClose={() => setAgain(null)} onStarted={(n) => { setOpen(n.id); reload(); }} />}
    </>
  );
}

// ---- 숏폼 만들기 ----
// 썰(ChatGPT): 참고 글 붙여넣기(선택) + 말투 → 대본 → 장면마다 그림 → 확대·슬라이드 전환 영상.
// 커뮤니티 글은 자동으로 긁지 않는다(더쿠·네이트판 robots.txt가 막음, 2026-11-22 확인) — 사람이 읽고 붙여 넣은 글만 바꿔 쓴다
const SSUL_VOICES = [['theqoo', '더쿠체', '~함·~임 수다'], ['pann', '판체', '~했어요 사연'], ['friend', '친구한테', '야 들어봐'], ['radio', '라디오 사연', '차분한 낭독']];
function SsulForm({ config, reload, startJob }) {
  const [length, setLength] = useSticky('shorts-length-ssul', 'normal');
  const [voice, setVoice] = useSticky('ssul-voice', 'theqoo');
  const [form, setForm] = useState({ topic: '', source: '' });
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const submit = async () => {
    await startJob({ type: 'reel', kind: 'ssul', topic: form.topic.trim(), source: form.source.trim().slice(0, 6000), voice, length }, { stay: true });
    setForm({ topic: '', source: '' });
  };
  const empty = !form.topic.trim() && !form.source.trim();
  return (
    <section className="panel">
      <label className="field"><span>썰 주제</span><input className="topic" value={form.topic} onChange={set('topic')} placeholder="비워 두면 요즘 화제에서 반응 좋을 썰을 골라 씁니다 · 예: 소개팅 상대가 팀장" /></label>
      <label className="field"><span>참고 글 붙여넣기</span><textarea value={form.source} onChange={set('source')} placeholder="더쿠·네이트판 등에서 직접 읽고 복사한 글을 붙여 넣으세요. 그대로 옮기지 않고 이야기 뼈대만 가져와 새로 씁니다" /><small>글을 자동으로 가져오지는 않습니다(두 사이트 모두 자동 수집을 막아 둠). 실명·아이디는 지우고 씁니다.</small></label>
      <div className="field"><span>말투</span>
        <div className="segment" role="group" aria-label="말투">
          {SSUL_VOICES.map(([id, name, d]) => <button key={id} type="button" className={voice === id ? 'on' : ''} onClick={() => setVoice(id)}>{name} <span className="n">{d}</span></button>)}
        </div>
      </div>
      <LengthPick kind="ssul" value={length} onChange={setLength} />
      <VoiceSettings config={config} reload={reload} />
      <div className="row" style={{ marginTop: 14 }}><Action primary big run={submit}>만들기 시작</Action><span className="muted">{empty ? '빈 칸이면 주제부터 AI가 정합니다. ' : ''}대본 → 장면 그림 → 확대·슬라이드 영상까지 10분 안팎</span></div>
    </section>
  );
}

function Reel({ config, reload, startJob }) {
  const [length, setLength] = useSticky('shorts-length-topic', 'normal');
  const [topic, setTopic] = useState('');
  const [narration, setNarration] = useState('');
  const [style, setStyle] = useState('info');
  const [interest, setInterest] = useState('');
  const [suggestions, setSuggestions] = useState(null);
  const [files, setFiles] = useState([]);
  const [note, setNote] = useState('');
  const recommend = async () => setSuggestions(await post('/api/reel/topics', { interest, style }));
  const submit = async () => {
    if (files.length > 8) throw new Error('이미지와 영상은 최대 8개까지 넣을 수 있습니다');
    if (files.some((f) => !/\.(jpe?g|png|webp|gif|mp4|webm)$/i.test(f.name))) throw new Error('JPG, PNG, WEBP, GIF, MP4, WEBM 파일만 넣어 주세요');
    const batch = Date.now().toString(36);
    const paths = [];
    for (const [i, file] of files.entries()) {
      setNote(`올리는 중: ${file.name}`);
      paths.push((await api(`/api/upload?batch=${batch}&name=${encodeURIComponent(`${i + 1}-${file.name}`)}`, { method: 'POST', body: file })).path);
    }
    setNote('');
    await startJob({ type: 'reel', kind: 'topic', topic: topic.trim(), narration: narration.trim(), style, length, files: paths }, { stay: true });
    setTopic(''); setNarration(''); setFiles([]);
  };
  return <>
    <section className="panel">
      <label className="field"><span>관심 분야로 주제 추천받기 (선택)</span><input value={interest} onChange={(e) => setInterest(e.target.value)} placeholder="예: 20대 취업, 직장 생활, 돈 관리" /></label>
      <div className="row"><Action run={recommend} loading track="reel-topics">AI 주제 추천받기</Action><span className="muted">비워 두면 여러 분야에서 추천합니다.</span></div>
      {suggestions && <div className="field" style={{ marginTop: 16 }}><span>추천 주제 · 누르면 아래 주제에 입력됩니다</span>
        {suggestions.topics.map((item) => <button type="button" className="btn" style={{ textAlign: 'left', whiteSpace: 'normal', marginBottom: 6 }} key={item.topic} onClick={() => setTopic(item.topic)}><b>{item.topic}</b>{item.reason && <> · {item.reason}</>}</button>)}
        <small>저장된 핫 키워드 기준 {suggestions.hotDate || '없음'} · 숏텐츠 수집 {suggestions.shortFetchedAt ? when(suggestions.shortFetchedAt) : '없음'}. AI가 제안한 주제입니다.</small>
      </div>}
      <label className="field"><span>영상 주제</span><input className="topic" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="비워 두면 요즘 화제에서 조회수 잘 나올 주제를 골라 만듭니다" /></label>
      <label className="field"><span>영상 형식</span><select value={style} onChange={(e) => setStyle(e.target.value)}><option value="info">정보 알려주기</option><option value="story">이야기 들려주기</option></select></label>
      <label className="field"><span>직접 쓴 대본 (선택)</span><textarea value={narration} onChange={(e) => setNarration(e.target.value)} placeholder="비워 두면 주제에 맞춰 대본을 만듭니다" /><small>입력한 대본은 그대로 읽습니다.</small></label>
      <div className="field"><span>직접 넣을 이미지·영상 (선택)</span><FilePick files={files} setFiles={setFiles} accept=".jpg,.jpeg,.png,.webp,.gif,.mp4,.webm" hint="이미지나 영상 최대 8개 · JPG, PNG, WEBP, GIF, MP4, WEBM" /><small>첨부한 순서대로 장면에 사용합니다. 첨부하지 않으면 Codex가 이미지를 만듭니다.</small></div>
      <LengthPick kind="topic" value={length} onChange={setLength} />
      <VoiceSettings config={config} reload={reload} />
      <div className="note">{files.length ? '직접 넣은 이미지·영상을 사용합니다.' : 'Codex로 장면별 이미지를 생성합니다.'} 작업에 시간이 걸릴 수 있습니다.</div>
      <div className="row" style={{ marginTop: 18 }}><Action primary big run={submit}>영상 만들기 시작</Action><span className="muted">{note}</span></div>
    </section>
  </>;
}

// 길이 고르기(짧게/보통/길게) — 탭마다 초 범위가 다르다(shorts-kinds.mjs)
function LengthPick({ kind, value, onChange }) {
  return (
    <div className="field"><span>영상 길이</span>
      <div className="segment" role="group" aria-label="영상 길이">
        {Object.entries(LENGTH_NAMES).map(([id, name]) => <button key={id} type="button" className={value === id ? 'on' : ''} onClick={() => onChange(id)}>{name} <span className="n">{lengthText(kind, id)}</span></button>)}
      </div>
    </div>
  );
}

// ① 연예인 핫(② 웃긴 영상도 같은 틀): 인물·화제 → 유튜브 원본 구간 → 훅 제목·자막 얹은 세로 영상
function ClipForm({ startJob, kind = 'celeb' }) {
  const viral = kind === 'viral';
  const [form, setForm] = useState({ topic: '', notes: '', links: '', mute: false });
  const [length, setLength] = useSticky(`shorts-length-${kind}`, 'normal');
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const submit = async () => {
    const urls = linksOf(form.links);
    if (urls.length > 3) throw new Error('영상 주소는 3개까지 넣을 수 있습니다');
    // 꾸미기는 컨셉마다 하나로 고정(title-styles.mjs KIND_DEFAULTS, 2026-11-22) — 화면에서 고르지 않는다
    await startJob({ type: 'clip', kind, length, topic: form.topic.trim(), notes: form.notes.trim(), urls, mute: form.mute }, { stay: true });
    setForm((f) => ({ ...f, topic: '', notes: '', links: '' }));
  };
  return (
    <section className="panel">
      <label className="field"><span>{viral ? '분야·키워드' : '인물·화제'}</span><input className="topic" value={form.topic} onChange={set('topic')} placeholder={viral ? '비워 두면 요즘 뜨는 국내·해외 웃긴 영상을 골라 만듭니다 · 예: 강아지 반응, drummer funny moment' : '비워 두면 요즘 뜨는 무대·예능 영상을 골라 만듭니다 · 예: 미야오 안나 직캠'} />{viral ? <small>영어로 넣으면 해외 원본이 더 잘 나옵니다. 모음·재업로드·리액션 채널은 빼고 원작자 채널 영상만 고릅니다. 한국어 해설 목소리로 소개하고, 결정적 순간은 원본 소리로 보여 줍니다.</small> : <small>한 사람 화제면 예능·인터뷰·무대를 이야기 순서로 섞고, '관객 난입 레전드'처럼 주제를 넣으면 TOP 모음으로 만듭니다.</small>}</label>
      <label className="field"><span>메모 (선택)</span><textarea value={form.notes} onChange={set('notes')} placeholder={viral ? '예: 마지막 반응 장면 위주로, 제목은 공감형으로' : "예: 표정 위주로, 'GO HARD' 무대만, 제목은 반전형으로"} /></label>
      <label className="field"><span>원본 영상 주소 (선택, 3개까지)</span><textarea value={form.links} onChange={set('links')} placeholder={viral ? 'https://youtu.be/...  비워 두면 원작자 채널에서 찾습니다' : 'https://youtu.be/...  비워 두면 인증(공식) 채널에서 찾습니다'} /><small>남의 영상을 쓰므로 저작권 신고를 받을 수 있습니다. 공식 채널 영상을 짧게, 출처를 붙여 씁니다.</small></label>
      <LengthPick kind={kind} value={length} onChange={setLength} />
      <label className="row" style={{ marginBottom: 6 }}><input type="checkbox" checked={form.mute} onChange={set('mute')} /><span>원본 소리 끄기 <span className="muted">— 음악은 업로드할 때 유튜브에서 고릅니다(저작권 신고가 줄어듭니다)</span></span></label>
      <div className="row" style={{ marginTop: 14 }}><Action primary big run={submit}>만들기 시작</Action><span className="muted">{form.topic.trim() || form.links.trim() ? '원본 받기·AI 구간 고르기·렌더링까지 몇 분 걸립니다.' : '빈 칸이면 조회수 순으로 요즘 뜨는 새 영상을 찾아 만듭니다(한 번 쓴 영상은 다시 안 씀).'}</span></div>
    </section>
  );
}

// 만든 숏폼 목록(모든 탭 공통): 편 목록 → 자동 제작 → 보고 올리기. kind가 있으면 그 탭 것만
const plainTitle = (s) => (s.script ? uploadTitle(s.script) : '');
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch { throw new Error('복사하지 못했습니다. 글을 직접 선택해 복사해 주세요'); }
}
const jobKind = (j) => (j.type === 'clip' ? (j.input.kind === 'viral' ? 'viral' : 'celeb') : j.type === 'reel' ? (j.input.kind === 'ssul' ? 'ssul' : 'topic') : j.type === 'shorts' ? 'material' : j.type === 'character' ? 'character' : null);
function ShortBoard({ startJob, jobs, kind }) {
  const [shortList, load] = useApiData('/api/shorts');
  const [filter, setFilter] = useSticky('shorts-board-filter', 'todo');
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(false);
  const [ytUrl, setYtUrl] = useState('');
  const doneCount = jobs.filter((j) => ['clip', 'reel', 'shorts', 'render', 'character'].includes(j.type) && j.status !== 'running').length;
  useEffect(() => { load(); }, [load, doneCount]);
  const making = jobs.filter((j) => j.status === 'running' && jobKind(j) && (!kind || jobKind(j) === kind));
  const all = (shortList || []).filter((s) => s.script && (!kind || kindOf(s.script) === kind));
  const list = filter === 'todo' ? all.filter((s) => !s.script.uploaded) : all;
  const cur = list.find((s) => s.dir === open) || list[0];
  useEffect(() => { setYtUrl(cur?.script?.uploaded?.url || ''); }, [cur?.dir, cur?.script?.uploaded?.url]);
  const saveUploaded = async (uploaded) => { await post('/api/shorts/uploaded', { dir: cur.dir, uploaded, url: ytUrl.trim() }); await load(); };
  const sc = cur?.script;
  const uploadText = sc ? `${(sc.description || '').trim()}\n\n${hashtagsOf(sc).join(' ')}`.trim() : '';
  const fileUrl = (api, s) => `/api/shorts/${api}?dir=${encodeURIComponent(s.dir)}&v=${encodeURIComponent(s.video)}`;
  return (
    <section className="panel clip-board" data-tour="shorts-list">
      <div className="clip-list">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <b>만든 숏폼</b>
          <div className="segment" role="group" aria-label="보기">
            {[['todo', '올릴 차례'], ['all', '전체']].map(([id, name]) => <button key={id} type="button" className={filter === id ? 'on' : ''} onClick={() => setFilter(id)}>{name}</button>)}
          </div>
        </div>
        {making.map((j) => <div key={j.id} className="clip-item"><div className="clip-thumb" /><div><div className="title-cell">{j.input.topic || '숏폼'}</div><span className="status running">만드는 중</span></div></div>)}
        {list.map((s) => (
          <button key={s.dir} type="button" className={`clip-item${cur?.dir === s.dir ? ' on' : ''}`} onClick={() => setOpen(s.dir)}>
            {s.video ? <video className="clip-thumb" src={`${fileUrl('video', s)}#t=0.5`} preload="metadata" muted aria-hidden="true" /> : <div className="clip-thumb" />}
            <div><div className="title-cell">{plainTitle(s) || s.name}</div><div className="sub">{s.name}</div>
              {s.script.uploaded ? <span className="status done"><Emoji name="check" size={16} />올림</span> : s.video ? <span className="clip-todo">올릴 차례</span> : <span className="muted">영상 없음</span>}</div>
          </button>
        ))}
        {!making.length && !list.length && <Empty title={filter === 'todo' ? '올릴 차례인 편이 없습니다' : '아직 만든 편이 없습니다'}>숏폼 → 만들기에서 시작해 보세요.</Empty>}
      </div>
      {cur && <div className="clip-detail">
        <h2 className="panel-title" style={{ marginBottom: 4 }}>{plainTitle(cur) || cur.name}</h2>
        <div className="sub" style={{ marginBottom: 10 }}>{cur.name}</div>
        <div className="steps"><span className="done">1. 주제 고르기 끝</span><span className={cur.video ? 'done' : ''}>2. 자동 제작{cur.video ? ' 끝' : ''}</span><span className={sc.uploaded ? 'done' : 'now'}>3. 보고 올리기{sc.uploaded ? ' 끝' : ''}</span></div>
        <div className="split">
          {cur.video ? <video key={cur.video} className="preview" controls src={fileUrl('video', cur)} /> : <div className="note">영상이 아직 없습니다.</div>}
          <div>
            <div className="note" style={{ marginBottom: 12 }}>완성본을 보고 이상 없으면 유튜브·인스타에 올리고, 주소를 넣어 [올렸어요]를 누르세요. 자막·장면을 고치려면 [대본 고치기].</div>
            <div className="row" style={{ marginBottom: 12 }}>
              <input value={ytUrl} onChange={(e) => setYtUrl(e.target.value)} placeholder="유튜브 주소(선택)" style={{ flex: '1 1 200px' }} aria-label="올린 유튜브 주소" />
              {sc.uploaded ? <Action run={() => saveUploaded(false)}>올리기 취소</Action> : <Action primary run={() => saveUploaded(true)}>올렸어요</Action>}
            </div>
            <div className="field"><span>제목·설명</span>
              <div className="note" style={{ whiteSpace: 'pre-wrap' }}>{`제목: ${plainTitle(cur)}\n\n${uploadText}${sc.sound ? `\n\n[추천 사운드] ${sc.sound}` : ''}`}</div>
            </div>
            <div className="row" style={{ marginBottom: 12 }}>
              <Action run={() => copyText(plainTitle(cur))}>제목 복사</Action>
              <Action run={() => copyText(uploadText)}>설명 복사</Action>
              <Action run={async () => setEditing(true)}>대본 고치기</Action>
              <Action run={() => openFolder(cur.dir)}>폴더</Action>
            </div>
            {cur.video && sc.layout === 'clip' && <div className="field"><span>점검 그림 (1초 간격)</span><img className="clip-check" src={fileUrl('check', cur)} alt="완성본 1초 간격 장면 모음" /></div>}
          </div>
        </div>
      </div>}
      {editing && cur && <ShortDialog key={cur.dir} short={cur} onClose={() => setEditing(false)} startJob={startJob} />}
    </section>
  );
}

// 숏폼 → 만들기: 종류 탭(① 연예인 핫 ② 웃긴 영상 ③ 주제·컨셉 ④ 내 사진·자료 ⑤ 캐릭터). 설계: docs/숏폼-통합-설계.md
// 만든 편은 '만든 영상' 화면에서 본다. 여기엔 그 종류에서 지금 만드는 것만 짧게
const HUB_TABS = [...AI_GROUPS.claude.kinds, ...AI_GROUPS.gpt.kinds].map((id) => [id, SHORT_KINDS[id]]);
// 맨 위 AI 고르기(2026-11-22): Claude = 원본 영상 편집(①②), ChatGPT = 대본·그림 생성(썰·주제·내 자료·캐릭터). 고른 쪽 탭만 보인다
function AiToggle({ value, onChange }) {
  return (
    <div className="ai-toggle" role="radiogroup" aria-label="AI 고르기">
      {Object.entries(AI_GROUPS).map(([id, g]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? 'on' : ''} onClick={() => onChange(id)}>
          <b>{g.name}</b><span>{g.desc}</span>
        </button>
      ))}
    </div>
  );
}
function ShortsHub({ config, reload, startJob, jobs, initialTab, go }) {
  const [ai, setAi] = useSticky('shorts-ai', initialTab ? aiOfKind(initialTab) : 'claude');
  const [tabs, setTabs] = useSticky('shorts-tab-by-ai', { claude: 'celeb', gpt: 'ssul' });
  useEffect(() => { if (initialTab) { setAi(aiOfKind(initialTab)); setTabs((t) => ({ ...t, [aiOfKind(initialTab)]: initialTab })); } }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps
  const kinds = AI_GROUPS[ai]?.kinds || AI_GROUPS.claude.kinds;
  const tab = kinds.includes(tabs[ai]) ? tabs[ai] : kinds[0];
  const setTab = (id) => setTabs((t) => ({ ...t, [ai]: id }));
  return (
    <>
      <style>{fontFaces}</style>
      <Head title="숏폼 만들기" desc="유튜브 쇼츠·인스타 릴스용 세로 영상(1080×1920)을 만듭니다. 올리기는 직접 합니다" />
      <AiToggle value={ai} onChange={setAi} />
      <div className="segment shorts-tabs" role="tablist" aria-label="숏폼 종류" style={{ marginBottom: 16 }}>
        {kinds.map((id, i) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{`${'①②③④⑤'[i]} ${SHORT_KINDS[id].name}`}</button>)}
      </div>
      {tab === 'celeb' && <ClipForm startJob={startJob} kind="celeb" />}
      {tab === 'viral' && <ClipForm startJob={startJob} kind="viral" />}
      {tab === 'ssul' && config && <SsulForm config={config} reload={reload} startJob={startJob} />}
      {tab === 'topic' && config && <Reel config={config} reload={reload} startJob={startJob} />}
      {tab === 'material' && config && <Shorts config={config} reload={reload} startJob={startJob} />}
      {tab === 'character' && <Character jobs={jobs} startJob={startJob} go={go} embedded />}
      <MakingNow jobs={jobs} kind={tab} go={go} />
    </>
  );
}

// 만들기 화면 아래: 이 종류에서 지금 만드는 것 + '만든 영상'으로 가는 길
function MakingNow({ jobs, kind, go }) {
  const making = jobs.filter((j) => j.status === 'running' && jobKind(j) === kind);
  return (
    <section className="panel making-now">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>{making.length ? <><b>만드는 중 {making.length}편</b> <span className="muted">· {making.map((j) => j.input.topic || '숏폼').join(', ')}</span></> : <span className="muted">다 만들면 '만든 영상'에서 보고 제목·설명을 복사해 올리면 됩니다.</span>}</div>
        <button className="btn" onClick={() => go('shortlist')}>만든 영상 보기</button>
      </div>
    </section>
  );
}

// 숏폼 → 만든 영상: 모든 종류의 편 목록 → 보고 올리기
function ShortList({ startJob, jobs }) {
  const [kind, setKind] = useSticky('shortlist-kind', '');
  return (
    <>
      <style>{fontFaces}</style>
      <Head title="만든 영상" desc="만든 숏폼을 보고, 제목·설명을 복사해 직접 올린 뒤 [올렸어요]를 누르세요" />
      <div className="segment shorts-tabs" role="tablist" aria-label="종류" style={{ marginBottom: 16 }}>
        {[['', { name: '전체' }], ...HUB_TABS, ['long', { name: '롱폼' }]].map(([id, k]) => <button key={id || 'all'} type="button" role="tab" aria-selected={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>{k.name}</button>)}
      </div>
      {kind === 'long' ? <LongBoard /> : <ShortBoard startJob={startJob} jobs={jobs} kind={kind || null} />}
    </>
  );
}


const VOICES = [['ko-KR-SunHiNeural', '선희 · 여'], ['ko-KR-InJoonNeural', '인준 · 남'], ['ko-KR-HyunsuMultilingualNeural', '현수 · 남']];
// 글꼴 미리보기: 영상과 같은 제목 스타일(title-styles.mjs의 색·외곽선·띠·빛)
const fontFaces = Object.keys(TITLE_FONTS).map((id) => `@font-face{font-family:"pv-${id}";src:url("/api/font?name=${id}")}`).join('');
// 클립형(①②) 위 검은 띠 미리보기
function ClipBandSample({ style, font }) {
  const box = (bg) => (bg ? { background: bg, padding: '1px 8px 3px', borderRadius: 4 } : {});
  const em = { fontStyle: 'normal', color: style.em };
  if (style.layout === 'slim') {
    const name = style.emMode === 'pill' ? { color: style.emc, background: style.embg, borderRadius: 999, padding: '0 7px 2px' } : { color: style.emc };
    return (
      <div className="fontsample clipband" style={{ fontFamily: `"pv-${font}"`, background: style.bg, borderBottom: '3px solid transparent', borderImage: `${style.line} 1`, gap: 2 }}>
        <div style={{ font: '10px sans-serif', color: style.crc }}>● 출처 채널</div>
        <div style={{ color: style.tc }}>이 얼굴로 별명이</div>
        <div style={{ color: style.tc }}>왕발가락인 <em style={{ fontStyle: 'normal', ...name }}>{style.emMode === 'star' ? '✦' : ''}리브</em>..</div>
      </div>
    );
  }
  if (style.layout === 'sticker') return (
    <div className="fontsample clipband" style={{ fontFamily: `"pv-${font}"`, background: style.bg, gap: 8 }}>
      <div style={{ color: style.t1, fontSize: 15, fontFamily: 'inherit' }}>드럼 배틀 끝난 줄 알았는데</div>
      <div><span style={{ color: style.t2, background: style.t2Box, padding: '1px 10px 3px', display: 'inline-block', transform: 'rotate(-2.5deg)', boxShadow: `4px 4px 0 ${style.shadow}` }}>밴드 난입함</span></div>
    </div>
  );
  return (
    <div className="fontsample clipband" style={{ fontFamily: `"pv-${font}"` }}>
      <div><span style={{ color: style.t1, ...box(style.t1Box) }}>내향인이라면</span></div>
      <div><span style={{ color: style.t2, ...box(style.t2Box) }}>피하고 싶은 <em style={em}>상황</em></span></div>
    </div>
  );
}
// 탭마다 글꼴 + 색 스타일 고르기. value = { font, clipStyle } (①②) 또는 { font, titleStyle } (③④)
function LookPick({ kind, value, onChange }) {
  const clip = kind === 'celeb' || kind === 'viral';
  const set = (patch) => onChange({ ...value, ...patch });
  // 글꼴·색 카드가 스무 장 가까이라 평소엔 접어 두고, 고른 것만 한 줄로 보여 준다
  const styleName = clip ? CLIP_STYLES[value.clipStyle]?.name : value.titleStyle === 'auto' ? '자동' : TITLE_STYLES[value.titleStyle]?.name;
  return (
    <details className="voice look" data-tour="shorts-fonts">
      <summary>꾸미기 <span className="muted">· 글꼴 {TITLE_FONTS[value.font]?.name || '기본'} · 제목 색 {styleName || '기본'}</span></summary>
      <div className="field" style={{ marginTop: 12 }}><span>글꼴</span>
        <div className="fontcards" role="radiogroup" aria-label="글꼴">
          {Object.entries(TITLE_FONTS).map(([id, f]) => (
            <button key={id} type="button" role="radio" aria-checked={value.font === id} className={`fontcard${value.font === id ? ' on' : ''}`} onClick={() => set({ font: id })}>
              <div className="fontsample" style={{ fontFamily: `"pv-${id}"` }}><div>강릉 커피축제</div><div className="y">이번 주말</div></div>
              <div className="fontname"><b>{f.name}</b> <span className="muted">{f.desc}</span></div>
            </button>
          ))}
        </div>
      </div>
      <div className="field"><span>제목 색</span>
        <div className="fontcards" role="radiogroup" aria-label="제목 색">
          {clip ? Object.entries(CLIP_STYLES).map(([id, st]) => (
            <button key={id} type="button" role="radio" aria-checked={value.clipStyle === id} className={`fontcard${value.clipStyle === id ? ' on' : ''}`} onClick={() => set({ clipStyle: id })}>
              <ClipBandSample style={st} font={value.font} />
              <div className="fontname"><b>{st.name}</b> <span className="muted">{st.desc}</span></div>
            </button>
          )) : <>
            <button type="button" role="radio" aria-checked={value.titleStyle === 'auto'} className={`fontcard${value.titleStyle === 'auto' ? ' on' : ''}`} onClick={() => set({ titleStyle: 'auto' })}>
              <div className="fontsample auto">자동</div>
              <div className="fontname"><b>자동</b> <span className="muted">내용·분위기에 맞게 AI가 고름</span></div>
            </button>
            {Object.entries(TITLE_STYLES).map(([id, st]) => (
              <button key={id} type="button" role="radio" aria-checked={value.titleStyle === id} className={`fontcard${value.titleStyle === id ? ' on' : ''}`} onClick={() => set({ titleStyle: id })}>
                <TitleSample style={{ ...st, font: value.font }} />
                <div className="fontname"><b>{st.name}</b> <span className="muted">{st.desc}</span></div>
              </button>
            ))}
          </>}
        </div>
      </div>
    </details>
  );
}
function TitleSample({ style }) {
  const line2 = { color: style.line2, WebkitTextStroke: `6px ${style.stroke}` };
  if (style.line2Box) Object.assign(line2, { display: 'inline-block', marginTop: 4, padding: '0 10px 3px', borderRadius: 8, background: style.line2Box, border: `3px solid ${style.stroke}`, WebkitTextStroke: 0 });
  if (style.glow) line2.textShadow = `0 0 8px ${style.glow}, 0 0 18px ${style.glow}`;
  return (
    <div className="fontsample" style={{ fontFamily: `"pv-${style.font}"` }}>
      <div style={{ color: style.line1, WebkitTextStroke: `6px ${style.stroke}` }}>강릉 커피축제</div>
      <div><span style={line2}>이번 주말</span></div>
    </div>
  );
}

function VoiceSettings({ config, reload }) {
  const [tts, setTts] = useState(config.tts || {});
  const [saved, setSaved] = useState('');
  const set = (key, value) => { setSaved(''); setTts((t) => ({ ...t, [key]: value })); };
  const provider = tts.provider || 'edge';
  const save = async () => { await post('/api/config', { tts }); setSaved('저장했습니다'); reload(); };
  return (
    <details className="voice" data-tour="shorts-voice">
      <summary>목소리 설정 <span className="muted">· {provider === 'edge' ? `Edge ${(VOICES.find(([id]) => id === tts.voice) || VOICES[0])[1]}` : provider === 'elevenlabs' ? 'ElevenLabs' : 'Google Cloud'}</span></summary>
      <div className="field" style={{ marginTop: 12 }}><span>음성 서비스</span>
        <div className="segment" role="group" aria-label="음성 서비스">
          {[['edge', 'Edge · 무료'], ['elevenlabs', 'ElevenLabs · 감정 표현'], ['google', 'Google Cloud']].map(([id, name]) => (
            <button key={id} type="button" className={provider === id ? 'on' : ''} onClick={() => set('provider', id)}>{name}</button>
          ))}
        </div>
      </div>
      {provider === 'edge' && (
        <>
          <div className="grid2">
            <label className="field"><span>목소리</span><select value={tts.voice || VOICES[0][0]} onChange={(e) => set('voice', e.target.value)}>{VOICES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
            <label className="field"><span>기본 속도</span><input value={tts.rate || '+10%'} onChange={(e) => set('rate', e.target.value)} /><small>예: +10%, -5%</small></label>
          </div>
          <p className="note">키 없이 무료. 따로 조절하지 않아도 됩니다 — AI가 대본을 쓸 때 문장마다 감정(보통·강조·화남·속삭임·신남)을 정하고, 렌더링할 때 그 감정에 맞춰 높낮이·속도·음량·음색과 화면 움직임(줌·흔들기·이모지)을 자동으로 붙여 흉내 냅니다. 대본 고치기에서 문장의 tone을 바꿀 수도 있습니다.</p>
        </>
      )}
      {provider === 'elevenlabs' && (
        <>
          <div className="grid2">
            <label className="field"><span>API 키</span><input type="password" value={tts.elevenApiKey || ''} onChange={(e) => set('elevenApiKey', e.target.value)} /></label>
            <label className="field"><span>목소리 ID</span><input value={tts.elevenVoiceId || 'pNInz6obpgDQGcFmaJgB'} onChange={(e) => set('elevenVoiceId', e.target.value)} /><small>기본값은 Adam</small></label>
          </div>
          <p className="note">eleven_v3 모델이 감정(속삭임·외침·화남)을 진짜로 연기합니다. 무료 요금제는 월 1만 크레딧이고 상업적 이용이 안 되며 출처 표기가 필요합니다.</p>
        </>
      )}
      {provider === 'google' && (
        <div className="grid2">
          <label className="field"><span>API 키</span><input type="password" value={tts.googleApiKey || ''} onChange={(e) => set('googleApiKey', e.target.value)} /></label>
          <label className="field"><span>목소리</span><input value={tts.googleVoice || 'ko-KR-Neural2-A'} onChange={(e) => set('googleVoice', e.target.value)} /></label>
        </div>
      )}
      <div className="row" style={{ marginTop: 12 }}><Action run={save}>목소리 저장</Action>{saved && <span className="status done"><Emoji name="check" size={18} />{saved}</span>}</div>
    </details>
  );
}

function ShortDialog({ short, onClose, startJob }) {
  const ref = useRef(null);
  const [text, setText] = useState(JSON.stringify(short.script || { title: [], scenes: [] }, null, 2));
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const rerender = async () => {
    let script;
    try { script = JSON.parse(text); } catch { throw new Error('대본 JSON 형식이 올바르지 않습니다. 쉼표·따옴표를 확인하세요.'); }
    await post('/api/shorts/script', { dir: short.dir, script });
    ref.current?.close();
    await startJob({ type: 'render', dir: short.dir });
  };
  return (
    <dialog className="modal" ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <div className="modal-body">
      <div className="modal-head">
        <div><b>{(short.script?.title || []).join(' ').replace(/\*/g, '') || short.name}</b><div className="sub">{short.name}</div></div>
        <div className="row" style={{ gap: 8 }}>
          <Action run={() => openFolder(short.dir)}>폴더</Action>
          <button className="btn" onClick={() => ref.current.close()} aria-label="닫기">닫기</button>
        </div>
      </div>
      <div className="split">
        {short.video ? (
          <video className="preview" controls autoPlay src={`/api/shorts/video?dir=${encodeURIComponent(short.dir)}&v=${encodeURIComponent(short.video)}`} />
        ) : <div className="note">영상이 아직 없습니다. 대본을 확인하고 렌더링하세요.</div>}
        <div>
          <label className="field"><span>대본 고치기</span>
            <textarea className="code" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
            <small>문장을 고치고 다시 렌더링하면, 바뀐 문장만 음성을 새로 만듭니다.</small>
          </label>
          <div className="row"><Action primary run={rerender}>저장하고 다시 렌더링</Action></div>
          {short.script?.description && <div className="note" style={{ marginTop: 14 }}>{short.script.description}<br />{(short.script.hashtags || []).join(' ')}</div>}
        </div>
      </div>
      </div>
    </dialog>
  );
}

function Shorts({ config, reload, startJob }) {
  const [length, setLength] = useSticky('shorts-length-material', 'normal');
  const [form, setForm] = useState({ topic: '', notes: '' });
  const [engine, setEngine] = useState(config.engine || 'codex');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState([]);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async () => {
    if (!form.topic.trim() && !files.length) throw new Error('주제나 자료 중 하나는 있어야 합니다');
    const paths = await uploadAll(files, setNote);
    await startJob({ type: 'shorts', ...form, topic: form.topic.trim(), engine, length, files: paths }, { stay: true });
    setForm((f) => ({ ...f, topic: '', notes: '' })); setFiles([]);
  };

  return (
    <>
      <section className="panel">
        <div data-tour="shorts-topic">
        <label className="field"><span>무엇에 대한 영상인가요?</span>
          <input className="topic" value={form.topic} onChange={set('topic')} placeholder="비워 두면 자료를 보고 정합니다" />
        </label>
        <label className="field"><span>메모</span>
          <textarea value={form.notes} onChange={set('notes')} placeholder="꼭 넣을 숫자, 말투(예: 친구한테 말하듯) 등" />
        </label>
        <div className="field"><span>자료</span><FilePick files={files} setFiles={setFiles} accept="image/*,video/*,.pdf" hint="사진·영상·PDF — 장면 배경과 내용으로 씁니다" /></div>
        </div>
        <LengthPick kind="material" value={length} onChange={setLength} />
        <div className="field"><span>AI 엔진</span><Engine value={engine} onChange={setEngine} /></div>
        <VoiceSettings config={config} reload={reload} />
        <div className="row" style={{ marginTop: 18 }}><Action primary big run={submit}>숏폼 만들기 시작</Action><span className="muted">{note}</span></div>
      </section>

    </>
  );
}

// ---- 계정 관리: 네이버(여러 개) · 인스타그램 · 스레드. 비밀번호는 받지 않는다 ----
const SERVICE_INFO = {
  naver: { title: '네이버 블로그', idLabel: '블로그 아이디', idKey: 'blogId', idHint: '비워 두면 로그인한 뒤 세션 확인 때 채워집니다', namePh: '예: 오덕이, 준기자' },
  instagram: { title: '인스타그램', idLabel: '인스타 아이디', idKey: 'handle', idHint: '@ 없이 적어도 됩니다', namePh: '예: 오덕이 인스타' },
  threads: { title: '스레드', idLabel: '스레드 아이디', idKey: 'handle', idHint: '보통 인스타 아이디와 같습니다', namePh: '예: 오덕이 스레드' }
};

function AccountForm({ edit, setEdit, save }) {
  const info = SERVICE_INFO[edit.service];
  const set = (key) => (e) => setEdit((x) => ({ ...x, [key]: e.target.value }));
  return (
    <div className="acct-form">
      <div className="grid2">
        <label className="field"><span>이름</span><input autoFocus value={edit.name} onChange={set('name')} placeholder={info.namePh} /><small>화면에서 계정을 구분하는 이름</small></label>
        <label className="field"><span>{info.idLabel}</span><input value={edit.value} onChange={set('value')} /><small>{info.idHint}</small></label>
      </div>
      {edit.service === 'naver' && (
        <label className="field"><span>작업 폴더 (선택)</span><input value={edit.folder || ''} onChange={set('folder')} placeholder="예: D:\BLOG\JunmoSSI" />
          <small>이 계정의 글을 쓰고 모아 둘 폴더(AGENTS.md가 있는 곳). 비워 두면 아래 '기본 작업 폴더'를 씁니다</small>
        </label>
      )}
      <div className="row">
        <Action primary run={save}>{edit.id ? '수정 저장' : '추가'}</Action>
        <button className="btn" onClick={() => setEdit(null)}>취소</button>
        {edit.service === 'naver' && !edit.id && <span className="muted">추가한 뒤 '로그인 창 열기'로 이 계정에 로그인하세요</span>}
      </div>
    </div>
  );
}

function Accounts({ config, sessions, loggingIn, reload }) {
  const dialog = useDialog();
  const [edit, setEdit] = useState(null); // { id?, service, name, value }
  useSyncExternalStore(subscribePending, () => pending.size, () => 0); // 로그인 진행 중 문구를 바로 바꾸려고
  const accounts = config.accounts || [];
  const def = naverOf(config).def;
  const save = async () => {
    await post('/api/accounts', { id: edit.id, service: edit.service, name: edit.name, [SERVICE_INFO[edit.service].idKey]: edit.value, folder: edit.folder || '' });
    setEdit(null); await reload();
  };
  const remove = async (a) => {
    const ok = await dialog.confirm({
      title: '계정을 지울까요?',
      message: a.service === 'naver'
        ? `「${a.name}」 계정과 이 PC에 남은 로그인 기록(크롬 프로필 폴더)을 휴지통으로 옮깁니다. 다시 쓰려면 새로 추가하고 로그인해야 합니다.`
        : `「${a.name}」 계정을 목록에서 지웁니다.`,
      ok: '삭제', danger: true
    });
    if (!ok) return;
    await post('/api/accounts/delete', { id: a.id }); await reload();
  };
  const editOf = (a) => setEdit({ id: a.id, service: a.service, name: a.name, value: a[SERVICE_INFO[a.service].idKey] || '', folder: a.folder || '' });

  return (
    <section className="panel" data-tour="settings-accounts">
      <h2 className="panel-title">계정 관리</h2>
      <p className="muted" style={{ marginTop: -6 }}>비밀번호는 받지 않습니다. 네이버는 계정마다 '로그인 창 열기'로 뜬 크롬에서 직접 로그인하고, 로그인 기록은 계정마다 따로 남습니다. 바로 저장되며 아래 '설정 저장'은 누르지 않아도 됩니다.</p>
      {Object.entries(SERVICE_INFO).map(([service, info]) => {
        const list = accounts.filter((a) => a.service === service);
        return (
          <div key={service} className="acct-group">
            <div className="acct-head">
              <b>{info.title}</b>
              {service !== 'naver' && <span className="pill soon">자동화 준비 중</span>}
              <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => setEdit({ service, name: '', value: '' })}>계정 추가</button>
            </div>
            {list.length ? (
              <table className="posts">
                <tbody>{list.map((a) => {
                  if (edit?.id === a.id) return <tr key={a.id}><td colSpan={3}><AccountForm edit={edit} setEdit={setEdit} save={save} /></td></tr>;
                  const s = sessions[a.id];
                  return (
                    <tr key={a.id}>
                      <td>
                        <div className="title-cell">{a.name}{service === 'naver' && def?.id === a.id && <span className="pill">기본</span>}</div>
                        <div className="sub">{(service === 'naver' ? a.blogId : a.handle && `@${a.handle}`) || `${info.idLabel} 없음`}</div>
                        {service === 'naver' && <div className="sub">작업 폴더: {a.folder || `기본 작업 폴더${config.blogRoot ? ` (${config.blogRoot})` : ' (지정 안 됨)'}`}</div>}
                      </td>
                      <td style={{ width: 230 }}>
                        {service === 'naver' ? (
                          <>
                            {!s ? <span className="muted">확인 전</span> : <span className={`status ${s.loggedIn ? 'done' : 'failed'}`}><Emoji name={s.loggedIn ? 'check' : 'cross'} size={18} />{s.loggedIn ? '로그인됨' : '로그인 필요'}</span>}
                            <div className="sub">{pending.has(`login-${a.id}`) || loggingIn === a.id ? LOGIN_NOTE : (s?.checkedAt ? `${when(s.checkedAt)} 확인` : '')}</div>
                            {s?.blogId && a.blogId && s.blogId !== a.blogId && <div className="sub">로그인한 블로그 주소: {s.blogId} (네이버 아이디와 블로그 주소가 달라도 같은 블로그일 수 있습니다)</div>}
                          </>
                        ) : <span className="muted">연결 방식은 자동화를 만들 때 정합니다</span>}
                      </td>
                      <td style={{ width: 420 }}>
                        <div className="actions">
                          {service === 'naver' && def?.id !== a.id && <Action run={async () => { await post('/api/accounts/default', { id: a.id }); await reload(); }}>기본으로</Action>}
                          {service === 'naver' && <Action loading track={`session-${a.id}`} run={() => checkSession(a.id, reload)}>세션 확인</Action>}
                          {service === 'naver' && <Action loading primary={!s?.loggedIn} track={`login-${a.id}`} busy={loggingIn === a.id} run={() => openLogin(a.id, reload)}>로그인 창 열기</Action>}
                          <button className="btn" onClick={() => editOf(a)}>수정</button>
                          <Action danger run={() => remove(a)}>삭제</Action>
                        </div>
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            ) : <p className="muted acct-empty">아직 없습니다.</p>}
            {edit && edit.service === service && !edit.id && <AccountForm edit={edit} setEdit={setEdit} save={save} />}
          </div>
        );
      })}
    </section>
  );
}

function Settings({ config, sessions, loggingIn, reload }) {
  const [form, setForm] = useState(config);
  const [saved, setSaved] = useState('');
  const set = (key) => (e) => { setSaved(''); setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })); };
  const save = async () => {
    const { blogRoot, engine, headless } = form;
    await post('/api/config', { blogRoot, engine, clipEngine: form.clipEngine || 'claude', headless, codexEffort: form.codexEffort || '', videoCapture: Boolean(form.videoCapture), notify: form.notify !== false, shortentsIntervalMin: Number(form.shortentsIntervalMin ?? 30) || 0 });
    setSaved('저장했습니다'); reload();
  };
  return (
    <>
      <Head title="설정" desc="이 PC에만 저장됩니다 (config.json). 숏폼 목소리는 숏폼 만들기에서 정합니다" />
      <Accounts config={config} sessions={sessions} loggingIn={loggingIn} reload={reload} />
      <section className="panel" data-tour="settings-blog">
        <h2 className="panel-title">블로그</h2>
        <label className="field"><span>기본 작업 폴더</span><input value={form.blogRoot || ''} onChange={set('blogRoot')} /><small>AGENTS.md가 있는 폴더. 글은 이 폴더 규칙대로 씁니다. 계정 관리에서 네이버 계정마다 다른 폴더를 줄 수 있고, 안 주면 이 폴더를 씁니다</small></label>
        <label className="check"><input type="checkbox" checked={form.headless !== false} onChange={set('headless')} />브라우저 창을 띄우지 않고 실행</label>
      </section>
      <section className="panel" data-tour="settings-collect">
        <h2 className="panel-title">수집할 화면</h2>
        <label className="field"><span>숏텐츠 자동 조회 간격 (분)</span><input type="number" min="0" step="5" value={form.shortentsIntervalMin ?? 30} onChange={set('shortentsIntervalMin')} /><small>서버가 켜져 있는 동안 이 간격으로 숏텐츠를 새로 받습니다. 0이면 자동 조회를 끕니다</small></label>
      </section>
      <section className="panel" data-tour="settings-ai">
        <h2 className="panel-title">AI</h2>
        <div className="field"><span>기본 엔진</span><Engine value={form.engine} onChange={(v) => { setSaved(''); setForm((f) => ({ ...f, engine: v })); }} /><small>글 생성·썰 숏폼·캐릭터 숏폼(그림 만들기는 codex만 됩니다)</small></div>
        <div className="field"><span>클립 숏폼 엔진</span><Engine value={form.clipEngine || 'claude'} onChange={(v) => { setSaved(''); setForm((f) => ({ ...f, clipEngine: v })); }} /><small>연예인 영상·웃긴 영상·쇼츠 자동화에서 구간과 자막을 고를 때</small></div>
        <label className="field"><span>codex 생각 깊이</span>
          <select value={form.codexEffort || ''} onChange={set('codexEffort')}>
            <option value="">codex 설정 그대로</option>
            <option value="xhigh">아주 깊게 — 가장 꼼꼼, 가장 느림</option>
            <option value="high">깊게</option>
            <option value="medium">보통 — 빠름</option>
            <option value="low">얕게 — 가장 빠름, 실수 늘 수 있음</option>
          </select>
          <small>얕을수록 글이 빨리 나오지만 규칙·검증을 덜 꼼꼼히 봅니다. 이미지 생성·검증 시간은 그대로라 줄어드는 폭에 한계가 있습니다</small>
        </label>
        <label className="check"><input type="checkbox" checked={form.notify !== false} onChange={set('notify')} />작업이 끝나면 Windows 알림 띄우기</label>
      </section>
      <section className="panel" data-tour="settings-images">
        <h2 className="panel-title">이미지</h2>
        <p className="muted" style={{ marginTop: -6 }}>글에 내 사진이 없으면 공식 사진·공식 화면을 먼저 찾아 쓰고, 없을 때만 생성합니다. 언론사 사진·개인 SNS 사진은 쓰지 않고, 사진 아래에 출처가 한 줄 붙습니다.</p>
        <label className="check"><input type="checkbox" checked={Boolean(form.videoCapture)} onChange={set('videoCapture')} />공식 유튜브 영상 장면 캡처 허용</label>
        <small className="muted" style={{ display: 'block', marginTop: 6 }}>AI가 공식 채널 영상의 필요한 장면을 골라 화면만 캡처합니다(영상 파일은 받지 않음). 자동으로 영상 페이지를 여는 방식이라 유튜브 약관상 애매한 부분이 있어 기본은 꺼 둡니다. 끄면 영상 썸네일만 씁니다.</small>
      </section>
      <div className="row" data-tour="settings-save"><Action primary big run={save}>설정 저장</Action>{saved && <span className="status done"><Emoji name="check" size={18} />{saved}</span>}</div>
    </>
  );
}

// ---- 숏텐츠: 검색창 숏텐츠(전체) + 분류별 숏텐츠를 자동으로 받아 두고, 골라서 바로 글을 쓴다 ----
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(m)) return '';
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}시간 전` : `${Math.round(h / 24)}일 전`;
};
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '');
const JOB_STATE = { running: '작성 중', done: '작성함', failed: '작성 실패' };

function Shortents({ startJob, pickTopic, engine, tabs }) {
  const dialog = useDialog();
  const [data, load] = useApiData('/api/shortents');
  const [cat, setCat] = useSticky('shortents-cat', 'all');
  const [scope, setScope] = useSticky('shortents-scope', 'now');
  const [onlyNew, setOnlyNew] = useSticky('shortents-new', false);
  const [hideSimilar, setHideSimilar] = useSticky('shortents-similar', false);
  const refreshing = usePending('shortents-refresh') || Boolean(data?.busy);
  useEffect(() => { load(); const t = setInterval(load, refreshing ? 3000 : 60_000); return () => clearInterval(t); }, [load, refreshing]);

  const all = (data?.items || []).filter((x) => scope === 'all' || x.isCurrent);
  const cats = Object.entries(all.reduce((m, x) => ({ ...m, [x.category]: (m[x.category] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  const shown = all
    .filter((x) => cat === 'all' || x.category === cat)
    .filter((x) => !onlyNew || x.isNew)
    .filter((x) => !hideSimilar || !x.similar);

  const write = async (x) => {
    const ok = await dialog.confirm({
      title: '이 숏텐츠로 글을 쓸까요?',
      message: `「${x.title}」\n숏텐츠 요약 화면을 참고 자료로 넘겨 백그라운드에서 씁니다. 이 화면에 그대로 있으면서 줄마다 진행 상태가 보이고, 다 쓰면 기본 네이버 계정에 임시저장까지 합니다(발행은 하지 않음).`,
      ok: '글쓰기 시작'
    });
    if (!ok) return;
    await startJob({ type: 'write', topic: x.title, category: '', notes: `네이버 숏텐츠 [${x.category}] 주제`, engine, files: [], draft: true, sourceUrl: x.linkUrl, shortentsId: x.gdid }, { stay: true });
    setTimeout(load, 800); // 작업이 이 숏텐츠에 연결되면 줄에 '작성 중'이 뜬다
  };

  return (
    <>
      <Head title="주제 찾기" desc={data?.lastFetch
        ? `${clock(data.lastFetch)}에 받음${data.intervalMin ? ` · ${data.intervalMin}분마다 자동 · 다음 ${clock(data.nextFetch)}` : ' · 자동 조회 꺼짐'}`
        : '네이버 검색창 숏텐츠와 분류별 숏텐츠를 모아 둡니다'}>
        <Action loading track="shortents-refresh" busy={refreshing} run={() => post('/api/shortents/refresh')}>지금 새로고침</Action>
      </Head>
      {tabs}
      {data?.lastError && <p className="note" style={{ marginBottom: 14 }}>{data.lastError}</p>}
      <section className="panel" data-tour="shortents-list">
        <div className="toolbar" data-tour="shortents-filter">
          <div className="segment" role="group" aria-label="범위">
            {[['now', '지금 목록'], ['all', '최근 이틀']].map(([id, name]) => <button key={id} type="button" className={scope === id ? 'on' : ''} onClick={() => setScope(id)}>{name}</button>)}
          </div>
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="분류">
            <option value="all">전체 분류 ({all.length})</option>
            {cats.map(([name, n]) => <option key={name} value={name}>{name} ({n})</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />새로 뜬 것만</label>
          <label className="check"><input type="checkbox" checked={hideSimilar} onChange={(e) => setHideSimilar(e.target.checked)} />비슷한 글 있는 건 숨기기</label>
        </div>
        {shown.length ? (
          <table className="posts">
            <tbody>{shown.map((x) => (
              <tr key={x.gdid}>
                <td style={{ width: 76 }}>{x.imageUrl ? <img className="thumb" src={x.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="thumb" />}</td>
                <td>
                  <div className="title-cell">
                    <span className="cat">{x.category}</span><a className="plain-link" href={x.linkUrl} target="_blank" rel="noreferrer" title="네이버에서 보기">{x.title}</a>
                    {x.isNew && <span className="pill new">NEW</span>}
                  </div>
                  {x.desc && <div className="sub clamp">{x.desc}</div>}
                  <div className="sub">{ago(x.firstSeen)}부터 보임{!x.isCurrent && ` · 지금 목록엔 없음(${ago(x.lastSeen)}까지)`}</div>
                  {x.similar && <div className="warn-line">비슷한 글이 있어요: {x.similar.title}</div>}
                </td>
                <td style={{ width: 120 }}>{x.job ? <Status status={x.job.status} /> : null}{x.job && <div className="sub">{JOB_STATE[x.job.status]}</div>}</td>
                <td style={{ width: 230 }}>
                  <div className="actions">
                    <button className="btn" onClick={() => pickTopic(x.title, '', x)}>더 넣고 쓰기</button>
                    <Action primary={!x.job} run={() => write(x)}>{x.job ? '다시 쓰기' : '바로 쓰기'}</Action>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        ) : <Empty title={data ? '조건에 맞는 숏텐츠가 없습니다' : '불러오는 중'}>{!data ? '' : !data.lastFetch ? '지금 새로고침을 눌러 처음 받아 오세요.' : '거르기 조건을 바꿔 보세요.'}</Empty>}
      </section>
    </>
  );
}

// ---- 블로그 → 주제 찾기: 핫 키워드 / 숏텐츠를 탭으로 ----
function Topics({ startJob, pickTopic, engine, go, initialTab }) {
  const [tab, setTab] = useSticky('topics-tab', initialTab || 'hot');
  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps
  const tabs = (
    <div className="segment shorts-tabs" role="tablist" aria-label="주제 출처" style={{ marginBottom: 16 }}>
      {[['hot', '핫 키워드'], ['shortents', '숏텐츠']].map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{name}</button>)}
    </div>
  );
  return tab === 'shortents'
    ? <Shortents startJob={startJob} pickTopic={pickTopic} engine={engine} tabs={tabs} />
    : <HotKeywords startJob={startJob} pickTopic={pickTopic} engine={engine} go={go} tabs={tabs} />;
}

// ---- 핫 키워드: 어드바이저 트렌드 > 주제별 인기유입검색어(어제 기준) ----
const Change = ({ value }) => (value == null ? <span className="pill new">NEW</span>
  : value > 0 ? <span className="chg up">▲{value}</span> : value < 0 ? <span className="chg down">▼{-value}</span> : <span className="chg">-</span>);
const searchUrl = (q) => `https://search.naver.com/search.naver?query=${encodeURIComponent(q)}`;

function HotKeywords({ startJob, pickTopic, engine, go, tabs }) {
  const dialog = useDialog();
  const [data, load] = useApiData('/api/hotkeywords');
  const [cat, setCat] = useSticky('hot-cat', 'all');
  const [rising, setRising] = useSticky('hot-rising', false);
  const [hideSimilar, setHideSimilar] = useSticky('hot-similar', false);
  const refreshing = usePending('hot-refresh') || Boolean(data?.busy);
  useEffect(() => { load(); const t = setInterval(load, refreshing ? 3000 : 60_000); return () => clearInterval(t); }, [load, refreshing]);

  const cats = data?.categories || [];
  const rows = cats.filter((c) => cat === 'all' || c.category === cat)
    .flatMap((c) => c.items.map((k) => ({ ...k, category: c.category })))
    .filter((k) => !rising || k.change == null || k.change > 0)
    .filter((k) => !hideSimilar || !k.similar);

  const write = async (k) => {
    const ok = await dialog.confirm({
      title: '이 검색어로 글을 쓸까요?',
      message: `「${k.query}」 (${k.category} ${k.rank}위)
검색어를 주제로 백그라운드에서 씁니다. 이 화면에 그대로 있으면서 줄마다 진행 상태가 보이고, 다 쓰면 기본 네이버 계정에 임시저장까지 합니다(발행은 하지 않음).`,
      ok: '글쓰기 시작'
    });
    if (!ok) return;
    await startJob({ type: 'write', topic: k.query, category: '', notes: `네이버 어드바이저 주제별 인기유입검색어 [${k.category}] ${k.rank}위 — 이 검색어로 들어오는 사람이 찾는 내용을 정확히 담아라`, engine, files: [], draft: true, hotKeyword: k.query }, { stay: true });
    setTimeout(load, 800);
  };

  return (
    <>
      <Head title="주제 찾기" desc={data?.date
        ? `${data.date} 하루 기준 · ${clock(data.fetchedAt)}에 받음 · 로그인돼 있으면 6시간마다 자동`
        : '크리에이터 어드바이저 주제별 인기유입검색어를 받아 둡니다'}>
        <Action loading track="hot-refresh" busy={refreshing} run={() => post('/api/hotkeywords/refresh')}>지금 새로고침</Action>
      </Head>
      {tabs}
      {data && !data.loggedIn && (
        <p className="note" style={{ marginBottom: 14 }}>기본 네이버 계정의 로그인이 필요합니다. <a href="#" onClick={(e) => { e.preventDefault(); go('settings'); }}>설정 → 계정 관리</a>에서 로그인한 뒤 새로고침하세요.</p>
      )}
      {data?.lastError && <p className="note" style={{ marginBottom: 14 }}>{data.lastError}</p>}
      <section className="panel" data-tour="hot-list">
        <div className="toolbar" data-tour="hot-filter">
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="주제">
            <option value="all">전체 주제 ({cats.length})</option>
            {cats.map((c) => <option key={c.category} value={c.category}>{c.category} ({c.items.length})</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={rising} onChange={(e) => setRising(e.target.checked)} />오르는 것만 (▲·NEW)</label>
          <label className="check"><input type="checkbox" checked={hideSimilar} onChange={(e) => setHideSimilar(e.target.checked)} />비슷한 글 있는 건 숨기기</label>
        </div>
        {rows.length ? (
          <table>
            <thead><tr><th style={{ width: 110 }}>주제</th><th style={{ width: 50 }}>순위</th><th>검색어</th><th style={{ width: 70 }}>변동</th><th style={{ width: 110 }} /><th style={{ width: 230 }} /></tr></thead>
            <tbody>{rows.map((k) => (
              <tr key={`${k.category}-${k.query}`}>
                <td><span className="cat">{k.category}</span></td>
                <td className="muted">{k.rank}</td>
                <td><div className="title-cell"><a className="plain-link" href={searchUrl(k.query)} target="_blank" rel="noreferrer" title="네이버에서 검색해 보기">{k.query}</a></div>{k.similar && <div className="warn-line">비슷한 글이 있어요: {k.similar.title}</div>}</td>
                <td><Change value={k.change} /></td>
                <td>{k.job && <><Status status={k.job.status} /><div className="sub">{JOB_STATE[k.job.status]}</div></>}</td>
                <td>
                  <div className="actions">
                    <button className="btn" onClick={() => pickTopic(k.query)}>더 넣고 쓰기</button>
                    <Action primary={!k.job} run={() => write(k)}>{k.job ? '다시 쓰기' : '바로 쓰기'}</Action>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        ) : <Empty title={data ? '보여 줄 검색어가 없습니다' : '불러오는 중'}>{!data ? '' : !data.fetchedAt ? '로그인한 뒤 지금 새로고침을 눌러 처음 받아 오세요.' : '거르기 조건을 바꿔 보세요.'}</Empty>}
      </section>
    </>
  );
}

// ---- 자동화 메뉴(준비 중): 글 자동화·인스타 자동화·스레드 자동화 자리만 잡아 둔다 ----
// 블록 5개가 하나씩 끼워지며 '이 기능이 돌아가면 이런 모습'을 보여 준다. 숫자는 예시
const SPLASH = {
  insta: { name: '인스타 자동화', hello: '글 한 편이\n피드가 돼요', emoji: 'camera',
    pill: ['clapper', '새 릴스', '숏폼 1개 바꾸기 끝', '올리기'],
    big: ['books', '카드형 게시물', '가을 캠핑 준비물\n10장으로 정리', '10', '장', '카드 수'],
    steps: ['지금 하는 일', '캡션 다듬는 중', ['카드 만들기', '캡션·태그', '올리기']],
    stats: [['게시물', '8', '개'], ['릴스', '3', '개'], ['해시태그', '15', '개']] },
  threads: { name: '스레드 자동화', hello: '긴 글은 짧게\n첫 줄은 세게', emoji: 'sparkles',
    pill: ['link', '블로그 글 연결', '가을 캠핑 준비물', '연결됨'],
    big: ['memo', '첫 줄 훅', '"이거 모르고 가면\n밤새 떨어요"', '5', '개', '나눈 글'],
    steps: ['지금 하는 일', '글 나누는 중', ['훅 쓰기', '짧게 나누기', '올리기']],
    stats: [['스레드', '5', '개'], ['글자 수', '480', '자'], ['예약', '2', '개']] }
};

// 자동화 메뉴마다 하루 첫 진입에 한 번 띄우는 소개 화면. 날짜(이 PC 기준)가 바뀌면 다시 뜬다.
// 마지막 블록이 끼워지고 1초 뒤 저절로 닫혀 본 화면이 보인다
function Splash({ id, force }) {
  const s = SPLASH[id];
  const key = `splash-${id}`;
  const today = new Date().toLocaleDateString('sv'); // YYYY-MM-DD, 00시에 바뀐다
  const [phase, setPhase] = useState('hidden'); // hidden → in → out
  const btn = useRef(null);
  useEffect(() => {
    let seen = null;
    try { seen = localStorage.getItem(key); } catch { /* 무시 */ }
    if (force || seen !== today) setPhase('in');
  }, [key, today, force]);
  const close = useCallback(() => {
    try { localStorage.setItem(key, today); } catch { /* 무시 */ }
    setPhase('out');
    setTimeout(() => setPhase('hidden'), 320); // 움직임 줄이기 설정이면 animationend가 안 와서 타이머로 닫는다
  }, [key, today]);
  useEffect(() => {
    if (phase !== 'in') return undefined;
    btn.current?.focus();
    const esc = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [phase, close]);
  // ponytail: 움직임 줄이기 설정이면 조립 애니메이션이 없어 저절로 닫히지 않는다 — 건너뛰기·ESC로 닫는다
  const assembled = (e) => { if (e.target === e.currentTarget) setTimeout(close, 1000); };
  if (!s || phase === 'hidden') return null;
  const [pIcon, pTop, pMain, pBtn] = s.pill;
  const [bIcon, bTop, bTitle, bNum, bUnit, bCap] = s.big;
  const [stTop, stNow, stItems] = s.steps;
  return createPortal( // 본문(.page)의 등장 애니메이션(transform) 안에서는 fixed가 화면 전체를 못 덮어 body에 띄운다
    <div className={`splash${phase === 'out' ? ' out' : ''}`} role="dialog" aria-modal="true" aria-label={`${s.name} 미리보기`}>
      <button ref={btn} className="splash-skip" onClick={close}>건너뛰기</button>
      <div className="sp-stack">
        <section className="sp-b lime" style={{ '--i': 0 }}>
          <div className="sp-kicker">미리보기 · 준비 중</div>
          <div className="sp-row"><h2>{s.hello}</h2><span className="sp-av"><Emoji name={s.emoji} size={44} /></span></div>
        </section>
        <section className="sp-b pink sp-pill" style={{ '--i': 1 }}>
          <span className="sp-ic"><Emoji name={pIcon} size={24} /></span>
          <span className="sp-two"><small>{pTop}</small><b>{pMain}</b></span>
          <span className="sp-chip">{pBtn}</span>
        </section>
        <section className="sp-b blue" style={{ '--i': 2, '--above': 'var(--sp-pink)' }}>
          <div className="sp-corner"><b>{bNum}<small>{bUnit}</small></b><span>{bCap}</span></div>
          <div className="sp-row start"><span className="sp-ic"><Emoji name={bIcon} size={24} /></span><span className="sp-two"><small>{bTop}</small><b className="sp-dim">{s.name}</b></span></div>
          <h3>{bTitle}</h3>
        </section>
        <section className="sp-b mint" style={{ '--i': 3, '--above': 'var(--sp-blue)' }}>
          <small>{stTop}</small>
          <div className="sp-now">{stNow}</div>
          <ol className="sp-steps">{stItems.map((t, i) => <li key={t} className={i === 0 ? 'done' : i === 1 ? 'now' : ''}><i />{t}</li>)}</ol>
        </section>
        <section className="sp-b lime sp-stats" style={{ '--i': 4, '--above': 'var(--sp-mint)' }} onAnimationEnd={assembled}>
          {s.stats.map(([label, num, unit]) => <div key={label}><small>{label}</small><b>{num}<small>{unit}</small></b></div>)}
        </section>
      </div>
    </div>,
    document.body
  );
}

// ---- 댓글 답방(반자동): 내 글에 댓글 단 서로이웃의 최근 글에 답방 댓글. 초안은 AI, 보내기는 사람이 누른다 ----
const VISIT_STATE = { new: '새 댓글', preparing: '준비 중', drafted: '초안', sent: '보냄', skipped: '건너뜀' };
function VisitCard({ item, reload }) {
  const [text, setText] = useState(item.draft || '');
  const dialog = useDialog();
  const send = async () => {
    const ok = await dialog.confirm({ title: `${item.author.name}님 글에 댓글을 보낼까요?`, message: `「${item.target?.title || ''}」\n\n${text}`, ok: '보내기' });
    if (!ok) return;
    await post('/api/visits/send', { id: item.id, text });
    await reload();
  };
  return (
    <div className="visit">
      <div className="visit-head">
        <b>{item.author.name}</b>
        <span className="muted">님이 「{item.myPost?.title || '내 글'}」에 남긴 댓글</span>
      </div>
      {item.comment && <p className="visit-quote">{item.comment}</p>}
      <div className="visit-target">답방할 글: <a href={item.target?.url} target="_blank" rel="noreferrer">{item.target?.title || '최근 글'}</a></div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} aria-label="답방 댓글" />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="muted">{text.length}자</span>
        <div className="actions">
          <Action run={async () => { await post('/api/visits/skip', { id: item.id }); await reload(); }}>건너뛰기</Action>
          <Action primary loading track={`visit-send-${item.id}`} run={send}>보내기</Action>
        </div>
      </div>
    </div>
  );
}

function Visits() {
  const [data, setData] = useState(null);
  const load = useCallback(() => api('/api/visits').then(setData).catch(() => {}), []);
  const busy = usePending('visit-prepare') || Boolean(data?.busy);
  useEffect(() => { load(); const t = setInterval(load, busy ? 3000 : 30000); return () => clearInterval(t); }, [load, busy]);
  const items = data?.items || [];
  const drafts = items.filter((it) => it.status === 'drafted');
  const history = items.filter((it) => it.status !== 'drafted');
  const today = new Date().toLocaleDateString('sv-SE');
  const sentToday = items.filter((it) => it.status === 'sent' && it.sentAt && new Date(it.sentAt).toLocaleDateString('sv-SE') === today).length;
  return (
    <>
      <Head title="댓글 답방" desc="내 글에 댓글을 남긴 서로이웃의 최근 글에 답방 댓글을 답니다. 초안은 AI가 쓰고, 보내기는 직접 누릅니다">
        <Action loading track="visit-prepare" busy={busy} run={async () => { await post('/api/jobs', { type: 'visit' }); await load(); }}>답방 준비</Action>
      </Head>
      <p className="muted" style={{ marginTop: -8, marginBottom: 14 }}>
        {data ? `서로이웃 ${data.buddies}명 · 오늘 보냄 ${sentToday}/${data.limits?.perDay ?? 20}개 · 같은 이웃은 ${data.limits?.sameAuthorDays ?? 7}일에 한 번${data.lastPrepare ? ` · 마지막 준비 ${when(data.lastPrepare)}` : ''}` : '불러오는 중'}
      </p>
      <section className="panel" data-tour="visits-drafts">
        <h2 className="panel-title">보낼 초안 <span className="muted" style={{ fontWeight: 600 }}>{drafts.length}개 · 고쳐서 보내도 됩니다</span></h2>
        {drafts.length ? <div className="visits">{drafts.map((it) => <VisitCard key={it.id} item={it} reload={load} />)}</div>
          : <Empty title={busy ? '준비하는 중입니다' : '보낼 초안이 없습니다'}>{busy ? '새 댓글을 읽고 서로이웃의 최근 글로 초안을 쓰고 있습니다. 1~3분쯤 걸립니다.' : "'답방 준비'를 누르면 새 댓글 중 서로이웃만 골라 초안을 만듭니다."}</Empty>}
      </section>
      {history.length > 0 && (
        <section className="panel">
          <h2 className="panel-title">기록</h2>
          <table>
            <thead><tr><th style={{ width: 90 }}>상태</th><th>이웃</th><th>내용</th><th style={{ width: 120 }}>시간</th></tr></thead>
            <tbody>{history.slice(0, 50).map((it) => (
              <tr key={it.id}>
                <td><span className={`status ${it.status === 'sent' ? 'done' : ''}`}>{VISIT_STATE[it.status] || it.status}</span></td>
                <td>{it.author.name}</td>
                <td className="sub">{it.status === 'sent' ? it.sentText : it.reason || it.comment}</td>
                <td className="muted">{when(it.sentAt || it.draftedAt || it.foundAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      )}
    </>
  );
}

// 쇼츠 자동화: 분야 고르고 '지금 만들기' → 요즘 뜨는 영상을 찾아 클립 숏폼으로. 업로드는 사람이(숏폼 메뉴의 목록에서 보고 올린다)
function AutoShorts({ jobs, startJob, go, config, reload }) {
  const dialog = useDialog();
  const [info, load] = useApiData('/api/autoshorts');
  const [cats, setCats] = useSticky('auto-cats', ['comedy', 'talkshow']);
  const [per, setPer] = useSticky('auto-per', 1);
  const [length, setLength] = useSticky('auto-length', 'normal');
  const [ai, setAi] = useSticky('shorts-ai', 'claude');
  const [gptKinds, setGptKinds] = useSticky('auto-gpt-kinds', ['ssul']);
  const [key, setKey] = useState(null);
  useEffect(() => { load(); }, [load]);
  const running = jobs.find((j) => j.type === 'autoshorts' && j.status === 'running');
  const recent = jobs.filter((j) => j.type === 'autoshorts').slice(0, 5);
  const toggle = (id) => setCats((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const toggleGpt = (id) => setGptKinds((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const gpt = ai === 'gpt';
  const count = gpt ? gptKinds.length : cats.length;
  const run = async () => {
    if (!count) throw new Error(gpt ? '종류를 하나 이상 골라 주세요' : '분야를 하나 이상 골라 주세요');
    await startJob(gpt ? { type: 'autoshorts', ai: 'gpt', kinds: gptKinds, per, length } : { type: 'autoshorts', cats, per, length }, { stay: true });
  };
  const saveKey = async () => { await post('/api/config', { youtubeKey: (key ?? '').trim() }); setKey(null); await reload(); await load(); await dialog.alert(key?.trim() ? 'YouTube API 키를 저장했습니다' : 'YouTube API 키를 지웠습니다. 검색으로 찾습니다', '쇼츠 자동화'); };
  const groups = [['celeb', '연예인 핫'], ['viral', '웃긴 영상']];
  return (
    <>
      <Head title="자동 만들기" desc="고르고 '지금 만들기'를 누르면 요즘 뜨는 영상·화제를 찾아 숏폼을 만들어 둡니다. 다 만들면 '만든 영상'에서 보고 직접 올리면 됩니다" />
      <AiToggle value={ai} onChange={setAi} />
      <section className="panel">
        {gpt && <div className="field"><span>만들 종류</span>
          <div className="pickchips">
            {[['ssul', '썰'], ['topic', '주제·정보'], ['character', '캐릭터']].map(([id, name]) => (
              <button key={id} type="button" className={`pickchip${gptKinds.includes(id) ? ' on' : ''}`} aria-pressed={gptKinds.includes(id)} onClick={() => toggleGpt(id)}>{name}</button>
            ))}
          </div>
          <small>핫 키워드·숏텐츠에 모아 둔 요즘 화제에서 조회수 잘 나올 주제를 AI가 골라, 겹치지 않게 차례로 만듭니다. 캐릭터는 포즈 승인이 끝나 있어야 합니다.</small>
        </div>}
        {!gpt && groups.map(([kind, label]) => (
          <div className="field" key={kind}><span>{label}</span>
            <div className="pickchips">
              {Object.entries(info?.cats || {}).filter(([, c]) => c.kind === kind).map(([id, c]) => (
                <button key={id} type="button" className={`pickchip${cats.includes(id) ? ' on' : ''}`} aria-pressed={cats.includes(id)} onClick={() => toggle(id)}>{c.name}</button>
              ))}
            </div>
          </div>
        ))}
        <div className="grid2">
          <label className="field"><span>{gpt ? '종류마다 몇 편' : '분야마다 몇 편'}</span>
            <select value={per} onChange={(e) => setPer(Number(e.target.value))}>{[1, 2, 3].map((n) => <option key={n} value={n}>{n}편</option>)}</select>
          </label>
          <label className="field"><span>길이</span>
            <select value={length} onChange={(e) => setLength(e.target.value)}><option value="short">짧게</option><option value="normal">보통</option><option value="long">길게</option></select>
          </label>
        </div>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <Action primary big loading busy={Boolean(running)} run={run}>지금 만들기</Action>
          <span className="muted">{running ? `만드는 중 — 완성 ${running.result?.made?.length || 0}편` : `골라 둔 ${gpt ? '종류' : '분야'} ${count}개 · 예상 ${count * per}편 (한 편에 ${gpt ? '10분 안팎' : '몇 분'}씩, 차례로 만듭니다)`}</span>
        </div>
      </section>
      <section className="panel">
        <h2 className="panel-title">최근 실행</h2>
        {recent.length ? (
          <ul className="plain">
            {recent.map((j) => (
              <li key={j.id}><Status status={j.status} /> {new Date(j.startedAt).toLocaleString('ko-KR')} · 완성 {j.result?.made?.length || 0}편{j.result?.failed?.length ? ` · 못 만듦 ${j.result.failed.length}` : ''}{j.error ? ` · ${j.error}` : ''}</li>
            ))}
          </ul>
        ) : <p className="muted">아직 없습니다.</p>}
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <button className="btn" onClick={() => go('shortlist')}>만든 영상 보기</button>
          <button className="btn" onClick={() => go('jobs')}>작업 로그</button>
        </div>
      </section>
      {!gpt && <section className="panel">
        <h2 className="panel-title">찾는 곳</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          {info?.hasKey ? 'YouTube API 키가 있어 유튜브 공식 인기 차트에서 먼저 찾고, 모자라면 이번 주 업로드 검색으로 채웁니다.' : 'API 키 없이 이번 주 업로드 검색(조회수 순)으로 찾습니다. 키를 넣으면 유튜브 공식 인기 차트도 씁니다(선택).'}
          {' '}웃긴 영상(국내·해외)은 모음·재업로드·리액션 채널을 빼고, 연예인은 인증 채널만 씁니다. 한 번 쓴 영상은 다시 쓰지 않습니다{info ? ` (지금까지 ${info.used}개)` : ''}.
        </p>
        <label className="field"><span>YouTube API 키 (선택)</span>
          <input type="password" value={key ?? (config?.youtubeKey ? '••••••••' : '')} onFocus={() => key === null && setKey('')} onChange={(e) => setKey(e.target.value)} placeholder="Google Cloud에서 받은 YouTube Data API v3 키" />
          <small>이 PC의 config.json에만 저장됩니다. 비우고 저장하면 지웁니다</small>
        </label>
        <Action run={saveKey}>키 저장</Action>
      </section>}
    </>
  );
}

// 글 자동화: 핫 키워드·숏텐츠에서 AI가 주제를 골라 글 쓰기 → 임시저장까지. 발행은 사람이 한다.
// 스케줄은 시각마다 계정·분류·출처·편 수를 따로 정한다. 프로그램이 켜져 있을 때만 돈다(꺼져 있던 시각은 건너뜀)
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const SOURCE_NAMES = { hot: '핫 키워드', shortents: '숏텐츠' };
const daysLabel = (days) => (days.length === 7 ? '매일' : days.join() === '1,2,3,4,5' ? '평일' : days.map((d) => WEEK[d]).join('·'));
const blankSchedule = (account) => ({ time: '09:00', days: [0, 1, 2, 3, 4, 5, 6], account, categories: [], sources: ['hot', 'shortents'], count: 1, enabled: true });
const toggleIn = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

function AutoPosts({ jobs, go }) {
  const dialog = useDialog();
  const [info, load] = useApiData('/api/autoposts');
  const [form, setForm] = useState(null); // 편집 중인 스케줄(id 없으면 새 것)
  const running = jobs.find((j) => j.type === 'autopost' && j.status === 'running');
  useEffect(() => { load(); }, [load, Boolean(running)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(load, 30_000); return () => clearInterval(t); }, [load]);
  const accounts = info?.accounts || [];
  const nameOf = (id) => accounts.find((a) => a.id === (id || info?.defaultAccount))?.name || '계정 없음';
  const reload = () => load();
  const [nowCount, setNowCount] = useSticky('autopost-now-count', 1);
  const runNow = (id) => async () => { await post('/api/autoposts/run', id ? { id } : { count: nowCount }); await reload(); };
  const save = async () => { await post('/api/autoposts/save', form); setForm(null); await reload(); };
  const toggleOn = async (s) => { await post('/api/autoposts/save', { ...s, enabled: !s.enabled }); await reload(); };
  const remove = async (s) => {
    if (!(await dialog.confirm({ title: '스케줄을 지울까요?', message: `${s.time} · ${daysLabel(s.days)} 스케줄을 지웁니다. 이미 쓴 글은 그대로 둡니다.`, ok: '지우기', danger: true }))) return;
    await post('/api/autoposts/delete', { id: s.id }); await reload();
  };
  const cats = accounts.find((a) => a.id === (form?.account || info?.defaultAccount))?.categories || [];
  const todayLines = accounts.filter((a) => info?.counts?.[a.id]).map((a) => `${a.name} ${info.counts[a.id]}편`);
  return (
    <>
      <Head title="글 자동화" desc="핫 키워드·숏텐츠에서 AI가 주제를 골라 글을 쓰고 임시저장까지 해 둡니다. 발행은 직접 하세요" />
      <section className="panel" data-tour="autopost-now">
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <select aria-label="몇 편" value={nowCount} onChange={(e) => setNowCount(Number(e.target.value))} disabled={Boolean(running)}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}편</option>)}</select>
          <Action primary big loading busy={Boolean(running)} run={runNow('')}>지금 자동으로 쓰기</Action>
          <span className="muted">{running ? `쓰는 중 — 임시저장 ${running.result?.made?.length || 0}/${running.input?.count || 1}편 (한 편에 12분쯤, 차례로 씁니다)` : `기본 계정 · 모든 분류 · 핫 키워드와 숏텐츠에서 ${nowCount}편 (주제가 겹치지 않게 차례로)`}</span>
        </div>
        {info?.stopped && <p className="warn-line" style={{ marginBottom: 0 }}>연속 {info.failLimit}번 실패해서 오늘 스케줄은 멈췄습니다. 내일 0시에 풀립니다. 원인은 작업 로그에서 확인하세요.</p>}
        {todayLines.length > 0 && <p className="muted" style={{ marginBottom: 0 }}>오늘 쓴 글: {todayLines.join(' · ')} (하루 상한 {info.dailyMax}편)</p>}
      </section>
      <section className="panel" data-tour="autopost-schedules">
        <h2 className="panel-title">스케줄
          <span className="tools">
            <label className="muted" style={{ fontSize: 13 }}>하루 상한{' '}
              <select value={info?.dailyMax || 2} onChange={async (e) => { await post('/api/autoposts/max', { dailyMax: Number(e.target.value) }); await reload(); }}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}편</option>)}
              </select>
            </label>
            <button className="btn" onClick={() => setForm(blankSchedule(info?.defaultAccount || ''))} disabled={!accounts.length}>스케줄 추가</button>
          </span>
        </h2>
        {!accounts.length && info && <p className="muted">네이버 계정이 없습니다. 설정 → 계정 관리에서 먼저 추가하세요.</p>}
        {info && accounts.length > 0 && !info.schedules.length && !form && <p className="muted">등록한 스케줄이 없습니다. 추가하면 정해진 시각에 자동으로 글을 씁니다(이 프로그램이 켜져 있을 때만).</p>}
        <ul className="plain">
          {(info?.schedules || []).map((s) => (
            <li key={s.id} className={`ap-row${s.enabled ? '' : ' off'}`}>
              <div className="grow">
                <b>{s.time}</b> · {daysLabel(s.days)} · {nameOf(s.account)}
                <div className="muted" style={{ fontSize: 13 }}>분류 {s.categories.length ? s.categories.join('·') : '전체'} · {s.sources.map((x) => SOURCE_NAMES[x]).join('·')} · {s.count}편</div>
              </div>
              <Action run={runNow(s.id)} busy={Boolean(running)}>지금 실행</Action>
              <button className="btn" onClick={() => setForm({ ...s })}>수정</button>
              <button className="btn" onClick={() => toggleOn(s)}>{s.enabled ? '끄기' : '켜기'}</button>
              <button className="btn danger" onClick={() => remove(s)}>삭제</button>
            </li>
          ))}
        </ul>
        {form && (
          <div className="ap-form">
            <h3 className="panel-title" style={{ fontSize: 15 }}>{form.id ? '스케줄 수정' : '새 스케줄'}</h3>
            <div className="grid2">
              <label className="field"><span>시각</span><input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /></label>
              <label className="field"><span>네이버 계정</span>
                <select value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value, categories: [] })}>
                  <option value="">기본 계정 ({nameOf('')})</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.blogId ? ` (${a.blogId})` : ''}</option>)}
                </select>
              </label>
            </div>
            <div className="field"><span>요일</span>
              <div className="pickchips">
                {WEEK.map((w, d) => <button key={d} type="button" className={`pickchip${form.days.includes(d) ? ' on' : ''}`} aria-pressed={form.days.includes(d)} onClick={() => setForm({ ...form, days: toggleIn(form.days, d).sort() })}>{w}</button>)}
              </div>
            </div>
            <div className="field"><span>주제 출처</span>
              <div className="pickchips">
                {Object.entries(SOURCE_NAMES).map(([id, name]) => <button key={id} type="button" className={`pickchip${form.sources.includes(id) ? ' on' : ''}`} aria-pressed={form.sources.includes(id)} onClick={() => setForm({ ...form, sources: toggleIn(form.sources, id) })}>{name}</button>)}
              </div>
            </div>
            <div className="field"><span>분류 (고르지 않으면 전체)</span>
              <div className="pickchips">
                {cats.length ? cats.map((c) => <button key={c.id} type="button" className={`pickchip${form.categories.includes(c.id) ? ' on' : ''}`} aria-pressed={form.categories.includes(c.id)} onClick={() => setForm({ ...form, categories: toggleIn(form.categories, c.id) })}>{c.name}</button>) : <span className="muted">이 계정 작업 폴더에서 찾은 분류가 없습니다</span>}
              </div>
              <small>AI는 고른 분류 안에서만 주제를 정합니다</small>
            </div>
            <label className="field" style={{ maxWidth: 200 }}><span>한 번에 몇 편</span>
              <select value={form.count} onChange={(e) => setForm({ ...form, count: Number(e.target.value) })}>{[1, 2, 3].map((n) => <option key={n} value={n}>{n}편</option>)}</select>
            </label>
            <div className="row" style={{ gap: 8 }}>
              <Action primary run={save}>저장</Action>
              <button className="btn" onClick={() => setForm(null)}>취소</button>
            </div>
          </div>
        )}
      </section>
      <section className="panel" data-tour="autopost-recent">
        <h2 className="panel-title">최근 실행</h2>
        {info?.recent?.length ? (
          <ul className="plain">
            {info.recent.map((r) => (
              <li key={`${r.kind}-${r.at}-${r.id || ''}`}>
                {r.kind === 'skip'
                  ? <><span className="pill soon">건너뜀</span> {new Date(r.at).toLocaleString('ko-KR')} · {r.time} 스케줄 · {r.why}</>
                  : <><Status status={r.status} /> {new Date(r.at).toLocaleString('ko-KR')}{r.manual ? ' · 직접 실행' : r.time ? ` · ${r.time} 스케줄` : ''}
                    {r.made.map((m) => <span key={m.job}> · <a className="plain-link" href={`/api/postfile/${b64url(m.postDir)}/`} target="_blank" rel="noreferrer" title="글 미리보기">{m.topic}</a></span>)}
                    {r.failed.map((f) => <span key={f.job} className="muted"> · 실패: {f.topic}{f.postDir ? ' (글은 있음)' : ''}</span>)}
                    {r.error && <span className="muted"> · {r.error}</span>}</>}
              </li>
            ))}
          </ul>
        ) : <p className="muted">아직 없습니다.</p>}
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <button className="btn" onClick={() => go('posts')}>글 목록 보기</button>
          <button className="btn" onClick={() => go('jobs')}>작업 로그</button>
        </div>
      </section>
    </>
  );
}

// 오늘의 상품: 쿠팡 링크 + 한줄 소감(+붙여넣은 캡처)만 넣으면 상품 후기 글을 쓰고 임시저장까지. 줄을 여러 개 넣으면 차례로.
// 서버 화면 읽기는 쿠팡이 막아서, 상품 정보는 글 쓰는 AI가 링크를 열어 확인하고 못 열면 붙여넣은 캡처로 보충한다
const SHOT_MAX = 4, ROW_MAX = 10;
let productRowsStore = null; // 메뉴를 옮겨도 입력한 줄이 남게 화면 밖에 둔다
const blankRow = () => ({ id: Math.random().toString(36).slice(2, 8), url: '', note: '', option: '', tried: false, shots: [] });
const shotExt = (f) => ({ 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[f.type] || 'png');

function Shot({ file, onRemove }) {
  const [src, setSrc] = useState('');
  useEffect(() => { const u = URL.createObjectURL(file); setSrc(u); return () => URL.revokeObjectURL(u); }, [file]);
  return (
    <span className="pd-shot"><img src={src} alt="붙여넣은 캡처" /><button type="button" aria-label="캡처 빼기" onClick={onRemove}>×</button></span>
  );
}

function Products({ jobs, naver, categories, hasRules, rootOk, root, engine: defaultEngine, startJob, go }) {
  const dialog = useDialog();
  const [rows, setRowsState] = useState(() => productRowsStore || [blankRow()]);
  const setRows = (next) => setRowsState((old) => { const v = typeof next === 'function' ? next(old) : next; productRowsStore = v; return v; });
  const [engine, setEngine] = useState(defaultEngine || 'codex');
  const [cat, setCat] = useState('');
  const [acct, setAcct] = useState('');
  useEffect(() => { if (defaultEngine) setEngine(defaultEngine); }, [defaultEngine]);
  const account = acct || naver.def?.id || '';
  const folder = useFolder(account, account === (naver.def?.id || ''), { categories, rootOk, hasRules, root });
  const last = jobs.find((j) => j.type === 'products');
  const running = last?.status === 'running';
  const lastUrls = (last?.input?.items || []).map((i) => i.url);
  const patch = (id, change) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const addShots = (id, list) => {
    const imgs = [...list].filter((f) => f.type.startsWith('image/'));
    if (imgs.length) setRows((rs) => rs.map((r) => (r.id === id ? { ...r, shots: [...r.shots, ...imgs].slice(0, SHOT_MAX) } : r)));
    return imgs.length > 0;
  };
  // 줄마다 진행 상태: 지금 도는 작업의 결과에서 같은 링크를 찾는다
  const stateOf = (row) => {
    if (!last || !lastUrls.includes(row.url.trim())) return null;
    const made = (last.result?.made || []).find((m) => m.url === row.url.trim());
    const failed = (last.result?.failed || []).find((m) => m.url === row.url.trim());
    if (made) return { text: '완료', cls: 'done', dir: made.postDir, title: made.title };
    if (failed) return { text: failed.postDir ? '글은 썼지만 임시저장 실패' : '실패', cls: 'failed', dir: failed.postDir, title: failed.title, why: failed.why };
    if (!running) return null;
    const idx = lastUrls.indexOf(row.url.trim());
    return idx === (last.result?.made?.length || 0) + (last.result?.failed?.length || 0) ? { text: '쓰는 중', cls: 'running' } : { text: '대기', cls: 'wait' };
  };
  const submit = async () => {
    const filled = rows.filter((r) => r.url.trim() || r.note.trim() || r.shots.length);
    if (!filled.length) throw new Error('쿠팡 링크를 넣어 주세요');
    const items = [];
    for (const [i, r] of filled.entries()) {
      const files = [];
      const batch = `${Date.now().toString(36)}${i}`;
      for (const [n, f] of r.shots.entries()) {
        files.push((await api(`/api/upload?batch=${batch}&account=${encodeURIComponent(account)}&name=${encodeURIComponent(`${i + 1}-${n + 1}-capture.${shotExt(f)}`)}`, { method: 'POST', body: f })).path);
      }
      items.push({ url: r.url.trim(), note: r.note, option: r.option, tried: r.tried, files });
    }
    await startJob({ type: 'products', items, engine, account, category: cat }, { stay: true });
  };
  const clearAll = async () => {
    if (rows.some((r) => r.url || r.note || r.shots.length) && !(await dialog.confirm({ title: '입력한 목록을 비울까요?', message: '붙여넣은 캡처와 소감이 모두 지워집니다. 이미 쓴 글은 그대로 둡니다.', ok: '비우기', danger: true }))) return;
    setRows([blankRow()]);
  };
  return (
    <>
      <Head title="오늘의 상품" desc="쿠팡 링크와 한줄 소감만 넣으면 상품 정보 확인, 착용샷, 글, 임시저장까지 해 둡니다. 발행은 직접 하세요" />
      {folder.rootOk === false && <p className="note" style={{ marginBottom: 18 }}>이 계정의 작업 폴더가 지정되지 않았거나 없어 글을 쓸 수 없습니다. <a href="#" onClick={(e) => { e.preventDefault(); go('settings'); }}>설정</a>에서 지정하세요.</p>}
      <section className="panel" data-tour="products-options">
        <div className="grid2">
          <label className="field"><span>분류</span>
            <select value={cat} onChange={(e) => setCat(e.target.value)} disabled={running}>
              <option value="">규칙에 따라 자동</option>{(folder.categories || []).filter((c) => c.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <div className="field"><span>AI 엔진</span><Engine value={engine} onChange={setEngine} /></div>
        </div>
        {naver.list.length > 1 && <div className="field"><span>네이버 계정</span><AccountPick list={naver.list} value={account} onChange={(id) => { setAcct(id); setCat(''); }} /></div>}
      </section>
      {rows.map((r, i) => {
        const st = stateOf(r);
        return (
          <section className="panel pd-row" key={r.id} data-tour={i === 0 ? 'products-row' : undefined}>
            <h2 className="panel-title">상품 {i + 1}
              {st && <span className={`status ${st.cls}`} style={{ marginLeft: 8 }}>{st.text}</span>}
              <span className="tools">{rows.length > 1 && <button className="btn" disabled={running} onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>이 줄 빼기</button>}</span>
            </h2>
            <div className="grid2">
              <label className="field"><span>쿠팡 링크</span><input value={r.url} disabled={running} onChange={(e) => patch(r.id, { url: e.target.value })} placeholder="https://link.coupang.com/a/…" /></label>
              <label className="field"><span>옵션 (선택)</span><input value={r.option} disabled={running} onChange={(e) => patch(r.id, { option: e.target.value })} placeholder="예: 네이비 / M" /></label>
            </div>
            <label className="field"><span>한줄 소감</span><input value={r.note} maxLength={300} disabled={running} onChange={(e) => patch(r.id, { note: e.target.value })} placeholder="예: 네이비가 생각보다 차분하고 기본템이랑 잘 맞아요" /></label>
            <label className="pd-check"><input type="checkbox" checked={r.tried} disabled={running} onChange={(e) => patch(r.id, { tried: e.target.checked })} /> 직접 써 봤어요<small> — 체크하면 소감을 제 경험으로 씁니다. 안 하면 후기에서 본 반응 정도로만 쓰고 직접 입어 본 것처럼 쓰지 않습니다</small></label>
            <div className="field"><span>상품·후기 캡처 (선택)</span>
              <div className="pd-paste" tabIndex={0} role="group" aria-label="캡처 붙여넣기" onPaste={(e) => { if (!running && addShots(r.id, e.clipboardData.files)) e.preventDefault(); }}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!running) addShots(r.id, e.dataTransfer.files); }}>
                {r.shots.length ? r.shots.map((f, n) => <Shot key={`${f.name}-${f.size}-${n}`} file={f} onRemove={() => !running && patch(r.id, { shots: r.shots.filter((x) => x !== f) })} />) : null}
                <span className="muted">{r.shots.length >= SHOT_MAX ? `최대 ${SHOT_MAX}장` : '여기를 누르고 Ctrl+V로 캡처를 붙여넣으세요 (끌어다 놓기도 됩니다)'}</span>
              </div>
              <small>링크를 AI가 못 열 때 상품 정보를 읽는 용도입니다. 다른 구매자의 후기 화면은 글에 싣지 않고 참고만 합니다</small>
            </div>
            {st?.dir && <p className="muted" style={{ marginBottom: 0 }}><a className="plain-link" href={`/api/postfile/${b64url(st.dir)}/`} target="_blank" rel="noreferrer">{st.title || '글 미리보기'}</a></p>}
            {st?.why && <p className="warn-line">{st.why}</p>}
          </section>
        );
      })}
      <section className="panel" data-tour="products-run">
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <button className="btn" disabled={running || rows.length >= ROW_MAX} onClick={() => setRows((rs) => [...rs, blankRow()])}>상품 추가</button>
          <Action primary big loading busy={running} run={submit}>모두 생성 → 임시저장</Action>
          <button className="btn" disabled={running} onClick={clearAll}>목록 비우기</button>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>{running ? `쓰는 중 — ${last.result?.made?.length || 0}/${lastUrls.length}편 임시저장 (한 편에 12분쯤, 차례로 씁니다)` : `줄마다 한 편씩 차례로 씁니다(최대 ${ROW_MAX}줄). 쿠팡 같은 외부 링크 글은 3편 중 1편 정도만 넣으라는 블로그 운영 기준이 있으니 한꺼번에 많이 만들기 전에 확인하세요.`}</p>
        {last && !running && <div className="row" style={{ gap: 8, marginTop: 10 }}><button className="btn" onClick={() => go('jobs')}>작업 로그</button></div>}
      </section>
    </>
  );
}

// ---- 롱폼(10분 안팎 가로 영상): 고정 주인공 + 썰 대본(챕터별 말투 검수) + 장면 그림 + 음성 + 자막. 설계 docs/superpowers/specs/2026-12-03-롱폼-design.md ----
const LF_STAGES = { outline: '뼈대', script: '대본', scenes: '장면', images: '그림', voice: '음성', clips: '영상', join: '합치기', meta: '제목·썸네일', done: '완료' };
const lfProgress = (r) => (r?.stage ? `${LF_STAGES[r.stage] || r.stage}${r.total ? ` ${r.done}/${r.total}` : ''}` : '');
const fmtLen = (sec) => `${Math.floor(sec / 60)}분 ${String(sec % 60).padStart(2, '0')}초`;

function HeroForm({ hero, onSaved, onCancel }) {
  const [form, setForm] = useState({ name: hero?.name || '', persona: hero?.persona || '', look: hero?.look || '' });
  const [file, setFile] = useState(null);
  const save = async () => {
    let refPath = '';
    if (file) refPath = (await api(`/api/upload?batch=${Date.now().toString(36)}&name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })).path;
    await post('/api/longform/hero', { ...form, refPath });
    onSaved();
  };
  return (
    <div className="ap-form">
      <div className="grid2">
        <label className="field"><span>이름</span><input value={form.name} maxLength={20} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="예: 바박이" /></label>
        <label className="field"><span>성격·직업 (대본에 쓰임)</span><input value={form.persona} maxLength={200} onChange={(e) => setForm({ ...form, persona: e.target.value })} placeholder="예: 서른일곱 살 중소기업 대리. 평범하고 순진해서 잘 속는 사람" /></label>
      </div>
      <label className="field"><span>외형 (영어, 그림을 그릴 때마다 쓰임)</span>
        <textarea rows={3} value={form.look} maxLength={600} onChange={(e) => setForm({ ...form, look: e.target.value })} placeholder="예: a chubby bald office worker with a soft peach matte head, big ears, thick eyebrows, small neat mustache, navy polo shirt, yellow lanyard ID card" />
      </label>
      <div className="field"><span>기준 그림 (캐릭터 시트 한 장){hero ? ' — 바꾸지 않으려면 비워 두세요' : ''}</span>
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        <small>정면·옆모습·표정이 한 장에 든 그림이 좋습니다. 모든 장면을 이 그림을 보고 그립니다</small>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <Action primary run={save}>저장</Action>
        {hero && <button className="btn" onClick={onCancel}>취소</button>}
      </div>
    </div>
  );
}

function Longform({ jobs, startJob, go }) {
  const [info, load] = useApiData('/api/longform');
  const [chip, setChip] = useSticky('lf-chip', 'job');
  const [custom, setCustom] = useSticky('lf-topic', '');
  const [length, setLength] = useSticky('lf-length', 'normal');
  const [voice, setVoice] = useSticky('lf-voice', 'calm');
  const [memo, setMemo] = useSticky('lf-memo', '');
  const [count, setCount] = useSticky('lf-count', 1);
  const [editHero, setEditHero] = useState(false);
  const running = jobs.find((j) => j.type === 'longform' && j.status === 'running');
  useEffect(() => { load(); }, [load, Boolean(running)]); // eslint-disable-line react-hooks/exhaustive-deps
  const hero = info?.hero;
  const L = info?.lengths?.[length];
  const scenesAvg = L ? Math.round((L.scenes[0] + L.scenes[1]) / 2) : 0;
  const make = async () => {
    await startJob({ type: 'longform', chip, topic: custom.trim(), length, voice, memo: memo.trim(), count }, { stay: true });
    await load();
  };
  const resume = (job) => async () => { await post(`/api/jobs/${job.id}/retry`, {}); await load(); };
  const runs = jobs.filter((j) => j.type === 'longform').slice(0, 6);
  return (
    <>
      <Head title="롱폼" desc="씁쓸하게 웃기는 현실 이야기와 의외의 사실을 고정 주인공의 10분 안팎 영상으로 만듭니다. 업로드는 직접 하세요" />
      <section className="panel" data-tour="longform-hero">
        <h2 className="panel-title">고정 주인공 <span className="tools">{hero && !editHero && <button className="btn" onClick={() => setEditHero(true)}>수정</button>}</span></h2>
        <p className="muted">유튜브 영상용 주인공입니다. 블로그 캐릭터와 별개로 공방 프로젝트에 저장합니다.</p>
        {info && !hero && <p className="muted">모든 영상의 주인공이 될 캐릭터를 먼저 등록하세요. 이름·성격·외형 설명과 기준 그림 한 장이 필요합니다.</p>}
        {info && (!hero || editHero) && <HeroForm hero={hero} onSaved={async () => { setEditHero(false); await load(); }} onCancel={() => setEditHero(false)} />}
        {hero && !editHero && (
          <div className="lf-hero">
            <img src={`/api/longform/hero.png?v=${encodeURIComponent(hero.updatedAt)}`} alt={`${hero.name} 기준 그림`} />
            <div><b>{hero.name}</b><p className="muted" style={{ margin: '4px 0 0' }}>{hero.persona || '성격 설명 없음'}</p></div>
          </div>
        )}
      </section>
      <section className="panel" data-tour="longform-make">
        {info?.outputDir && <p className="muted">저장 위치: {info.outputDir}</p>}
        <div className="field"><span>분야</span>
          <div className="pickchips">
            {Object.entries(info?.topics || {}).map(([id, name]) => <button key={id} type="button" className={`pickchip${chip === id ? ' on' : ''}`} aria-pressed={chip === id} onClick={() => setChip(id)}>{name}</button>)}
          </div>
        </div>
        <label className="field"><span>주제 직접 입력 (선택)</span><input value={custom} maxLength={200} onChange={(e) => setCustom(e.target.value)} placeholder="비워 두면 위 분야 안에서 AI가 주제를 정합니다" /></label>
        <div className="grid2">
          <label className="field"><span>길이</span>
            <select value={length} onChange={(e) => setLength(e.target.value)}>
              {Object.entries(info?.lengths || {}).map(([id, l]) => <option key={id} value={id}>{l.name} · 약 {l.minutes}분</option>)}
            </select>
          </label>
          <label className="field"><span>몇 편</span>
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}>{[1, 2, 3].map((n) => <option key={n} value={n}>{n}편</option>)}</select>
          </label>
        </div>
        <div className="field" data-tour="longform-voice"><span>말투</span>
          <div className="pickchips">
            {(info?.voices || []).map((v) => <button key={v.id} type="button" className={`pickchip${voice === v.id ? ' on' : ''}`} aria-pressed={voice === v.id} onClick={() => setVoice(v.id)} title={v.desc}>{v.name}</button>)}
          </div>
          <small>{info?.voices?.find((v) => v.id === voice)?.desc}</small>
        </div>
        <label className="field"><span>말투 메모 (선택)</span><input value={memo} maxLength={300} onChange={(e) => setMemo(e.target.value)} placeholder="예: 조금 더 건조하게 / 숫자를 더 자주 / 대사를 늘려서" /></label>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <Action primary big loading busy={Boolean(running)} run={make}>지금 만들기</Action>
          <span className="muted">{running ? `만드는 중 — ${lfProgress(running.result) || '시작'}${running.result?.topic ? ` · ${running.result.topic}` : ''}` : hero ? `${count}편 · 장면 약 ${scenesAvg}개 · 그림 ${scenesAvg}장 · 한 편에 ${Math.round(scenesAvg * 1.1 + 15)}분 안팎(추정)으로 차례로 만듭니다` : '먼저 주인공을 등록하세요'}</span>
        </div>
      </section>
      <section className="panel" data-tour="longform-runs">
        <h2 className="panel-title">최근 실행</h2>
        {runs.length ? (
          <ul className="plain">
            {runs.map((j) => (
              <li key={j.id} className="ap-row">
                <div className="grow">
                  <Status status={j.status} /> {new Date(j.startedAt).toLocaleString('ko-KR')}
                  {j.result?.topic && <> · {j.result.topic}</>}
                  {j.status === 'running' && <span className="muted"> · {lfProgress(j.result)}</span>}
                  {(j.result?.made || []).map((m) => <div key={m.dir} className="muted" style={{ fontSize: 13 }}>완성: {m.title} ({fmtLen(m.seconds)})</div>)}
                  {j.result?.warnings > 0 && <div className="warn-line">주의 {j.result.warnings}건 — 만든 영상에서 확인</div>}
                  {j.error && <div className="warn-line">{j.error}</div>}
                </div>
                {j.status === 'failed' && j.result?.dir && <Action run={resume(j)} busy={Boolean(running)}>이어서 만들기</Action>}
              </li>
            ))}
          </ul>
        ) : <p className="muted">아직 없습니다.</p>}
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <button className="btn" onClick={() => go('shortlist')}>만든 영상 보기</button>
          <button className="btn" onClick={() => go('jobs')}>작업 로그</button>
        </div>
      </section>
    </>
  );
}

// 만든 영상 → 롱폼 탭
function LongBoard() {
  const dialog = useDialog();
  const [list, load] = useApiData('/api/longform/list');
  const [playing, setPlaying] = useState('');
  useEffect(() => { load(); const t = setInterval(load, 20_000); return () => clearInterval(t); }, [load]);
  const fileUrl = (dir, name, v) => `/api/longform/file?dir=${encodeURIComponent(dir)}&name=${name}&v=${encodeURIComponent(v || '')}`;
  const copy = async (m) => {
    const text = `${m.title}\n\n${m.description}\n\n${(m.hashtags || []).map((t) => `#${String(t).replace(/^#/, '')}`).join(' ')}`.trim();
    try { await navigator.clipboard.writeText(text); await dialog.alert('제목·설명·해시태그를 복사했습니다', '복사'); } catch { await dialog.alert('복사하지 못했습니다. 영상 폴더의 업로드-제목·설명.txt를 열어 보세요', '복사'); }
  };
  const remove = async (x) => {
    if (!(await dialog.confirm({ title: '이 롱폼을 지울까요?', message: `${x.meta?.title || x.topic}\n폴더째 휴지통으로 보냅니다(되살릴 수 있습니다).`, ok: '지우기', danger: true }))) return;
    await post('/api/longform/delete', { dir: x.dir }); await load();
  };
  const mark = async (x) => { await post('/api/longform/uploaded', { dir: x.dir, uploaded: !x.uploaded }); await load(); };
  if (!list) return <p className="muted">불러오는 중</p>;
  if (!list.length) return <p className="muted">아직 만든 롱폼이 없습니다. 숏폼 → 롱폼에서 만들어 보세요.</p>;
  return (
    <ul className="plain">
      {list.map((x) => {
        const m = x.meta;
        const done = Boolean(m && x.video);
        return (
          <li key={x.dir} className="panel lf-card">
            {done && <img className="lf-thumb" src={fileUrl(x.dir, m.thumbnail || 'thumbnail.png', x.video)} alt="썸네일" />}
            <div className="grow">
              <b>{m?.title || x.topic}</b>
              <div className="muted" style={{ fontSize: 13 }}>
                {done ? `${fmtLen(m.seconds)} · 장면 ${m.scenes}개 · ${new Date(m.createdAt).toLocaleString('ko-KR')}` : `만드는 중이거나 멈춤 — ${lfProgress(x.status) || '시작 전'}`}
                {x.uploaded && ' · 올렸어요'}
              </div>
              {m?.warnings?.length > 0 && <ul className="warn-line" style={{ margin: '4px 0 0', paddingLeft: 16 }}>{m.warnings.slice(0, 4).map((w, i) => <li key={i}>{w}</li>)}</ul>}
              {done && (
                <div className="row" style={{ gap: 6, marginTop: 8 }}>
                  <button className="btn" onClick={() => setPlaying(playing === x.dir ? '' : x.dir)}>{playing === x.dir ? '닫기' : '영상 보기'}</button>
                  <a className="btn" href={fileUrl(x.dir, m.thumbnail || 'thumbnail.png', x.video)} download>썸네일 받기</a>
                  <button className="btn" onClick={() => copy(m)}>제목·설명 복사</button>
                  <button className="btn" onClick={() => post('/api/open', { path: x.dir })}>폴더 열기</button>
                  <button className="btn" onClick={() => mark(x)}>{x.uploaded ? '올림 취소' : '올렸어요'}</button>
                  <button className="btn danger" onClick={() => remove(x)}>삭제</button>
                </div>
              )}
              {!done && <div className="row" style={{ gap: 6, marginTop: 8 }}><button className="btn danger" onClick={() => remove(x)}>삭제</button></div>}
              {playing === x.dir && <video className="preview" controls autoPlay src={fileUrl(x.dir, 'final.mp4', x.video)} style={{ width: '100%', marginTop: 10, borderRadius: 10 }} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// 캐릭터 숏폼 3. 영상 만들기: 주제 + 형식 + 길이 → 대본·배경·목소리·무대(작업 'character')
function CharMake({ data, startJob, approved, top }) {
  const [form, setForm] = useSticky('char-make', { topic: '', format: 'tuk', length: 'normal', notes: '' });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const ok = approved.includes('idle') && approved.length >= 4;
  const fmt = data.formats?.[form.format];
  const run = async () => {
    await startJob({ type: 'character', topic: form.topic.trim(), format: form.format, length: form.length, notes: form.notes.trim() }, { stay: true });
  };
  return (
    <section className="panel">
      <h2 className="panel-title">{top ? '영상 만들기' : '3. 영상 만들기'}</h2>
      {!ok ? <p className="muted">포즈를 4개 이상(기본 포함) 승인하면 열립니다.</p> : <>
        <label className="field"><span>주제</span><input className="topic" value={form.topic} onChange={set('topic')} placeholder={`비워 두면 요즘 화제에서 골라 만듭니다${fmt?.example ? ` · 예: ${fmt.example}` : ''}`} /></label>
        <div className="grid2">
          <label className="field"><span>형식</span>
            <select value={form.format} onChange={set('format')}>{Object.entries(data.formats || {}).map(([id, f]) => <option key={id} value={id}>{f.name}</option>)}</select>
            <small>{fmt?.desc}</small>
          </label>
          <label className="field"><span>길이</span>
            <select value={form.length} onChange={set('length')}><option value="short">짧게 (20~30초)</option><option value="normal">보통 (30~40초)</option><option value="long">길게 (40~55초)</option></select>
          </label>
        </div>
        <label className="field"><span>요청사항 (선택)</span><input value={form.notes} onChange={set('notes')} placeholder="예: 마지막은 반전으로, 회사원 공감 위주" /></label>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <Action primary big run={run}>만들기</Action>
          <span className="muted">{data.name}가 남자 목소리로 말합니다. 대본·배경 그림·렌더까지 10분 안팎</span>
        </div>
      </>}
    </section>
  );
}

// 캐릭터 숏폼(docs/캐릭터-숏폼-설계.md). 1단계: 캐릭터 정하기 + 포즈 세트 만들기·검수. 영상 만들기는 포즈 승인 뒤 다음 단계에서 붙인다
function Character({ jobs, startJob, go, embedded }) {
  const dialog = useDialog();
  const [data, load] = useApiData('/api/character');
  const [form, setForm] = useState(null);
  const running = jobs.find((j) => j.type === 'poses' && j.status === 'running');
  useEffect(() => { load(); }, [load, running?.id, running?.result?.made?.length]);
  useEffect(() => { if (data && !form) setForm({ name: data.name || '', ref: data.ref || '', notes: data.notes || '' }); }, [data, form]);
  const head = (desc) => (embedded ? (desc ? <p className="muted">{desc}</p> : null) : <Head title="캐릭터 숏폼" desc={desc} />);
  if (!data) return head('불러오는 중');
  if (!data.root) return (<>{head()}<p className="note">작업 폴더가 없습니다. <a href="#" onClick={(e) => { e.preventDefault(); go('settings'); }}>설정</a>에서 블로그 작업 폴더를 정해 주세요.</p></>);
  const img = (file, at) => `/api/image?path=${encodeURIComponent(file)}&t=${at || 0}`;
  const poseFile = (id) => `${data.dir}\\poses\\${id}.png`;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async () => { await post('/api/character', form); await load(); await dialog.alert('저장했습니다', '캐릭터'); };
  const approve = async (id, on) => { await post('/api/character', { approve: { id, on } }); await load(); };
  const make = async (ids) => { await startJob({ type: 'poses', ids }, { stay: true }); await load(); };
  const made = Object.keys(data.poses || {});
  const approved = made.filter((id) => data.poses[id].approved);
  const missing = data.poseList.map(([id]) => id).filter((id) => !made.includes(id));
  const ready = data.name && data.ref;
  // 포즈를 갖춰 영상을 만들 수 있으면 '영상 만들기'를 맨 위에 두고, 캐릭터·포즈 관리는 접어 둔다
  const canMake = Boolean(ready) && approved.includes('idle') && approved.length >= 4;
  const intro = head("블로그 캐릭터가 나오는 짧은 영상('○○ 특' 같은 형식)을 만듭니다. 먼저 캐릭터 포즈 그림을 한 번 만들어 두고, 영상마다 그 그림을 다시 씁니다");
  const setup = (
    <>
      <section className="panel">
        <h2 className="panel-title">1. 캐릭터 정하기</h2>
        <div className="grid2">
          <div>
            <label className="field"><span>이름</span><input value={form?.name || ''} onChange={set('name')} placeholder="예: 오덕이" /></label>
            <label className="field"><span>기준 그림</span><input value={form?.ref || ''} onChange={set('ref')} placeholder="블로그 폴더 안 경로, 예: model\basic_oducki.png" /><small>캐릭터 생김새의 정답 그림. 포즈를 그릴 때 참고 그림으로 넣습니다</small></label>
            <label className="field"><span>설명 파일 (선택)</span><input value={form?.notes || ''} onChange={set('notes')} placeholder="예: model\지식파일-오덕이-캐릭터.md" /><small>생김새 규칙을 적은 글. 있으면 그대로 지키게 합니다</small></label>
            <Action primary run={save}>저장</Action>
          </div>
          <div className="charref">{data.ref ? <img src={img(`${data.root}\\${data.ref}`)} alt="기준 그림" /> : <span className="muted">기준 그림을 저장하면 여기 보입니다</span>}</div>
        </div>
      </section>
      <section className="panel">
        <h2 className="panel-title">2. 포즈 세트 <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>승인 {approved.length} / {data.poseList.length}</span></h2>
        <p className="muted" style={{ marginTop: 0 }}>그림을 보고 괜찮으면 <b>승인</b>, 이상하면 <b>다시 그리기</b>. 승인한 포즈만 영상에 나옵니다. 4장에 몇 분씩 걸립니다.</p>
        <div className="row" style={{ gap: 8, marginBottom: 14 }}>
          {missing.length > 0 && <Action primary loading busy={Boolean(running)} run={() => (ready ? make(missing) : Promise.reject(new Error('캐릭터 이름과 기준 그림을 먼저 저장해 주세요')))}>{made.length ? `없는 포즈 ${missing.length}개 그리기` : `포즈 ${data.poseList.length}개 그리기`}</Action>}
          {running && <span className="muted">그리는 중 — 완성된 것부터 아래에 나타납니다 ({running.result?.made?.length || 0}장 완성)</span>}
        </div>
        <div className="posegrid">
          {data.poseList.map(([id, name]) => {
            const p = data.poses[id];
            return (
              <div key={id} className={`posecard${p?.approved ? ' on' : ''}`}>
                <div className="poseimg">{p ? <img src={img(poseFile(id), p.at)} alt={name} /> : <span className="muted">아직 없음</span>}</div>
                <div className="posename"><b>{name}</b>{p?.approved && <span className="muted">· 승인됨</span>}</div>
                {p && <div className="row" style={{ gap: 6 }}>
                  <Action run={() => approve(id, !p.approved)}>{p.approved ? '승인 취소' : '승인'}</Action>
                  <Action busy={Boolean(running)} run={() => make([id])}>다시 그리기</Action>
                </div>}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
  return canMake ? (
    <>
      {intro}
      <CharMake data={data} startJob={startJob} approved={approved} top />
      <details className="voice look">
        <summary>캐릭터·포즈 관리 <span className="muted">· {data.name} · 포즈 승인 {approved.length} / {data.poseList.length}</span></summary>
        <div style={{ marginTop: 14 }}>{setup}</div>
      </details>
    </>
  ) : (
    <>
      {intro}
      {setup}
      <CharMake data={data} startJob={startJob} approved={approved} />
    </>
  );
}

// 도구 → mp3·mp4 추출기: 유튜브 주소 → 소리(mp3) 또는 영상(mp4)을 이 PC(data\downloads)에 받아 둔다.
// 같은 와이파이의 휴대폰에서도 열어 '내 기기에 저장'으로 받는다(브라우저 다운로드)
const fmtSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}GB` : `${Math.max(0.1, n / 1e6).toFixed(1)}MB`);
function Extractor({ jobs, startJob }) {
  const dialog = useDialog();
  const [url, setUrl] = useState('');
  const [format, setFormat] = useSticky('extract-format', 'mp3');
  const [list, load] = useApiData('/api/extracts');
  const [playing, setPlaying] = useState(null);
  const mine = jobs.filter((j) => j.type === 'extract');
  const running = mine.filter((j) => j.status === 'running');
  const failed = mine.filter((j) => j.status === 'failed').slice(0, 3);
  const finished = mine.filter((j) => j.status !== 'running').length;
  useEffect(() => { load(); }, [load, finished]);
  const start = async () => {
    if (!url.trim()) throw new Error('유튜브 주소를 넣어 주세요');
    await startJob({ type: 'extract', url: url.trim(), format }, { stay: true });
    setUrl('');
  };
  const remove = async (x) => {
    const ok = await dialog.confirm({ title: '이 파일을 지울까요?', message: `「${x.title}」\n이 PC의 휴지통으로 옮깁니다.`, ok: '휴지통으로' });
    if (!ok) return;
    await post('/api/extracts/delete', { id: x.id });
    if (playing === x.id) setPlaying(null);
    await load();
  };
  const fileUrl = (x, dl) => `/api/extracts/file?id=${encodeURIComponent(x.id)}${dl ? '&dl=1' : ''}`;
  return (
    <>
      <Head title="mp3·mp4 추출기" desc="유튜브 주소를 넣으면 소리(mp3)나 영상(mp4)으로 받아 둡니다. 휴대폰에서 열어도 '내 기기에 저장'으로 받을 수 있습니다" />
      <section className="panel" data-tour="extract-form">
        <label className="field"><span>유튜브 주소</span>
          <input className="topic" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoComplete="off" placeholder="https://youtu.be/...  또는  youtube.com/shorts/..." />
        </label>
        <div className="field"><span>형식</span>
          <div className="segment" role="group" aria-label="형식">
            {[['mp3', 'mp3 · 소리만'], ['mp4', 'mp4 · 영상']].map(([id, name]) => <button key={id} type="button" className={format === id ? 'on' : ''} onClick={() => setFormat(id)}>{name}</button>)}
          </div>
          <small>{format === 'mp3' ? '가장 좋은 음질로 소리만 받습니다' : '휴대폰에서도 열리는 형식(H.264, 1080p까지)으로 받습니다'}</small>
        </div>
        <div className="row" style={{ marginTop: 6 }}>
          <Action primary big run={start}>추출하기</Action>
          <span className="muted">긴 영상은 몇 분 걸립니다. 내 영상이나 쓸 권한이 있는 영상만 받아 주세요.</span>
        </div>
      </section>
      {(running.length > 0 || failed.length > 0) && (
        <section className="panel">
          {running.map((j) => <div key={j.id} className="row extract-job"><span className="status running"><span className="spin" aria-hidden="true" />받는 중</span><span className="pill soon">{j.input.format}</span><span className="muted clamp">{j.input.url}</span></div>)}
          {failed.map((j) => <div key={j.id} className="row extract-job"><Status status="failed" /><span className="pill soon">{j.input.format}</span><span className="muted clamp">{j.error}</span></div>)}
        </section>
      )}
      <section className="panel" data-tour="extract-list">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <h2 className="panel-title" style={{ margin: 0 }}>받은 파일 {list?.length ? <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>{list.length}개</span> : null}</h2>
          <Action run={() => post('/api/extracts/open', {})}>PC에서 폴더 열기</Action>
        </div>
        {list?.length ? (
          <div className="extract-list">
            {list.map((x) => (
              <div key={x.id} className="extract-item">
                <div className="info">
                  <div className="title-cell">{x.title}</div>
                  <div className="sub"><span className="pill soon">{x.format}</span> {fmtSize(x.size)} · {when(x.at)}</div>
                </div>
                <div className="actions-row">
                  <a className="btn primary" href={fileUrl(x, true)} download={x.file}>내 기기에 저장</a>
                  <button type="button" className="btn" onClick={() => setPlaying(playing === x.id ? null : x.id)}>{playing === x.id ? '닫기' : x.format === 'mp3' ? '들어 보기' : '보기'}</button>
                  <Action danger run={() => remove(x)}>삭제</Action>
                </div>
                {playing === x.id && (x.format === 'mp3'
                  ? <audio className="extract-player" controls autoPlay src={fileUrl(x)} />
                  : <video className="extract-player" controls autoPlay playsInline src={fileUrl(x)} />)}
              </div>
            ))}
          </div>
        ) : <Empty title={list ? '아직 받은 파일이 없습니다' : '불러오는 중'}>{list ? '위에 유튜브 주소를 넣고 추출하기를 눌러 보세요.' : ''}</Empty>}
      </section>
    </>
  );
}

// 곧 나와요: 준비 중인 자동화 셋을 한 화면에. 카드를 누르면 '돌아가면 이런 모습' 미리보기
const SOON = [
  ['insta', '인스타 자동화', '만든 글·숏폼을 인스타그램 게시물·릴스로 바꿔 올립니다.'],
  ['threads', '스레드 자동화', '만든 글을 스레드(Threads)에 맞는 짧은 글로 바꿔 올립니다.']
];
function Soon() {
  const [show, setShow] = useState(null);
  return (
    <>
      <Head title="곧 나와요" desc="준비 중인 자동화 기능입니다. 카드를 누르면 완성되면 어떤 모습일지 미리 볼 수 있습니다" />
      <div className="soon-grid">
        {SOON.map(([id, name, desc]) => (
          <button key={id} type="button" className="panel soon-card" onClick={() => setShow({ id, n: Date.now() })}>
            <Emoji name={SPLASH[id].emoji} size={36} />
            <b>{name}</b>
            <span className="muted">{desc}</span>
            <span className="pill soon">준비 중</span>
          </button>
        ))}
      </div>
      {show && <Splash key={show.n} id={show.id} force />}
    </>
  );
}
