# CLAUDE.md — 공방-콘텐츠파일럿 (Gong-Bang contentpilot) 인수인계

이 문서는 이 저장소에서 작업하는 Claude Code(또는 사람)를 위한 인수인계 문서다. 사용자 안내는 `README.md`를 본다.

## 1. 무엇인가

네이버 블로그 운영을 돕는 **로컬 관리 페이지** (`http://localhost:5999`, Windows 전용).

- **글 생성하기**: 주제·참고 링크·요청사항·사진/참고 자료(PDF·HTML 등)를 주면 `codex` 또는 `claude` CLI가 백그라운드에서 글(HTML + meta.json + 이미지)을 쓴다. 대화 기록은 남기지 않는다(`--ephemeral` / `--no-session-persistence`).
- **임시저장**: 전용 크롬 프로필(headless)로 네이버 글쓰기 화면을 열어 본문·이미지를 넣고 저장만 누른다. 발행은 안 한다.
- **숏텐츠**: 네이버 검색 숏텐츠를 30분마다 모아 보여 주고, 골라서 바로 글쓰기.
- **핫 키워드**: 크리에이터 어드바이저 트렌드 → 주제별 인기유입검색어(어제 기준)를 받아 보여 주고, 골라서 바로 글쓰기.
- **숏폼 만들기**: 주제/자료 → AI 대본 → 감정 TTS + 무대(HTML) 프레임 캡처 → ffmpeg로 세로 영상.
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
| `clip.mjs` | 클립 숏폼: yt-dlp 검색·받기, 장면 모음 그림, AI 프롬프트·검사, 렌더(`assets/clip.html` 글자판 + ffmpeg) |
| `video.mjs` | 숏폼 렌더러. 감정 톤(`TONES`), 문장별 음량 측정 후 맞춤, Edge TTS(무료)·ElevenLabs·Google |
| `notify.mjs` | PowerShell WinRT 토스트 알림 |
| `assets/stage.html` | 숏폼 무대: `renderAt(t)` 순수 함수를 CDP로 프레임 캡처 |
| `vendor/` | Naver-Blog-Helper-Extension의 `html.js`, `driver.js` 복사본(에디터 주입) |
| `*.check.mjs` | `npm run check`로 도는 자체 검사(assert) |
| `start.cmd` | 5999 서버 종료 → `npm run build` → 최소화로 서버 실행 → 브라우저 열기 |

계정(`config.json`): `accounts[]` = `{id, service: naver|instagram|threads, name, blogId|handle, profile·folder(네이버만)}`, `defaultNaver` = 기본 네이버 계정(핫 키워드·임시저장 기본값). 작업 폴더 = 계정의 `folder` 또는 `config.blogRoot`(기본 작업 폴더) — `server.mjs` `rootOf()`/`curRoot()`/`allRoots()`. 기본 계정을 바꾸면 대시보드·글 목록·추천·숏폼이 그 계정 폴더를 본다. 글 생성·글 목록은 계정을 골라 그 폴더로. 설정 → 계정 관리에서만 바꾼다(`/api/accounts*`, `/api/config`는 계정 키를 무시). 비밀번호는 받지 않는다. 예전 단일 계정(`data/chrome-profile`, `config.blogId`)은 서버 시작 때 `naver-1`로 자동 이전.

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
- **보안**: 네이버 비밀번호·쿠키·세션 값을 코드가 다루거나 출력하지 않는다(로그인은 사람이 직접). 기본은 로컬 전용, `lanHost`를 설정하면 지정한 LAN IP도 허용한다(2026-11-04 사용자 요청. PC마다 다르다 — 다른 PC 192.168.10.122, 이 PC 192.168.0.123. 와이파이가 '개인'이면 방화벽에 5999 Private 허용 규칙 필요). `network.mjs`의 Host·Origin 검사, GET 이외 `x-bh: 1` 헤더, 이미지·폴더 열기·삭제의 블로그 폴더 제한을 유지한다. 삭제는 휴지통으로, confirm 후.
- **UI 취향**: 라이트 테마 고정, SUIT 폰트, 이모지는 Fluent 3D(`public/emoji`)를 필수인 곳에만(사이드바엔 없음). 버튼에 "처리 중…" 글자 금지 — 필요하면 `Action loading`(스피너, 폭 유지). 알림·확인창은 전부 `useDialog()`.
- **나중에 할 일**(지금 하지 말 것): TypeScript 전환, Tailwind 전환 — 기능이 굳은 뒤/공유 직전.
- 작업 원칙: 고치기 전에 관련 파일을 다 읽고, 버그는 재현→증거→수정→재검증. 실제로 돌려 본 것만 "됐다"고 말하고, 못 돌려 본 건 그렇다고 적는다.

## 5. 지금까지 구현·검증 상태 (2026-10-16)

