import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_VERSIONS,
  versionsAt,
  allVersions,
  withNewVersion,
  switchVersion,
  sameQuestion,
} from "../src/versions";
import type { Message } from "../src/domain";

const m = (id: string, role: "user" | "assistant", text = id): Message => ({ id, role, text });

test("asking again keeps the old answer as version 1 of 2 and shows the new one", () => {
  // Original turn: question + answer
  const list = [m("q1", "user", "original question"), m("a1", "assistant", "original answer")];
  // Ask again with new question + answer
  const newTurn = [m("q2", "user", "new question"), m("a2", "assistant", "new answer")];

  const result = withNewVersion(list, 0, newTurn);

  // Should have 2 versions
  const va = versionsAt(result, 0);
  assert.deepEqual(va, { count: 2, pos: 1 });

  // Old turn should be in others[0] without others/pos on its head
  const head = result[0];
  assert.ok(head.others);
  assert.equal(head.others!.length, 1);
  const oldVersion = head.others![0];
  assert.equal(oldVersion[0].role, "user");
  assert.equal(oldVersion[0].text, "original question");
  assert.equal(oldVersion[1].role, "assistant");
  assert.equal(oldVersion[1].text, "original answer");
  // Old head should not have others/pos
  assert.equal(oldVersion[0].others, undefined);
  assert.equal(oldVersion[0].pos, undefined);

  // Current shown should be the new one
  assert.equal(head.text, "new question");
  assert.equal(result[1].text, "new answer");
});

test("switching back to version 0 shows the old turn again and switching forward returns exactly the newest turn", () => {
  const list = [m("q1", "user", "original question"), m("a1", "assistant", "original answer")];
  const newTurn = [m("q2", "user", "new question"), m("a2", "assistant", "new answer")];
  const withTwo = withNewVersion(list, 0, newTurn);

  // Switch back to version 0 (oldest)
  const backToOld = switchVersion(withTwo, 0, 0);
  assert.equal(backToOld[0].text, "original question");
  assert.equal(backToOld[1].text, "original answer");
  // Current version should have others without index 0, pos = 0
  const va0 = versionsAt(backToOld, 0);
  assert.deepEqual(va0, { count: 2, pos: 0 });
  const others0 = backToOld[0].others;
  assert.equal(others0!.length, 1);
  // The remaining other should be the new one
  assert.equal(others0![0][0].text, "new question");

  // Switch forward to version 1 (newest)
  const forwardToNew = switchVersion(backToOld, 0, 1);
  // Should be deepEqual to the list before switching back (withTwo)
  assert.deepEqual(forwardToNew, withTwo);
});

test("everything after the question travels with its version (a turn with two later exchanges comes back whole)", () => {
  // Turn with multiple exchanges after the question
  const list = [
    m("q1", "user", "question"),
    m("a1", "assistant", "answer 1"),
    m("q2", "user", "follow up"),
    m("a2", "assistant", "answer 2"),
  ];
  const newTurn = [m("q3", "user", "new question"), m("a3", "assistant", "new answer")];

  const withTwo = withNewVersion(list, 0, newTurn);

  // Switch back to version 0
  const backToOld = switchVersion(withTwo, 0, 0);
  // Should have the full original turn: question + answer 1 + follow up + answer 2
  assert.equal(backToOld[0].text, "question");
  assert.equal(backToOld[1].text, "answer 1");
  assert.equal(backToOld[2].text, "follow up");
  assert.equal(backToOld[3].text, "answer 2");

  // Switch forward again
  const forwardToNew = switchVersion(backToOld, 0, 1);
  assert.deepEqual(forwardToNew, withTwo);
});

test("a reworded question: sameQuestion false; asked again: sameQuestion true", () => {
  // Same question text
  const list = [m("q1", "user", "what is 2+2?"), m("a1", "assistant", "4")];
  const sameTurn = [m("q2", "user", "what is 2+2?"), m("a2", "assistant", "four")];
  const withSame = withNewVersion(list, 0, sameTurn);
  assert.equal(sameQuestion(withSame, 0), true);

  // Reworded question
  const rewordedTurn = [m("q3", "user", "what is two plus two?"), m("a3", "assistant", "four")];
  const withReworded = withNewVersion(list, 0, rewordedTurn);
  assert.equal(sameQuestion(withReworded, 0), false);

  // No versions at all
  const noVersions = [m("q1", "user", "question"), m("a1", "assistant", "answer")];
  assert.equal(sameQuestion(noVersions, 0), false);
});

