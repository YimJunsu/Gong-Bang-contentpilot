'use client';
// 사용 안내 투어: 화면 요소(data-tour="...")를 강조하고 옆에 설명 상자를 띄운다. 이전/다음, 진행 점, ESC로 닫기.
// 단계에 tab이 있으면 그 화면으로 이동한 뒤 요소를 찾는다. 요소가 없으면 가운데에 띄운다.
import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export const TourContext = createContext(() => {});

// **굵게** 와 `코드` 만 지원하는 아주 작은 서식
const rich = (text) => String(text).split(/(\*\*.+?\*\*|`.+?`)/g).map((part, i) => (
  part.startsWith('**') ? <b key={i}>{part.slice(2, -2)}</b> : part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part
));

const settingsSteps = [
  { target: 'settings-blog', title: '블로그 작업 폴더', body: [
    '글이 저장될 폴더 경로를 입력하세요. 예: `D:\\BLOG\\내블로그`',
    '폴더 안에 **AGENTS.md**(말투·분량·구성 규칙)를 두면 AI가 그대로 따릅니다. 없으면 기본 형식으로 씁니다.',
    '폴더 안의 하위 폴더가 그대로 **글 분류**가 됩니다. 예: `맛집\\`, `여행\\`'
  ] },
  { target: 'settings-collect', title: '주제를 가져올 화면', body: [
    '**핫 키워드**는 네이버에 로그인돼 있으면 크리에이터 어드바이저에서 알아서 받아 옵니다. 주소를 넣을 필요가 없습니다.',
    '**숏텐츠 자동 조회 간격**: 숏텐츠는 로그인 없이 받아 옵니다. 기본 30분마다, 0이면 끕니다.'
  ] },
  { target: 'settings-ai', title: 'AI 엔진', body: [
    '**codex**: 글과 이미지를 함께 만듭니다. 처음 한 번 터미널에서 `npm i -g @openai/codex` 설치 후 `codex login`.',
    '**claude**: Claude Code(`claude` 명령)가 설치돼 있으면 바로 씁니다.',
    '작업마다 화면에서 바꿀 수 있습니다. AI는 백그라운드에서 돌고, 대화 기록을 남기지 않습니다.'
  ] }
];

const accountsStep = { target: 'settings-accounts', title: '계정 관리', body: [
  '**네이버 블로그**는 여러 계정을 둘 수 있습니다. 계정마다 **로그인 창 열기**로 뜬 크롬에서 직접 로그인하세요(**로그인 상태 유지** 체크). 비밀번호는 이 도구가 받지 않습니다.',
  '**기본** 계정으로 핫 키워드를 받고 임시저장합니다. 계정이 둘 이상이면 글 생성하기·글 목록에서 저장할 계정을 고를 수 있습니다.',
  '블로그 아이디는 세션 확인 때 채워집니다. 로그인한 블로그와 다르면 경고가 뜹니다.',
  '**인스타그램·스레드**는 지금은 이름과 아이디만 적어 둡니다. 자동화 기능이 생기면 연결합니다.'
] };

