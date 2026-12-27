# CLAUDE.md — 공방-콘텐츠파일럿 (Gong-Bang contentpilot) 인수인계

이 문서는 이 저장소에서 작업하는 Claude Code(또는 사람)를 위한 인수인계 문서다. 사용자 안내는 `README.md`를 본다.

## 1. 무엇인가

네이버 블로그 운영을 돕는 **로컬 관리 페이지** (`http://localhost:5999`, Windows 전용).

- **글 생성하기**: 주제·참고 링크·요청사항·사진/참고 자료(PDF·HTML 등)를 주면 `codex` 또는 `claude` CLI가 백그라운드에서 글(HTML + meta.json + 이미지)을 쓴다. 대화 기록은 남기지 않는다(`--ephemeral` / `--no-session-persistence`).
- **임시저장**: 전용 크롬 프로필(headless)로 네이버 글쓰기 화면을 열어 본문·이미지를 넣고 저장만 누른다. 발행은 안 한다.
- **숏텐츠**: 네이버 검색 숏텐츠를 30분마다 모아 보여 주고, 골라서 바로 글쓰기.
- **핫 키워드**: 크리에이터 어드바이저 트렌드 → 주제별 인기유입검색어(어제 기준)를 받아 보여 주고, 골라서 바로 글쓰기.
- **숏폼**: 지금은 **썰**만 있다(주제/붙여 넣은 글 → AI 대본 → 장면 실사 사진 → 감정 TTS + 무대(HTML) 프레임 캡처 → ffmpeg로 세로 영상). 나머지 숏폼은 2026-11-30에 지웠고 사용자가 다시 설계해 온다.
- **글 목록 / 작업 로그 / 설정**, 화면별 사용 안내(투어), 작업 끝나면 Windows 알림.

출력 형식은 블로그 작업 폴더의 규칙을 따른다: `<블로그 폴더>\<분류>\YYYYMMDD-주제\{주제.html, meta.json, 게시안내와-검증메모.md, assets\*.webp}`.
원래 사용자 블로그(D:\BLOG\Oducki, 분류 A|B|C)에서 시작했지만 **지인에게 공유할 도구라 특정 블로그에 맞추지 않는다** — 분류는 폴더에서 찾고, 글쓰기 규칙은 그 폴더의 `AGENTS.md`를 AI가 읽는다.

## 2. 구조

| 파일 | 역할 |
|---|---|
| `server.mjs` | 진입점. 127.0.0.1:5999. `/api/*`는 직접 처리, 나머지는 Next 핸들러. 작업 큐(write·draft·discover·shorts·render·scrape), 숏텐츠/핫 키워드 스케줄러, 알림 |
| `app/page.jsx` | 화면 전체(메뉴·각 페이지 컴포넌트). JSX, TypeScript 아님. 오래 걸리는 버튼은 `<Action track="이름">` — 진행 중 목록이 컴포넌트 밖(`pending`)에 있어 메뉴를 옮겨도 스피너가 유지된다. 서버가 아는 진행 중(`busy`, `loggingIn`)은 `busy` prop으로 |
| `app/tour.jsx` | 화면별 사용 안내(스포트라이트 투어). `TOURS`, `TOUR_OF_TAB` |
| `app/dialog.jsx` | 커스텀 confirm/alert (`useDialog()`). 브라우저 기본 alert/confirm 쓰지 않는다 |
| `app/globals.css` | 라이트 테마 고정, SUIT 폰트, 토큰은 `:root` |
| `ai.mjs` | `runAI(config, engine, prompt, {cwd, log})`. 프롬프트는 stdin, codex는 `-o` 파일로 최종 답만 받는다. `lastJson()` |
| `naver.mjs` | playwright-core + 네이버 계정마다 전용 프로필(`data/` 아래 폴더, 계정의 `profile`). 세션 확인·로그인 창·화면 읽기·핫 키워드·임시저장. 모든 브라우저 작업은 `exclusive` 큐 한 줄(다른 계정 프로필이 오면 닫고 다시 연다) |
| `shortents.mjs` | 숏텐츠 수집(로그인 불필요한 JSON + 분류별 검색 HTML), 저장소 갱신, 비슷한 글 찾기(`similarPost`) |
| `ytdl.mjs` | yt-dlp 실행(winget 설치 위치 찾기)·mp3·mp4 추출기(`extract`, `extractArgs`), `youtubeUrl` |
| `video.mjs` | 숏폼(썰) 렌더러. 감정 톤(`TONES`), 문장별 음량 측정 후 맞춤, Edge TTS(무료)·ElevenLabs·Google, 이어 붙인 뒤 -14 LUFS(`joinScenes`) |
| `notify.mjs` | PowerShell WinRT 토스트 알림 |
| `assets/stage.html` | 숏폼 무대: `renderAt(t)` 순수 함수를 CDP로 프레임 캡처 |
| `vendor/` | Naver-Blog-Helper-Extension의 `html.js`, `driver.js` 복사본(에디터 주입) |
| `source.mjs` | 블로그 폴더 연결: `gongbang.json` 읽기(이름·착용 모델 폴더·썸네일 지시), 구글 드라이브에서 폴더 찾기, 임시저장 표시(글 `meta.json`의 `draft`) |
| `model/g/` | 착용 모델 **서아**의 예전 위치. 지금은 블로그 폴더의 `model/서아`(gongbang.json `model`). 연결 파일이 없는 폴더에서만 쓰는 대비책 — 드라이브로 바꾼 뒤 `server.mjs OLD_MODEL`과 함께 지운다 |
| `characters/babaki/` | 공방 공용 캐릭터 **빠박이**(롱폼 고정 주인공): `hero.json`(이름·성격·외형 영어)·`ref.png`(기준 시트)·`빠박이-설정.md`(설정·규칙·채널 주소)·`channel/`(유튜브 배너). 블로그 작업 폴더가 아니라 저장소에서 관리한다. **오덕이(블로그 마스코트)와 별개** |
| `*.check.mjs` | `npm run check`로 도는 자체 검사(assert) |
| `start.cmd` | 5999 서버 종료 → `npm run build` → 최소화로 서버 실행 → 브라우저 열기 |

