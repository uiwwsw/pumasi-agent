# Pitch in: design notes for contributors

Pitch in, people helping each other with their own AI, is the part of Pumasi Agent we most want help with. This page says what it is for, what is already built, and what is still open, so you can pick a piece and start.

## The idea

Most token-sharing projects collect API keys or credits in one place and hand them out. Whoever runs that pool sits in the middle of every request and can read it, and a shared key is easy to abuse: one heavy user drains it, and nobody can tell who did what.

Pitch in turns this around. Nobody shares tokens. You share the **problem**. Someone who wants to help takes it, solves it with whatever they have (their own key, their own model, their own head), and sends back only the result. Keys and credits never leave the people who own them, so there is no pool in the middle to drain or abuse.

## What is built (0.2)

- **Relay** (`relay/server.mjs`): a small HTTP server that only moves sealed blobs. Members are known by an anonymous Ed25519 public key. Every request is signed; replays are rejected. With `PUMASI_OPEN=1` anyone joins without an invite, and new ids are limited per network address and per day.
- **Jobs and slots:** a question is posted as a job with one slot. A helper claims the slot, fetches the task, posts the result. Routes: `POST /v1/jobs`, `GET /v1/open`, `POST /v1/slots/:id/claim`, `GET|POST /v1/slots/:id/task|result`.
- **Sealing** (`electron/pumasi.cjs`): questions and answers are encrypted with X25519 + AES-256-GCM for one device. The relay sees ciphertext only.
- **Asking (Ask for help):** under an answer the user shares one question after seeing exactly what will be sent. Text that looks like an email address, a phone number or a key is refused (`privateReason`). The first request joins the relay.
- **Helping:** the helper's whole app answers the question, the same way it answers its owner (`electron/smart.cjs`), with the free keys the helper chose to lend and never a paid one. The helper's window sees a token count and nothing else.
- **Helping automatically:** a switch that takes waiting requests while the app is running, also after its window is closed, under a daily token limit. Apps doing this are counted, so an asker is told whether a helper is there.
- **Points:** joining grants points, helping earns the tokens spent, asking spends them. At zero you cannot ask.

## What is not built

**Requests going to someone with different models.** A helper running the same free model as the asker tends to return the same answer. The relay should know which models a helper can reach (without learning anything else) and offer a request first to helpers who have models the asker lacks. This is the next piece.

**People taking a role.** The version we want has a person in the loop. Someone takes a question, or one role of a larger one, and works on it with their own AI, back and forth, until the answer is right. Then they hand it back.

Open problems, roughly in the order they block each other:

1. **Consent and privacy.** Today the helper never sees the question. With a person in the loop, a stranger reads it. The asker has to agree to that per question, and the app should keep refusing text that looks like personal data or keys.
2. **A role the person can work on.** It needs a short title, what "done" means, and the context they need. No more than that.
3. **A helper's workspace.** A screen where the helper sees the role, chats with their own model about it, edits the answer, and submits. It can reuse chat mode.
4. **Matching and timeouts.** Who sees which open requests, how long a claim lasts, and what happens when a helper walks away.
5. **Trust.** Report and block bad results, limit how much one new member can claim, and decide how a result gets checked before it counts.
6. **Points that mean something.** What an answer is worth, so people with free keys and time can help people who need answers.
7. **Code mode.** The same flow for a coding task, where a role is a change to some files. This comes after the chat version works.

## How to help

- Pick one numbered problem above and open an issue saying how you would approach it. Small proposals are welcome; a sketch of a screen counts.
- The tests show how the current parts fit together: `tests/pumasi.test.ts` drives a full relay round trip.
- Run the relay locally with `PUMASI_OPEN=1 node relay/server.mjs` (it listens on port 8787; `PUMASI_DB` and `PUMASI_GRANT` set the database file and the starting points). `npm run test:help` runs two real apps against a local relay.
- Read [CONTRIBUTING.md](../CONTRIBUTING.md) before sending a pull request.
