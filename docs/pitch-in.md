# Pitch in: design notes for contributors

Pitch in, people helping each other with their own AI, is the part of Pumasi Agent we most want help with. This page says what it is for, what is already built, and what is still open, so you can pick a piece and start.

## The idea

Most token-sharing projects collect API keys or credits in one place and hand them out. Whoever runs that pool sits in the middle of every request and can read it, and a shared key is easy to abuse: one heavy user drains it, and nobody can tell who did what.

Pitch in turns this around. Nobody shares tokens. You share the **problem**. Someone who wants to help takes it, solves it with whatever they have (their own key, their own model, their own head), and sends back only the result. Keys and credits never leave the people who own them, so there is no pool in the middle to drain or abuse.

## What is built (0.2)

- **Relay** (`relay/server.mjs`): a small HTTP server that routes public request summaries and encrypted answers. Members are known by an anonymous Ed25519 public key. Every request is signed; replays are rejected. With `PUMASI_OPEN=1` anyone joins without an invite, and new ids are limited per network address and per day. `PUMASI_ORIGINS` lists the web pages whose browser calls are accepted (exact origins, comma-separated); a call that names any other page is refused, and the desktop app, which names none, is not affected. Routes: `POST /v1/jobs` (optional `preview` returned by `GET /v1/open`), `GET /v1/open`, `POST /v1/slots/:id/claim`, `POST /v1/slots/:id/reject`, `GET|POST /v1/slots/:id/task|result`.
- **Sealing** (`electron/pumasi.cjs`): answers are encrypted with X25519 + AES-256-GCM for one device. The relay sees ciphertext only.
- **Asking (Pumasi mode):** under an answer or after 45 seconds on the progress view, the asker presses the Ask Pumasi button. The asker's model writes a short public request summary from the question. The asker sees and approves it. The original question, attachments and earlier conversation are not sent. Personal data and keys are blocked by rules and by the asker's model; the relay rejects contacts and keys again.
- **Public request:** the request summary appears as a small card at the top right of other users' apps for 30 seconds; several can stack. The relay and other members can read this text. Answers are still encrypted for the asker's device only.
- **Helping:** if someone presses Accept within that time, their app solves it with their own free keys (never a paid key). Accepting opens a new chat marked Pumasi in the helper's app, showing the request and the answer their app sent. If nobody accepts within about 45 seconds, the asker is told nobody is available. Apps with "help automatically" turned on still take requests by themselves, as before.
- **Helper check:** the helper's app runs the same personal-data/key check on the request before solving it and refuses a sensitive one.
- **Answer check:** the answer is not sent if it contains the helper's keys, contact details, card or id numbers, home folder path, account name or computer name. The helper is told why.
- **Review on return:** the asker's app checks the answer before showing it: does it answer the request, is it empty or nonsense, is it harmful, and for a calculation the app works the value out again with a program and compares. If the review fails, the helper gets no points, the asker loses none, and the request is offered once more to a different person. If that also fails, the asker is told why and no answer is shown. If the review is unavailable, the app retries once on the same answer and withholds it if still unchecked.
- **Points:** joining grants points, helping earns the tokens spent, asking spends them. At zero you cannot ask. An asker can turn down a good answer to keep points (limited to 5 a day per asker on the relay).

- **Signing in with GitHub (optional):** device flow with no scopes. The relay checks the token with GitHub once (`POST /v1/account/github`), accepts only tokens issued to its own OAuth app (`PUMASI_GITHUB_CLIENT_ID`), and keeps the account number and name, not the token. Devices of one account share one ledger and are not offered each other's requests. Requests carry the asker's name unless posted with `anonymous`.

## What is not built

**Requests going to someone with different models.** A helper running the same free model as the asker tends to return the same answer. The relay should know which models a helper can reach (without learning anything else) and offer a request first to helpers who have models the asker lacks. This is the next piece.

**People taking a role.** The version we want has a person in the loop. Someone takes a question, or one role of a larger one, and works on it with their own AI, back and forth, until the answer is right. Then they hand it back.

Open problems, roughly in the order they block each other:

1. **Consent and privacy (partly built).** The asker now sees and approves a public request summary before it is posted. The request is a summary, not the full question. Rules and a model judgement block personal data and keys at send time and again on the relay; the helper's app also checks before solving. What remains: the checks are rules plus a model's judgement and can miss things. An asker can turn down a good answer to keep points (limited to 5 a day per asker on the relay).
2. **A role the person can work on.** It needs a short title, what "done" means, and the context they need. No more than that.
3. **A helper's workspace.** A screen where the helper sees the role, chats with their own model about it, edits the answer, and submits. It can reuse chat mode.
4. **Matching and timeouts.** Who sees which open requests, how long a claim lasts, and what happens when a helper walks away.
5. **Trust.** Report and block bad results, limit how much one new member can claim, and decide how a result gets checked before it counts.
6. **Points that mean something.** What an answer is worth, so people with free keys and time can help people who need answers.
7. **Code mode.** The same flow for a coding task, where a role is a change to some files. This comes after the chat version works.

## How to help

- Pick one numbered problem above and open an issue saying how you would approach it. Small proposals are welcome; a sketch of a screen counts.
- The tests show how the current parts fit together: `tests/pumasi.test.ts` drives a full relay round trip.
- Run the relay locally with `PUMASI_OPEN=1 node relay/server.mjs` (it listens on port 8787; `PUMASI_DB` and `PUMASI_GRANT` set the database file and the starting points). `npm run test:help` runs two real apps against a local relay, and `npm run test:help:web` has the built web app in a browser ask a real desktop app.
- Read [CONTRIBUTING.md](../CONTRIBUTING.md) before sending a pull request.
