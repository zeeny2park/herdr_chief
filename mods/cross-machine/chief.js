// Helpers for Cross-Machine monitor: Chief Summary / History reader,
// token formatting, and duration formatting.

import { appHome, readTextFile, writeTextFile } from "herdr";

export function machineOfAddress(addr) {
  const s = String(addr ?? "");
  const idx = s.indexOf("/");
  return idx > 0 ? s.slice(0, idx) : null;
}

export function formatDuration(ms) {
  if (!ms || ms < 0) return "";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export function formatTokens(tokens) {
  if (tokens == null || tokens === "") return "";
  if (typeof tokens === "number" && Number.isFinite(tokens)) {
    if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
    if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
    return String(tokens);
  }
  return String(tokens).trim();
}

function normHistoryItem(it, source = null, sourceIndex = -1) {
  if (!it || typeof it !== "object") return null;
  const task = it.task ?? it.title ?? "";
  const agent = it.agent ?? it.owner ?? "";
  const tokens = it.tokens ?? "";
  const status = it.status ? String(it.status) : "";
  const updated_at = it.updated_at ? String(it.updated_at) : "";
  const repo = it.repo ? String(it.repo).trim() : "";
  const branch = it.branch ? String(it.branch).trim() : "";
  if (!task && !agent && tokens === "" && !repo) return null;
  return {
    task: String(task),
    agent: String(agent),
    tokens,
    status,
    updated_at,
    repo,
    branch,
    _source: source,
    _index: sourceIndex,
  };
}

async function readHistoryFile(path) {
  const text = await readTextFile(path).catch(() => null);
  if (!text || !text.trim()) return [];
  try {
    const data = JSON.parse(text.replace(/^\uFEFF/, ""));
    const list = Array.isArray(data) ? data : Array.isArray(data?.history) ? data.history : Array.isArray(data?.items) ? data.items : [];
    return list.map((it, idx) => normHistoryItem(it, "history", idx)).filter(Boolean);
  } catch {
    return [];
  }
}

export function joinAppPath(base, file) {
  const b = String(base ?? "").replace(/[\\/]+$/, "");
  const sep = b.includes("\\") ? "\\" : "/";
  return b ? `${b}${sep}${file}` : file;
}

export async function readChiefSummary() {
  const base = appHome();
  const jsonPath = joinAppPath(base, "chief-summary.json");
  const mdPath = joinAppPath(base, "chief-summary.md");
  const histPath = joinAppPath(base, "chief-history.json");

  const [jsonText, extraHistory] = await Promise.all([
    readTextFile(jsonPath).catch(() => null),
    readHistoryFile(histPath),
  ]);

  if (jsonText && jsonText.trim()) {
    try {
      const data = JSON.parse(jsonText.replace(/^\uFEFF/, ""));
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const inlineHistory = Array.isArray(data.history)
          ? data.history.map((it, idx) => normHistoryItem(it, "summary", idx)).filter(Boolean)
          : [];
        return {
          kind: "json",
          path: jsonPath,
          updated_at: data.updated_at ? String(data.updated_at) : null,
          chief: data.chief ? String(data.chief) : null,
          headline: data.headline ? String(data.headline) : null,
          summary: data.summary ? String(data.summary) : null,
          items: Array.isArray(data.items)
            ? data.items.map((it) => ({
                task: it?.task ? String(it.task) : "",
                owner: it?.owner ? String(it.owner) : "",
                status: it?.status ? String(it.status) : "",
                note: it?.note ? String(it.note) : "",
              }))
            : [],
          history: [...inlineHistory, ...extraHistory],
        };
      }
    } catch {
      return { kind: "text", path: jsonPath, text: jsonText.trim(), history: extraHistory };
    }
  }

  const mdText = await readTextFile(mdPath).catch(() => null);
  if (mdText && mdText.trim()) {
    return { kind: "text", path: mdPath, text: mdText.trim(), history: extraHistory };
  }

  if (extraHistory.length > 0) {
    return {
      kind: "json",
      path: histPath,
      updated_at: null,
      chief: null,
      headline: null,
      summary: null,
      items: [],
      history: extraHistory,
    };
  }

  return null;
}

export async function readWindowHistoryHeight() {
  const winPath = joinAppPath(appHome(), "window.json");
  let winHeight = 900;
  try {
    const text = await readTextFile(winPath).catch(() => null);
    if (text && text.trim()) {
      const data = JSON.parse(text.replace(/^\uFEFF/, ""));
      const h = Number(data?.bounds?.[3]);
      if (Number.isFinite(h) && h > 0) winHeight = h;
    }
  } catch { /* use default 900 */ }
  return Math.max(120, Math.min(220, Math.round(winHeight / 4.5)));
}

