# Pumasi Agent guide

[Back to README](../README.md)

## Quick start

1. On the first screen press **Start with OpenRouter**, sign in and allow it. A key of your own comes back to the app and you can start.
2. To be cut off less often, add more free keys in Settings: NVIDIA, Groq, Google (Gemini). Paid keys (OpenAI, Anthropic) can be added too and are used only after every free one is out.
3. Write a question and press Enter. There is no model to pick and no confirmation step.

Keys are encrypted with the OS keychain and never shown again. A `.env` file and environment variables are read too (a key saved in Settings wins); names and file locations are in the [configuration guide](configuration.md). Ollama needs no key; it connects when it is running at `http://127.0.0.1:11434`.

## Modes

Pick one with the button under the message box.

| Mode | What it does |
| --- | --- |
| Light | One fast model answers straight away. Nothing is split and no program is used. |
| Pumasi mode (default) | The app looks at the question and decides, in the order described below. |
| Team (Beta) | An answer computed by a program is worked out again by a different model with its own program, and the two are compared. Uses many tokens and takes longer. |

The same button has "Choose a model yourself" for using one model only.

## How an answer is made

The code is `electron/smart.cjs`.

1. **Look:** a short one-line question goes straight to one model. For anything longer the answer starts at once while a fast model reads the request. If it finds several separate jobs, the answer under way is dropped and the parts are solved; if the answer finishes first, it stands. Text divided by headings like `## 문제 1` is split along the headings without calling a model.
2. **Solve:** up to six parts are solved at the same time. The best-scoring free model you can reach goes first; when it hits a limit or stalls, the next takes over.
3. **Compute:** when exact computation is needed the model answers with a JavaScript program. The app runs it for up to 15 seconds in a sandbox with no network and no files, and what it prints is the answer. A failing program gets one fix; after that the question is solved without a program.
4. **Compare (Team only):** up to two other models each write their own program for the same question. Two equal results are taken; if all differ, the first answer is kept and marked as not confirmed.

Under each answer one line says which mode and model answered and whether a program computed it.

## Giving and getting help

**Asking:** **Ask for help** under an answer shows the question that will be shared. You can edit it, and only that question goes: no attachments, no earlier conversation. Text that looks like an email address, a phone number or a key is not sent, and you are told. When another user's app takes it and solves it, the answer is added to the conversation as its own message. It can take about ten minutes, and you are told if nobody takes it. Your first request joins you; no invite code is needed.

**Helping:** turn on **Help automatically** under Settings → Help other users. It looks for waiting requests and solves them with your free keys. It keeps helping after you close the window as long as the app is not quit (on macOS the app stays in the Dock when its window closes; on Windows closing the window quits it). "Open the app at login" on the same screen opens the app when you sign in to your computer. Paid keys are never used and it stays under the daily limit (50,000 tokens by default). You choose which keys to lend on the same screen; check that the provider's terms allow handling other people's requests before turning one on. You can also pick requests yourself there.

**Points:** you get 20,000 points when you join. Helping earns the tokens you spent, and being helped spends the same. At zero you cannot ask.

**What is and is not visible:** the question and the answer are sealed between the asking device and the helping device. The relay handles ciphertext and points only, and the helper's screen shows a token count. No one's key leaves their device. Joining without an invite and Help automatically arrive in 0.2.5.

## Measured outside the app

`bench/` holds the problems, answers, graders and results. Methods and limits are in the [measurement record](../bench/README.md).

| Measurement | Result |
| --- | --- |
| Three hard reasoning exams (program-graded) | Nemotron 3.5 Super (free) 30/30, 28/30, 23/25. ChatGPT free 23, 24, 13.4 |
| Nine hard computation problems | 9 right computing with a program, 6 without. 224k output tokens against 409k |
| Six multi-line questions, time to a finished answer | 21.0 s on average when the look came first, 7.3 s when the answer starts at once |
| The same nine, Team (Beta) | 8 right. The 6 marked as agreed were all right; of the 2 marked not confirmed, 1 was wrong |

The computation results were measured once each; the gap between 9 and 8 means nothing. A step where another model checks the answer, a team where a lead plans, reviews and merges, and a bundle vote among models were measured too. None scored higher than one model simply answering, each cost more tokens, and all three were removed.

## Layout

```
electron/   main process: window, IPC, provider adapters (providers.cjs), making an answer (smart.cjs), giving and getting help (pumasi.cjs), updates
src/        React UI (main.tsx), modes (modes.tsx), running programs (code-sandbox.ts), model list (catalog.json)
relay/      the relay that carries help requests (server.mjs)
scripts/    web build, packaging, signing checks, release publishing, Playwright checks
tests/      node:test unit tests (provider calls are mocked)
bench/      measurement record: problems, exam generators, graders, raw results
docs/       configuration, release and design documents
```

API keys are handled only in Electron's main process and never passed to the window. A program a model wrote runs in a sandboxed frame inside the window, not in the main process. Providers are called directly with `fetch`, with no provider SDK.

## Data

- Your question and the context you chose are sent to the provider that answers. On the web they go from the browser straight to the provider, never through our server.
- A question sent with Ask for help travels sealed to the helper's app, which sends it to the helper's own provider.
- Saving conversations is off by default; when on, they are stored unencrypted on this device. Turning it off deletes the stored copy.
- Keys added on the web stay in that browser's storage.

## Updates

Windows checks at startup and every six hours, downloads in the background and offers a restart. **Help → 업데이트 확인…** (Check for updates) checks manually. macOS automatic updates are enabled only in Developer ID signed builds. Version 0.1.1 and earlier, and older ad-hoc signed builds, must be replaced once with a new installer. A real update from one version to the next has not been verified yet.

## Run from source

Requires Node.js 24 or newer.

```bash
git clone https://github.com/uiwwsw/pumasi-agent.git
cd pumasi-agent
npm ci
cp .env.example .env   # add keys (optional)
npm start
```

| Command | What it does |
| --- | --- |
| `npm run build` | Type-check and build the UI |
| `npm test` | Unit tests (provider calls are mocked) |
| `npm run test:help` | Two apps and a relay: giving and getting help |
| `npm run test:desktop` | Check the Electron UI with Playwright |
| `npm run build:web` | Build the web app and Korean/English overview pages |
| `npm run package:mac` / `package:win` | Build installers |

Release and signing steps are in the [release notes](releases.md) (Korean); contribution steps are in [CONTRIBUTING.md](../CONTRIBUTING.md).