test("nested: a later question inside a version keeps its own others when the outer version is switched away and back", () => {
  // Outer turn with a nested version
  const outerV0 = [
    m("q1", "user", "outer question"),
    m("a1", "assistant", "outer answer"),
    m("q2", "user", "inner question"),
    m("a2", "assistant", "inner answer"),
  ];
  // Inner question has its own version
  const innerNew = [m("q2b", "user", "inner question reworded"), m("a2b", "assistant", "new inner answer")];
  const withInnerVersion = withNewVersion(outerV0, 2, innerNew);
  // Now we have outerV0 with inner question at index 2 having versions

  // Add a new outer version
  const outerV1 = [m("q1b", "user", "outer question reworded"), m("a1b", "assistant", "new outer answer")];
  const withOuterVersion = withNewVersion(withInnerVersion, 0, outerV1);

  // Switch outer back to version 0
  const backToOuterV0 = switchVersion(withOuterVersion, 0, 0);
  // The inner question at its index should still have its versions
  // Find the inner question index (after outer question + answer = index 2)
  const innerIndex = 2;
  const innerVA = versionsAt(backToOuterV0, innerIndex);
  assert.ok(innerVA);
  assert.equal(innerVA!.count, 2);
  // The inner version should be intact
  const innerHead = backToOuterV0[innerIndex];
  assert.ok(innerHead.others);
  assert.equal(innerHead.others!.length, 1);
  assert.equal(innerHead.others![0][0].text, "inner question");
});

test("more than MAX_VERSIONS: asking again 10 times leaves count === MAX_VERSIONS and the newest shown", () => {
  let list = [m("q0", "user", "question 0"), m("a0", "assistant", "answer 0")];
  for (let i = 1; i <= 10; i++) {
    const turn = [m(`q${i}`, "user", `question ${i}`), m(`a${i}`, "assistant", `answer ${i}`)];
    list = withNewVersion(list, 0, turn);
  }

  const va = versionsAt(list, 0);
  assert.deepEqual(va, { count: MAX_VERSIONS, pos: MAX_VERSIONS - 1 });
  // The newest should be question 10
  assert.equal(list[0].text, "question 10");
  // The oldest kept should be question 3 (dropped 0, 1, 2)
  assert.ok(list[0].others);
  assert.equal(list[0].others!.length, MAX_VERSIONS - 1);
  assert.equal(list[0].others![0][0].text, "question 3");
});

test("bad input: versionsAt returns null for an assistant message, for missing index, for others that is not an array or has an empty entry", () => {
  // Assistant message
  const assistantList = [m("a1", "assistant", "answer"), m("q1", "user", "question")];
  assert.equal(versionsAt(assistantList, 0), null);

  // Missing index
  assert.equal(versionsAt([], 0), null);
  assert.equal(versionsAt([m("q1", "user", "q")], 5), null);

  // others not an array
  const notArray = [{ ...m("q1", "user", "q"), others: "not an array" }];
  assert.equal(versionsAt(notArray as any, 0), null);

  // others empty array
  const emptyOthers = [{ ...m("q1", "user", "q"), others: [] }];
  assert.equal(versionsAt(emptyOthers as any, 0), null);

  // others has an empty entry
  const emptyEntry = [{ ...m("q1", "user", "q"), others: [[]] }];
  assert.equal(versionsAt(emptyEntry as any, 0), null);

  // others entry first item not user
  const notUserFirst = [{ ...m("q1", "user", "q"), others: [[m("a1", "assistant", "answer")]] }];
  assert.equal(versionsAt(notUserFirst as any, 0), null);
});

test("switchVersion with an out-of-range number returns the same list object", () => {
  const list = [m("q1", "user", "question"), m("a1", "assistant", "answer")];
  const newTurn = [m("q2", "user", "new question"), m("a2", "assistant", "new answer")];
  const withTwo = withNewVersion(list, 0, newTurn);

  // Out of range
  assert.strictEqual(switchVersion(withTwo, 0, -1), withTwo);
  assert.strictEqual(switchVersion(withTwo, 0, 2), withTwo);
  assert.strictEqual(switchVersion(withTwo, 0, 5), withTwo);
  // Same as current pos
  assert.strictEqual(switchVersion(withTwo, 0, 1), withTwo);
  // Not an integer
  assert.strictEqual(switchVersion(withTwo, 0, 1.5), withTwo);
});

test("arguments are not mutated (compare JSON before and after)", () => {
  const list = [m("q1", "user", "question"), m("a1", "assistant", "answer")];
  const newTurn = [m("q2", "user", "new question"), m("a2", "assistant", "new answer")];

  const listBefore = JSON.parse(JSON.stringify(list));
  const newTurnBefore = JSON.parse(JSON.stringify(newTurn));

  withNewVersion(list, 0, newTurn);
  allVersions(list, 0);
  versionsAt(list, 0);
  switchVersion(list, 0, 0);
  sameQuestion(list, 0);

  assert.deepEqual(JSON.parse(JSON.stringify(list)), listBefore);
  assert.deepEqual(JSON.parse(JSON.stringify(newTurn)), newTurnBefore);
});
test("a turn whose place among its versions was lost counts as the newest", () => {
  const old = [m("q", "user"), m("a1", "assistant")];
  const list: Message[] = [{ ...m("q2", "user", "q"), others: [old] }, m("a2", "assistant")];
  assert.deepEqual(versionsAt(list, 0), { count: 2, pos: 1 });
  assert.deepEqual(allVersions(list, 0).map((v) => v[1].id), ["a1", "a2"]);
  assert.deepEqual(switchVersion(list, 0, 0).map((x) => x.id), ["q", "a1"]);
});