계정(`config.json`): `accounts[]` = `{id, service: naver|instagram|threads, name, blogId|handle, profile·folder(네이버만)}`, `defaultNaver` = 기본 네이버 계정(핫 키워드·임시저장 기본값). 작업 폴더 = 계정의 `folder` 또는 `config.blogRoot`(기본 작업 폴더) — `server.mjs` `rootOf()`/`curRoot()`/`allRoots()`. 기본 계정을 바꾸면 대시보드·글 목록·추천·숏폼이 그 계정 폴더를 본다. 글 생성·글 목록은 계정을 골라 그 폴더로. 설정 → 계정 관리에서만 바꾼다(`/api/accounts*`, `/api/config`는 계정 키를 무시). 비밀번호는 받지 않는다. 예전 단일 계정(`data/chrome-profile`, `config.blogId`)은 서버 시작 때 `naver-1`로 자동 이전.

영상 결과물(`output/`, 안내 문서 `output/README.md`만 git에): `빠박이/롱폼`·`빠박이/숏폼`·`쇼츠썰`·`쇼츠걸그룹`·`쇼츠웃긴동영상` 아래 `<날짜>-<주제>` 폴더. `server.mjs` `OUTPUT`·`LONGFORM()`·`PPSHORTS()`·`SHORT_FOLDERS`(shorts-kinds.mjs). 영상 작업은 블로그 폴더가 없어도 돈다.

데이터(`data/`, git 제외): `chrome-profile/`(이전된 첫 네이버 계정), `profiles/<계정 id>/`(새로 추가한 네이버 계정 로그인), `jobs.json`, `logs/`, `state.json`, `shortents.json`, `hotkeywords.json`, `discover.json`, `server.log`.

## 3. 다른 PC에서 이어서 개발하기

1. 준비: Windows, Node.js 20+, Google Chrome, Git. AI 엔진은 하나 이상:
   - codex: `npm i -g @openai/codex` 후 `codex login`
   - claude: Claude Code 설치(`claude` 명령)
2. 받기: `git clone https://github.com/YimJunsu/Gong-Bang-contentpilot.git` → 폴더에서 `npm install`
3. 실행: `start.cmd` 더블클릭. 첫 실행 때 `config.json`이 `config.example.json`에서 자동 생성된다.
4. 화면 → 설정: **블로그 작업 폴더**(예: `D:\BLOG\Oducki`, 이 폴더는 git에 없으니 따로 옮겨야 함), 크롬 경로가 다르면 `config.json`의 `chromePath` 수정.
5. 설정 → **계정 관리** → 네이버 계정 추가 → **로그인 창 열기** → 뜬 크롬에서 직접 로그인(**로그인 상태 유지** 체크). 로그인 프로필은 PC마다 새로 만든다 — 다른 PC의 `data/`를 복사해 오지 않는다.
6. 개발 루프: 코드 수정 → `npm run check` → `start.cmd`로 재시작(항상 다시 빌드). 화면만 볼 땐 `.claude/launch.json`의 `ui-preview`(5998, `next start`)로 띄우고 `/api`는 fetch를 가짜로 바꿔 확인했다. 개발 모드(`npm run dev`)는 `http://localhost:5999`로 열 것 — `127.0.0.1:5999`로 열면 화면 스크립트가 붙지 않아 메뉴가 안 눌린다(2026-10-20 확인, 같은 와이파이 접속을 만들 때 다시 볼 것).

## 4. 지켜야 할 것 (사용자 요구·결정)