function sameHistoryEntry(raw, target) {
  const norm = normHistoryItem(raw);
  if (!norm || !target) return false;
  return (
    norm.task === target.task &&
    norm.agent === target.agent &&
    norm.updated_at === target.updated_at &&
    String(norm.tokens) === String(target.tokens)
  );
}

function removeHistoryFromArray(list, item) {
  if (!Array.isArray(list)) return false;
  if (
    Number.isInteger(item._index) &&
    item._index >= 0 &&
    item._index < list.length &&
    sameHistoryEntry(list[item._index], item)
  ) {
    list.splice(item._index, 1);
    return true;
  }
  const fallbackIdx = list.findIndex((raw) => sameHistoryEntry(raw, item));
  if (fallbackIdx >= 0) {
    list.splice(fallbackIdx, 1);
    return true;
  }
  return false;
}

export async function deleteHistoryItem(item) {
  if (!item || !item._source) return false;
  const base = appHome();

  if (item._source === "summary") {
    const jsonPath = joinAppPath(base, "chief-summary.json");
    const jsonText = await readTextFile(jsonPath).catch(() => null);
    if (!jsonText || !jsonText.trim()) return false;
    const data = JSON.parse(jsonText.replace(/^\uFEFF/, ""));
    if (!data || typeof data !== "object" || !Array.isArray(data.history)) return false;
    if (!removeHistoryFromArray(data.history, item)) return false;
    await writeTextFile(jsonPath, JSON.stringify(data, null, 2), jsonText);
    return true;
  }

  if (item._source === "history") {
    const histPath = joinAppPath(base, "chief-history.json");
    const histText = await readTextFile(histPath).catch(() => null);
    if (!histText || !histText.trim()) return false;
    const data = JSON.parse(histText.replace(/^\uFEFF/, ""));
    const targetList = Array.isArray(data)
      ? data
      : Array.isArray(data?.history)
        ? data.history
        : Array.isArray(data?.items)
          ? data.items
          : null;
    if (!removeHistoryFromArray(targetList, item)) return false;
    await writeTextFile(histPath, JSON.stringify(data, null, 2), histText);
    return true;
  }

  return false;
}

const SHELL_NAMES = new Set([
  "powershell.exe",
  "powershell",
  "pwsh.exe",
  "pwsh",
  "cmd.exe",
  "cmd",
  "wsl.exe",
  "wsl",
  "nu.exe",
  "nu",
  "bash",
  "bash.exe",
  "zsh",
  "sh",
  "fish",
  "dash",
  "ksh",
]);

function baseExeName(name) {
  const s = String(name ?? "").trim();
  if (!s) return "";
  const parts = s.split(/[\\/]/);
  return (parts[parts.length - 1] ?? "").toLowerCase();
}

export function isShellProgram(agentName) {
  const base = baseExeName(agentName);
  return !base || SHELL_NAMES.has(base);
}

const LLM_DETECT_NAMES = [
  "cline",
  "claude",
  "codex",
  "gemini",
  "antigravity",
  "agy",
  "opencode",
  "aider",
  "pi",
];

function matchLlmToken(text) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  for (const name of LLM_DETECT_NAMES) {
    const re =
      name === "pi"
        ? /(?:^|[\\/])\bpi(?:\.(?:exe|cmd|ps1|js|mjs|cjs))?$/i
        : new RegExp(`(?:^|[\\\\/\\s_-])${name}(?:$|[\\\\/\\s._-])`, "i");
    if (re.test(s)) return name;
  }
  return null;
}

export function detectLlmFromTerminalInfo({ hcAgent, agent, term, pane, getInfo }) {
  if (agent) {
    return {
      isRunningLlm: true,
      name: agent?.program?.name || agent?.app || (!isShellProgram(hcAgent) ? hcAgent : "LLM"),
    };
  }
  if (!isShellProgram(hcAgent)) {
    return { isRunningLlm: true, name: hcAgent };
  }

  const fgArgv = Array.isArray(getInfo?.foreground?.argv) ? getInfo.foreground.argv : [];
  for (const arg of fgArgv) {
    const m = matchLlmToken(arg);
    if (m) return { isRunningLlm: true, name: m };
  }

  const candidates = [
    getInfo?.foreground?.name,
    getInfo?.title,
    term?.title,
    pane?.title,
  ];
  for (const c of candidates) {
    const m = matchLlmToken(c);
    if (m) return { isRunningLlm: true, name: m };
  }

  return { isRunningLlm: false, name: "" };
}

export function inferOsFromCwd(cwd) {
  const s = String(cwd ?? "").trim();
  if (/^[A-Za-z]:[\\/]/.test(s) || s.startsWith("\\\\")) return "windows";
  if (s.startsWith("/")) return "linux";
  return null;
}