export const TOURS = {
  setup: [
    { title: '공방-콘텐츠파일럿 시작하기', body: [
      '이 PC에서 돌아가는 콘텐츠 작업 도우미입니다. 지금은 네이버 블로그를 돕고, 인스타·스레드 자동화를 준비 중입니다.',
      '**글 자동 작성 → 네이버 임시저장**, **핫 키워드·숏텐츠로 주제 찾기**, **썰 숏폼 만들기**를 한 화면에서 합니다.',
      '처음 한 번만 순서대로 설정하면 됩니다. 언제든 ESC로 닫고, 홈의 **사용 안내**에서 다시 볼 수 있습니다.'
    ] },
    ...settingsSteps.map((s, i) => ({ ...s, tab: 'settings', title: `${i + 1}. ${s.title}` })),
    { tab: 'settings', target: 'settings-save', title: '설정 저장', body: ['입력했으면 **설정 저장**을 누르세요. 이 PC의 `config.json`에만 저장됩니다.'] },
    { tab: 'settings', target: 'settings-accounts', title: '4. 네이버 계정 로그인 (처음 한 번)', body: [
      '**계정 관리**에서 네이버 계정을 추가하고(이미 있으면 그대로) **로그인 창 열기** → 뜬 크롬 창에서 직접 로그인하세요. **로그인 상태 유지**를 켜야 서버를 다시 켜도 풀리지 않습니다. 비밀번호는 이 도구가 다루지 않습니다.',
      '로그인은 계정마다 전용 크롬 프로필에 남아서, 이후엔 창 없이 백그라운드로 임시저장합니다.',
      '블로그를 여러 개 운영하면 계정을 더 추가하고, 주로 쓸 계정을 **기본**으로 두세요.'
    ] },
    { target: 'nav', title: '메뉴 둘러보기', body: [
      '**블로그**: 주제 찾기(핫 키워드·숏텐츠) → 글 쓰기(한 편 작성 + 임시저장) → 글 목록. 체험단·댓글 답방도 여기.',
      '**숏폼**: 썰 만들기 → 만든 영상에서 보고 올리기. (다른 숏폼은 새로 설계 중)',
      '맨 아래: 곧 나와요(준비 중인 자동화), 작업 로그, 설정.'
    ] },
    { title: '준비 끝', body: [
      '각 화면 제목 옆 **사용 안내**를 누르면 그 화면의 기능을 따로 안내합니다.',
      '코드를 업데이트했거나 화면이 이상하면 `start.cmd`를 다시 실행하세요. 서버를 껐다 켜고 새로 빌드합니다.'
    ] }
  ],
  auto: [
    { title: '글 자동화 (준비 중)', body: [
      '정해진 시간마다 숏텐츠·핫 키워드에서 SEO에 좋은 주제를 골라 글까지 자동으로 만드는 기능입니다. 지금은 준비 중입니다.',
      '그동안은 **글 생성하기**나 숏텐츠의 **이걸로 글쓰기**로 한 편씩 만들 수 있습니다.'
    ] }
  ],
  visits: [
    { target: 'visits-drafts', title: '댓글 답방', body: [
      '**답방 준비**를 누르면 내소식에서 새 댓글을 읽고, **서로이웃**이 남긴 것만 골라 그 이웃의 최근 글로 AI가 댓글 초안을 씁니다.',
      '초안을 확인하고 고친 뒤 **보내기**를 눌러야 댓글이 달립니다. 하루 20개까지, 보내기 사이 30초, 같은 이웃은 7일에 한 번입니다.',
      '민감한 글(부고·질병 등)이나 읽을 수 없는 글은 AI가 건너뜁니다.'
    ] }
  ],
  insta: [
    { title: '인스타 자동화 (준비 중)', body: [
      '만든 글·숏폼을 인스타그램 게시물·릴스로 바꿔 올리는 기능입니다. 지금은 준비 중입니다.'
    ] }
  ],
  threads: [
    { title: '스레드 자동화 (준비 중)', body: [
      '만든 글을 스레드(Threads)에 맞는 짧은 글로 바꿔 올리는 기능입니다. 지금은 준비 중입니다.'
    ] }
  ],
  home: [
    { target: 'home-strip', title: '오늘 현황', body: [
      '네이버 로그인 상태, 오늘 만든 글과 그중 임시저장한 수, 지금 돌고 있는 작업 수를 보여 줍니다.',
      '로그인이 풀렸으면 **로그인 창 열기**로 다시 로그인하세요.'
    ] },
    { target: 'home-picks', title: '추천 주제', body: [
      '**수집하고 추천받기**: 핫 키워드와 지금 숏텐츠 목록을 읽고, AI가 이미 쓴 글과 겹치지 않는 주제 5~10개를 골라 줍니다.',
      '추천마다 분류, 메인 키워드, 왜 지금 쓰면 좋은지, 어떤 각도로 쓸지가 나옵니다.',
      '**이 주제로 쓰기**를 누르면 글 생성하기에 주제와 분류가 채워집니다.'
    ] }
  ],
  campaigns: [
    { target: 'campaign-filter', title: '나에게 맞는 체험단 찾기', body: ['업체명·지역·제공 내역으로 검색하고, **지역·유형·카테고리·사이트·마감** 조건을 조합하세요.', '선택한 조건은 주소에 남아 새로고침하거나 링크를 다시 열어도 유지됩니다.'] },
    { target: 'campaign-results', title: '지도에서 근처부터, 목록에서 비교', body: ['**지도**에서는 내 위치(또는 마지막으로 본 곳) 근처의 방문형 체험단이 핀으로 보이고, 오른쪽에 가까운 순으로 나옵니다. 핀을 누르면 공고 요약과 원본 링크가 뜹니다. 배송형·기자단은 지도 밖이라 목록에서 봅니다.', '**카드/표**로 보기를 바꾸고 마감·경쟁률·모집 인원 순으로 비교하세요. 경쟁률 미공개 공고는 뒤에 표시됩니다.', '공고 제목을 누르면 **원본 사이트가 새 탭**으로 열립니다. 신청은 원본에서 직접 진행하세요. 별을 누르면 이 PC에 즐겨찾기로 저장됩니다.'] },
    { target: 'campaign-sources', title: '사이트와 수집 상태', body: ['**지금 수집하기**로 새 목록을 받습니다. 서버가 켜져 있으면 한국 시간 06~24시에 3시간마다 자동 수집합니다.', '수집이 제한된 사이트는 **원본 바로가기**를 제공합니다. 사이트 수집을 끄면 해당 공고를 숨깁니다.'] }
  ],
  shortents: [
    { target: 'shortents-filter', title: '숏텐츠 모아 보기', body: [
      '네이버 검색창의 숏텐츠(20개)와 분류별 숏텐츠(엔터·부동산·증권·여행맛집·리빙푸드·패션뷰티·카테크·스포츠·영화·드라마, 각 5개)를 자동으로 받아 둡니다.',
      '**지금 목록**은 방금 받은 것, **최근 이틀**은 그사이 보였던 것까지 보여 줍니다.',
      '**새로 뜬 것만**: 이번에 처음 나온 주제만. **비슷한 글 있는 건 숨기기**: 이미 쓴 글과 제목이 겹치는 주제를 뺍니다.'
    ] },
    { target: 'shortents-list', title: '골라서 바로 쓰기', body: [
      '**바로 쓰기**: 숏텐츠 요약 화면을 참고 자료로 넘겨 백그라운드에서 바로 씁니다. 줄마다 진행 상태가 보입니다.',
      '**더 넣고 쓰기**: 요청사항·사진·참고 자료를 더 넣고 싶을 때. 주제와 참고 자료가 채워진 채로 넘어갑니다.',
      '"비슷한 글이 있어요"가 보이면 이미 쓴 글과 겹칠 수 있으니 각도를 바꾸거나 건너뛰세요.'
    ] }
  ],
  topics: [
    { title: '주제 찾기', body: ['위 탭으로 **핫 키워드**(어제 블로그로 많이 들어온 검색어)와 **숏텐츠**(네이버 검색창 요약 주제)를 오갑니다.', '제목을 누르면 네이버에서 열립니다. **바로 쓰기**는 곧장 글을 쓰고, **더 넣고 쓰기**는 요청사항·사진을 더 넣을 수 있게 글 쓰기 화면으로 넘어갑니다.'] },
    { target: 'hot-filter', title: '핫 키워드 모아 보기', body: [
      '크리에이터 어드바이저 **트렌드 → 주제별 인기유입검색어**입니다. 어제 하루 블로그 글로 많이 들어온 검색어를 주제별로 보여 줍니다.',
      '로그인돼 있으면 6시간마다 알아서 받고, **지금 새로고침**으로 바로 받을 수도 있습니다.',
      '**▲숫자**는 순위가 오른 만큼, **NEW**는 새로 등장한 검색어입니다. **오르는 것만**으로 급상승 검색어만 볼 수 있습니다.'
    ] },
    { target: 'hot-list', title: '골라서 바로 쓰기', body: [
      '**바로 쓰기**: 검색어를 주제로 백그라운드에서 바로 씁니다. **더 넣고 쓰기**: 요청사항·자료를 더 넣고 싶을 때.',
      '"비슷한 글이 있어요"가 보이면 이미 쓴 글과 겹칠 수 있으니 각도를 바꾸거나 건너뛰세요.'
    ] }
  ],
  write: [
    { target: 'write-topic', title: '주제', body: ['쓸 주제를 한 줄로 적습니다. 예: `용산 아이파크몰 치이카와마켓 웨이팅`', '추천 주제나 숏텐츠에서 넘어오면 자동으로 채워집니다.'] },
    { target: 'write-refs', title: '참고 링크 · 요청사항 · 첨부', body: [
      '**참고 링크**: 공식 페이지·공지 주소를 한 줄에 하나씩. 서버가 페이지 내용을 읽어 함께 넘기고, 요청하면 그 페이지 이미지도 내려받아 씁니다.',
      '**요청사항**: ChatGPT에 쓰던 그대로 적으면 됩니다. 강조·인용, 쓸 이미지, 썸네일 장면, 말투 등.',
      '**내 사진·영상**: 직접 찍은 사진. 본문에 실제 사진으로 들어갑니다.',
      '**참고 자료**: PDF·HTML·캡처. 사실·숫자 확인용이고, 그 안의 이미지는 블로그 스타일로 새로 만듭니다.'
    ] },
    { target: 'write-options', title: '분류 · AI 엔진', body: [
      '**분류**: 블로그 폴더에서 찾은 분류 중 고릅니다. "규칙에 따라 자동"이면 AGENTS.md 기준으로 AI가 정합니다.',
      '**AI 엔진**: codex는 이미지까지 만들고, claude는 글 위주입니다.'
    ] },
    { target: 'write-start', title: '글 생성 시작', body: [
      '누르면 **작업 로그**로 이동해 진행 상황을 보여 줍니다. 몇 분 걸릴 수 있고, 화면을 닫아도 계속 돕니다.',
      '결과는 `블로그 폴더\\분류\\날짜-주제\\`에 html·meta.json·이미지로 저장됩니다.',
      '**다 쓰면 임시저장까지**: 네이버 글쓰기 화면을 백그라운드로 열어 본문·이미지를 넣고 **저장**만 누릅니다. 발행은 하지 않습니다.'
    ] }
  ],
  shortlist: [
    { target: 'shorts-list', title: '만든 영상', body: ['**올릴 차례 / 전체**로 올린 것을 숨길 수 있습니다.', '편을 누르면 미리보기·제목·설명이 나옵니다. **제목 복사·설명 복사**로 붙여 넣어 직접 올린 뒤 **올렸어요**를 누르세요.', '**대본 고치기**로 자막·장면을 고치고 다시 렌더링할 수 있습니다.'] }
  ],
  extract: [
    { target: 'extract-form', title: 'mp3·mp4 추출기', body: ['유튜브 주소(영상·쇼츠)를 넣고 **mp3**(소리만) 또는 **mp4**(영상)를 고른 뒤 **추출하기**.', '이 PC의 `data\\downloads`에 받아 둡니다. 내 영상이나 쓸 권한이 있는 영상만 받아 주세요.'] },
    { target: 'extract-list', title: '받은 파일', body: ['**내 기기에 저장**: 지금 보고 있는 기기(PC·휴대폰)로 내려받습니다. 휴대폰은 같은 와이파이에서 이 화면을 열면 됩니다.', '**들어 보기·보기**로 확인하고, 필요 없으면 **삭제**(휴지통으로).'] }
  ],
  soon: [
    { title: '곧 나와요', body: ['인스타 자동화·스레드 자동화를 준비하고 있습니다. 카드를 누르면 완성됐을 때 모습을 미리 볼 수 있습니다.'] }
  ],
  longform: [
    { title: '빠박이 롱폼', body: [
      '유튜브 채널 **시간도둑 빠박이**에 올릴, 빠박이가 주인공인 **10분 안팎 썰 영상**을 만들어 둡니다. 대본 → 장면 그림 → 음성 → 자막까지 한 번에 하고, 업로드는 직접 합니다.',
      '한 편에 **1시간 안팎**이 걸립니다(그림이 가장 오래 걸림). 중간에 멈춰도 **이어서 만들기**로 끝난 단계는 건너뜁니다.'
    ] },
    { target: 'longform-hero', title: '고정 주인공', body: ['모든 영상에서 썰의 주인공을 맡는 캐릭터입니다. 이름·성격·외형 설명(영어)과 기준 그림 한 장을 등록하면 장면마다 이 그림을 보고 같은 모습으로 그립니다. 사수·동료 같은 조연은 영상마다 새로 나옵니다.'] },
    { target: 'longform-tts', title: '목소리', body: ['기본은 무료 **Edge 인준**입니다. **타입캐스트**를 고르면 API 키를 넣고 **목소리 목록 불러오기**로 목소리를 고릅니다. 미리듣기는 무료, **빠박이 대사로 들어 보기**는 약 50자가 차감됩니다.', '타입캐스트 **무료 요금제로 만든 음성은 상업적 이용 불가·출처 표기 필요**입니다. 수익 창출할 영상은 유료로 만드세요.'] },
    { target: 'longform-make', title: '만들기', body: ['분야를 고르고 필요하면 주제를 직접 적으세요. 비워 두면 분야 안에서 AI가 정합니다. 길이는 짧게 6분 / 보통 10분 / 길게 15분입니다.'] },
    { target: 'longform-voice', title: '말투', body: [
      '기본은 **담담한 3인칭 평어체**(~였다·~했다)입니다. 챕터마다 쓴 글을 **소리 내어 읽었을 때 어색한지 자동 검수**합니다: 번역투, 접속부사 남발, 이름으로 문장 반복, 같은 끝말 반복, 숫자 부족, 구독·댓글 유도 누락 등.',
      '걸리면 걸린 곳만 고쳐 다시 씁니다(최대 2번). **말투 메모**에 원하는 느낌을 적으면 가장 우선해서 반영합니다.'
    ] },
    { target: 'longform-runs', title: '최근 실행', body: ['단계별 진행(뼈대 → 대본 → 장면 → 그림 → 음성 → 영상 → 합치기)이 보입니다. 실패하면 **이어서 만들기**를 누르세요. 다 만든 영상은 만든 영상 → 롱폼에서 보고 제목·설명을 복사해 올립니다.'] }
  ],
  ppshorts: [
    { target: 'ppshorts-make', title: '빠박이 쇼츠 만들기', body: ['**상황 한 줄**만 적으면 대본(커뮤니티 썰 말투, 첫 줄 후킹·반전·댓글 유도) → 그림 → 타입캐스트 목소리 → **움직이는 만화**(30~45초 세로)를 만듭니다.', '**첫 대사**는 영상 맨 앞에 그대로 들어갑니다. 빠박이 목소리는 롱폼에서 고른 목소리와 같습니다(타입캐스트 키 필요).'] },
    { target: 'ppshorts-runs', title: '최근 실행', body: ['대본 → 그림 → 목소리 → 영상 순서로 진행이 보입니다. 실패하면 **이어서 만들기**로 남은 단계만 합니다. 다 만들면 **만든 영상 → 쇼츠**에서 유튜브·인스타 문구를 복사해 직접 올리세요.'] }
  ],
  pplist: [
    { title: '빠박이 만든 영상', body: ['만든 빠박이 영상을 **쇼츠 / 롱폼** 탭으로 나눠 봅니다. 쇼츠는 **유튜브 문구 복사**·**인스타 문구 복사**(제목·설명·해시태그·캡션) 뒤 직접 올리고 **올렸어요**를 누르세요.', '썰 숏폼은 **숏폼 → 만든 영상**에 따로 있습니다.'] }
  ],
  products: [
    { title: '오늘의 상품', body: [
      '쿠팡 링크와 한줄 소감만 넣으면 **상품 정보 확인 → 착용샷 → 글 → 임시저장**까지 합니다. 파트너스 고지 문구와 글 끝 링크 카드도 자동으로 넣습니다. 발행은 직접 하세요.',
      '한 줄이 상품 하나입니다. **상품 추가**로 줄을 늘리고 **모두 생성**을 누르면 차례로 한 편씩 씁니다(한 편에 12분쯤).'
    ] },
    { target: 'products-row', title: '상품 한 줄', body: [
      '**쿠팡 링크**는 필수입니다. 글 쓰는 AI가 링크를 열어 상품명·가격·옵션을 확인합니다.',
      '**직접 써 봤어요**를 체크하면 한줄 소감을 제 경험으로 씁니다. 체크하지 않으면 후기에서 본 반응 정도로만 쓰고, 직접 입어 본 것처럼 쓰지 않습니다.',
      '쿠팡이 AI의 링크 열기를 막으면 **캡처**가 필요합니다. 칸을 누르고 Ctrl+V로 붙여넣으세요(최대 4장). 다른 구매자의 후기 화면은 글에 싣지 않고 참고만 합니다.'
    ] },
    { target: 'products-run', title: '모두 생성', body: ['줄마다 진행 상태가 보입니다. 앞 줄이 실패해도 다음 줄은 계속 씁니다. 다 쓴 글은 줄 아래 제목을 눌러 미리보고, 네이버 임시저장함에서 확인해 발행하세요.'] }
  ],
  shopconnect: [
    { title: '쇼핑 커넥트', body: [
      '키워드로 **네이버 쇼핑 커넥트** 상품을 찾고, 고른 상품마다 **링크 발급 → 리뷰 정리 → 착용·사용 사진 → 글 → 임시저장**까지 합니다. 대가성 문구와 글 끝 링크 카드도 자동으로 넣습니다. 발행은 직접 하세요.',
      '기본 네이버 계정이 브랜드 커넥트(쇼핑 커넥트)에 가입·로그인돼 있어야 합니다. 로그인할 때 **로그인 상태 유지**를 체크하세요.'
    ] },
    { target: 'shop-search', title: '키워드', body: ['직접 넣거나, **요일별 키워드**를 정해 두면 화면을 열 때 오늘 키워드가 채워집니다. **상품 찾기**를 누르면 네이버 랭킹 순 상품을 받아 옵니다(30초쯤).'] },
    { target: 'shop-list', title: '상품 고르기', body: ['**리뷰 많은 순·별점 순**으로 바꿔 볼 수 있습니다. 글로 만들 상품을 체크하세요(최대 5개). **발급됨**은 이미 링크를 받은 상품입니다.'] },
    { target: 'shop-run', title: '글 만들기', body: ['상품마다 **착용·사용 장면 요청**을 적을 수 있습니다(선택). 착용샷 모델은 블로그 폴더 규칙을 따릅니다.', '직접 써 본 상품이 아니므로 리뷰에서 반복되는 반응만 씁니다. 한 편에 12분쯤, 차례로 씁니다.'] }
  ],
  autoposts: [
    { title: '글 자동화', body: [
      '핫 키워드·숏텐츠에서 AI가 주제를 골라 **글 쓰기 → 임시저장**까지 해 둡니다. **발행은 직접** 하세요. 한 편에 12분쯤 걸립니다.',
      '이 프로그램이 **켜져 있을 때만** 돕니다. 꺼져 있던 시각은 따라잡지 않고 건너뜁니다.'
    ] },
    { target: 'autopost-now', title: '지금 자동으로 쓰기', body: ['설정 없이 바로 씁니다. 편 수(1~5)를 고르면 기본 계정에서 모든 분류, 핫 키워드와 숏텐츠를 모두 보고 주제가 겹치지 않게 차례로 씁니다. 하루 상한은 무시하지만 오늘 편 수에는 셉니다.', '쓰는 중에는 새 실행을 시작할 수 없습니다. 끝나면 다시 누르세요.'] },
    { target: 'autopost-schedules', title: '스케줄', body: [
      '시각마다 **계정·요일·분류·출처·편 수**를 따로 정합니다. 줄의 **지금 실행**은 시각을 기다리지 않고 그 설정으로 바로 돌립니다.',
      '**하루 상한**(계정마다)을 넘으면 그날 스케줄은 건너뜁니다. 연속 3번 실패해도 그날은 멈추고 알림이 옵니다.',
      '주제는 AI가 고르되, 이미 쓴 글과 겹치거나 사생활·루머·사건사고 주제는 뺍니다.'
    ] },
    { target: 'autopost-recent', title: '최근 실행', body: ['쓴 글 제목을 누르면 미리보기가 열립니다. 건너뛴 이유도 여기 남습니다. 글은 네이버 임시저장함에서 확인하고 직접 발행하세요.'] }
  ],
  shorts: [
    { title: '썰 만들기', body: ['썰 주제를 넣거나 더쿠·네이트판 등에서 읽은 글을 붙여 넣고, 말투·길이를 고른 뒤 **만들기 시작**. 칸을 비우면 요즘 화제에서 AI가 주제를 고릅니다.', '대본 → 장면마다 실사 사진 → 목소리·자막 영상까지 만듭니다. 다 만든 편은 **만든 영상**에서 봅니다.'] },
    { target: 'shorts-voice', title: '목소리 설정', body: [
      '**Edge**: 무료, 키 없음. 속삭임·화남 같은 감정은 높낮이·속도·음량으로 흉내 냅니다.',
      '**ElevenLabs**: API 키가 필요합니다. 감정을 실제로 연기합니다(기본 목소리 Adam). 무료 요금제는 상업적 이용이 안 되고 출처 표기가 필요합니다.',
      '바꾼 뒤 **목소리 저장**을 누르세요.'
    ] },
    { target: 'shorts-list', title: '만든 숏폼 · 대본 고치기', body: [
      '줄을 누르면 미리보기와 대본 고치기 창이 뜹니다. 결과 파일은 공방 폴더 `output\\쇼츠썰\\날짜-제목\\short.mp4`(블로그 폴더가 아닙니다).',
      '대본의 문장(lines)마다 **tone**: normal(보통) · emphasis(강조) · angry(화남) · whisper(속삭임) · excited(신남).',
      '`*별표*`로 감싼 단어는 노랗게, 이글이글한 글씨로 강조됩니다. **stamp**는 장면에 찍히는 스티커 문구입니다.',
      '고르고 싶으면 장면 **enter**(slide·zoomblur·drop·glitch·flip·wipe·spin·pop), **focus**(줌 지점 [가로%, 세로%]), 문장 **move**(punch·zoomout·pan·shake·bounce)도 적을 수 있습니다.',
      '다시 렌더링하면 바뀐 문장만 음성을 새로 만들어서 빠릅니다.'
    ] }
  ],
  posts: [
    { target: 'posts-toolbar', title: '거르기 · 찾기', body: [
      '분류 탭, 제목·키워드 검색, 임시저장 상태, 정렬(최신·오래된·제목)로 거릅니다.',
      '오늘 올릴 글을 고를 땐 **아직 안 한 글**만 보면 편합니다.'
    ] },
    { target: 'posts-table', title: '글마다 할 수 있는 것', body: [
      '썸네일, 메인 키워드, 이미지·태그 수를 보여 주고, 날짜순일 땐 날짜별로 묶습니다.',
      '**폴더**: 탐색기로 글 폴더를 엽니다.',
      '**임시저장**: 네이버 글쓰기 화면에 본문·이미지를 넣고 저장합니다. 네이버 로그인이 필요합니다.'
    ] }
  ],
  jobs: [
    { target: 'jobs-table', title: '작업 로그', body: [
      '줄을 누르면 바로 아래에 로그가 열리고, 다시 누르면 닫힙니다. 진행 중이면 3초마다 갱신됩니다.',
      '**재시도 / 다시 생성**: 같은 입력으로 처음부터 다시 합니다.',
      '**영상만 다시**(숏폼): 대본은 두고, 저장된 음성으로 영상만 다시 만듭니다.',
      '**삭제**: 기록과 로그만 지웁니다. 만든 글·영상 파일은 그대로입니다.'
    ] },
    { target: 'head-tools', title: '한꺼번에 정리', body: ['**끝난 기록 모두 지우기**: 완료·실패한 기록을 지웁니다. 진행 중인 작업은 남습니다.'] }
  ],
  settings: [
    accountsStep,
    ...settingsSteps,
    { target: 'settings-save', title: '저장', body: ['숏폼 목소리는 **썰 만들기** 화면의 "목소리 설정"에서 정합니다.'] }
  ]
};
TOURS.topics.push(...TOURS.shortents); // 주제 찾기 화면은 두 탭 안내를 이어서(없는 탭 요소는 가운데에 뜬다)
// 화면 → 그 화면 안내
export const TOUR_OF_TAB = { visits: 'visits', auto: 'autoposts', autoposts: 'autoposts', products: 'products', shopconnect: 'shopconnect', longform: 'longform', ppshorts: 'ppshorts', pplist: 'pplist', insta: 'soon', threads: 'soon', soon: 'soon', extract: 'extract', shortlist: 'shortlist', topics: 'topics', home: 'home', reward: 'topics', shortents: 'topics', campaigns: 'campaigns', write: 'write', ssul: 'shorts', shorts: 'shorts', shortform: 'shorts', reel: 'shorts', clip: 'shorts', character: 'shorts', autoshorts: 'shorts', posts: 'posts', jobs: 'jobs', settings: 'settings' };

