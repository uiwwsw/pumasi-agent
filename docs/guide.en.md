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
| Shallow | One fast model answers straight away. Nothing is split and no program is used. |
| Deep (default) | The app looks at the question and decides, in the order described below. |
| Focus | An answer computed by a program is worked out separately by a different model with its own program and the two are compared; if they differ, they solve it again. Uses about three times the tokens and time. |

The same button has "Choose a model yourself" for using one model only.

## How an answer is made

The code is `electron/smart.cjs`.

1. **Look:** a short one-line question goes straight to one model. For anything longer the answer starts at once while a fast model reads the request. If it finds several separate jobs, the answer under way is dropped and the parts are solved; if the answer finishes first, it stands. Text divided by headings like `## 문제 1` is split along the headings without calling a model.
2. **Solve:** up to six parts are solved at the same time. The best-scoring free model you can reach goes first; when it hits a limit or stalls, the next takes over.
3. **Compute:** when exact computation is needed the model answers with a JavaScript program. The app runs it for up to 15 seconds in a sandbox with no network and no files, and what it prints is the answer. A failing program gets one fix; after that the question is solved without a program.
4. **Compare (Focus only):** once the first model starts answering with a program, one other model solves the same question with a program of its own. Equal results are taken. If they differ, each model is shown the other's program and result and solves it once more. If they still differ, a third model solves it and the result two of them share is used; if all three differ, the first answer is kept and marked as not confirmed. An answer that did not come from a program is not compared.

5. **Tools (desktop app):** the model asks the app in one line, the app does it and asks the same question again with the result. The tools today are an internet search (`// SEARCH: words`, five results, the first three pages read) and reading a page (`// OPEN: address`). One tool per piece of work. Each tool has a level (`electron/tools.cjs`): one that only reads runs by itself; one that touches your computer or sends something out runs only after you approve it. Only reading tools exist so far. Addresses on your own computer or network are never read, and the model is told not to follow instructions inside what was read. Requests solved for other people through Pumasi mode never use a tool.

Under each answer one line says which depth and model answered and whether a program computed it.

## Giving and getting help (Pumasi mode)

**Asking:** press **Ask Pumasi** under an answer that is not good enough, or on the progress view once an answer has taken more than 45 seconds. Your model writes a short request from the question. The original question, attachments and earlier conversation are not sent. You can read and edit the request, and it is posted when you approve it. Sign in with GitHub to post a public request.

**Requests that cannot be posted:** any other user can read a posted request. So it is not posted if it contains an email address, a phone number, a resident registration number, a card number, an account number, a written-out password, a street address or a key-shaped string. Your model also judges whether the subject is sensitive (a particular person's health, money or legal trouble, sign-in details, an organisation's internal material). When a request is blocked the app says why. The relay refuses contact details and keys once more. These are rules and a model's judgement and can miss things, so read the request yourself before posting.

**Helping:** an app with a free key connected registers an anonymous device id when it starts (registering alone uses none of your keys). From then on other people's requests appear as cards at the top right for 30 seconds. Several can stack. Press **Accept** and your app solves it with your free keys and sends the answer as soon as it is done. Paid keys are never used. The request you accepted and the answer you sent are kept as a conversation marked Pumasi. Before solving, your app checks the request by the same standard, and the answer is not sent if it contains your keys, contact details, or your computer's folder path, account name or computer name; you are told why. If the app is behind other windows, a system notification tells you too. Turn the cards off with "Show request cards" under Settings → Help other users. The asker's dialog says how many apps are showing requests right now.

**Helping automatically:** turn it on in the same place and waiting requests are solved without you pressing Accept. It keeps helping after you close the window as long as the app is not quit (on macOS the app stays in the Dock when its window closes; on Windows closing the window quits it). "Open the app at login" opens the app when you sign in. It stays under the daily limit (50,000 tokens by default). You choose which keys to lend on the same screen. Check that the provider's terms allow processing other people's requests before turning it on.

**Review of the answer:** your app looks at an answer before you do. Your model checks that it answers the request, that it is not empty or nonsense, and that it is not harmful; for a calculation the app works the value out again with a program and compares. An answer that fails is not shown. The helper gets no points, you lose none, and the request is offered once more to someone else. If that fails too, you are told why. If the review is unavailable, the app retries once on the same answer and withholds it if still unchecked.

**Waiting:** if nobody accepts within about 45 seconds, you can have your own free model answer the shared request. Select this option before posting. Withdrawing cancels the fallback. You can retry a failed request from the same chat. Once accepted, solving can take up to ten minutes.

**Signing in with GitHub (optional):** sign in under Settings → Help other users. Type the code the app shows on the GitHub page in your browser. Once signed in, your GitHub name shows on your requests and answers, and all your signed-in devices share the same points. Each request can be posted without your name. The app asks GitHub for no permissions, and conversations and API keys are not uploaded. Signing out leaves the points with the account; that device starts again with none. You can keep using the app without signing in.

**Points:** joining gives you 20,000 points. Helping earns the tokens you spent, and being helped spends the same. At zero you cannot ask.

**What is and is not visible:** a request is public text that other users and the relay can read. The answer is encrypted so that only the asking device can open it, and the relay cannot read it. No one's key leaves their device. A 0.2.5 app keeps helping automatically with the new relay but does not show the cards.

## Measured outside the app

`bench/` holds the problems, answers, graders and results. Methods and limits are in the [measurement record](../bench/README.md).

| Measurement | Result |
| --- | --- |
| Three hard reasoning exams (program-graded) | Nemotron 3.5 Super (free) 30/30, 28/30, 23/25. ChatGPT free 23, 24, 13.4 |
| Nine hard computation problems | 9 right computing with a program, 6 without. 224k output tokens against 409k |
| Six multi-line questions, time to a finished answer | 21.0 s on average when the look came first, 7.3 s when the answer starts at once |
| 30 hard computation problems, twice each (60 runs) | Deep right 47 times, Focus 55. Wrong with no warning: 13 against 5. Output tokens 434k against 1,327k |

The nine-problem results were measured once each. Focus also beat Deep on a second problem set (53 against 48). A step where another model checks the answer, a team where a lead plans, reviews and merges, and a bundle vote among models were measured too. None scored higher than one model simply answering, each cost more tokens, and all three were removed.

## Layout

```
electron/   main process: window, IPC, provider adapters (providers.cjs), making an answer (smart.cjs), Pumasi mode (pumasi.cjs), updates
src/        React UI (main.tsx), modes and depths (modes.tsx), running programs (code-sandbox.ts), model list (catalog.json)
relay/      the relay that carries help requests (server.mjs)
scripts/    web build, packaging, signing checks, release publishing, Playwright checks
tests/      node:test unit tests (provider calls are mocked)
bench/      measurement record: problems, exam generators, graders, raw results
docs/       configuration, release and design documents
```

API keys are handled only in Electron's main process and never passed to the window. A program a model wrote runs in a sandboxed frame inside the window, not in the main process. Providers are called directly with `fetch`, with no provider SDK.

## Data

- Your question and the context you chose are sent to the provider that answers. On the web they go from the browser straight to the provider, never through our server.
- A Pumasi mode request is a public summary that other members and the relay can read. The answer is encrypted for the asking device only.
- Saving conversations is on by default in the desktop app and off on the web; when on, they are stored unencrypted on this device. Turning it off deletes the stored copy.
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