- **대답·화면 문구는 한국어.** 기술 용어 남발 말고 쉬운 말.
- **블로그 비종속**: A/B/C 같은 분류·경로를 코드에 박지 않는다.
- **공방은 도구, 블로그 폴더는 소스**(2026-12-27 사용자 결정): 블로그마다 다른 것(마스코트·착용 모델·썸네일 방식)은 코드가 아니라 그 폴더의 `AGENTS.md`와 `gongbang.json`에 둔다. `gongbang.json`이 없어도 기본값으로 돌아야 한다. 블로그 폴더는 구글 드라이브일 수 있으니 첨부·상품 사진·AI 중간 파일은 `data/work/`에만 두고, 로그인·API 키·`config.json`은 드라이브에 올리지 않는다.
- **블로그 폴더는 글쓰기 전용, 영상은 저장소 `output\`**(2026-12-06 사용자 결정): 오덕이 등 블로그 작업 폴더 아래에 영상(빠박이 롱폼·쇼츠, 썰, 나중의 걸그룹 직캠·웃긴 영상 쇼츠)을 만들지 않는다. 새 영상 종류도 `output\<종류>\<날짜>-<주제>`로. 예전 `Oducki\shorts`의 영상은 이날 output으로 옮겼고(빈 연예인 폴더는 휴지통) `data/jobs.json` 경로도 바꿨다.
- **빠박이는 공용, 오덕이와 다른 존재**(2026-12-06 사용자 결정): 빠박이의 모델 설정·규칙·기준 그림은 특정 블로그 폴더(예: D:\BLOG\Oducki)에 두지 않고 이 저장소 `characters/babaki/`에 둔다. 오덕이와 설정·그림을 섞어 쓰지 않는다.
- **codex는 PC별 개인 설정에 끌려가지 않게**(2026-12-15): 앱의 codex 호출은 `engines.codex`의 `--ignore-user-config`와 `codexEffort`(기본 `medium`)로 돌린다. 이게 없으면 그 PC의 `~/.codex/config.toml`(model·`model_reasoning_effort`·`service_tier`·플러그인·훅)이 그대로 적용돼 PC마다 사용량이 크게 다르다. 설정에서 `codexEffort`를 비우면 모델 기본값(거의 생각 안 함)이 된다.
- **보안**: 네이버 비밀번호·쿠키·세션 값을 코드가 다루거나 출력하지 않는다(로그인은 사람이 직접). 기본은 로컬 전용, `lanHost`를 설정하면 지정한 LAN IP도 허용한다(2026-11-04 사용자 요청. PC마다 다르다 — 다른 PC 192.168.10.122, 이 PC 192.168.0.123. 와이파이가 '개인'이면 방화벽에 5999 Private 허용 규칙 필요). `network.mjs`의 Host·Origin 검사, GET 이외 `x-bh: 1` 헤더, 이미지·폴더 열기·삭제의 블로그 폴더 제한을 유지한다. 삭제는 휴지통으로, confirm 후.
- **UI 취향**: 라이트 테마 고정, SUIT 폰트, 이모지는 Fluent 3D(`public/emoji`)를 필수인 곳에만(사이드바엔 없음). 버튼에 "처리 중…" 글자 금지 — 필요하면 `Action loading`(스피너, 폭 유지). 알림·확인창은 전부 `useDialog()`.
- **사용자가 쓸 서버는 Claude 앱(미리보기·터미널)에서 켜지 않는다**: 앱이 업데이트·종료되면 서버와 돌던 글쓰기가 전부 같이 죽는다(2026-12-12 00:56 9편 중단, 로그엔 `codex 종료 코드 1`만 남음). `explorer.exe "<저장소>\start.cmd"`로 켠다. 끄기 전에는 진행 중 작업이 있는지 먼저 본다.
- **나중에 할 일**(지금 하지 말 것): TypeScript 전환, Tailwind 전환 — 기능이 굳은 뒤/공유 직전.
- 작업 원칙: 고치기 전에 관련 파일을 다 읽고, 버그는 재현→증거→수정→재검증. 실제로 돌려 본 것만 "됐다"고 말하고, 못 돌려 본 건 그렇다고 적는다.

## 5. 지금까지 구현·검증 상태 (2026-10-16)

| 기능 | 상태 |
|---|---|
| 글 생성하기(단건) + 참고 링크·요청사항·첨부 | 동작 확인. 숏텐츠 → 이걸로 글쓰기로 이미지 포함 글 생성 확인 |
| 숏텐츠 수집·목록·필터·비슷한 글·새로고침 스피너 | 동작 확인(약 65개/5초) |
| 숏폼(감정 TTS 자연스럽게 재조정 포함) | 렌더 확인, 톤별 음량 목표 ±0.2dB |
| Windows 알림, 글 목록 삭제(휴지통) | 확인 |
| 진행 중 유지·사이드바 로그인 표시·전체 폭 | 숏텐츠 새로고침 중 메뉴 이동 후 복귀 시 스피너 유지·끝나면 목록 갱신 확인. 기본 계정 세션은 서버가 3시간마다(켤 때도) 다시 확인 |
| 글 미리보기 | `/api/postfile/<글 폴더 base64url>/<파일>` — 작업 폴더 안 글 폴더(meta.json)만, CSP로 스크립트 차단, iframe `sandbox=""`. 작업 로그(완료된 글)·글 목록에서 연다 |
| 다시 생성(글·숏폼) | **항상 원래 작업 폴더에서** 한다(결과 폴더가 둘 생기지 않게). 글: '지금 글 고치기'(`reviseDir`, 링크 다시 안 읽음) / '처음부터 다시 쓰기'(`reviseDir`+`rewrite`, 같은 폴더에 덮어쓰고 안 쓰는 이미지 삭제). 원래 폴더 = 결과 폴더 → 고치던 폴더 → 실패한 작업이면 그 작업 시간에 생긴 날짜 폴더, 여럿이면 작업 로그에 가장 많이 나온 폴더(`server.mjs postDirOf`, 2026-12-12 실패 9편으로 찾기 확인). 없을 때만 새 폴더. 다시 쓴 글은 임시저장 표시를 지운다. 폴더 찾기는 임시 폴더로 검사함, 실제 AI 재실행은 미검증 |
| 파일 첨부 | 여러 번 골라도 누적·끌어다 놓기·×로 빼기. 글 생성하기는 draft 상태에 있어 메뉴를 옮겨도 유지 |
| codex 생각 깊이 | 설정 → AI. `-c model_reasoning_effort=…`(ai.mjs `EFFORTS`). 짧은 프롬프트로 적용 확인. 글 한 편 기준 시간 단축 폭은 미측정(2026-10-17 xhigh 기준 12.5분 = 규칙·검색 3.5분 + 이미지 3.5분 + webp·검증 수정 5분 + 임시저장 15초) |
| 실제 이미지(외부 이미지) | 내 사진이 없으면 자동으로 `imageMode=real`(공식 사진·캡처 먼저), 있으면 `auto` — 화면 선택지는 없앰(2026-10-18 사용자 결정, 이슈형 구분도 없앰). 참고 링크를 읽을 때 이미지 후보(og:image + 400×250 이상 `<img>`, 최대 12개, `naver.scrape(..., {withImages})`)를 모아 프롬프트로 넘긴다. 유튜브는 공식 썸네일만(댓글 이미지 제외, 장면 캡처·영상 다운로드는 안 함). 규칙 `IMAGE_RULES`: 공식 배포·인용만, 통신사·언론사 사진·비공식 인물 사진 금지, 캡션 끝 출처 한 줄, 검증 메모 `이미지 출처` 표 + `meta.json` `image_sources`. 후보 수집은 롯데잇츠·유튜브로 확인, 실제 글에 쓰이는지는 미검증 |
| 공식 유튜브 장면 캡처 | 설정 → 이미지 `videoCapture`(기본 꺼짐). AI가 `POST /api/youtube/frames?url=&t=12:30,33:10&dir=<글폴더>\assets`를 curl로 부르면 `naver.youtubeFrames()`가 영상 페이지를 열어 그 시점 플레이어 화면만 PNG로 저장(영상 파일 안 받음, 광고 대기, 플레이어 UI 숨김), 채널명은 YouTube oEmbed. 꺼짐 403·작업 폴더 밖 거절·영상 길이 초과 처리까지 확인 |
| 링크 카드·유튜브 삽입 | HTML `<div class="oglink" data-url>` / `<div class="embed" data-url>` → `html.js`가 자리표시 → `driver.js` `PASTE_LINK`가 주소를 붙여넣어 네이버가 만든 서명된 oglink/oembed 컴포넌트를 받아 끼운다(카드 직후 붙여넣기는 글자로 들어갈 때가 있어 3번까지 재시도). 글쓰기 화면에서 저장 없이 적용·화면 확인 |
| 훅(후킹) | 블로그 규칙이 없는 폴더용 `HOOK_RULES`(제목·도입 첫 문장·소제목·섹션 연결), 숏폼 대본 첫 3초 훅 유형. 오덕이 폴더 규칙에도 반영(아래) |
| 블로그 폴더 없음 | 글 생성·숏폼·추천·업로드를 시작 전에 막음(이 PC는 `blogRoot`가 비어 글 생성이 실패하던 것으로 추정) |
| 계정 관리(네이버 여러 개·인스타·스레드) | 추가·수정·기본 지정·삭제(프로필 휴지통)·이전 API와 화면에서 확인. 계정별 실제 로그인·임시저장은 미검증. 인스타·스레드는 이름·아이디 저장만 |
| 네이버 로그인 | 확인. 로그인 창이 닫힐 때 세션 쿠키가 사라지던 문제 → 메모리로 넘겨 줌(`naver.mjs` `closeCtx`/`carried`). 서버 재시작 후에도 유지하려면 '로그인 상태 유지' 필요 |
| 핫 키워드 | 실데이터 수집 확인(2026-12-12, 30개 주제·600개·27초). 자정 이후 네이버 집계 전에는 어제 자료가 비어 실패하던 것 → `category-inflow-ranks`가 빈 목록이면 "이전 기간 조회"를 눌러 최대 3일 앞까지 찾는다(화면 날짜는 실제 자료 날짜). 어드바이저 `/api/v6/trend/category`는 화면 JS가 서명 헤더를 붙여서 직접 호출 불가(401) → `naver.hotKeywords()`가 트렌드 화면을 열고 swiper(`.u_ni_search_swiper`)를 `slideTo`로 넘기며 응답을 가로챈다. 응답: `data[].{category, queryList[].{query, rank, rankChange}}`, rankChange 0=변동없음/±=오르내림/null=new |
| 대시보드 '수집하고 추천받기'(discover) | 핫 키워드 + 숏텐츠 → AI 추천. 수정 후 실사용 미검증 |
| 네이버 임시저장 | 동작 확인(2026-10-17): 글 생성("다 쓰면 임시저장까지") 4편이 기본 계정으로 에디터 주입·이미지 업로드·저장 클릭까지 성공, 사용자가 네이버에서 확인. 저장 대상은 계정의 블로그 아이디 |
| 숏폼 폴더·업로드 글 (2026-11-15) | 새 편은 `output\<분류>\<날짜>-<업로드 제목>`(2026-12-06부터 저장소 output, 처음엔 블로그 폴더 shorts)(지금 분류는 `썰`뿐). 처음엔 주제로 만들고 대본이 나오면 업로드 제목으로 이름 바꿈(`server.mjs settleShortDir`). 폴더 안 `업로드-제목·설명.txt` = 영상 제목·설명·해시태그, 대본 고치기·다시 렌더 때 다시 씀. 프롬프트마다 `UPLOAD_RULE` |
| 숏폼 = 썰만 (2026-11-30) | 사용자: 숏폼은 처음부터 다시 설계해 온다 → 썰과 mp3·mp4 추출기만 남기고 지움. 지운 것: ① 연예인 핫·② 웃긴 영상(클립, `clip.mjs`·`assets/clip.html`)·자동 만들기(`autoshorts.mjs`)·급상승 화제(`celebtrend.mjs`)·정보(reel topic)·내 자료(job `shorts`)·캐릭터(`character*.mjs`·`assets/character.html`), 설계·시안 문서, 만든 영상(`Oducki\shorts` 연예인·꿀잼·썰 21편, 휴지통). 남은 썰: 화면 `SsulPage`(+`SsulForm`), job `reel`(썰만) → `reel.mjs ssulPrompt` → codex 실사 사진 → `video.mjs renderShort`, 꾸미기 `ssul-photo`, 폴더 `output\쇼츠썰\<날짜>-<업로드 제목>` + `업로드-제목·설명.txt`(`settleShortDir`), 만든 영상 목록·대본 고치기·다시 렌더(`render`, 예전 clip/character 대본은 거절). 예전 작업 기록(clip 등)은 다시 실행 불가 안내. 레퍼런스 분석 `docs/숏폼-레퍼런스-분석.md`·`data/refs/`는 다시 설계용으로 남김. 지운 뒤 check·build·화면(썰·만든 영상·추출기)·지운 API 404 확인, 썰 실제 생성은 다시 안 돌려 봄 |
| 메뉴 정리 (2026-11-20, 숏폼 2026-11-30) | 블로그(주제 찾기=핫 키워드+숏텐츠 탭·글 쓰기·글 자동화·오늘의 상품·글 목록·체험단·댓글 답방) / 빠박이(롱폼·쇼츠·만든 영상) / 숏폼(썰 만들기·만든 영상) / 도구 / 곧 나와요(준비 중 셋 합침)·작업 로그·설정. 예전 탭 id는 `OLD_TAB`으로 새 화면에(예전 숏폼 탭은 전부 썰 만들기로) |
| mp3·mp4 추출기 (2026-11-21) | 도구 메뉴. 유튜브 주소 → job `extract` → yt-dlp(`ytdl.mjs extract`) → `data/downloads/<작업 id>/제목.mp3|mp4` + meta.json. mp4는 H.264+AAC 1080p까지. `/api/extracts/file?id=&dl=1`로 휴대폰도 브라우저 다운로드, 삭제는 휴지통. "Me at the zoo"로 mp3·mp4 받기·다운로드 헤더·폰 폭 화면 확인 |
| 주제 찾기 글 임시저장·라벨·해시태그 (2026-11-25) | 핫 키워드·숏텐츠 '바로 쓰기'가 `draft: false`로 고정돼 임시저장을 안 하던 것 → `draft: true`(기본 네이버 계정). 임시저장이 실패해도 글 폴더는 `job.result`에 남음. 화면 두 곳이 보내는 값은 요청을 가로채 확인, 실제 글 생성→저장은 미실행. 오덕이 규칙: 썸네일 위 `post-label`(A `오덕이가 알려줌` / B `오늘의 상품` / C `오덕이의AI,IT활용`, 왼쪽), 해시태그 위 구분선, 해시태그 가운데 — md 4개 + 검증기(`created_at` 2026-11-25부터만), 원본 `_config/legacy/20261125-라벨·해시태그-개정전`. 글 사본으로 검증기·네이버 변환(vendor/html.js) 확인. C 라벨은 `오덕이의AI,IT활용`(청록). 오덕이 `A/AGENTS.md`가 11-22 이전에 없어져(원인 미확인) 2026-11-25 대화 기록으로 되살림 |
| 글 자동화 (2026-12-01) | 메뉴 블로그 → 글 자동화. `autopost.mjs`(순수 로직)+`autopost.check.mjs`, `server.mjs` job `autopost`·1분 시계(`autopostTick`)·`/api/autoposts*`, 화면 `AutoPosts`. 시각마다 계정·요일·분류·출처·편 수를 따로 정하는 스케줄 + '지금 한 편' 버튼. 핫 키워드·숏텐츠 후보 → AI가 주제 선택(이미 쓴 글·최근 주제 제외) → `write` 작업(`draft:true`) → meta.json `auto:true`. 임시저장까지만(발행은 사람). 스케줄·기록은 `data/autopost.json`(config 아님). 하루 상한(계정별, 기본 2)은 스케줄 실행에만, 연속 3번 실패 시 그날 멈춤, 꺼져 있던 시각은 건너뜀. 설계 `docs/superpowers/specs/2026-12-01-글-자동화-design.md`. 자체 검사·빌드·API·화면 렌더 확인, **실제 AI 주제 선택→글 생성→임시저장은 미검증** |
| 글 자동화 사용 확인·개선 (2026-12-01) | 사용자가 '지금 한 편'으로 실제 글 생성 확인. 이어서: 수동 버튼에 편 수 선택(1~5, `autopost.clampManual`), 핫 키워드 후보 합치기(같은 키워드가 여러 주제에 있으면 하나로 + "N개 주제에서 동시 등장", `autopost.candidates`). 후보 데이터는 실제 어드바이저 인기유입검색어(30개 주제)·숏텐츠로 확인 — 핫 키워드 수집은 이 PC에서 동작 |
| 오늘의 상품 (2026-12-01) | 메뉴 블로그 → 오늘의 상품. 쿠팡 링크 + 한줄 소감(+옵션, '직접 써 봤어요', Ctrl+V로 붙인 캡처 최대 4장)을 상품 줄로 여러 개 넣고 **차례로** 글 생성·임시저장. `products.mjs`(줄 검증·쿠팡 주소 판별·글쓰기 지시 `productNotes`)+`products.check.mjs`, `server.mjs` job `products`(줄마다 `write` 작업, 앞 줄이 실패해도 다음 줄), 화면 `Products`. **서버의 화면 읽기는 쿠팡에서 `Access Denied`**(2026-12-01 확인, 우회하지 않음) → 쿠팡 링크는 `links`로 넘기지 않고 요청사항에 적어 **글 쓰는 AI가 직접 열게** 하고, 못 열면 캡처로 보충, 둘 다 없으면 `FAIL:` 한 줄로 실패(`write`가 이를 바로 실패 처리). 글 첫 줄 파트너스 고지 문구 + 글 끝 링크 카드(`oglink`)를 자동으로 넣는 지시, 다른 구매자 후기 캡처는 본문에 싣지 않음, 안 써 본 상품은 경험 단정 금지. 소연이 착용샷은 폴더 규칙(`지식파일-착용모델.md`)대로 AI가 만듦(앱 코드는 분류·모델 이름을 박지 않음). 설계 `docs/superpowers/specs/2026-12-01-오늘의상품-design.md`. 자체 검사·빌드 확인, **실제 쿠팡 링크 열기·착용샷·임시저장은 미검증** |
| 롱폼 (2026-12-03) | 메뉴 빠박이 → 롱폼 + 빠박이 → 만든 영상(2026-12-06 숏폼에서 옮김). 고정 주인공 "빠박이"(푸근한 빡빡이 아저씨+작은 콧수염, 3D 캐릭터 + 사실적 시네마틱 배경 한 화풍) 등록 → 분야·주제·길이(짧게 6/보통 10/길게 15분)·말투·편 수 → 대본(**챕터별**: 쓰기 → 말투 검수·다듬기 최대 2번 → 낭독 편집 한 번, `longform-run.mjs composeChapter`) → 장면(AI는 문장 번호 범위만 정하고 나레이션은 원문 그대로) → 그림(codex 이미지 생성, 기준 시트를 `-i` 참조로, 한 번에 4장·동시 2개) → 음성(Edge InJoon +12%, 기존 `buildVoice`) → 장면 클립(켄번스+ASS 자막, 글꼴 검은고딕) → `joinScenes` → 제목·썸네일(Chrome HTML 합성)·설명(타임스탬프+"창작 스토리텔링" 문구). 파일: `longform.mjs`(순수)·`longform-render.mjs`·`longform-run.mjs`·`longform.check.mjs`, `server.mjs` job `longform`·`/api/longform*`, 화면 `Longform`·`LongBoard`. 저장 `output\빠박이\롱폼\<날짜>-<주제>\`(script.md·scenes.json·images·audio·final.mp4·thumbnail·meta.json·status.json·input.json), 주인공 빠박이는 공방 공용이라 이 저장소 `characters/babaki/`(2026-12-06, 블로그 폴더에서 이동·오덕이와 별개). 단계마다 산출물을 남겨 같은 폴더로 **이어서 만들기**(다시 하기=이어서). **말투 검수 `toneReport`**: 어미 비율(말투별)·문장 길이·숫자 밀도·번역투·접속부사·감정 직접 서술·상투 비유·읽기 어려운 표기, 이름으로 문장 반복, 같은 끝말·짧은 문장 연타, 마지막 챕터 아웃트로 누락. 분당 269자(+0%) → 속도 +12%·글자 수 1,800/3,000/4,500으로 보정. 설계 `docs/superpowers/specs/2026-12-03-롱폼-design.md`. **시험 길이 `mini`(UI에 안 나옴)로 끝까지 2번 실제 실행 확인**(스크립트 1번·서버 작업 경로 1번, 6~7장면 1:34 영상·썸네일·업로드 문구), 이어서 만들기·글꼴 동시 복사 EBUSY 버그 수정 확인. **보통(10분) 길이 전체 생성, 그림 40장 규모의 시간·ChatGPT 이미지 한도, BGM(곡 없음)은 미검증** |
| 빠박이 메뉴 (2026-12-06) | 사용자 결정: 유튜브 채널 **시간도둑 빠박이**(https://www.youtube.com/@timethief_ppabaki, 인스타 https://www.instagram.com/ppabaki.official/) 전용 묶음. 롱폼(`longform`, 탭 id 그대로)·쇼츠(`ppshorts`, '빠박이가 알려줌' 궁금증 풀이 세로 영상 — **준비 중 화면만**, 설계 전)·만든 영상(`pplist`, 지금은 롱폼 목록 `LongBoard`). 주인공 칸은 공용 `HeroPanel`(롱폼·쇼츠, 채널 링크 `PP_CHANNELS`). 숏폼 묶음은 캐릭터 없는 영상(썰, 나중에 연예인 핫·웃긴 영상)용 — 숏폼 → 만든 영상은 썰만. 이름 표기 **빠박이**로 통일(`hero.json`·설정 문서·검사 문장, 폴더 `babaki`는 그대로). check·build·화면(메뉴·세 화면·주인공 이름·채널 링크) 확인. 사용자가 타입캐스트 TTS 결제 중 — 연동은 아직 |
| 빠박이 쇼츠 (2026-12-06) | 메뉴 빠박이 → 쇼츠(`PpShorts`) + 만든 영상 → 쇼츠 탭(`PpShortBoard`). **움직이는 만화(A안)**: 상황 한 줄 → 대본(커뮤니티 썰 말투·첫 대사 `좋소 직장인 30대 빠박이씨.` 고정·후킹/반전/댓글 유도, 업로드 문구 유튜브 제목·설명(GEO 문장)·해시태그·인스타 캡션·커버) → codex 그림(기준 시트 `-i`, 화면 속 장면은 얼굴 없는 가상 댄서 insert) → 타입캐스트 배역별 목소리(빠박이=롱폼 목소리, 조연 `SIDE_VOICES`) → sharp 프레임 합성(펀치 줌·흔들기·효과음)+ASS 자막(아래 Cafe24 Ssurround, 위 제목 Gmarket Sans 흰 글자·배경 없음·첫 2초만), 자막 싱크는 silencedetect로 말하는 구간에만 배분 → `joinScenes` -14 LUFS. 파일 `ppshorts.mjs`(순수)·`ppshorts-render.mjs`·`ppshorts.check.mjs`, job `ppshort`(이어서 만들기=같은 폴더), `/api/ppshorts*`. 저장 `output\빠박이\숏폼\<날짜>-<제목>\`(script.json·images·audio·final.mp4·업로드-제목·설명.txt·meta.json). 실존 인물·직캠 영상은 안 씀. 카리나 산타 두 편은 스크래치 도구로 만들어 사용자 만족 → 같은 설정을 앱으로 옮김. check·build·화면(만들기·목록 2편·영상 Range 재생) 확인, **앱 job으로 새 편 생성은 아직 안 돌려 봄** |
| API 키 보관·타입캐스트 (2026-12-06) | 사용자 요청: 설정 → **API 키** 칸(타입캐스트·ElevenLabs·Google). 값은 `data/keys.json`(git 제외)에만, 화면·API는 '저장됨 · 끝 4자리'만(`keys.mjs publicView`), 예전 `config.tts`의 키는 켤 때 옮기고 config에서 지움(`migrate`), `/api/config`는 키 필드를 버림. `ttsOptions()`가 보관함 키를 끼워 넣는다. 타입캐스트(`video.mjs speakTypecast`, POST api.typecast.ai/v1/text-to-speech, ssfm-v31·kor·감정 프리셋, 못 하는 감정은 normal로 다시, 429/5xx 재시도): 롱폼 화면 **목소리** 칸에서 Edge/타입캐스트·목소리 목록(`/api/longform/typecast-voices`)·미리듣기·대사 시험(`voice-test`, 약 50자)·속도, 저장은 `config.longform`. 롱폼은 **음성 단계에 들어갈 때** 목소리 설정을 다시 읽는다. 주제 고르기 실패 시 AI 답을 로그에 남기고 2번 재시도. 실제 키로 목소리 목록(636개)·대사 시험 음성 생성 확인. **키 유지**(사용자 요구): 서버를 다시 켜도 남는지 확인, 쓸 때 임시 파일→이름 바꾸기 + `keys.bak.json` 백업(깨지면 백업에서 읽음), 빈 값 저장으로는 안 지워지고 지우기는 `remove`로만. ElevenLabs 키는 목소리 목록 권한이 없을 수 있어 연결 시험은 짧은 음성 한 번으로. 목소리 배치(2026-12-06): 빠박이 롱폼·쇼츠=타입캐스트, 썰=ElevenLabs(둘 다 무료+출처, 업로드 설명에 `voiceCredit` 줄 자동). 무료 요금제: 월 15,000자, 상업적 이용 불가·출처 표기 |
| 체험단 지도·사이트 늘리기 (2026-12-06) | 사용자 요청: "리뷰노마드처럼 지도로, 데이터가 부족해 보임". **사이트 2→5곳**: 디너의여왕·강남맛집 + 데일리뷰(`dailyview`)·놀러와체험단(`cometoplay`, 방문/배송/기자단 목록 따로)·서울오빠(`seoulouba`, 첫 페이지 GET 뒤 `ajax/list.ajax.php` POST). 서울오빠는 운영정책에 자동 수집 제한 문구가 있어 `restricted: true` — 사용자 결정("로컬로만 쓰니 다 해도 돼")으로 `config.campaignsAllSites`(기본 켜짐)일 때만 robots·약관 검사를 건너뛰고 모은다. 그래도 로그인 필요·CAPTCHA·403/429 차단 우회·브라우저 위장(User-Agent)은 안 함 → 리뷰노트(위장 없이는 공고 1개만 보임)·미블(로그인)·포블로그(약관 무단 수집 금지)·체험뷰·리뷰플레이스(robots)·레뷰는 '원본 바로가기'만. 페이지 상한 30→`MAX_PAGES` 120(예전엔 상한에 늘 걸려 마감된 공고가 안 지워지고 쌓였음), 제목 없는 카드 하나 때문에 디너의여왕 전체가 실패하던 것 → 그 카드만 건너뜀, 폼용 reCAPTCHA 스크립트만 있는 페이지를 차단으로 오인하던 것(데일리뷰) → 실제 확인 화면 표시만 봄. **위치**: 수집 때 사이트별 방문형 최신 상세 `DETAIL_LIMIT` 180개에서 좌표·주소(`parseLocation`), 없으면 주소/시군구를 지오코딩 — 설정 → API 키 `kakao`(카카오 REST, 선택)가 있으면 정확한 주소, 없으면 Nominatim(1.1초 간격·1회 300건, 동 단위)·결과 캐시 `store.geo`/`geoMiss`. 시군구 중심 핀은 '대략 위치'(속 빈 핀). **화면**: 체험단 기본 보기 = 지도(`app/campaign-map.jsx`, Leaflet+markercluster+OSM 타일, 키 없음)/카드/표, 내 위치(브라우저 위치, `localhost`·https에서만)·지도 가운데에서 가까운 순 목록·핀 팝업(사이트·D-day·제공·모집/신청·주소·거리·원본 링크)·배송형/기자단은 '목록에서' 버튼, 카드 정렬 '내 위치에서 가까운 순'(`sort=distance`). **실측**: 모집 중 공고 2,804개(2곳) → 12,051개(디너의여왕 969→3,334·강남맛집 1,835→4,355·놀러와 371·서울오빠 3,448·데일리뷰 543). 지도 핀 약 8,700개(가게 위치 577·대략 위치 8,100여), 위치 확인 전 약 2,000개. check·build·지도(핀·묶음·팝업·가까운 순 목록·콘솔 오류 없음)·설정의 카카오 키 칸 확인. **카카오 키로 정확한 위치 변환, 휴대폰 폭 지도, 내 위치 버튼 실제 허용은 미검증** |
| codex 사용량 한도 초과 (2026-12-15) | 사용자: 회사 PC에서만 몇 개 연속 돌리면 GPT 한도 초과, 집 PC는 같은 양을 해도 괜찮음. **원인(측정)**: 앱이 이 PC의 `~/.codex/config.toml`을 그대로 따랐다 — `model_reasoning_effort = "high"`·`service_tier = "priority"`(Fast)·플러그인 10여 개·Orca 훅, `config.json`에는 `codexEffort`가 없어 `codex 설정 그대로`였다. 같은 챕터 대본 프롬프트: 현재 설정 9,060~12,549 토큰 vs `medium` 4,876~4,888 토큰(약 절반, 글 길이는 비슷). `--ignore-user-config`만 켜고 `high`를 두면 11,965로 거의 안 줄어 **효과는 추론 강도가 지배적**(`service_tier priority`의 크레딧 배수는 토큰으로 안 보여 미측정). 글 작업(`write`) 한 건 = codex 한 세션이 도구 44~51번(규칙 md 반복 읽기·이미지 생성·검증)을 돌며 136K~144K 토큰, 롱폼 보통 길이 한 편은 호출 수십 번 + 이미지 호출당 약 3만 토큰. 한도 초과 문구 자체는 이 PC 로그에 안 남아 있음. **조치**: `config.example.json`·이 PC `config.json`의 `engines.codex`에 `--ignore-user-config`, `codexEffort: "medium"`, 설정 화면 빈 값 라벨을 "모델 기본값"으로. 절약 설정에서 텍스트·셸 도구·이미지 생성(1장 715KB) 동작 확인. 집 PC의 codex 설정은 확인 못 함(비교는 추정). 작업 로그(`data/logs`)의 `tokens used` 줄이 호출별 실제 사용량 — 글이 `medium`에서 규칙을 덜 지키면 설정에서 `high`로 올리되 한도와 맞바꾼다. **글 작업이 medium에서 실제로 품질·검증을 통과하는지, 토큰이 얼마나 줄었는지는 미검증** |
| 쇼핑 커넥트 (2026-12-17) | 메뉴 블로그 → 쇼핑 커넥트(`ShopConnect`). 키워드(직접 또는 요일표 `config.shopconnect.weekdays`, 화면을 열면 오늘 요일 키워드) → job `shopsearch`(브랜드 커넥트 검색 응답 가로채기, 후보 최대 100개 → `data/shopconnect.json`) → 화면에서 정렬(랭킹·리뷰 많은 순·별점 순)·최대 5개 체크·장면 메모 → job `shopconnect`(상품마다 링크 발급 → 상품 페이지 리뷰 응답 모음 `review-pack.json`+상품 사진 3장 → `write` `draft:true`). 파일 `shopconnect.mjs`(순수)·`shopconnect.check.mjs`, `naver.mjs shopSearch·shopIssueLink·shopReviews`. **brandconnect.naver.com은 headless 연결을 끊어서** 이 작업만 화면 밖 창(`context(..., 'offscreen')`)으로 연다(위장 없음). gw-brandconnect API를 페이지 안 fetch로 직접 부르면 403 → 화면을 열고 응답을 받는다. 대가성 문구는 2차에서 툴바 방식으로 바뀜(아래 행), 직접 써 본 척 금지. 설계 `docs/superpowers/specs/2026-12-17-쇼핑커넥트-design.md`. check·build·화면(정렬·체크·휴대폰 폭) 확인, **실제 1편 끝까지 확인**(가방 → 발급 2초 → 리뷰 20개·태그·평가 → 글 → 임시저장, 4.5분). **남은 것**: ① 발급 버튼이 이 PC 클립보드를 naver.me 링크로 덮는 것 → 브랜드 커넥트 화면에서만 클립보드 쓰기를 빈 동작으로 바꿨으나 재시작 후 미검증 ② (해결) 착용 모델 — 아래 2차 행 |
| 쇼핑 커넥트 2차 (2026-12-18~25) | **대가성 문구**: 글에 직접 쓰지 않는다. 임시저장 때 에디터 툴바 `쇼핑커넥트`로 상품을 넣으면(`vendor/driver.js SHOP_CONNECT`, 상품 정보는 `meta.json`의 `shopconnect`) 네이버가 글 위에 자동으로 단다. 넣지 못하면 저장하지 않는다. **모델**: 가상 인물 서아(30세) 고정, 기준 사진과 규칙은 `model/g/`(`모델-설정.md`). 소연이·마스코트는 쇼핑 커넥트 글에 쓰지 않는다. **글 형식**: LOOK 1·2 → 디테일 → 코디 팁 → 오늘 코디 아이템 → Q&A → 함께 보면 좋은 글(블로그 RSS, `parseRss`·`relatedCandidates`), 제목은 상황룩 키워드 + 추천, 선 인용구 소제목(`quotation_line`), "AI" 표기·써 본 척 금지. **옷이 다르게 나오던 문제**(로엠 숏다운): 상세 이미지에 추천 상품이 섞인 것 → 판매자 상세 본문(`.se-main-container`)이 있으면 그 안의 이미지만 모으고 출처를 임시 폴더 `detail-from.json`에 남김, 옷 모양을 영어 한 문장으로 고정해 모든 프롬프트에 넣음, 같은 사진 반복 금지. codex 그림을 base64로 명령줄에 넣다 `os error 206`이 나던 것 → `ai.mjs IMAGE_NOTE`. **확인**: 하객 원피스 글 1편을 앱으로 끝까지(12-25, 약 15분) — 상세 이미지 12장 모두 같은 옷, 사진 반복 없음, 검증기 통과, 임시저장까지. **Q&A(12-26)**: 답이 "치수를 비교해 고르면 됩니다"처럼 비던 것 → 지시가 2줄/2~3줄로 어긋나던 것을 3줄(결론·근거·방법)로 통일, 서버가 후기를 주제별로 뽑아 지시에 넣음(`qaMaterial`·`qaNotes`), 정확도·말투 규칙 추가. 실제 후기 자료 3개로 Q&A만 AI에 시켜 후기와 대조함(글 한 편 전체로는 미검증). **남은 것**: 스마트에디터 본문이 없는 상품 페이지의 이미지 수집은 미검증 |
| 자동화 메뉴(인스타·스레드 자동화) | "준비 중" 표시만 (`Soon` 컴포넌트). 메뉴마다 하루 첫 진입(이 PC 날짜, 00시 초기화)에 소개 화면 `Splash`: 남색 판에 색 블록 5개가 퍼즐처럼 하나씩 끼워지는 '돌아가면 이런 모습' 미리보기(문구·예시 숫자 `SPLASH`, localStorage `splash-<id>`), 다 끼워지고 1초 뒤 본 화면으로·건너뛰기·ESC. 하루 1회·자동 닫힘(조립 뒤 약 1초)·휴대폰 폭 확인 |
| 블로그 폴더 분리·드라이브 연결 (2026-12-27) | 오덕이 소스를 `G:\내 드라이브\blog\oducki`로 복사(사용자, 분류 폴더 `a_issue`·`b_review`·`c_it`), `model`을 `오덕이`·`서아`·`참고-거울샷`·`썸네일-레퍼런스`로 나누고 규칙·검증기 경로를 맞춤. 앱은 `gongbang.json`으로 연결(`source.mjs`), 설정 → 블로그 → **구글 드라이브에서 찾기**(`GET /api/sources`). 임시 파일은 `data/work/`. 임시저장 표시는 글 `meta.json`의 `draft`(예전 `state.json` 표시도 읽음). AI가 `POST_DIR`을 안 적으면 작업 로그에 이름이 나온 새 폴더만 고른다(동기화로 내려온 남의 글 방지). 가짜 AI로 연결·글 생성·고쳐 쓰기·업로드·화면 확인, 글 17개 검증기 통과. 이 PC는 드라이브로 연결함. 실제 글 1편(맘스터치 옛날통닭, 6분·11만 토큰) 드라이브 저장·검증기·네이버 임시저장까지 확인. 쇼핑 커넥트 1편(로엠 타이 트위드 자켓, 약 8분)도 드라이브의 서아로 임시저장까지 확인. GitHub에서 새로 받아 설치·빌드·드라이브 연결까지 이 PC에서 확인(**실제 다른 PC에서는 미검증**) |

오덕이 블로그 규칙 개정(2026-10-18, 원본은 `D:\BLOG\Oducki\_config\legacy\20261018-이미지·훅-개정전\`): `공통-작성기준.md`에 `실제 이미지(외부 이미지) 쓰기`·`본문 훅`·도입 첫 문장 훅·쓰레드 첫 줄 훅, `HTML-디자인시스템.md` 외부 이미지 캡션 출처 예외, `AGENTS.md` 5단계·검수 목록. 검증기(`tools/validate-post.ps1`)는 `.sources` 영역만 막으므로 캡션 출처 한 줄은 통과(사본으로 확인).

오덕이 규칙 2차 개정(2026-10-18, 원본 `D:\BLOG\Oducki\_config\legacy\20261018-이슈형·강조-개정전\`): A 이슈형(`article_type: "이슈"`, `A/AGENTS.md`), 강조 3단계(`<strong>` / `<strong class="num">` 빨강 #ff0010 / `<mark>` 음영+15px), 인물 사진은 공식 배포·공식 영상 장면만(개인 SNS 금지)·이미지 정확성, 이슈형 썸네일(오덕이 + 공식 이미지 참고 재현). 검증기: `mark` 15px 허용, 이슈형은 `예를 들어` 검사 제외 — 사본으로 4가지 경우 확인. `vendor/html.js`가 `.num`→빨강 굵게, `mark`→fs15+음영 굵게로 옮기는 것 headless로 확인.

오덕이 규칙 3차 개정(2026-10-18, 원본 `_configlegacy61018-썸네일·분류-개정전`): 썸네일 글자는 이미지 생성으로만(코드 합성 금지 — 나쁜 썸네일 원인이 PIL 조판이었음), 좋은·나쁜 예 `model/썸네일-레퍼런스/`, 분류는 정보=A·직접 경험 후기=B(경험 자료 없으면 B 금지, 사진 있어도 정보면 A)·IT=C. 앱 프롬프트에도 분류·글자 지시(블로그 비종속 문구). `GPTs-지침`은 legacy로 이동.

오덕이 규칙 4차 개정(2026-12-27, 원본 `D:\BLOG\Oducki\_config\legacy\20261227-오덕이-기준그림-개정전`): 썸네일마다 오덕이가 달라지던 원인 = 기준 그림을 열어 보기만 하고 codex 그림 도구의 `referenced_image_paths`에 넣지 않은 것(안 넣으면 도구에 0장 전달). 같은 문구 비교로 재현(안 넣음 4장 모두 변형, 넣음 4장 모두 정상). 기준 그림 `model/기준-오덕이.png`(탄핵규탄 글, 사용자 확정)를 매번 넣게 하고, 검증기가 검증 메모의 `오덕이 참고 그림:` 줄을 검사한다(`created_at` 2026-12-27부터, 쇼핑 커넥트 제외). 규칙만 읽힌 codex로 썸네일 3장·본문 그림 1장 확인, 글 한 편 전체로는 미검증.

## 6. 다음에 할 일

1. 핫 키워드 실데이터 확인: 로그인 후 핫 키워드 → 지금 새로고침. 주제가 30개 안팎으로 다 들어오는지. 덜 들어오면 swiper 넘기기 로직(`naver.mjs hotKeywords`) 손볼 것.
2. (해결) `yjuns0519`와 `oducki`는 같은 블로그다(`rss.blog.naver.com/yjuns0519.xml`이 `oducki`로 리디렉트, 2026-10-17 확인).
   - 발행된 글 링크: 블로그 RSS(`https://rss.blog.naver.com/<blogId>.xml`, 최근 50편·제목·링크, 로그인 불필요)에서 제목으로 맞추면 글 목록에 "블로그에서 보기"를 붙일 수 있다. 임시저장 글은 주소가 없다. 아직 구현 안 함.
3. (완료) 네이버 임시저장 실검증 — 계정별(여러 계정) 저장은 아직.
4. 글 자동화: 설계는 `docs/글-자동화-설계.md`(A 이슈형, 임시저장까지·발행은 사람). 다음은 2단계 — 핫 키워드·숏텐츠에 "이슈형으로 쓰기"(공식 자료 찾기 + imageMode=real).
5. 인스타 자동화·스레드 자동화: 메뉴(자동화 그룹)와 "준비 중" 화면만 있음. 기능 설계 전.
6. 그 뒤: TypeScript / Tailwind 전환 검토.
