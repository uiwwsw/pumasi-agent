# Provider configuration · 제공자 구성

[English README](../README.md) · [한국어 README](../README.ko.md)

Most people never need this page: **Start with OpenRouter** on the first screen, or the key fields in Settings, are enough. Keys saved in Settings are encrypted with the OS keychain. This page is for supplying keys through a file or environment variables instead. Never commit real values.

## Configuration inputs

| Variable | Purpose |
| --- | --- |
| `NVIDIA_API_KEY` | Nemotron Super, Ultra and Lightning (free) |
| `OPENROUTER_API_KEY` | Free models through OpenRouter, including Nemotron |
| `GROQ_API_KEY` | GPT-OSS 120B (free) |
| `GEMINI_API_KEY` | Gemini Flash and Flash-Lite (has a free tier) |
| `OPENAI_API_KEY` | OpenAI models (paid) |
| `ANTHROPIC_API_KEY` | Claude models (paid) |
| `OLLAMA_MODEL` | Model name for a local Ollama at `127.0.0.1:11434` (default `qwen3`); no key needed |

For source execution, copy `.env.example` to a Git-ignored `.env`. For an installed app, place `.env` in its application-data directory: `~/Library/Application Support/Pumasi Agent` on macOS or `%APPDATA%/Pumasi Agent` on Windows. Environment variables are also accepted. A key saved in Settings wins over both. Restart the app after changing the file.

Use only your own credentials, keep them out of screenshots and issues, and apply the provider's access and spending controls. A detected key does not prove connectivity, model access or available quota. Keys are handled in Electron's main process, never in conversation storage or the window.

## How keys are used

- Free keys answer first, in the measured order of the models you can reach. When one hits a limit or stalls, the next takes over.
- Paid keys are used only after every free one is out, or when you choose a paid model yourself.
- When you help another user, only the free keys you chose to lend are used. Paid keys are never used for others.
- On the web the keys live in that browser's storage, and requests go from the browser straight to the provider.

How an answer is made, the modes, and giving and getting help are described in the [guide](guide.en.md).

## 한국어 요약

대부분은 이 문서가 필요 없습니다. 첫 화면의 **OpenRouter로 시작하기**나 설정의 키 입력으로 충분합니다. 파일이나 환경 변수로 키를 주고 싶을 때만 위 표의 이름을 씁니다. 설치 앱은 macOS `~/Library/Application Support/Pumasi Agent/.env`, Windows `%APPDATA%/Pumasi Agent/.env`를 읽고, 설정에 저장한 키가 우선입니다. 실제 값을 Git·이슈·스크린샷에 넣지 마세요.

무료 키가 먼저 답하고, 무료가 모두 막혔을 때만 유료 키를 씁니다. 다른 사용자를 도울 때는 내가 고른 무료 키만 씁니다. 자세한 동작은 [사용 안내](guide.md)에 있습니다.
