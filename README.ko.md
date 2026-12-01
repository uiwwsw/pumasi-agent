<div align="center">

<img src="https://raw.githubusercontent.com/uiwwsw/pumasi-agent/main/build/icon.svg" alt="푸마시 에이전트" width="96" height="96">

<h1>푸마시 에이전트 <sub>Pumasi Agent</sub></h1>

<p><b>무료 AI를 이어 씁니다. 막히면 서로 돕습니다.</b><br>여러 회사의 무료 모델을 연결해 한 곳이 한도에 걸려도 다음 모델이 이어받습니다. 안 풀리는 문제는 다른 사용자의 AI가 풀어 줍니다.</p>

<p>이름은 서로 일을 거들어 주는 <b>품앗이</b>에서 따왔습니다.</p>

<p>
<a href="https://github.com/uiwwsw/pumasi-agent/releases"><img alt="release" src="https://img.shields.io/github/v/release/uiwwsw/pumasi-agent?include_prereleases&style=flat-square&label=release"></a>
<a href="https://github.com/uiwwsw/pumasi-agent/actions/workflows/check.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/uiwwsw/pumasi-agent/check.yml?branch=main&style=flat-square&label=CI"></a>
<img alt="platform" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-607b64?style=flat-square">
<img alt="Electron" src="https://img.shields.io/badge/Electron-44-47848F?style=flat-square&logo=electron&logoColor=white">
<img alt="providers" src="https://img.shields.io/badge/providers-OpenAI%20%7C%20Anthropic%20%7C%20Gemini%20%7C%20Ollama-555?style=flat-square">
<img alt="status" src="https://img.shields.io/badge/status-developer%20preview-orange?style=flat-square">
<a href="LICENSE"><img alt="license" src="https://img.shields.io/github/license/uiwwsw/pumasi-agent?style=flat-square"></a>
</p>

<p><a href="https://pumasi-agent.vercel.app/app/">웹에서 쓰기</a> · <a href="#설치">다운로드</a> · <a href="docs/guide.md">사용 안내</a> · <a href="docs/components.md">구성 요소</a> · <a href="bench/README.md">측정 기록</a> · <a href="CHANGELOG.md">변경 기록</a> · <a href="README.md">English</a></p>

</div>

<img src="docs/images/scorecard.svg" alt="같은 시험: Nemotron 3.5 Super(무료) 30/30, 28/30, 23/25 대 ChatGPT 무료 23/30, 24/30, 13.4/25">

<img src="https://raw.githubusercontent.com/uiwwsw/pumasi-agent/main/docs/images/workspace.png" alt="푸마시 에이전트 작업 공간">


## 하는 일

- **무료 모델을 이어 씁니다:** 첫 화면의 "OpenRouter로 시작하기"를 누르고 로그인해 허락하면 내 키가 앱으로 들어옵니다. 설정에 NVIDIA·OpenRouter·Groq·Google(무료)과 OpenAI·Anthropic(유료) 키를 넣어도 됩니다. Enter를 누르면 쓸 수 있는 무료 모델 중 측정 성적이 높은 것부터 답하고, 한도에 걸리거나 멈추면 다음 모델이 이어받습니다. 유료 키는 무료가 모두 막혔을 때만 씁니다. 키를 더 넣을수록 덜 끊깁니다.
- **계산은 프로그램이 합니다:** 정확한 계산이 필요한 문제는 모델이 JavaScript 프로그램을 쓰고, 앱이 네트워크와 파일에 닿지 못하는 격리된 곳에서 실행해 그 값을 답으로 씁니다. 쓴 프로그램은 답 아래에 그대로 보여 줍니다. 어려운 계산 문제 9개에서 이 방식은 9개를, 프로그램 없이 풀던 이전 방식은 6개를 맞혔고, 출력 토큰은 22만 개 대 41만 개였습니다. 한 번씩 잰 값이고 문항과 답안은 [측정 기록](bench/README.md)에 있습니다.
- **깊이 세 가지:** 입력창 아래에서 고릅니다.
  - 얕게: 빠른 모델 하나가 바로 답합니다.
  - 깊게(기본): 앱이 질문을 보고 정합니다. 독립된 문제가 여러 개면 나눠서 동시에 풀고, 계산이 필요하면 프로그램을 씁니다.
  - 집중: 프로그램으로 계산한 답을 다른 모델이 자기 프로그램으로 따로 풀어 비교합니다. 다르면 서로의 풀이를 보고 한 번 더 풀고, 그래도 다르면 세 번째 모델이 풉니다. 끝까지 다르면 "확인되지 않음"이라고 표시합니다. 어려운 계산 문제 30개를 두 번씩 풀었을 때 깊게는 60번 중 47번, 집중은 55번 맞혔고, 토큰과 시간은 약 3배 들었습니다.