export function parseUnameOs(unameOut) {
  const s = String(unameOut ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s.includes("darwin")) return "macos";
  if (s.includes("linux")) return "linux";
  if (s.includes("mingw") || s.includes("msys") || s.includes("cygwin") || s.includes("windows")) {
    return "windows";
  }
  return null;
}

function quotePosixArg(arg) {
  const s = String(arg ?? "");
  if (/^[A-Za-z0-9_./:=+-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function quoteCmdArg(arg) {
  const s = String(arg ?? "");
  if (/^[A-Za-z0-9_./\\:=+-]+$/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

function quotePowerShellArg(arg) {
  const s = String(arg ?? "");
  if (/^[A-Za-z0-9_./\\:=+-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, "''")}'`;
}

export function formatLaunchCommand(argv, os, shellAgent) {
  const parts = Array.isArray(argv) ? argv.map((a) => String(a ?? "").trim()).filter(Boolean) : [];
  if (parts.length === 0) return "";

  if (os === "windows") {
    const shellBase = baseExeName(shellAgent);
    if (shellBase === "cmd.exe" || shellBase === "cmd") {
      return parts.map(quoteCmdArg).join(" ");
    }
    const [exe, ...rest] = parts;
    const needsCallOp = !/^[A-Za-z0-9_./\\:=+-]+$/.test(exe);
    const exeExpr = needsCallOp ? `& ${quotePowerShellArg(exe)}` : exe;
    if (rest.length === 0) return exeExpr;
    return `${exeExpr} ${rest.map(quotePowerShellArg).join(" ")}`;
  }

  return parts.map(quotePosixArg).join(" ");
}

export function parseTokensFromOutput(text) {
  const s = String(text ?? "");
  if (!s) return null;
  const m =
    s.match(/\b(\d+(?:[.,]\d+)?\s*[kKmM]?)\s*(?:tokens?|tok)\b/i) ??
    s.match(/\btokens?\s*[:=]\s*(\d+(?:[.,]\d+)?\s*[kKmM]?)/i);
  if (!m) return null;
  const raw = m[1].replace(/\s+/g, "").replace(/,/g, "");
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

const EXCLUDED_CLI_KEYS = new Set(["copilot", "omp"]);

const BUILTIN_ICON_KEYS = new Set([
  "amp",
  "antigravity",
  "claude",
  "codex",
  "crush",
  "cursor",
  "gemini",
  "goose",
  "grok",
  "hermes",
  "kimi",
  "kiro",
  "opencode",
  "pi",
  "qoder",
]);

function stripExeExt(name) {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.(?:exe|cmd|bat|ps1)$/i, "");
}

export function defaultCliProg(key) {
  const k = stripExeExt(key);
  if (!k) return null;
  if (k === "agy") return { icon: "icons/antigravity.svg", tint: true };
  if (k === "claude-code") return { icon: "icons/claude.svg", tint: true };
  if (k === "cline") return { icon: "icons/agent.svg", tint: true };
  if (BUILTIN_ICON_KEYS.has(k)) return { icon: `icons/${k}.svg`, tint: true };
  return { icon: "icons/agent.svg", tint: true };
}

export function buildCliChoices(knownList) {
  const choices = [{ label: "None", cmd: "", argv: [], prog: null }];
  const seenKeys = new Set();
  const seenCmds = new Set();
  const metaByKey = new Map();

  for (const item of knownList ?? []) {
    if (!item || item.shell) continue;
    const k = stripExeExt(item.key ?? "");
    if (k && item.icon) {
      metaByKey.set(k, { icon: item.icon, tint: Boolean(item.tint) });
    }
    if (item.installed === false) continue;
    const argv =
      Array.isArray(item.run) && item.run.length > 0
        ? item.run.map((a) => String(a ?? "").trim()).filter(Boolean)
        : k
          ? [k]
          : [];
    if (argv.length === 0) continue;
    const cmd = argv.join(" ");
    const normCmd = cmd.toLowerCase();
    const exeStem = stripExeExt(baseExeName(argv[0]));
    const normKey = k || exeStem;
    if (EXCLUDED_CLI_KEYS.has(normKey) || EXCLUDED_CLI_KEYS.has(exeStem)) {
      continue;
    }
    if (seenCmds.has(normCmd) || (normKey && seenKeys.has(normKey))) continue;
    seenCmds.add(normCmd);
    if (normKey) seenKeys.add(normKey);
    const prog = item.icon
      ? { icon: item.icon, tint: Boolean(item.tint) }
      : defaultCliProg(normKey);
    choices.push({ label: item.key || item.name || argv[0], cmd, argv, prog });
  }

  const requiredDefaults = [
    { key: "gemini", label: "gemini", argv: ["gemini"] },
    { key: "codex", label: "codex", argv: ["codex", "--no-daemon"] },
    { key: "cline", label: "cline", argv: ["cline"] },
  ];

  for (const def of requiredDefaults) {
    const cmd = def.argv.join(" ");
    if (seenKeys.has(def.key) || seenCmds.has(cmd.toLowerCase())) continue;
    seenKeys.add(def.key);
    seenCmds.add(cmd.toLowerCase());
    const prog = metaByKey.get(def.key) ?? defaultCliProg(def.key);
    choices.push({ label: def.label, cmd, argv: def.argv, prog });
  }

  return choices;
}

export function clearCommandForCli(cliName) {
  const s = String(cliName ?? "").trim().toLowerCase();
  if (s === "pi" || s.startsWith("pi ") || /(?:^|[\\/])pi(?:\.|$)/.test(s)) {
    return "/new";
  }
  return "/clear";
}

export function buildChiefPrompt({ chiefAddr, chiefOs, panels }) {
  const isWin = chiefOs === "windows";
  const summaryPath = isWin
    ? "%USERPROFILE%\\.config\\herdr-app\\chief-summary.json"
    : "~/.config/herdr-app/chief-summary.json";

  const multilineGuide = isWin
    ? `   - Windows PowerShell에서 hc send 호출 시 중첩 따옴표 깨짐을 막기 위해 $msg = @' ... '@ here-string을 사용하라 (예: $msg = @' ... '@; hc send <target> $msg).`
    : `   - POSIX 셸(macOS/Linux)에서 hc send로 멀티라인을 보낼 때는 $(cat <<'EOF' ... EOF) heredoc을 사용하라 (예: hc send <target> "$(cat <<'EOF' ... EOF)").`;

  const panelLines = (panels ?? []).map((p) => {
    const roleTag = p.address === chiefAddr ? " [CHIEF]" : "";
    const osTag = p.os ? ` (${p.os})` : "";
    const nameStr = p.name || "(unnamed)";
    const cliStr = p.cli || "shell";
    const cwdStr = p.cwd || "-";
    return `- ${p.address}${roleTag}${osTag} | name: ${nameStr} | cli: ${cliStr} | cwd: ${cwdStr}`;
  });

  return [
    `너는 cross-machine 작업을 조율하는 Chief(비서실장) 에이전트다. 너의 터미널 ID는 ${chiefAddr} (OS: ${chiefOs || "unknown"}) 이다.`,
    "",
    "1. 시작 전 반드시 `hc --skill` 을 실행해 hc CLI 사용법과 규칙을 확인하라.",
    "",
    "2. 현재 구성된 패널 목록:",
    ...(panelLines.length ? panelLines : ["- (감지된 패널 없음)"]),
    "",
    "3. 다른 LLM CLI 워커와의 협업 규칙:",
    "   - 표준 OSC 7501 지원 에이전트(claude, codex, gemini, agy, antigravity 등)는 hc send <target> 및 hc wait <target> 로 턴 완료/상태를 추적할 수 있다.",
    `   - Cline 등 비표준(OSC 7501 미지원) CLI는 hc wait / hc send --wait 가 프로세스 종료까지 블로킹되므로 사용하지 말고, 작업 지시 시 반드시 "완료 또는 막힘 시 hc send ${chiefAddr} \\"...\\" 로 보고하라"는 역방향 콜백을 포함하라.`,
    "   - 콜백이 오지 않거나 응답이 멈춘 경우 hc read --lines 50 <target> 으로 화면을 직접 확인하라.",
    "   - 긴 보고서나 표는 TUI 뷰포트에서 잘리지 않도록 임시 파일에 저장하게 하고, hc send 로는 임시 파일 경로만 전달받아 읽어라.",
    multilineGuide,
    "",
    `4. Chief Summary 갱신 규칙 (${summaryPath}):`,
    "   - 작업 상태 변경 또는 단계 완료 시마다 chief-summary.json을 갱신하라.",
    `   - chief-summary.json을 갱신할 때는 반드시 현재 디스크의 파일(${summaryPath})을 먼저 읽어서 최신 history[]를 기준으로 유지·누적하고, 이전 대화 컨텍스트에 남아 있던 history[]로 덮어쓰지 말라(UI에서 삭제된 항목이 복원되지 않도록 주의).`,
    "   - Latest 탭: updated_at, chief, headline, summary, items[{task, owner, status, note}] 를 최신 상태로 유지한다.",
    "   - History 탭: 완료된 주요 작업은 기존 history[] 를 보존하면서 {task, agent, tokens, repo, branch, status, updated_at} 항목을 누적 기록한다.",
  ].join("\n");
}
