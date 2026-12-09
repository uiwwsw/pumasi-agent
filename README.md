<div align="center">

<img src="https://raw.githubusercontent.com/uiwwsw/pumasi-agent/main/build/icon.svg" alt="Pumasi Agent" width="96" height="96">

<h1>Pumasi Agent</h1>

<p><b>Help when you are stuck. Free AI that keeps going.</b><br>Post a problem that will not come out with Pumasi mode and another user's app solves it with their own free model; your app solves theirs, and helping earns points. The rest of the time, free models from several providers answer in turn: when one hits its limit the next carries on.</p>

<p>
<a href="https://github.com/uiwwsw/pumasi-agent/releases"><img alt="release" src="https://img.shields.io/github/v/release/uiwwsw/pumasi-agent?include_prereleases&style=flat-square&label=release"></a>
<a href="https://github.com/uiwwsw/pumasi-agent/actions/workflows/check.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/uiwwsw/pumasi-agent/check.yml?branch=main&style=flat-square&label=CI"></a>
<img alt="platform" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-607b64?style=flat-square">
<img alt="Electron" src="https://img.shields.io/badge/Electron-44-47848F?style=flat-square&logo=electron&logoColor=white">
<img alt="providers" src="https://img.shields.io/badge/providers-OpenAI%20%7C%20Anthropic%20%7C%20Gemini%20%7C%20Ollama-555?style=flat-square">
<img alt="status" src="https://img.shields.io/badge/status-developer%20preview-orange?style=flat-square">
<a href="LICENSE"><img alt="license" src="https://img.shields.io/github/license/uiwwsw/pumasi-agent?style=flat-square"></a>
</p>

<p><a href="https://pumasi-agent.vercel.app/app/">Use it on the web</a> · <a href="#install">Download</a> · <a href="docs/guide.en.md">Guide</a> · <a href="docs/components.md">Components</a> · <a href="bench/README.md">Measurements</a> · <a href="CHANGELOG.md">Changelog</a> · <a href="README.ko.md">한국어</a></p>

</div>

<img src="docs/images/scorecard.en.svg" alt="Same exams: Nemotron 3.5 Super (free) 30/30, 28/30, 23/25 vs ChatGPT free 23/30, 24/30, 13.4/25">

<img src="https://raw.githubusercontent.com/uiwwsw/pumasi-agent/main/docs/images/workspace.en.png" alt="Pumasi Agent workspace">


## What it does

**Help when you are stuck (Pumasi mode).** If an answer is not good enough or takes more than 45 seconds, press Ask Pumasi. Your model writes a short request from the question; you read it and approve it, and it shows on other users' screens for 30 seconds. If someone accepts, their app solves it with their own free key and sends the answer. A request with personal or sensitive content cannot be posted, an answer that carries the helper's keys or details of their computer is not sent, and your app reviews the answer before showing it. The request is public text; the answer is encrypted so only your device can open it. There is no sign-up.

**Free models that keep going.** The first screen has a Start with OpenRouter button: sign in, allow it, and a key of your own comes back to the app. Or put keys for NVIDIA, OpenRouter, Groq or Google (free) and OpenAI or Anthropic (paid) in Settings. Press Enter and the best-scoring free model you can reach answers; when it hits its limit or stalls, the next one takes over. A paid key is used only after every free one is out. Each extra key means fewer stops.

**A program does the computing.** When a problem needs exact computation, the model writes a JavaScript program and the app runs it in a sandbox with no network and no files; what it prints is the answer. The program is shown under the answer. On nine hard computation problems this got 9 right where the earlier way, without programs, got 6, with 224k output tokens against 409k. Each was measured once; the problems and answers are in [bench/](bench/README.md).

**Three depths**, picked under the message box:

- Shallow: one fast model answers straight away.
- Deep (the default): the app looks at the question and decides. Several separate problems are split and solved at the same time, and a program is used where computing is needed.
- Focus: an answer computed by a program is worked out separately by a different model with a program of its own, and the two are compared. If they differ, each model sees the other's work and solves it once more; if they still differ, a third model solves it. An answer that never settles is marked as not confirmed. On 30 hard computation problems solved twice each, Deep was right 47 times out of 60 and Focus 55, for about three times the tokens and time.

**Internet search and reading a page (desktop app).** When a question needs recent news or something that may have changed, the model asks to search; the app searches, reads the first few pages and answers from them. Put a web address in your question and the app reads that page. No key is needed. The pages it looked at are linked under the answer. Only the search words go to the search site (DuckDuckGo), and it can be turned off in settings.

**Code mode (beta).** It works the way Claude Code or Codex does: open a project folder and describe the task. The agent looks around, reads and searches files on its own, then proposes changes as diffs and asks before it runs a command. Nothing is saved or run until you approve it. It changes the lines it means instead of rewriting whole files, and it will not replace a file it has not read. Each folder keeps its own conversations in the sidebar, and they stay when you switch to Chat or reopen the app (unless saving is off). Pumasi mode does not work in code mode.

**How the free models score.** Nemotron 3.5 Super, a free model you can run here, took three program-graded exams and scored 30/30, 28/30 and 23/25. ChatGPT's free tier scored 23, 24 and 13.4. Questions, answers and graders are in [bench/](bench/README.md).

**Your keys stay yours.** API keys are encrypted with the OS keychain, never shown again, and masked out of model answers and error messages.