- **막히면 서로 돕습니다 (푸마시):** 답이 마음에 들지 않거나 45초 넘게 걸리면 "푸마시 하기"를 누릅니다. 내 모델이 질문을 짧은 요청으로 줄여 쓰고, 내가 읽어 보고 승인하면 다른 사용자 화면에 30초 동안 뜹니다. 누군가 수락하면 그 사람의 앱이 자기 무료 키로 풀어 답을 보냅니다. 개인정보나 민감한 내용이 든 요청은 올릴 수 없고, 돕는 쪽의 키나 컴퓨터 정보가 섞인 답은 보내지지 않으며, 받은 답은 내 앱이 검수한 뒤에 보여 줍니다. 요청은 공개 글이고, 답은 내 기기에서만 풀리게 암호화됩니다. 회원가입은 없습니다.
- **도우면 점수가 쌓입니다:** 화면에 뜬 요청을 수락하거나, 설정의 "자동으로 돕기"를 켜 두면 기다리는 요청을 내 무료 키로 풉니다. 창을 닫아도 앱을 끝내지 않으면 계속 돕고, 로그인할 때 앱이 열리게 해 둘 수 있습니다. 유료 키는 쓰지 않고, 정해 둔 하루 한도를 넘지 않습니다. 가입하면 점수를 받고, 남을 도우면 쓴 토큰만큼 쌓이고, 도움을 받으면 그만큼 줄어듭니다.
- **인터넷 검색 (설치 앱):** 최신 소식이나 바뀌었을 수 있는 내용이면 모델이 검색을 요청하고, 앱이 검색해서 앞쪽 페이지 몇 개를 읽은 뒤 그 내용으로 답합니다. 키가 필요 없습니다. 답 아래에 찾아본 곳이 링크로 붙습니다. 검색어만 검색 사이트(DuckDuckGo)로 가고, 설정에서 끌 수 있습니다.
- **코드 모드 (베타):** Claude Code나 Codex처럼 씁니다. 프로젝트 폴더를 열고 할 일을 적으면 에이전트가 폴더를 둘러보고 파일을 읽고 찾은 뒤, 고칠 내용을 diff로 보여 주고 명령을 실행하기 전에 묻습니다. 승인하기 전에는 아무것도 저장하거나 실행하지 않습니다. 파일을 통째로 다시 쓰지 않고 바꿀 줄만 고치며, 읽지 않은 파일은 덮어쓰지 않습니다. 대화는 폴더마다 따로 왼쪽 목록에 모이고, 채팅 탭에 다녀오거나 앱을 다시 열어도 남습니다(대화 저장을 끄면 남기지 않습니다). 코드 모드에서는 푸마시를 쓸 수 없습니다.
- **무료 모델의 성적:** 여기서 쓸 수 있는 무료 모델 Nemotron 3.5 Super가 프로그램이 채점하는 시험 세 개에서 30/30, 28/30, 23/25를 받았습니다. ChatGPT 무료는 23, 24, 13.4였습니다. 문항·답안·채점기는 [측정 기록](bench/README.md)에 있습니다.
- **키는 내 기기에만:** 설정에서 넣은 API 키는 OS 키체인으로 암호화해 저장하고, 다시 화면에 보여 주지 않으며, 모델 답과 오류 메시지에서도 가립니다.

그 밖에:

- OpenAI, Anthropic, Gemini, Ollama, OpenAI 호환 서버 연결
- 답을 받은 뒤 제공자가 알려 준 실제 토큰 사용량 (보내기 전에는 예상하지 않습니다)
- 빈 답·잘린 답·시간 초과는 다시 맡기고, 그래도 안 되면 다른 모델로
- 대화 묶기·보관·휴지통, 기기 내 저장(설치 앱은 기본 켜짐, 웹은 기본 꺼짐)
- 한국어·영어 화면, macOS(서명·공증)·Windows 설치 파일, 자동 업데이트
- 업데이트 채널: 안정·베타·알파 (도움말 → 업데이트 채널)
- 쓰는 버전은 설정 맨 아래에 보입니다

## 서로 돕는 방식

토큰을 나눠 쓰자는 프로젝트는 대부분 키나 크레딧을 한곳에 모아 나눠 줍니다. 모아 둔 곳을 운영하는 쪽이 모든 요청의 한가운데에 있게 되고, 함께 쓰는 키는 오남용되기 쉽습니다.

푸마시 에이전트는 토큰 대신 문제를 공유합니다. 돕는 사람의 앱이 그 문제를 가져가 자기 키로 풀고 결과만 돌려줍니다. 키와 크레딧은 주인 기기를 떠나지 않고, 가운데 서버는 암호문만 나릅니다.

지금 앱에 있는 것은 질문 하나를 다른 사용자의 앱이 통째로 푸는 방식입니다. 사람이 직접 역할을 맡아 답을 다듬는 방식과, 내게 없는 모델을 가진 사람에게 요청을 먼저 보내는 방식은 아직 만들지 않았습니다. 만든 부분과 남은 문제는 [docs/pitch-in.md](docs/pitch-in.md)(영문)에 정리했습니다. 함께 만들 분은 하나를 골라 이슈로 이야기를 걸어 주세요.