| 기능 | 상태 |
|---|---|
| 글 생성하기(단건) + 참고 링크·요청사항·첨부 | 동작 확인. 숏텐츠 → 이걸로 글쓰기로 이미지 포함 글 생성 확인 |
| 숏텐츠 수집·목록·필터·비슷한 글·새로고침 스피너 | 동작 확인(약 65개/5초) |
| 숏폼(감정 TTS 자연스럽게 재조정 포함) | 렌더 확인(`data/fx-test/short.mp4`), 톤별 음량 목표 ±0.2dB |
| Windows 알림, 글 목록 삭제(휴지통) | 확인 |
| 진행 중 유지·사이드바 로그인 표시·전체 폭 | 숏텐츠 새로고침 중 메뉴 이동 후 복귀 시 스피너 유지·끝나면 목록 갱신 확인. 기본 계정 세션은 서버가 3시간마다(켤 때도) 다시 확인 |
| 글 미리보기 | `/api/postfile/<글 폴더 base64url>/<파일>` — 작업 폴더 안 글 폴더(meta.json)만, CSP로 스크립트 차단, iframe `sandbox=""`. 작업 로그(완료된 글)·글 목록에서 연다 |
| 다시 생성(글·숏폼) | **항상 원래 작업 폴더에서** 한다(결과 폴더가 둘 생기지 않게). 글: '지금 글 고치기'(`reviseDir`, 링크 다시 안 읽음) / '처음부터 다시 쓰기'(`reviseDir`+`rewrite`, 같은 폴더에 덮어쓰고 안 쓰는 이미지 삭제). 원래 폴더 = 결과 폴더 → 고치던 폴더 → 실패한 작업이면 그 작업 시간에 생긴 날짜 폴더가 하나일 때(`server.mjs postDirOf`). 없을 때만 새 폴더. 다시 쓴 글은 임시저장 표시를 지운다. 폴더 찾기는 임시 폴더로 검사함, 실제 AI 재실행은 미검증 |
| 파일 첨부 | 여러 번 골라도 누적·끌어다 놓기·×로 빼기. 글 생성하기는 draft 상태에 있어 메뉴를 옮겨도 유지 |
| codex 생각 깊이 | 설정 → AI. `-c model_reasoning_effort=…`(ai.mjs `EFFORTS`). 짧은 프롬프트로 적용 확인. 글 한 편 기준 시간 단축 폭은 미측정(2026-10-17 xhigh 기준 12.5분 = 규칙·검색 3.5분 + 이미지 3.5분 + webp·검증 수정 5분 + 임시저장 15초) |
| 실제 이미지(외부 이미지) | 내 사진이 없으면 자동으로 `imageMode=real`(공식 사진·캡처 먼저), 있으면 `auto` — 화면 선택지는 없앰(2026-10-18 사용자 결정, 이슈형 구분도 없앰). 참고 링크를 읽을 때 이미지 후보(og:image + 400×250 이상 `<img>`, 최대 12개, `naver.scrape(..., {withImages})`)를 모아 프롬프트로 넘긴다. 유튜브는 공식 썸네일만(댓글 이미지 제외, 장면 캡처·영상 다운로드는 안 함). 규칙 `IMAGE_RULES`: 공식 배포·인용만, 통신사·언론사 사진·비공식 인물 사진 금지, 캡션 끝 출처 한 줄, 검증 메모 `이미지 출처` 표 + `meta.json` `image_sources`. 후보 수집은 롯데잇츠·유튜브로 확인, 실제 글에 쓰이는지는 미검증 |
| 공식 유튜브 장면 캡처 | 설정 → 이미지 `videoCapture`(기본 꺼짐). AI가 `POST /api/youtube/frames?url=&t=12:30,33:10&dir=<글폴더>\assets`를 curl로 부르면 `naver.youtubeFrames()`가 영상 페이지를 열어 그 시점 플레이어 화면만 PNG로 저장(영상 파일 안 받음, 광고 대기, 플레이어 UI 숨김), 채널명은 YouTube oEmbed. 꺼짐 403·작업 폴더 밖 거절·영상 길이 초과 처리까지 확인 |
| 링크 카드·유튜브 삽입 | HTML `<div class="oglink" data-url>` / `<div class="embed" data-url>` → `html.js`가 자리표시 → `driver.js` `PASTE_LINK`가 주소를 붙여넣어 네이버가 만든 서명된 oglink/oembed 컴포넌트를 받아 끼운다(카드 직후 붙여넣기는 글자로 들어갈 때가 있어 3번까지 재시도). 글쓰기 화면에서 저장 없이 적용·화면 확인 |
| 훅(후킹) | 블로그 규칙이 없는 폴더용 `HOOK_RULES`(제목·도입 첫 문장·소제목·섹션 연결), 숏폼 대본 첫 3초 훅 유형. 오덕이 폴더 규칙에도 반영(아래) |
| 블로그 폴더 없음 | 글 생성·숏폼·추천·업로드를 시작 전에 막음(이 PC는 `blogRoot`가 비어 글 생성이 실패하던 것으로 추정) |
| 계정 관리(네이버 여러 개·인스타·스레드) | 추가·수정·기본 지정·삭제(프로필 휴지통)·이전 API와 화면에서 확인. 계정별 실제 로그인·임시저장은 미검증. 인스타·스레드는 이름·아이디 저장만 |
| 네이버 로그인 | 확인. 로그인 창이 닫힐 때 세션 쿠키가 사라지던 문제 → 메모리로 넘겨 줌(`naver.mjs` `closeCtx`/`carried`). 서버 재시작 후에도 유지하려면 '로그인 상태 유지' 필요 |
| 핫 키워드 | **화면은 가짜 데이터로만 확인, 실데이터 수집 미검증.** 어드바이저 `/api/v6/trend/category`는 화면 JS가 서명 헤더를 붙여서 직접 호출 불가(401) → `naver.hotKeywords()`가 트렌드 화면을 열고 swiper(`.u_ni_search_swiper`)를 `slideTo`로 넘기며 응답을 가로챈다. 응답: `data[].{category, queryList[].{query, rank, rankChange}}`, rankChange 0=변동없음/±=오르내림/null=new |
| 대시보드 '수집하고 추천받기'(discover) | 핫 키워드 + 숏텐츠 → AI 추천. 수정 후 실사용 미검증 |
| 네이버 임시저장 | 동작 확인(2026-10-17): 글 생성("다 쓰면 임시저장까지") 4편이 기본 계정으로 에디터 주입·이미지 업로드·저장 클릭까지 성공, 사용자가 네이버에서 확인. 저장 대상은 계정의 블로그 아이디 |
| 클립 숏폼(만들기 → 클립 숏폼) | `clip.mjs` + `assets/clip.html`, 설계 `docs/클립-숏폼-설계.md`. 인물·화제 → yt-dlp 검색(인증 채널만)·받기 → 2초 간격 장면 모음 그림 → AI 구간·자막 → 원본 소리 그대로 세로 영상 + 점검 그림. 편 목록(할 일/전체)·보고 올리기(올렸어요 표시). 자동 찾기·주소 넣기·소리 끄기·다시 생성 실행 확인(2026-11-13). yt-dlp 필요(`winget install yt-dlp`). 유튜브 업로드는 사람이 |
| ② 해외 재밌는 영상·클립 형식 | 원작자 채널만(모음·리액션 거르기 `notCompilation`). 형식 `CLIP_STYLES.layout`: sticker(연두/흰 스티커 제목 + 말풍선 자막, ② 기본) · slim(얇은 띠 + 이름 칩, ① 기본 "화이트 칩") · band(예전). 말투: ② 친구 반응("오 지린다;"), ① 팬 커뮤니티 제목. 한 구간 20초 넘으면 잘라 씀. AI 새 말투 대본 + 렌더 확인(2026-11-15). 이 PC는 ffmpeg-static 바이너리가 안 받아져 있었음 → `node node_modules/ffmpeg-static/install.js`. winget yt-dlp는 켜진 서버 PATH에 없어 `clip.mjs ytdlpBin`이 설치 위치를 찾음 |
| 숏폼 폴더·업로드 글 (2026-11-15) | 새 편은 `shorts\<분류>\<날짜>-<업로드 제목>`(분류 `SHORT_FOLDERS`: 연예인·꿀잼·정보·캐릭터·내자료). 처음엔 주제로 만들고 대본이 나오면 업로드 제목으로 이름 바꿈(`server.mjs settleShortDir`, 실패하면 그대로). 폴더 안 `업로드-제목·설명.txt` = 영상 제목·설명·해시태그(+추천 사운드), 대본 고치기·다시 렌더 때 다시 씀. 예전 폴더(shorts 바로 아래)도 목록에 나옴. 프롬프트마다 `UPLOAD_RULE`(uploadTitle 45자·설명 2~4줄·태그 5~8개) |
| ② 번역 자막·반응 말풍선 (2026-11-15) | yt-dlp로 영어 자막 파일만(올린 사람 자막 → 자동 자막, json3) 받아 대사·시각을 AI에 → 장면 `subs`(한글 번역, 흰 글씨 `#ksub`) + `pops`(터지는 순간 1.8초 말풍선). 렌더는 시각별 글자판 PNG를 `overlay enable=between`으로. pops 있으면 통자막(caption) 안 씀. 제목 첫 줄은 상황 설명 |
| 쇼츠 자동화(자동화 메뉴) | `autoshorts.mjs` + job `autoshorts`: 분야(AUTO_CATS) → YouTube API 키(선택, `config.youtubeKey`) 인기 차트 → 없으면 yt-dlp 이번 주 업로드 검색 → 조회수 순·쓴 영상 제외(`data/autoshorts.json`) → 클립 작업을 차례로(`job.wait`). 자체 검사만, 실제 실행 미검증 |
| 캐릭터 숏폼(만들기 → 캐릭터 숏폼) | 설계 `docs/캐릭터-숏폼-설계.md`. 1단계 완료: 계정 폴더 `_character`(character.json·poses·raw), 포즈 16종(`character.mjs POSES`) codex 이미지 생성(`runAI images` = `-i` 참고 그림) → 초록 배경 지우기(sharp `keyGreen`) → 화면에서 승인/다시 그리기. 오덕이 16장 생성 확인(2026-11-15). 2단계: 대본(`charScriptPrompt`, 줄 수는 길이에 맞춤)·codex 배경 그림·남자 목소리(Edge `ko-KR-InJoonNeural`)·무대 `assets/character.html`(포즈 전환·말할 때 입 뻥끗·움직임·효과·팡 글자) → `character-render.mjs`. 서버 밖에서 같은 순서로 "아이폰 쓰는 사람 특" 46.6초 렌더 확인(2026-11-15), 화면 버튼 실행은 미검증 |
| 메뉴 정리 (2026-11-20) | 블로그(주제 찾기=핫 키워드+숏텐츠 탭·글 쓰기·글 목록·체험단·댓글 답방) / 숏폼(만들기 ①~⑤ 캐릭터 포함·자동 만들기·만든 영상) / 도구 / 곧 나와요(준비 중 셋 합침)·작업 로그·설정. 예전 탭 id는 `OLD_TAB`으로 새 화면에. 글꼴·색 고르기는 `꾸미기` 접기. 클립 숏폼(①②·자동 만들기)은 `config.clipEngine`(기본 claude), 나머지는 기본 엔진 |
| mp3·mp4 추출기 (2026-11-21) | 도구 메뉴. 유튜브 주소 → job `extract` → yt-dlp(`clip.mjs extract`) → `data/downloads/<작업 id>/제목.mp3|mp4` + meta.json. mp4는 H.264+AAC 1080p까지. `/api/extracts/file?id=&dl=1`로 휴대폰도 브라우저 다운로드, 삭제는 휴지통. "Me at the zoo"로 mp3·mp4 받기·다운로드 헤더·폰 폭 화면 확인 |
| 숏폼 AI 나누기·썰·빈 칸 (2026-11-22) | 만들기·자동 만들기 맨 위 토글(`AiToggle`, `shorts-kinds.mjs AI_GROUPS`): Claude = ①연예인 ②해외(원본 편집), ChatGPT = 썰·주제·내 자료·캐릭터(codex, 그림 생성). 두 CLI 모두 구독 로그인 확인(codex ChatGPT 로그인, claude Pro, API 키 환경변수 없음). **썰 탭**: `reel` 작업 `kind:'ssul'` + `reel.mjs ssulPrompt`(붙여 넣은 글은 뼈대만 바꿔 쓰기, 말투 프리셋 `SSUL_VOICES`) → 장면 그림 → 기존 무대 전환. 더쿠·네이트판 자동 수집은 하지 않음(robots.txt 차단 확인). **필수 칸 없앰**: 연예인·해외 빈 칸 = `findFresh`로 요즘 뜨는 새 영상, 썰·주제·캐릭터 빈 칸 = `trendHints()`(핫 키워드+숏텐츠)에서 AI가 주제. 자동 만들기 ChatGPT = 썰·주제·캐릭터 차례로(앞 주제 `avoid`). 꾸미기 고르기 없앰 — ①은 `stick`(흰 띠·응원봉 테두리, AI가 `accent` coral/purple), ②는 `stamp`(검정+노랑 도장, `stamp` 문구) `assets/clip.html`. 시안 `docs/숏폼-꾸미기-시안.html`·`docs/숏폼-색-시안.html`. 표본 글자 렌더·화면(가짜 데이터)·빌드 확인, **실제 영상 생성은 미검증**. ③~⑥ 꾸미기 = `shorts-kinds.mjs LOOKS` → `script.look`(script.json에 남아 다시 렌더해도 같음, look 없으면 예전 무대): 썰 `ssul-read`(읽는 화면)·`ssul-note`(폴라로이드+포스트잇)·`ssul-toon`(웹툰 칸+말풍선) 돌아가며, 정보 `info-check`(목록형)/`info-num`(큰 번호) AI가 고름(장면 `point`), 내 자료 `scrap`(다이어리 스크랩), 캐릭터 `paper`·`chat`·`spot` 돌아가며 — `assets/stage.html`·`assets/character.html`. 표본 프레임 `docs/숏폼-꾸미기-③~⑥-적용.png`. **썰은 빈 칸으로 실제 생성 확인**(2026-11-22, 42.5초·8분, ssul-note, `docs/숏폼-썰-실제-생성.png`), 정보·내 자료·캐릭터 꾸미기 실제 생성은 미검증. 자막 나누기 개선: `video.mjs splitClause` — 문장마다, 긴 문장은 쉼표·'~는데' 자리에서 반씩(꽉 채운 뒤 꼬리 넘기기 없앰), '똑같은 | 게'·'14만 | 6700원'·'ㅠㅠ' 안 떨어뜨림. 무대 `.cap` `text-wrap:balance` + `.glue` 한 줄 묶음(`docs/숏폼-자막-나누기-고침.png`) |
| ①② 실제 생성 (2026-11-22) | 빈 칸으로 ① 연예인(MBCkpop 공식 무대, stick 코랄) 확인. ② 첫 생성이 모음 채널('Mzansi Laughter' 9분 영상)·원본 박힌 영어 자막과 겹침·통자막과 번역 자막 겹침 → `clip.mjs` `AGGREGATOR`(채널 이름 웃음·짤 계정)·`VIRAL_MAX_SEC` 5분 거르기, AI가 `textZone`(bottom/top/none)을 주면 `assets/clip.html` `zone-*`가 우리 자막을 반대쪽으로, 번역 자막·말풍선 있는 장면은 caption·sub 비움. 다시 생성: 공식 'Karate Kid & Cobra Kai' 몰카, 겹침 없음(`docs/숏폼-②해외-고친-뒤.png`) |
| ① 연예인 빈 칸 = 급상승 화제 (2026-11-22) | 사용자: 무대만 노잼, 요즘 확 뜨는·검색량 느는·대중이 궁금해할 것, 예능도. `celebtrend.mjs`: 네이버 핫 키워드 연예·방송·드라마·음악·영화 분야(새 진입·급상승 먼저) + 구글 트렌드 한국 RSS(`trends.google.com/trending/rss?geo=KR`) → AI가 화제 4개·유튜브 검색어(`celebPickPrompt`, 사건·사고·정치·사생활 의혹 제외) → `server.mjs hotCeleb` 이번 주→이번 달→일반 검색, 인증 채널만 → 기존 고르기(메모에 '요즘 뜨는 이유'). 대본 말투도 반응 터지는 장면·궁금증 중심으로. 실제 생성: '재혼황후 비하인드'(디즈니 1위) → 이세영 포토월 영상(`docs/숏폼-①연예인-급상승-화제.png`). 핫 키워드는 마지막 수집일(11-18) 기준 |
| 숏폼 레퍼런스 반영 (2026-11-22) | 사용자가 보낸 쇼츠 11편 분석 `docs/숏폼-레퍼런스-분석.md`(장면 그림 `data/refs/`, git 제외). **② 해설 형식**: AI 대본 장면마다 `say`(다큐 해설체 "~인데요/~죠", 첫 문장=제일 신기한 사실, 결정적 순간은 say 빈 칸 → 원본 소리) → `clip.mjs renderClip`이 `video.mjs buildVoice`로 읽기(`voice-cache`), 목소리가 길면 원본 안에서 구간 늘림 → 그래도 길면 1.3배까지 빠르게, 원본 소리 14%로 깔기, 자막 = 해설 덩어리(`narrationCaps`, 16자). 화면 `CLIP_STYLES.story`(검정, 노랑/흰 제목 2줄, 영상 1080×1160 가운데, 아래 `© 원작자`). 새 ② 대본은 `narrate:true` + `clipStyle:'story'`, 예전 대본은 예전대로. 실제 생성 확인(크리켓 31.8초, `docs/숏폼-②해설-실제-생성.png`). **① 이슈 형식**: `celebPrompt` — `format` story(원본 2~3개 이야기 순서, `from`=출처 줄, `caption`=설명 자막 \| 두 줄, `react`=팬 반응 어두운 상자) / top(장면마다 `label` 이름 + 노란 한 줄 평). 원본 최대 5개(`pickIds max`). 급상승 화제는 이름+예능·인터뷰·무대를 이번 달로 따로 찾아 섞음, 주제 모음은 무대·직캠·예능으로 넓혀 찾음. 실제 생성: 추성훈(마리텔+사장님귀는당나귀귀+블랙컴뱃, `docs/숏폼-①이슈-섞기-실제-생성.png`), TOP '관객 난입 레전드'(공식 후보 2개뿐 → 검색 넓힘). 가짜 댓글 카드(실제 댓글처럼 보이게)는 하지 않음. yt-dlp 403·429는 `download`가 20초·60초 쉬고 이어 받기 |
| 영상 갈아엎기 (2026-11-22) | 사용자: 템플릿·영상 퀄리티 최악, 썰 그림 애니 그림체 촌스러움, 원래 자막은 모자이크. **화질(계산, 2026-11-25 바로잡음)**: 예전 ①은 원본에서 733px 폭을 1.47배, ② 도장은 757px를 1.43배 늘렸다. 해설 화면은 이미 1.07배라 이것만이 원인은 아니다(다른 원인 미확인). 영상 칸을 1080×1200(`style.vh`)으로 — 거의 안 늘림. **① 새 꾸미기 `CLIP_STYLES.issue`**(새 ① 기본, `KIND_DEFAULTS.celeb`): 흰 바탕, 검은고딕 제목 검정/빨강 2줄, 영상 맨 위 `출처: 프로그램`, 설명 자막 상자 없이 흰 글씨+그림자, 팬 반응 검정 상자, 아래 `© 채널`(`#owner`). 응원봉 색(accent)은 프롬프트에서 뺌. **모자이크**: 장면 `cover:[[x,y,w,h]]`(원본 %, AI가 장면 모음 그림 보고) → `clip.mjs mosaicFilter`(원본 크기 `videoSize`, 1080p 24px 칸 픽셀 모자이크). **썰**: 그림은 실사 사진(`reel.mjs` image_prompt, 서버 codex 이미지 지시), 꾸미기는 `ssul-photo` 하나(검정, 사진 가로 꽉, 검은고딕 제목 흰/노랑, 굵은 테두리 자막, 스티커·이모지 없음, 글꼴 K=검은고딕). 실제 생성: ① 김혜수(빈 칸, 모자이크·출처 적용 `docs/숏폼-①이슈-새-꾸미기.jpg`), 썰 실사 사진 6장 → 새 꾸미기 다시 렌더(`docs/숏폼-썰-실사-새-꾸미기.jpg`). ② 해설 화면도 vh 1200. 정보·내 자료·캐릭터 꾸미기는 그대로(미검토) |
| 주제 찾기 글 임시저장·라벨·해시태그 (2026-11-25) | 핫 키워드·숏텐츠 '바로 쓰기'가 `draft: false`로 고정돼 임시저장을 안 하던 것 → `draft: true`(기본 네이버 계정). 임시저장이 실패해도 글 폴더는 `job.result`에 남음. 화면 두 곳이 보내는 값은 요청을 가로채 확인, 실제 글 생성→저장은 미실행. 오덕이 규칙: 썸네일 위 `post-label`(A `오덕이가 알려줌` / B `오늘의 상품` / C `오덕이의AI,IT활용`, 왼쪽), 해시태그 위 구분선, 해시태그 가운데 — md 4개 + 검증기(`created_at` 2026-11-25부터만), 원본 `_config/legacy/20261125-라벨·해시태그-개정전`. 글 사본으로 검증기·네이버 변환(vendor/html.js) 확인. ② 빈 칸 고르기: 조회 1만 미만·뮤직비디오 거르고 이번 달→올해로 넓힘(`autoshorts.mjs`). C 라벨은 `오덕이의AI,IT활용`(청록). ② 빈 칸 생성 확인(몰카 28.8초, `docs/숏폼-②해설-새-꾸미기.jpg`) — 원본 글자를 모자이크한 영상은 자막이 그 자리로(`zoneOf` cover), 짧은 꼬리 자막 붙임, 몸싸움·gone wrong 제외. 오덕이 `A/AGENTS.md`가 11-22 이전에 없어져(원인 미확인) 2026-11-25 대화 기록으로 되살림 |
| 숏폼 바로 올리기 개선 (2026-11-30) | 점검: 결과물 음량 제각각(-15.6~-20.5 LUFS), 썰 사진이 장면마다 멈춤·자막이 아래 20%(쇼츠·릴스 버튼 자리)·밋밋한 이야기·강조 아무 데나, ① 제목과 장면 불일치. 고침: `video.mjs joinScenes` — 세 렌더러(video·clip·character-render) 모두 이어 붙인 뒤 2패스 loudnorm -14 LUFS(그림은 다시 인코딩 안 함). 사진 장면은 자막 바뀔 때마다 `step`(살짝 줌+좌우) + 천천히 확대 10%. `ssul-photo` 자막 top 1150. 읽는 단어 노랑 끔(노랑은 *강조*만). 프롬프트: 썰은 갈등 1+반전 1 필수·화면 제목이 반전 답 말하지 않기, ①은 고른 장면에 없는 내용 제목 금지. 실제 썰 생성(51.7초) -20.4→-14.08 LUFS, `docs/숏폼-썰-음량·움직임-개선.jpg`. ② 기존 영상 -18.9→-14.04. 바뀐 썰·① 프롬프트로 새로 생성은 미검증 |
| ①② 바로 올리기 2차 (2026-11-30) | 사용자: TTS·썰(노잼)은 나중, ①연예인 핫·②웃긴 영상 먼저, ②는 국내도 → **'웃긴 영상'으로 통일**(`autoshorts.mjs AUTO_CATS` 국내 웃긴·몰카·동물 추가). ② 해설(TTS) 기본 끔 → 원본 소리 + 해외는 번역 자막·국내는 한국어 받아쓰기 자막(`clip.mjs isKorean`, `transcript(..., lang)`). `loudLevels`/`loudPeaks`: 원본 0.5초 RMS로 소리 확 커지는 순간을 프롬프트에(첫 장면·터지는 순간). `EDIT_RULES`: 첫 1초 움직임, 같은 원본 12초 이하, 반응에서 끝, 장면마다 우리 글자, `zoom` 1~1.3(`cropFilter`). ② 길이 보통 25~35초. **자동 검수**: 렌더 뒤 `review.jpg`(1.5초 한 칸) → AI(`reviewPrompt`)가 제목·장면 불일치·글자 겹침·얼굴 가림·밋밋한 첫 칸·번역 빠짐·반복을 보고 문제면 그 내용을 넣어 한 번 다시 생성(`server.mjs reviewClip`, script.json `review`). 볼 수 없는 영상은 건너뜀, 'Funny … Moments' 모음 거름. 실제 생성: ① 카리나 산타 팬미팅(검수가 워터마크 겹침 잡아 2회차 통과, 29초), ② 국내 강아지·고양이 모자(codex, 반복 구도 잡아 2회차 통과, 26.1초). 남은 점: ①이 팬 직캠 채널(Coating·Spinel CAM)을 씀, 무대 위주. 사용자 피드백 반영: ① 자막 두 겹(설명+팬 반응)·'~날림/~보임' 말투 촌스러움 → 장면당 한 줄 구어("산타에 토끼 귀까지 *찰떡*"), react 안 씀, `.issue .c1` 굵은 검정 테두리 64px — 다시 생성 확인. ② 첫 0.1초 채널 인트로 → `clip.mjs skipCut`(구간 시작 0.8초 안 화면 전환이면 그 뒤부터, subs·pops 시각도 당김) 확인. ② 463회 브이로그가 뽑힘 → 주제 검색은 조회 1만 미만·브이로그 빼고 고르기 프롬프트도 조회수 우선 |
| 글 자동화 (2026-12-01) | 메뉴 블로그 → 글 자동화. `autopost.mjs`(순수 로직)+`autopost.check.mjs`, `server.mjs` job `autopost`·1분 시계(`autopostTick`)·`/api/autoposts*`, 화면 `AutoPosts`. 시각마다 계정·요일·분류·출처·편 수를 따로 정하는 스케줄 + '지금 한 편' 버튼. 핫 키워드·숏텐츠 후보 → AI가 주제 선택(이미 쓴 글·최근 주제 제외) → `write` 작업(`draft:true`) → meta.json `auto:true`. 임시저장까지만(발행은 사람). 스케줄·기록은 `data/autopost.json`(config 아님). 하루 상한(계정별, 기본 2)은 스케줄 실행에만, 연속 3번 실패 시 그날 멈춤, 꺼져 있던 시각은 건너뜀. 설계 `docs/superpowers/specs/2026-12-01-글-자동화-design.md`. 자체 검사·빌드·API·화면 렌더 확인, **실제 AI 주제 선택→글 생성→임시저장은 미검증** |
| 글 자동화 사용 확인·개선 (2026-12-01) | 사용자가 '지금 한 편'으로 실제 글 생성 확인. 이어서: 수동 버튼에 편 수 선택(1~5, `autopost.clampManual`), 핫 키워드 후보 합치기(같은 키워드가 여러 주제에 있으면 하나로 + "N개 주제에서 동시 등장", `autopost.candidates`). 후보 데이터는 실제 어드바이저 인기유입검색어(30개 주제)·숏텐츠로 확인 — 핫 키워드 수집은 이 PC에서 동작 |
| 오늘의 상품 (2026-12-01) | 메뉴 블로그 → 오늘의 상품. 쿠팡 링크 + 한줄 소감(+옵션, '직접 써 봤어요', Ctrl+V로 붙인 캡처 최대 4장)을 상품 줄로 여러 개 넣고 **차례로** 글 생성·임시저장. `products.mjs`(줄 검증·쿠팡 주소 판별·글쓰기 지시 `productNotes`)+`products.check.mjs`, `server.mjs` job `products`(줄마다 `write` 작업, 앞 줄이 실패해도 다음 줄), 화면 `Products`. **서버의 화면 읽기는 쿠팡에서 `Access Denied`**(2026-12-01 확인, 우회하지 않음) → 쿠팡 링크는 `links`로 넘기지 않고 요청사항에 적어 **글 쓰는 AI가 직접 열게** 하고, 못 열면 캡처로 보충, 둘 다 없으면 `FAIL:` 한 줄로 실패(`write`가 이를 바로 실패 처리). 글 첫 줄 파트너스 고지 문구 + 글 끝 링크 카드(`oglink`)를 자동으로 넣는 지시, 다른 구매자 후기 캡처는 본문에 싣지 않음, 안 써 본 상품은 경험 단정 금지. 소연이 착용샷은 폴더 규칙(`지식파일-착용모델.md`)대로 AI가 만듦(앱 코드는 분류·모델 이름을 박지 않음). 설계 `docs/superpowers/specs/2026-12-01-오늘의상품-design.md`. 자체 검사·빌드 확인, **실제 쿠팡 링크 열기·착용샷·임시저장은 미검증** |
| 롱폼 (2026-12-03) | 메뉴 숏폼 → 롱폼 + 만든 영상 → 롱폼 탭. 고정 주인공 "바박이"(푸근한 빡빡이 아저씨+작은 콧수염, 3D 캐릭터 + 사실적 시네마틱 배경 한 화풍) 등록 → 분야·주제·길이(짧게 6/보통 10/길게 15분)·말투·편 수 → 대본(**챕터별**: 쓰기 → 말투 검수·다듬기 최대 2번 → 낭독 편집 한 번, `longform-run.mjs composeChapter`) → 장면(AI는 문장 번호 범위만 정하고 나레이션은 원문 그대로) → 그림(codex 이미지 생성, 기준 시트를 `-i` 참조로, 한 번에 4장·동시 2개) → 음성(Edge InJoon +12%, 기존 `buildVoice`) → 장면 클립(켄번스+ASS 자막, 글꼴 검은고딕) → `joinScenes` → 제목·썸네일(Chrome HTML 합성)·설명(타임스탬프+"창작 스토리텔링" 문구). 파일: `longform.mjs`(순수)·`longform-render.mjs`·`longform-run.mjs`·`longform.check.mjs`, `server.mjs` job `longform`·`/api/longform*`, 화면 `Longform`·`LongBoard`. 저장 `<공방 프로젝트>\output\롱폼\<날짜>-<주제>\`(script.md·scenes.json·images·audio·final.mp4·thumbnail·meta.json·status.json·input.json), 주인공 `<작업 폴더>\_longform\hero\`. 단계마다 산출물을 남겨 같은 폴더로 **이어서 만들기**(다시 하기=이어서). **말투 검수 `toneReport`**: 어미 비율(말투별)·문장 길이·숫자 밀도·번역투·접속부사·감정 직접 서술·상투 비유·읽기 어려운 표기, 이름으로 문장 반복, 같은 끝말·짧은 문장 연타, 마지막 챕터 아웃트로 누락. 분당 269자(+0%) → 속도 +12%·글자 수 1,800/3,000/4,500으로 보정. 설계 `docs/superpowers/specs/2026-12-03-롱폼-design.md`. **시험 길이 `mini`(UI에 안 나옴)로 끝까지 2번 실제 실행 확인**(스크립트 1번·서버 작업 경로 1번, 6~7장면 1:34 영상·썸네일·업로드 문구), 이어서 만들기·글꼴 동시 복사 EBUSY 버그 수정 확인. **보통(10분) 길이 전체 생성, 그림 40장 규모의 시간·ChatGPT 이미지 한도, BGM(곡 없음)은 미검증** |
| 자동화 메뉴(인스타·스레드 자동화) | "준비 중" 표시만 (`Soon` 컴포넌트). 메뉴마다 하루 첫 진입(이 PC 날짜, 00시 초기화)에 소개 화면 `Splash`: 남색 판에 색 블록 5개가 퍼즐처럼 하나씩 끼워지는 '돌아가면 이런 모습' 미리보기(문구·예시 숫자 `SPLASH`, localStorage `splash-<id>`), 다 끼워지고 1초 뒤 본 화면으로·건너뛰기·ESC. 하루 1회·자동 닫힘(조립 뒤 약 1초)·휴대폰 폭 확인 |

오덕이 블로그 규칙 개정(2026-10-18, 원본은 `D:\BLOG\Oducki\_config\legacy\20261018-이미지·훅-개정전\`): `공통-작성기준.md`에 `실제 이미지(외부 이미지) 쓰기`·`본문 훅`·도입 첫 문장 훅·쓰레드 첫 줄 훅, `HTML-디자인시스템.md` 외부 이미지 캡션 출처 예외, `AGENTS.md` 5단계·검수 목록. 검증기(`tools/validate-post.ps1`)는 `.sources` 영역만 막으므로 캡션 출처 한 줄은 통과(사본으로 확인).

오덕이 규칙 2차 개정(2026-10-18, 원본 `D:\BLOG\Oducki\_config\legacy\20261018-이슈형·강조-개정전\`): A 이슈형(`article_type: "이슈"`, `A/AGENTS.md`), 강조 3단계(`<strong>` / `<strong class="num">` 빨강 #ff0010 / `<mark>` 음영+15px), 인물 사진은 공식 배포·공식 영상 장면만(개인 SNS 금지)·이미지 정확성, 이슈형 썸네일(오덕이 + 공식 이미지 참고 재현). 검증기: `mark` 15px 허용, 이슈형은 `예를 들어` 검사 제외 — 사본으로 4가지 경우 확인. `vendor/html.js`가 `.num`→빨강 굵게, `mark`→fs15+음영 굵게로 옮기는 것 headless로 확인.

오덕이 규칙 3차 개정(2026-10-18, 원본 `_configlegacy61018-썸네일·분류-개정전`): 썸네일 글자는 이미지 생성으로만(코드 합성 금지 — 나쁜 썸네일 원인이 PIL 조판이었음), 좋은·나쁜 예 `model/썸네일-레퍼런스/`, 분류는 정보=A·직접 경험 후기=B(경험 자료 없으면 B 금지, 사진 있어도 정보면 A)·IT=C. 앱 프롬프트에도 분류·글자 지시(블로그 비종속 문구). `GPTs-지침`은 legacy로 이동.

바박이 저장 위치 개정(2026-12-03): 바박이는 오덕이 블로그와 별개인 공방 프로젝트의 롱폼 캐릭터다. 위 표의 주인공 저장 위치 `<작업 폴더>\_longform\hero\`는 프로젝트 `assets/longform/hero/`(`hero.json`·`ref.png`)로 대체한다. `server.mjs`의 조회·미리보기·등록/수정·생성이 모두 이 경로를 쓴다. 블로그 계정을 바꿔도 같은 바박이를 사용하며, 영상·대본·그림·음성 등 모든 결과물은 공방 프로젝트의 `output/롱폼/<날짜>-<주제>/`에 저장하며 블로그 폴더 설정은 필요 없다. `output/` 전체는 `.gitignore`에 포함한다.

## 6. 다음에 할 일

롱폼 품질 개정(2026-12-03): 채널 방향은 **씁쓸하게 웃기는 현실 풍자 + 의외의 사실**. `longform.mjs CHANNEL_RULES`를 주제·뼈대·쓰기·다듬기·낭독 편집에 적용한다. 뼈대 전에 웹 원문 조사를 요청해 `research.json`을 저장하고, 사실·출처·근거 구절의 형식을 검사해 챕터별 한 번만 배정한다(`insight_ids`). 형식 검사는 진위 보증이 아니며 실제 내용 확인은 AI 조사 단계에 의존한다. 출처 자료가 없으면 사실을 넣지 않고 경고한다. 배정한 출처와 음악 출처 문구는 업로드 설명에 남긴다. 기본 말투 이름은 '담담한 현실 풍자', CTA 간접화법 검사와 공백 정리 버그 수정. 그림은 절제된 표정·행동·소품 중심으로 지시한다. BGM은 `assets/bgm/{dry,tension,reflective}` → 루트 곡 순서로 고르고, 실제 곡이 없으면 경고·음악 없이 생성한다. `곡이름.json`의 `credit`을 설명에 포함한다. 기본 3곡(Long Stroll·Investigations·At Rest, Kevin MacLeod)을 공식 CC BY 4.0 배포본으로 포함하며 출처·이용 조건은 `assets/bgm/LICENSES.md`, 사용 방법은 `assets/bgm/README.md`. 음악 합성은 나레이션에 맞춘 자동 감쇠 + 최종 2패스 음량 맞춤. `npm run check`에 실제 ffmpeg 합성 검사(`longform-audio.check.mjs`) 포함. 기존 영상 캐시는 덮어쓰지 않는다. 새 AI 대본·그림·완성 영상의 실사용 품질은 아직 미검증이다.

1. 핫 키워드 실데이터 확인: 로그인 후 핫 키워드 → 지금 새로고침. 주제가 30개 안팎으로 다 들어오는지. 덜 들어오면 swiper 넘기기 로직(`naver.mjs hotKeywords`) 손볼 것.
2. (해결) `yjuns0519`와 `oducki`는 같은 블로그다(`rss.blog.naver.com/yjuns0519.xml`이 `oducki`로 리디렉트, 2026-10-17 확인).
   - 발행된 글 링크: 블로그 RSS(`https://rss.blog.naver.com/<blogId>.xml`, 최근 50편·제목·링크, 로그인 불필요)에서 제목으로 맞추면 글 목록에 "블로그에서 보기"를 붙일 수 있다. 임시저장 글은 주소가 없다. 아직 구현 안 함.
3. (완료) 네이버 임시저장 실검증 — 계정별(여러 계정) 저장은 아직.
4. 글 자동화: 설계는 `docs/글-자동화-설계.md`(A 이슈형, 임시저장까지·발행은 사람). 다음은 2단계 — 핫 키워드·숏텐츠에 "이슈형으로 쓰기"(공식 자료 찾기 + imageMode=real).
5. 인스타 자동화·스레드 자동화: 메뉴(자동화 그룹)와 "준비 중" 화면만 있음. 기능 설계 전.
6. 그 뒤: TypeScript / Tailwind 전환 검토.