## How helping works

Most token-sharing projects collect keys or credits in one place and hand them out. Whoever runs that pool sits in the middle of every request, and a shared key is easy to abuse.

Pumasi Agent shares the problem instead of the tokens. The helper's app takes the problem, solves it with the helper's own key, and sends back only the result. Keys and credits stay on their owners' devices, and the relay only moves ciphertext.

What the app has today: another user's app answers one whole question. Not built yet: a person taking a role and working on the answer, and sending a request first to people who have models you lack. [docs/pitch-in.md](docs/pitch-in.md) lists what is built and the open problems; pick one and open an issue.

## Also in the box

- OpenAI, Anthropic, Gemini, Ollama and any OpenAI-compatible server
- Token usage after each answer, as the provider reports it. Nothing is guessed before sending.
- Failed, empty or cut-off answers are retried, then passed to another model
- Separate conversations in a list you can search, rename, pin to the top and delete. Long pasted text becomes an attached file. Saving stays on your device (on by default in the desktop app, off on the web)
- Ask for an answer again, or edit a question and send it again: the earlier answer and conversation are kept, and arrows (1/2) move between them. An answer cut at the output limit can be continued
- Custom instructions: write once what the models should know about you and how you want answers, and every answer takes it into account
- Temporary conversations: not saved and not kept in the list
- Download a conversation as Markdown or all of them as JSON; delete all
- Attach images: paste a screenshot or a photo and a model that reads images (Gemini, Nemotron VL and others) answers
- Attach documents: the text of PDF, Word (.docx), PowerPoint (.pptx) and Excel (.xlsx) files is taken out on your device and sent with the question. Text in scanned documents is not read
- Answers read aloud; on the web, dictation through the browser's speech recognition
- HTML and SVG code in an answer can be shown drawn (scripts are not run); tables copy in a form a spreadsheet takes
- Formulas are drawn as formulas, checklists as checklists
- Code mode: for each folder you choose first whether to be asked before each change or to have changes saved without asking
- English and Korean interface; signed and notarized for macOS, installer for Windows, automatic updates
- Update channels: Stable, Beta and Alpha (Help → Update channel)
- The version you are running is at the bottom of Settings

## Limits

- How fast an answer comes depends on the free model in use and its provider, and takes longer when a limit pushes the work to the next model. Speed has not been measured against ChatGPT's free tier.
- Pumasi mode gets an answer only when another user accepts. There are few users today, so an answer may not come; the request dialog says how many apps are helping automatically right now. A helper running the same free model as you may give a similar answer.
- Joining without an invite and Help automatically arrive in 0.2.5; request cards and the review of answers arrive in 0.2.6. New sign-ups are limited per network address and per day.
- An "agreed" mark from Focus does not guarantee the answer. Two models that misread a problem the same way will agree on a wrong one: in the measurement, 1 of the 41 answers marked as agreed was wrong. For a question that is not computed by a program, no second model is called.
- Internet search reads a search site's public results page, so it can stop working if that site blocks it or changes its layout. The model then answers from what it knows and says it could not check. One search per request, and none in the web app.
- Code mode is a beta: one folder at a time, each command limited to two minutes, and Pumasi mode does not work there.
- The model order comes from one measurement, the reasoning exam. Code and writing have not been ranked separately.
- Most measurements were taken once and cover the published exams only. This is a developer preview built by one person.

## Roadmap

Only what a measurement supports goes in. Taken out so far: a team mode where a lead plans, reviews and merges; a bundle vote among several models; and a step where another model checks the answer. None of them scored higher than one model simply answering, and each cost more tokens.

1. **Pumasi mode that always answers.** A helper that is always on, and requests sent first to people who have models you lack.
2. **A public comparison with ChatGPT's free tier.** Accuracy and speed, on the same problems, run regularly, with the results published.
3. **Code mode.** Native tool calls, kept only if they beat today's text protocol on the free models.
4. **Helping with people in the loop.** A person takes a role and works on the answer before handing it back. Also: report and block bad results.

## Use it

**On the web:** [pumasi-agent.vercel.app/app](https://pumasi-agent.vercel.app/app/). Chat and the three depths, with your own keys. Keys are stored in that browser only and your questions go from the browser straight to each provider, never through our server. NVIDIA blocks calls from web pages, so on the web the Nemotron models run through an OpenRouter key. On the web Pumasi mode can ask, and can help by accepting a request when it appears; code mode reads and edits files in a folder you pick, in Chrome and Edge. Helping automatically with the window closed, and running commands in code mode, need the desktop app.

**Desktop (macOS, Windows):** [yatko.app/uiwwsw/pumasi-agent](https://yatko.app/uiwwsw/pumasi-agent) picks the installer for your computer from the latest release. Every version and file is on the [releases page](https://github.com/uiwwsw/pumasi-agent/releases).

Beta builds, with new features first, are on the [releases page](https://github.com/uiwwsw/pumasi-agent/releases). An installed app can switch under Help → Update channel.

The Windows installer is not signed with a developer certificate, so SmartScreen may warn. Setting up keys, the modes, giving and getting help, data handling and running from source: see the [guide](docs/guide.en.md).

## License

[MIT](LICENSE). The SUITE font has a [separate license](public/fonts/LICENSE). Libraries used and projects referenced are listed in [components](docs/components.md) (Korean).
