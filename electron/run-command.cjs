// Code mode: run one approved command in the opened folder and collect what it prints.
// An app opened from the Dock or Start menu does not get the terminal's PATH, so tools installed
// with Homebrew, nvm and the like (node, npm, python, git) are "command not found" unless the
// PATH is taken from the user's login shell first.
const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { tr } = require("./i18n.cjs");

const MARK = "__PUMASI_PATH__";
const cached = new Map(); // shell + starting PATH -> Promise<string|null>, asked once per app run

/** PATH as the user's login shell sets it, or null (Windows, no shell, or it took too long). */
function loginShellPath(env = process.env, { timeoutMs = 5000 } = {}) {
  if (process.platform === "win32") return Promise.resolve(null);
  const shell = env.SHELL && path.isAbsolute(env.SHELL) ? env.SHELL : "/bin/sh";
  return new Promise((resolve) => {
    let out = "";
    let child;
    try {
      // -i and -l: read the same startup files a terminal window does.
      child = spawn(shell, ["-ilc", `printf '%s%s%s' ${MARK} "$PATH" ${MARK}`], {
        env,
        stdio: ["ignore", "pipe", "ignore"],
        detached: true,
      });
    } catch {
      return resolve(null);
    }
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
      resolve(null);
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", () => {
      clearTimeout(timer);
      const m = new RegExp(`${MARK}(.*?)${MARK}`, "s").exec(out);
      resolve(m && m[1].trim() ? m[1].trim() : null);
    });
  });
}

/** Folders where developer tools usually live, for when the login shell could not be asked. */
function usualPaths(env = process.env) {
  if (process.platform === "win32") return [];
  const home = env.HOME || os.homedir();
  return [
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    `${home}/.local/bin`,
    `${home}/.volta/bin`,
    `${home}/.bun/bin`,
    `${home}/.cargo/bin`,
  ];
}

/** Join PATH lists in order, each folder once. */
function mergePath(...lists) {
  const seen = new Set();
  const out = [];
  for (const dir of lists.flatMap((l) => String(l ?? "").split(path.delimiter)))
    if (dir && !seen.has(dir)) {
      seen.add(dir);
      out.push(dir);
    }
  return out.join(path.delimiter);
}

/** The environment a command runs with: the app's own, with a PATH that finds the user's tools. */
async function commandEnv(env = process.env) {
  if (process.platform === "win32") return { ...env };
  const key = `${env.SHELL}\n${env.PATH}`;
  if (!cached.has(key)) cached.set(key, loginShellPath(env));
  const fromShell = await cached.get(key);
  return {
    ...env,
    PATH: mergePath(fromShell, env.PATH, fromShell ? "" : usualPaths(env).join(path.delimiter)),
  };
}

/**
 * Run a shell command in `root`. Resolves, never rejects: {code, output}; code is null when the
 * command could not start or was stopped at the time limit.
 */
async function runCommand(command, { root, env = process.env, timeoutMs = 120000 } = {}) {
  if (!root) return { code: null, output: tr("먼저 폴더를 열어 주세요.") };
  const runEnv = await commandEnv(env);
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd: root,
      shell: true,
      env: runEnv,
      windowsHide: true,
      // Nothing can type into the command: a prompt gets end-of-input instead of waiting 2 minutes.
      stdio: ["ignore", "pipe", "pipe"],
      // Its own process group, so the time limit stops what the command started as well.
      detached: process.platform !== "win32",
    });
    let output = "";
    let timedOut = false;
    const take = (d) => {
      if (output.length < 200000) output += d.toString();
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => {
      timedOut = true;
      output += `\n${tr("2분이 지나 멈췄습니다.")}`;
      try {
        if (process.platform === "win32") child.kill("SIGTERM");
        else process.kill(-child.pid, "SIGTERM");
      } catch {}
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, output: output + error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: timedOut ? null : code, output });
    });
  });
}

module.exports = { runCommand, commandEnv, loginShellPath, mergePath, usualPaths };
