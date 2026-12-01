# 구성 요소와 빌려 쓴 것들

푸마시 에이전트 저장소에 들어 있는 파일, 의존하는 라이브러리와 외부 서비스, 그리고 아이디어를 빌려 온 기존 프로젝트를 정리했다. 기준은 main 브랜치(0.2.x)다.

먼저 범위를 분명히 해 둔다.

- 푸마시 에이전트는 라우터를 학습하지 않았다. 긴 질문은 빠른 모델에게 "한 번에 풀지, 나눠 풀지"를 한 번 묻고, 답할 모델은 측정한 성적 순서대로 쓴다.
- 리더가 계획·검토·합치기를 하는 팀 모드, 묶음 투표, 다른 모델의 검수는 측정에서 한 모델이 그냥 푸는 것보다 낫지 않아 화면에서 뺐다. `electron/team.cjs`는 코드로 남아 있지만 지금 화면에서는 쓰지 않는다.
- `bench/`는 측정 기록이다. 측정한 모델 점수(`src/ensemble-weights.json`)는 모델 순서에 쓴다. `src/model-levels.json`은 공개 지수로 만든 모델 수준표이고 아직 어디에서도 읽지 않는다.

## 파일 구조

```
pumasi-agent/
├── electron/                  # 데스크톱 앱의 메인 프로세스 (Node.js 쪽)
│   ├── main.cjs               # 창 생성, aurora:// 프로토콜, IPC 처리, 메뉴
│   ├── preload.cjs            # 화면(renderer)에 window.auroraAI만 노출하는 다리
│   ├── providers.cjs          # 제공자 호출 어댑터, 무료 모델 순서, 프롬프트
│   ├── smart.cjs              # 답 만들기: 살펴보기, 나눠 풀기, 프로그램으로 계산, 집중의 비교
│   ├── tools.cjs              # 모델이 부탁할 수 있는 도구 목록과 권한 단계
│   ├── search.cjs             # 키 없는 인터넷 검색과 페이지 읽기
│   ├── pumasi.cjs             # 푸마시: 암호화, 중계 서버 호출, 자동으로 돕기
│   ├── agent.cjs, workspace.cjs  # 코드 모드: 폴더 하나 안에서 읽기·고치기·명령 실행
│   ├── run-command.cjs, code-folders.cjs  # 코드 모드: 승인된 명령 실행(터미널과 같은 PATH), 고른 폴더 기억
│   ├── secrets.cjs            # 키를 OS 키체인으로 암호화해 저장, 답과 오류에서 키 가리기
│   ├── openrouter-login.cjs   # OpenRouter 로그인으로 키 받기
│   ├── worker-stats.cjs       # 모델별 성공률·응답 시간 (모델 이름과 숫자만)
│   ├── team.cjs, router.cjs   # 예전 팀 모드와 라우터 (지금 화면에서는 쓰지 않음)
│   └── updates.cjs            # electron-updater 연결, 업데이트 확인·재시작 안내
├── src/                       # 화면 (React)
│   ├── main.tsx               # 대화·설정 화면
│   ├── modes.tsx              # 모드 고르기 (얕게/깊게/집중)
│   ├── ask-progress.tsx       # 답을 기다리는 동안의 진행 표시
│   ├── code-sandbox.ts        # 모델이 쓴 프로그램을 격리된 프레임에서 실행
│   ├── pumasi.tsx             # 다른 사용자 돕기 설정
│   ├── code-view.tsx, code.ts # 코드 모드 화면
│   ├── code-store.ts, code-list.tsx  # 코드 모드 대화: 폴더별 목록, 저장, 탭을 떠나도 유지
│   ├── web-bridge.ts          # 웹에서 메인 프로세스 역할을 대신하는 다리
│   ├── routing.ts             # 설정과 타입 정의
│   ├── catalog.json           # 앱이 아는 모델 목록
│   └── i18n/                  # 영어 문구
├── public/sandbox.html        # 프로그램을 돌리는 격리 페이지 (scripts/build-sandbox.mjs가 생성)
├── relay/                     # 도움 요청을 나르는 중계 서버 (server.mjs, Docker 설정)
├── scripts/                   # 빌드·배포 도구
│   ├── build-web.mjs          # 웹 앱과 한/영 소개 페이지, sitemap 생성
│   ├── package.mjs            # electron-builder로 DMG·ZIP·EXE 생성
│   ├── publish-release.mjs    # 체크섬 계산과 GitHub Release 게시
│   ├── desktop-smoke.mjs      # Playwright로 Electron 화면 점검
│   ├── help-e2e.mjs           # 앱 두 대와 중계 서버로 도움 주고받기 점검
│   └── package-smoke.mjs      # 설치 파일을 풀어 실행 점검
├── tests/                     # node:test 단위 테스트 (모델 API는 모의 응답)
├── bench/                     # 측정 기록: 문항, 시험 생성기, 채점기, 원자료
└── docs/                      # 설정·릴리스·설계 문서
```

## 앱 안에서 요청이 지나가는 길