const GAP = 14, W = 400;
export function Tour({ steps, onClose, go }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const [boxH, setBoxH] = useState(0);
  const box = useRef(null);
  const step = steps[i];
  const last = i === steps.length - 1;

  // 같은 이름이 둘이면 지금 보이는 쪽을 고른다 (메뉴: PC는 사이드바, 휴대폰은 ☰ 버튼 — 닫힌 사이드바는 visibility: hidden)
  const find = useCallback(() => (step.target
    ? [...document.querySelectorAll(`[data-tour="${step.target}"]`)].find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden') || null
    : null), [step]);
  const measure = useCallback(() => { const el = find(); setRect(el ? el.getBoundingClientRect() : null); }, [find]);

  // 단계가 바뀌면: 필요한 화면으로 이동 → 요소가 그려질 때까지 기다림 → 화면 가운데로 스크롤 → 위치 측정
  useEffect(() => {
    if (step.tab) go(step.tab);
    setRect(null);
    let tries = 0;
    let timer;
    const look = () => {
      const el = find();
      // 바로 한 번 재고(가운데로 튀었다 돌아오는 깜빡임 방지), 스크롤이 끝난 뒤 다시 잰다
      if (el) { measure(); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); timer = setTimeout(measure, 380); }
      else if (step.target && tries++ < 40) timer = setTimeout(look, 50);
    };
    look();
    return () => clearTimeout(timer);
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => { window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); };
  }, [measure]);

  const next = useCallback(() => (last ? onClose(true) : setI((n) => n + 1)), [last, onClose]);
  const prev = useCallback(() => setI((n) => Math.max(0, n - 1)), []);
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') onClose(false);
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [next, prev, onClose]);
  useEffect(() => { box.current?.querySelector('.tour-next')?.focus(); }, [i]);
  useLayoutEffect(() => { if (box.current) setBoxH(box.current.offsetHeight); });

  // 설명 상자 위치: 요소 아래 → 공간이 없으면 위 → 그래도 없으면 화면 가운데
  let style = { width: W };
  if (rect) {
    const vw = window.innerWidth, vh = window.innerHeight;
    const width = Math.min(W, vw - 32);
    let top = rect.bottom + GAP;
    if (top + boxH > vh - 16) top = rect.top - boxH - GAP;
    if (top < 16) top = Math.max(16, vh - boxH - 16);
    style = { width, top, left: Math.min(Math.max(16, rect.left), vw - width - 16) };
  }

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label={step.title}>
      {rect
        ? <div className="tour-spot" style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 }} />
        : <div className="tour-dim" />}
      <div ref={box} className={`tour-box${rect ? '' : ' center'}`} style={style}>
        <div className="tour-head">
          <b>{step.title}</b>
          <button className="tour-x" onClick={() => onClose(false)} aria-label="안내 닫기">×</button>
        </div>
        {step.body.length > 1 ? <ul>{step.body.map((line, k) => <li key={k}>{rich(line)}</li>)}</ul> : <p>{rich(step.body[0])}</p>}
        <div className="tour-foot">
          <div className="tour-dots" aria-label={`${steps.length}단계 중 ${i + 1}단계`}>
            {steps.map((_, k) => <span key={k} className={k === i ? 'on' : ''} />)}
          </div>
          <span className="muted tour-esc">ESC로 닫기</span>
          {i > 0 && <button className="btn" onClick={prev}>‹ 이전</button>}
          <button className="btn primary tour-next" onClick={next}>{last ? '완료' : '다음 ›'}</button>
        </div>
      </div>
    </div>
  );
}
