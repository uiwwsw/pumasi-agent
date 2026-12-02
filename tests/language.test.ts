import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { drifted } = require("../electron/language.cjs");

test("a korean answer to a korean question is fine, even with product names and code", () => {
  const question = "Electron 45.6.0에 들어간 Node 버전 알려 줘";
  const answer = `Electron 45.6.0에는 Node.js 24.23.0이 포함되어 있습니다. Electron은 Chromium과 Node.js를 결합한 프레임워크로, 데스크톱 애플리케이션을 웹 기술로 만들 수 있게 해줍니다. 최신 버전에서는 여러 보안 패치와 성능 개선이 이루어졌으며, V8 엔진도 최신 버전으로 업데이트되었습니다.

\`\`\`js
function greetUser(name) {
  console.log("Hello, " + name + "!");
  return "Welcome to Electron";
}
const version = process.versions.node;
console.log("Node version:", version);
console.log("Chrome version:", process.versions.chrome);
console.log("V8 version:", process.versions.v8);
const platform = process.platform;
console.log("Platform:", platform);
const arch = process.arch;
console.log("Architecture:", arch);
const env = process.env;
console.log("Environment:", env);
\`\`\`

이 정보를 참고해서 개발하시면 됩니다.`;
  assert.equal(drifted(question, answer), false);
});

test("an answer in japanese is noticed", () => {
  const question = "Electron 45.6.0에 들어간 Node 버전 알려 줘";
  const answer = "Electron 45.6.0に含まれるNode.jsのバージョンは v24.23.0 です。主な根拠: リリースノートには「Updated Node.js to v24.23.0」と記載されており、バージョン情報にもNode.js 24.23.0が表示されています。";
  assert.equal(drifted(question, answer), true);
});

test("an answer in chinese is noticed", () => {
  const question = "파이썬 최신 버전 알려 줘";
  const answer = "目前 Python 的最新稳定版本是 3.15.2。根据官方网站的下载页面,该版本已经发布,并且包含了多项性能改进和错误修复,建议所有用户升级到这个版本以获得最好的体验和安全性。";
  assert.equal(drifted(question, answer), true);
});

test("an answer in english is noticed", () => {
  const question = "Vite 8.4.1에서 고쳐진 것 알려 줘";
  const answer = "Based on the provided references, none of them list a specific fix or change included in Vite 8.4.1. The first source covers the Vite 8.1 release and its new features.";
  assert.equal(drifted(question, answer), true);
});

test("a request for another language is left alone", () => {
  const question = "이 문장을 영어로 번역해 줘: 오늘 날씨가 좋다";
  const answer = "The weather is nice today. It is a good day to go outside and take a long walk in the park with a friend.";
  assert.equal(drifted(question, answer), false);
});

test("a question that is not korean is not checked", () => {
  const question = "What is the latest Python?";
  const answer = "Electron 45.6.0に含まれるNode.jsのバージョンは v24.23.0 です。主な根拠: リリースノートには「Updated Node.js to v24.23.0」と記載されており、バージョン情報にもNode.js 24.23.0が表示されています。";
  assert.equal(drifted(question, answer), false);
});

test("kana dropped into a korean answer is noticed", () => {
  const question = "Node.js 최신 LTS 버전과 지원 종료일 알려 줘";
  const answer = "요청하신 내용은 Node.js 공식リリース 정보와 커뮤니티 정리 글을 바탕으로 답변드리겠습니다. 최신 LTS 버전은 Node.js 26이며, 지원 종료 예정일은 2029년 4월 30일입니다.";
  assert.equal(drifted(question, answer), true);
});

test("an english answer about a pasted error is noticed; a reply to a pasted mail is left alone", () => {
  const english = "The error happens because the list is undefined on the first render. Add a default value or guard the call with optional chaining before you map over it.";
  const error = "이 에러 왜 나는지 알려 줘\nTypeError: Cannot read properties of undefined (reading 'map') at renderList (app.js:42:17) at App (app.js:10:3)";
  assert.equal(drifted(error, english), true);
  const mail = "이 메일에 답장 써 줘\nDear team, thank you for the update on the project schedule. Could you confirm the delivery date for the next release?";
  assert.equal(drifted(mail, "Dear Sarah, thank you for your message. The next release will be delivered on the fifteenth of December, as planned. Best regards, Minsu"), false);
});

test("an attached file does not decide the language of the question", () => {
  const korean = "Based on the document, the quarterly revenue grew by twelve percent while operating costs stayed flat across all regions.";
  assert.equal(drifted('이 문서 요약해 줘\n\n<file name="report.txt">\nQuarterly revenue grew twelve percent. Costs stayed flat.\n</file>', korean), true);
  assert.equal(drifted('Summarize this document\n\n<file name="보고서.txt">\n분기 매출이 12% 늘었습니다. 비용은 그대로입니다.\n</file>', korean), false);
});

test("a short answer is not judged", () => {
  const question = "파이썬 최신 버전?";
  const answer = "Python 3.15.2";
  assert.equal(drifted(question, answer), false);
});

test("an answer that is only a program is not judged", () => {
  const question = "피보나치 함수 짜 줘";
  const answer = "\`\`\`python\n" +
    "def fibonacci(n):\n" +
    "    if n <= 0:\n" +
    "        return []\n" +
    "    elif n == 1:\n" +
    "        return [0]\n" +
    "    elif n == 2:\n" +
    "        return [0, 1]\n" +
    "    else:\n" +
    "        fib = [0, 1]\n" +
    "        for i in range(2, n):\n" +
    "            fib.append(fib[i-1] + fib[i-2])\n" +
    "        return fib\n\n" +
    "def fibonacci_recursive(n):\n" +
    "    if n <= 1:\n" +
    "        return n\n" +
    "    return fibonacci_recursive(n-1) + fibonacci_recursive(n-2)\n\n" +
    "for i in range(10):\n" +
    "    print(fibonacci_recursive(i))\n\n" +
    "print(fibonacci(15))\n" +
    "print(fibonacci(20))\n" +
    "print(fibonacci(30))\n" +
    "\`\`\`";
  assert.equal(drifted(question, answer), false);
});