1. 화면(`src/main.tsx`)이 `window.auroraAI`의 함수를 부른다. 이 다리는 `preload.cjs`가 만든 것이고, 화면은 API 키를 보지 못한다. 웹에서는 `web-bridge.ts`가 같은 모양의 다리를 브라우저 안에서 만든다.
2. 메인 프로세스(`main.cjs`)가 IPC로 받아 `smart.cjs`의 `run()`으로 넘긴다.
3. `smart.cjs`가 질문을 살펴보고 한 번에 풀지 나눠 풀지를 정한 뒤, `providers.cjs`로 모델을 부른다. 한도에 걸리거나 멈추면 다음 모델로 넘긴다.
4. 모델이 프로그램으로 답하면 메인 프로세스가 그 프로그램을 화면으로 보내고, 화면이 `public/sandbox.html` 프레임 안의 워커에서 실행해 출력만 돌려준다. 메인 프로세스는 프로그램을 실행하지 않는다.
5. 푸마시는 `pumasi.cjs`가 요청자의 모델이 요약한 공개 요청문을 중계 서버(`relay/server.mjs`)에 올리고, 돕는 쪽 앱이 받아 자기 `smart.cjs`로 풀어 암호화한 답을 돌려준다. 요청문은 공개되고, 답은 요청자의 기기에서만 풀리게 암호화된다.

## 의존하는 라이브러리

실행에 들어가는 것:

| 패키지 | 하는 일 |
| --- | --- |
| [react](https://react.dev), react-dom | 화면 전체 |
| [lucide-react](https://lucide.dev) | 아이콘 |
| [electron-updater](https://www.electron.build/auto-update) | 설치 앱의 업데이트 확인·다운로드 (GitHub Release 피드) |

개발과 빌드에만 쓰는 것:

| 패키지 | 하는 일 |
| --- | --- |
| [electron](https://www.electronjs.org) | 데스크톱 앱 런타임 |
| [electron-builder](https://www.electron.build) | DMG·ZIP·EXE·Store 패키지 생성, 서명·공증 연결 |
| [vite](https://vite.dev), @vitejs/plugin-react | 화면 번들링 |
| [typescript](https://www.typescriptlang.org), [tsx](https://tsx.is) | 타입 검사, `.ts` 테스트 바로 실행 |
| [@playwright/test](https://playwright.dev) | Electron 화면·설치 파일 점검 |
| [@resvg/resvg-js](https://github.com/thx/resvg-js) | 아이콘 SVG를 PNG로 변환 |
| js-yaml | 업데이트 피드(`latest-mac.yml` 등) 읽기·병합 |
| prettier | 코드 정리 |

모델 제공자용 SDK는 쓰지 않는다. 네 제공자 모두 `fetch`로 직접 부른다.

## 외부 서비스

| 서비스 | 쓰는 곳 | 비용 |
| --- | --- | --- |
| NVIDIA, OpenRouter, Groq | 무료 모델 (Nemotron, GPT-OSS 등) | 무료 한도 안에서 무료 |
| Google Gemini (OpenAI 호환 주소) | 무료 모델 (Flash, Flash-Lite) | 무료 한도 안에서 무료 |
| OpenAI Responses API, Anthropic Messages API | 유료 모델. 무료가 모두 막혔을 때나 직접 골랐을 때 | 유료 API 키 |
| [Ollama](https://ollama.com) | 내 컴퓨터에서 도는 모델 (기본 `qwen3`) | 무료, 대신 내 컴퓨터 자원 사용 |
| OpenAI 호환 서버 | 주소를 직접 넣은 경우 | 제공자마다 다름 |
| 중계 서버 (`relay/`) | 공개 요청문, 답의 암호문, 점수 | 직접 운영 |
| GitHub Releases, Vercel | 설치 파일 배포, 웹 앱 | — |

## 빌려 온 아이디어

푸마시 에이전트의 구조는 이미 알려진 방식들을 가져와 작게 붙인 것이다.

- **계산은 프로그램으로:** 모델이 답 대신 프로그램을 쓰고 실행 결과를 답으로 쓰는 방식은 Program of Thoughts, PAL 같은 연구와 여러 서비스의 코드 실행 기능에서 이미 쓰는 방식이다.
- **예전 팀 모드 (지금은 뺌):** Anthropic의 [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)에 정리된 orchestrator-workers와 evaluator-optimizer 패턴을 옮긴 것이었다.
- **`bench/`의 "여러 모델이 답하고 하나가 합치기":** Together AI의 [Mixture-of-Agents](https://github.com/togethercomputer/MoA)(2024)와 같은 구조다. 여러 답을 모아 합치는 연구로는 [LLM-Blender](https://github.com/yuchenlin/LLM-Blender)(2023)도 있다.
- **질문마다 모델 고르기:** 학습된 라우터는 LMSYS의 [RouteLLM](https://github.com/lm-sys/RouteLLM), 서비스로는 [OpenRouter](https://openrouter.ai)의 `openrouter/auto`가 있다. 푸마시 에이전트는 라우터를 학습하지 않았고, 측정한 성적 순서대로 쓰는 방식이라 이것들보다 단순하다.
- **여러 제공자를 하나의 주소로:** [LiteLLM](https://github.com/BerriAI/litellm) 같은 게이트웨이가 하는 일이다. 푸마시 에이전트의 `providers.cjs`는 몇 제공자만 직접 연결한 작은 어댑터다.
- **검색 결과를 붙여 답하기, 다른 모델로 사실 대조:** 일반적인 RAG와 자기 검증(self-verification) 방식이다.

문서 구성은 [nanochat](https://github.com/karpathy/nanochat) README의 파일 구조 설명과 감사의 말 형식을 참고했다.