## 한계

- 답하는 속도는 쓰는 무료 모델과 그 제공자에 달려 있습니다. 한도에 걸려 다음 모델로 넘어갈 때는 더 걸립니다. ChatGPT 무료와 속도를 비교해 잰 적은 없습니다.
- 푸마시는 돕는 사용자가 수락해야 답이 옵니다. 지금은 사용자가 적어서 답이 오지 않을 수 있고, 요청 창이 지금 자동으로 돕는 앱이 몇 개인지 미리 알려 줍니다. 돕는 앱이 나와 같은 무료 모델을 쓰면 답이 비슷할 수 있습니다.
- 초대 없는 가입과 자동으로 돕기는 0.2.5부터, 요청 카드와 받은 답 검수는 0.2.6부터 들어갑니다. 새 가입은 네트워크 주소와 하루 단위로 수를 제한합니다.
- 집중의 "답이 같음" 표시는 정답 보증이 아닙니다. 두 모델이 문제를 똑같이 잘못 읽으면 틀린 답도 일치합니다. 측정에서 답이 같다고 표시된 41개 중 1개가 틀렸습니다. 프로그램으로 계산하지 않는 질문에서는 두 번째 모델을 부르지 않습니다.
- 인터넷 검색은 검색 사이트의 공개 결과 페이지를 읽는 방식이라, 그 사이트가 막거나 모양을 바꾸면 안 될 수 있습니다. 그때는 모델이 아는 범위에서 답하고 확인하지 못했다고 알립니다. 요청 하나에 한 번만 검색하고, 웹 앱에서는 검색하지 않습니다.
- 코드 모드는 베타입니다. 한 번에 폴더 하나, 명령 하나는 2분까지이고, 코드 모드에서는 푸마시를 쓸 수 없습니다.
- 모델 순서는 추론 시험 하나로 정했습니다. 코드와 글쓰기 순위는 따로 측정하지 않았습니다.
- 측정은 대부분 한 번씩 잰 값이고 공개한 시험에 대한 것입니다. 개인이 만드는 개발 프리뷰입니다.

## 할 일

효과를 재서 확인한 것만 넣습니다. 지금까지 뺀 것은 리더가 계획·검토·합치기를 하는 팀 모드, 여러 모델의 묶음 투표, 다른 모델이 검수하는 단계입니다. 셋 다 한 모델이 그냥 푸는 것보다 점수가 높지 않았고 토큰은 더 들었습니다.

1. **항상 답이 오는 푸마시:** 늘 켜져 있는 도우미를 두고, 요청을 내게 없는 모델을 가진 사람에게 먼저 보냅니다.
2. **ChatGPT 무료와 공개 비교:** 정확도와 속도 모두, 같은 문제를 주기적으로 풀려 결과를 공개합니다.
3. **코드 모드:** 모델의 정식 도구 호출. 무료 모델에서 지금 방식보다 나을 때만 바꿉니다.
4. **사람이 함께하는 푸마시:** 사람이 역할을 맡아 답을 다듬고 넘깁니다. 엉터리 결과 신고·차단도 함께.

## 쓰기

**웹:** [pumasi-agent.vercel.app/app](https://pumasi-agent.vercel.app/app/)에서 바로 씁니다. 채팅과 깊이 세 가지를 내 키로 씁니다. 키는 그 브라우저에만 저장되고, 질문은 브라우저에서 각 회사로 바로 갑니다. 우리 서버는 거치지 않습니다. NVIDIA는 브라우저 호출을 막아서, 웹에서는 Nemotron 모델을 OpenRouter 키로 씁니다. 푸마시는 웹에서 요청만 할 수 있고, 다른 사람을 돕는 일과 코드 모드는 설치 앱에서 합니다.

**설치 앱 (macOS, Windows):** [yatko.app/uiwwsw/pumasi-agent](https://yatko.app/uiwwsw/pumasi-agent)에서 내 컴퓨터에 맞는 설치 파일을 최신 버전으로 받습니다. 모든 버전과 파일은 [릴리스 페이지](https://github.com/uiwwsw/pumasi-agent/releases)에 있습니다.

새 기능을 먼저 받는 베타 버전은 [릴리스 페이지](https://github.com/uiwwsw/pumasi-agent/releases)에 있습니다. 설치한 앱에서는 도움말 → 업데이트 채널에서 바꿉니다.

Windows 설치 파일은 개발자 인증서로 서명하지 않아 SmartScreen 경고가 나올 수 있습니다. 키 설정, 모드, 도움 주고받기, 데이터 처리, 소스에서 실행하는 방법은 [사용 안내](docs/guide.md)에 있습니다.

## 라이선스

[MIT](LICENSE). SUITE 글꼴은 [별도 라이선스](public/fonts/LICENSE)를 따릅니다. 쓴 라이브러리와 참고한 프로젝트는 [구성 요소](docs/components.md)에 있습니다.
