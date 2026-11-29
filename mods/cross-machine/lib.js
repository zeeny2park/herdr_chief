// Pure helper library for Cross-Machine Monitor (no `herdr` runtime imports,
// directly testable under `node --test`).

export const SUMMARY_SCHEMA_VERSION = 1;
export const DEFAULT_CLEAR_CHIEF_CONTEXT = false;

/**
 * Select the default Chief address for the Init modal.
 * Preserves a still-valid `prevChiefAddr`, or matches an explicit "chief"
 * space/name; intentionally returns `null` rather than silently picking `rows[0]`.
 */
export function selectDefaultChiefAddr({ prevChiefAddr = null, rows = [] } = {}) {
  if (prevChiefAddr && rows.some((r) => r.address === prevChiefAddr)) {
    return prevChiefAddr;
  }
  const chiefMatch = rows.find(
    (r) =>
      String(r.where ?? "").toLowerCase().startsWith("chief") ||
      String(r.initialName ?? "").toLowerCase() === "chief",
  );
  return chiefMatch?.address ?? null;
}

export function validateChiefApply({ initChiefAddr = null, rows = [] } = {}) {
  if (!initChiefAddr) {
    return {
      ok: false,
      error: "Chief 터미널을 선택해 주세요.",
    };
  }
  const chiefRow = rows.find((r) => r.address === initChiefAddr);
  if (!chiefRow || (!chiefRow.isRunningLlm && !chiefRow.selectedCli)) {
    return {
      ok: false,
      error: `Chief(${initChiefAddr})에 실행 중이거나 실행할 CLI가 선택되지 않았습니다.`,
    };
  }
  return { ok: true, error: null };
}

export function machineOfAddress(addr) {
  const s = String(addr ?? "");
  const idx = s.indexOf("/");
  return idx > 0 ? s.slice(0, idx) : null;
}

export function joinAppPath(base, file) {
  const b = String(base ?? "").replace(/[\\/]+$/, "");
  const sep = b.includes("\\") ? "\\" : "/";
  return b ? `${b}${sep}${file}` : file;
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

export function extractStructuredTokens({ getInfo = null, term = null, hcTerm = null, agent = null } = {}) {
  const candidates = [
    getInfo?.report?.tokens,
    getInfo?.tokens,
    term?.report?.tokens,
    term?.tokens,
    hcTerm?.tokens,
    agent?.tokens,
  ];
  for (const val of candidates) {
    if (val != null && val !== "") return val;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Shell & Executable Helpers
// ---------------------------------------------------------------------------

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

export function baseExeName(name) {
  const s = String(name ?? "").trim();
  if (!s) return "";
  const parts = s.split(/[\\/]/);
  return (parts[parts.length - 1] ?? "").toLowerCase();
}

export function stripExeExt(name) {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.(?:exe|cmd|bat|ps1)$/i, "");
}

export function isShellProgram(agentName) {
  const base = baseExeName(agentName);
  return !base || SHELL_NAMES.has(base);
}

export function inferOsFromCwd(cwd) {
  const s = String(cwd ?? "").trim();
  if (/^[A-Za-z]:[\\/]/.test(s) || s.startsWith("\\\\")) return "windows";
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

/**
 * Resolve the target shell dialect from verified platform execution metadata
 * (`getInfo.argv[0]`) first, then `shellAgent`, then OS default.
 * Returns `"unsupported"` when an explicit shell binary is unrecognized.
 */
export function resolveShellKind({ os = null, shellAgent = "", getInfo = null } = {}) {
  const candidates = [
    Array.isArray(getInfo?.argv) ? getInfo.argv[0] : "",
    getInfo?.foreground?.name ?? "",
    shellAgent,
  ];
  let sawExplicitShell = false;
  for (const cand of candidates) {
    const raw = String(cand ?? "").trim();
    if (!raw) continue;
    sawExplicitShell = true;
    const lowerRaw = raw.toLowerCase();
    const stem = stripExeExt(baseExeName(raw));
    if (!stem) continue;
    if (stem === "powershell" || stem === "pwsh") return "powershell";
    if (stem === "cmd") return "cmd";
    if (stem === "nu" || stem === "nushell") return "nu";
    if (
      stem === "bash" ||
      stem === "git-bash" ||
      stem === "zsh" ||
      stem === "sh" ||
      stem === "fish" ||
      stem === "dash" ||
      stem === "ksh" ||
      stem === "wsl" ||
      lowerRaw.includes("git\\bin\\bash") ||
      lowerRaw.includes("git/bin/bash")
    ) {
      return "posix";
    }
  }
  if (sawExplicitShell) return "unsupported";
  if (os === "windows") return "powershell";
  if (os === "linux" || os === "macos" || os === "posix") return "posix";
  return "unsupported";
}

function quotePosixArg(arg) {
  const s = String(arg ?? "");
  if (s.length > 0 && /^[A-Za-z0-9_./:=+-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function quoteCmdArg(arg) {
  const s = String(arg ?? "");
  if (s.length > 0 && /^[A-Za-z0-9_./\\:=+-]+$/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

function quotePowerShellArg(arg) {
  const s = String(arg ?? "");
  if (s.length > 0 && /^[A-Za-z0-9_./\\:=+-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, "''")}'`;
}

function quoteNuArg(arg) {
  const s = String(arg ?? "");
  if (s.length > 0 && /^[A-Za-z0-9_./\\:=+-]+$/.test(s)) return s;
  if (!s.includes("'")) return `'${s}'`;
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function formatLaunchCommand(argv, os, shellAgent, getInfo = null) {
  const parts = Array.isArray(argv)
    ? argv.filter((a) => a != null).map((a) => String(a))
    : [];
  if (parts.length === 0 || !parts[0].trim()) return "";

  const shellKind = resolveShellKind({ os, shellAgent, getInfo });
  if (shellKind === "unsupported") return null;
  if (shellKind === "cmd") {
    return parts.map(quoteCmdArg).join(" ");
  }
  if (shellKind === "powershell") {
    const [exe, ...rest] = parts;
    const needsCallOp = !/^[A-Za-z0-9_./\\:=+-]+$/.test(exe);
    const exeExpr = needsCallOp ? `& ${quotePowerShellArg(exe)}` : exe;
    if (rest.length === 0) return exeExpr;
    return `${exeExpr} ${rest.map(quotePowerShellArg).join(" ")}`;
  }
  if (shellKind === "nu") {
    const [exe, ...rest] = parts;
    const needsCaret = !/^[A-Za-z0-9_./\\:=+-]+$/.test(exe);
    const exeExpr = needsCaret ? `^${quoteNuArg(exe)}` : exe;
    if (rest.length === 0) return exeExpr;
    return `${exeExpr} ${rest.map(quoteNuArg).join(" ")}`;
  }
  return parts.map(quotePosixArg).join(" ");
}

// ---------------------------------------------------------------------------
// Centralized CLI Capability Model
// ---------------------------------------------------------------------------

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

const ALL_SUPPORTED_SHELLS = ["powershell", "cmd", "posix", "nu"];

export const CLI_PROFILES = {
  claude: {
    key: "claude",
    displayName: "Claude Code",
    detectable: true,
    icon: "icons/claude.svg",
    launch: {
      autoApproveFlag: "--dangerously-skip-permissions",
      existingFlags: ["--dangerously-skip-permissions", "--permission-mode"],
    },
    statusReporting: "osc7501",
    contextReset: "/clear",
    newSession: "/clear",
    turnCompletion: "wait",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  "claude-code": {
    key: "claude-code",
    displayName: "Claude Code",
    detectable: true,
    icon: "icons/claude.svg",
    launch: {
      autoApproveFlag: "--dangerously-skip-permissions",
      existingFlags: ["--dangerously-skip-permissions", "--permission-mode"],
    },
    statusReporting: "osc7501",
    contextReset: "/clear",
    newSession: "/clear",
    turnCompletion: "wait",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  agy: {
    key: "agy",
    displayName: "Antigravity",
    detectable: true,
    icon: "icons/antigravity.svg",
    launch: {
      autoApproveFlag: "--dangerously-skip-permissions",
      existingFlags: ["--dangerously-skip-permissions"],
    },
    statusReporting: "osc7501",
    contextReset: "/clear",
    newSession: "/new",
    turnCompletion: "wait",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  antigravity: {
    key: "antigravity",
    displayName: "Antigravity",
    detectable: true,
    icon: "icons/antigravity.svg",
    launch: {
      autoApproveFlag: "--dangerously-skip-permissions",
      existingFlags: ["--dangerously-skip-permissions"],
    },
    statusReporting: "osc7501",
    contextReset: "/clear",
    newSession: "/new",
    turnCompletion: "wait",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  codex: {
    key: "codex",
    displayName: "Codex",
    detectable: true,
    icon: "icons/codex.svg",
    launch: {
      // Bypasses both approvals and sandbox restrictions; must only be used for Chief launches.
      autoApproveFlag: "--dangerously-bypass-approvals-and-sandbox",
      existingFlags: [
        "--dangerously-bypass-approvals-and-sandbox",
        "--yolo",
        "--full-auto",
        "--ask-for-approval",
      ],
    },
    statusReporting: "osc7501",
    contextReset: "/clear",
    newSession: "/new",
    turnCompletion: "wait",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  gemini: {
    key: "gemini",
    displayName: "Gemini CLI",
    detectable: true,
    icon: "icons/gemini.svg",
    launch: {
      autoApproveFlag: "--yolo",
      existingFlags: ["--yolo", "-y", "--approval-mode"],
    },
    statusReporting: "osc7501",
    contextReset: "/clear",
    newSession: "/clear",
    turnCompletion: "wait",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  cline: {
    key: "cline",
    displayName: "Cline",
    detectable: true,
    icon: "icons/agent.svg",
    launch: {
      autoApproveFlag: "--yolo",
      existingFlags: ["--yolo", "-y", "--auto-approve"],
    },
    statusReporting: "none",
    contextReset: "/clear",
    newSession: "/new",
    turnCompletion: "callback",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  aider: {
    key: "aider",
    displayName: "Aider",
    detectable: true,
    icon: "icons/agent.svg",
    launch: {
      autoApproveFlag: "--yes-always",
      existingFlags: ["--yes-always", "--yes"],
    },
    statusReporting: "none",
    contextReset: "/clear",
    newSession: "/clear",
    turnCompletion: "callback",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  opencode: {
    key: "opencode",
    displayName: "OpenCode",
    detectable: true,
    icon: "icons/opencode.svg",
    launch: {
      autoApproveFlag: null,
      existingFlags: [],
    },
    statusReporting: "osc7501",
    contextReset: "/clear",
    newSession: "/new",
    turnCompletion: "wait",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
  pi: {
    key: "pi",
    displayName: "Pi",
    detectable: true,
    icon: "icons/pi.svg",
    launch: {
      autoApproveFlag: null,
      existingFlags: [],
    },
    statusReporting: "osc7501",
    contextReset: "/new",
    newSession: "/new",
    turnCompletion: "wait",
    supportedShells: ALL_SUPPORTED_SHELLS,
  },
};

export function getCliProfile(cliName) {
  const raw = String(cliName ?? "").trim();
  const firstTok = raw.split(/\s+/)[0] ?? "";
  const stem = stripExeExt(baseExeName(firstTok));
  if (stem && Object.prototype.hasOwnProperty.call(CLI_PROFILES, stem)) {
    return CLI_PROFILES[stem];
  }
  return {
    key: stem || "unknown",
    displayName: stem || "Unknown",
    detectable: false,
    icon: stem && BUILTIN_ICON_KEYS.has(stem) ? `icons/${stem}.svg` : "icons/agent.svg",
    launch: { autoApproveFlag: null, existingFlags: [] },
    statusReporting: "none",
    contextReset: null,
    newSession: null,
    turnCompletion: "callback",
    supportedShells: ALL_SUPPORTED_SHELLS,
  };
}

export function defaultCliProg(key) {
  const k = stripExeExt(key);
  if (!k) return null;
  if (Object.prototype.hasOwnProperty.call(CLI_PROFILES, k)) {
    return { icon: CLI_PROFILES[k].icon, tint: true };
  }
  if (BUILTIN_ICON_KEYS.has(k)) return { icon: `icons/${k}.svg`, tint: true };
  return { icon: "icons/agent.svg", tint: true };
}

export function buildCliChoices(knownList) {
  const choices = [
    { label: "None", cmd: "", argv: [], prog: null, availability: "installed", disabled: false },
  ];
  const seenKeys = new Set();
  const seenCmds = new Set();

  for (const item of knownList ?? []) {
    if (!item || item.shell) continue;
    const availability =
      item.installed === false
        ? "not_installed"
        : item.installed === true
          ? "installed"
          : "unknown";
    const disabled = availability === "not_installed";
    const k = stripExeExt(item.key ?? "");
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
    const baseLabel = item.key || item.name || argv[0];
    const label =
      availability === "not_installed"
        ? `${baseLabel} (not installed)`
        : availability === "unknown"
          ? `${baseLabel} (?)`
          : baseLabel;
    choices.push({ label, cmd, argv, prog, availability, disabled });
  }

  return choices;
}

export function clearCommandForCli(cliName) {
  return getCliProfile(cliName).contextReset;
}

export function shouldWaitForCliTurn(cliName) {
  return getCliProfile(cliName).turnCompletion === "wait";
}

function hasAnyCliFlag(args, flags) {
  for (const raw of args) {
    const token = String(raw ?? "").trim().toLowerCase();
    if (!token) continue;
    for (const flag of flags) {
      if (token === flag || token.startsWith(`${flag}=`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Append the agent-specific auto-approve flag when launching a CLI as Chief,
 * unless an equivalent flag is already present or the CLI is not mapped.
 * Only applies to direct binary invocations (`argv[0]`); wrapper invocations
 * such as `npx` or `node` are intentionally passed through unchanged for safety.
 */
export function chiefLaunchArgvForCli(argv) {
  const parts = Array.isArray(argv)
    ? argv.map((a) => String(a ?? "").trim()).filter(Boolean)
    : [];
  if (parts.length === 0) return [];

  const profile = getCliProfile(parts[0]);
  const { autoApproveFlag, existingFlags } = profile.launch;
  if (!autoApproveFlag) return parts;

  if (hasAnyCliFlag(parts.slice(1), existingFlags)) {
    return parts;
  }
  return [...parts, autoApproveFlag];
}

// ---------------------------------------------------------------------------
// Agent & Terminal State Detection
// ---------------------------------------------------------------------------

const DETECTABLE_CLI_KEYS = Object.keys(CLI_PROFILES).filter((k) => CLI_PROFILES[k].detectable);

const RUNTIME_NAMES = new Set([
  "node",
  "node.exe",
  "nodejs",
  "python",
  "python.exe",
  "python3",
  "python3.exe",
  "py",
  "py.exe",
  "npx",
  "npx.cmd",
  "bun",
  "bun.exe",
  "deno",
  "deno.exe",
  "uv",
  "uvx",
]);

function isRuntimeProgram(name) {
  const base = baseExeName(name);
  return Boolean(base && RUNTIME_NAMES.has(base));
}

function matchLlmToken(text) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  for (const name of DETECTABLE_CLI_KEYS) {
    const re =
      name === "pi"
        ? /(?:^|[\\/])\bpi(?:\.(?:exe|cmd|ps1|js|mjs|cjs))?$/i
        : new RegExp(`(?:^|[\\\\/\\s_-])${name}(?:$|[\\\\/\\s._-])`, "i");
    if (re.test(s)) return name;
  }
  return null;
}

/**
 * Inspect foreground argv executable/entrypoint without scanning arbitrary CLI flags
 * (e.g. `--model claude-3` on a non-LLM script must not trigger a false positive).
 */
function detectLlmFromFgArgv(fgArgv) {
  if (!Array.isArray(fgArgv) || fgArgv.length === 0) return null;
  const exe = String(fgArgv[0] ?? "").trim();
  if (!exe) return null;

  const exeMatch = matchLlmToken(baseExeName(exe)) || matchLlmToken(exe);
  if (exeMatch) return exeMatch;

  if (isRuntimeProgram(exe)) {
    for (let i = 1; i < fgArgv.length; i++) {
      const tok = String(fgArgv[i] ?? "").trim();
      if (!tok) continue;
      if (tok === "--") {
        const next = String(fgArgv[i + 1] ?? "").trim();
        return next ? matchLlmToken(next) : null;
      }
      if (tok.startsWith("-")) continue;
      return matchLlmToken(tok);
    }
  }
  return null;
}

export function detectLlmFromTerminalInfo({ hcAgent, agent, term, pane, getInfo }) {
  const fgArgv = Array.isArray(getInfo?.foreground?.argv) ? getInfo.foreground.argv : [];
  const fgName = getInfo?.foreground?.name ?? "";

  const llmFromAgentOrHc = () => {
    const aName = agent?.program?.name || agent?.app || "";
    if (aName && !isShellProgram(aName) && !isRuntimeProgram(aName)) return aName;
    if (hcAgent && !isShellProgram(hcAgent) && !isRuntimeProgram(hcAgent)) return hcAgent;
    return "";
  };

  // 1. Structured Herdr Agent metadata (unless foreground returned to an interactive shell)
  if (fgName && isShellProgram(fgName) && !detectLlmFromFgArgv(fgArgv)) {
    return { isRunningLlm: false, name: "" };
  }

  const structuredKey = agent?.program?.key || agent?.program?.name || agent?.app || "";
  if (structuredKey && !isShellProgram(structuredKey) && !isRuntimeProgram(structuredKey)) {
    return { isRunningLlm: true, name: structuredKey };
  }

  // 2. foreground.argv executable / runtime entrypoint
  const fgArgvMatch = detectLlmFromFgArgv(fgArgv);
  if (fgArgvMatch) {
    return { isRunningLlm: true, name: llmFromAgentOrHc() || fgArgvMatch };
  }

  // 3. foreground.name & hcAgent metadata (ignoring shells and node/python runtimes)
  if (fgName) {
    const m = matchLlmToken(baseExeName(fgName)) || matchLlmToken(fgName);
    if (m) {
      return { isRunningLlm: true, name: llmFromAgentOrHc() || m };
    }
    if (isShellProgram(fgName)) {
      return { isRunningLlm: false, name: "" };
    }
  }

  if (agent) {
    const fallback = llmFromAgentOrHc();
    if (fallback) return { isRunningLlm: true, name: fallback };
  }
  if (hcAgent && !isShellProgram(hcAgent) && !isRuntimeProgram(hcAgent)) {
    return { isRunningLlm: true, name: hcAgent };
  }

  // 4. Terminal / Pane title fallback
  const candidates = [getInfo?.title, term?.title, pane?.title];
  for (const c of candidates) {
    const m = matchLlmToken(c);
    if (m) return { isRunningLlm: true, name: m };
  }

  // 5. Unknown / non-LLM
  return { isRunningLlm: false, name: "" };
}

function normalizeStatusValue(raw) {
  if (raw == null) return "";
  if (typeof raw === "object") {
    return typeof raw.state === "string" ? raw.state.trim().toLowerCase() : "";
  }
  return String(raw).trim().toLowerCase();
}

/**
 * Extract structured agent work state (`working`, `done`, `blocked`, `error`, `idle`, `unknown`)
 * without inferring status from CLI brand or producing `[object Object]`.
 */
export function extractAgentWorkState({ hcTerm = null, agent = null, term = null, getInfo = null, isRunningLlm = true } = {}) {
  if (!isRunningLlm) return "";
  if (getInfo?.reported === false || hcTerm?.reported === false) {
    return "unknown";
  }
  const candidates = [
    getInfo?.status,
    agent?.status,
    hcTerm?.status,
    term?.status,
  ];
  for (const cand of candidates) {
    const state = normalizeStatusValue(cand);
    if (state) return state;
  }
  return "unknown";
}

export function extractStatusMessage({ hcTerm = null, agent = null, term = null, getInfo = null } = {}) {
  const candidates = [
    getInfo?.status?.msg,
    typeof hcTerm?.status === "object" ? hcTerm.status?.msg : null,
    agent?.msg,
    typeof term?.status === "object" ? term.status?.msg : null,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return "";
}

/**
 * Compute turn duration and process runtime timestamps separately, and detect
 * terminal identity changes (e.g. recycled terminal address with a new `created_ms`).
 */
export function computeSessionTimestamp({ changedEntry = null, hcTerm = null, getInfo = null, term = null } = {}) {
  const createdMs = term?.created_ms ?? hcTerm?.created_ms ?? getInfo?.created_ms ?? 0;
  const statusMs = hcTerm?.status_ms ?? getInfo?.status_ms ?? 0;
  const identityChanged = Boolean(
    changedEntry?.createdMs && createdMs && changedEntry.createdMs !== createdMs,
  );
  const validChangedAt = !identityChanged && changedEntry?.at ? changedEntry.at : 0;
  const turnSinceMs = validChangedAt || statusMs || 0;
  const runtimeSinceMs = createdMs || 0;
  return {
    turnSinceMs,
    runtimeSinceMs,
    createdMs,
    identityChanged,
  };
}

// ---------------------------------------------------------------------------
// Auto-Approval Helpers
// ---------------------------------------------------------------------------

const YES_NO_PROMPT_RE = /(?:\[(?:y\/n|Y\/n|y\/N)\]|\((?:y\/n|Y\/n|y\/N|yes\/no)\))\s*:?\s*$/i;
const TUI_CURSOR_LINE_RE = /^\s*[❯›>]\s*(?:\d+[.)]\s+)?\S/;
const TUI_NUMBERED_LINE_RE = /^\s*\d+[.)]\s+\S/;
const SENSITIVE_PROMPT_RE =
  /(?:\[sudo\]\s*password\b|\b(?:password|passphrase)\s*(?:for\b[^:\n]*)?:\s*$|\benter\s+(?:your\s+)?(?:password|passphrase|pin|otp|2fa|mfa|verification\s+code|api[\s_-]?key|secret(?:\s+key)?|(?:access[\s_-]?|auth[\s_-]?|secret\s+)?token)\b|\b(?:api[\s_-]?key|secret(?:\s+key)?|(?:access[\s_-]?|auth[\s_-]?|secret\s+)?token)\s*:\s*$)/i;

export function approvalKeysForTerminal({ statusMsg = "", screenText = "" } = {}) {
  const statusStr = String(statusMsg ?? "").trim();
  const lines = String(screenText ?? "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(-20);

  const bottomText = lines.slice(-5).join("\n");
  if (
    SENSITIVE_PROMPT_RE.test(statusStr) ||
    lines.slice(-5).some((l) => SENSITIVE_PROMPT_RE.test(l.trim())) ||
    SENSITIVE_PROMPT_RE.test(bottomText)
  ) {
    return null;
  }

  const lastLine = lines[lines.length - 1] ?? "";
  if (YES_NO_PROMPT_RE.test(lastLine) || YES_NO_PROMPT_RE.test(statusStr)) {
    return ["y", "enter"];
  }

  const hasCursorOption = lines.some((l) => TUI_CURSOR_LINE_RE.test(l));
  const numberedCount = lines.filter((l) => TUI_NUMBERED_LINE_RE.test(l)).length;
  const hasTuiMenu = hasCursorOption || numberedCount >= 2;
  if (!hasTuiMenu) {
    const tail = lines.slice(-3).join(" ").trim();
    if (YES_NO_PROMPT_RE.test(tail)) {
      return ["y", "enter"];
    }
  }
  return ["enter"];
}

export function shouldAutoApproveTerminal({
  now,
  lastAttempt,
  statusMs = null,
  msg = "",
  cooldownMs = 4000,
}) {
  if (!lastAttempt) return true;
  const elapsed = now - lastAttempt.at;
  if (elapsed < 500) return false;
  if ((statusMs && lastAttempt.statusMs !== statusMs) || (msg && lastAttempt.msg !== msg)) {
    return true;
  }
  return elapsed >= cooldownMs;
}

export function isTerminalBlocked({ hcTerm = null, agent = null, term = null, pane = null, getInfo = null } = {}) {
  if ((hcTerm?.state && hcTerm.state !== "live") || (term?.state && term.state !== "live")) {
    return false;
  }
  const status = normalizeStatusValue(
    getInfo?.status ?? agent?.status ?? hcTerm?.status ?? term?.status,
  );
  if (status !== "blocked") return false;

  const fgName = getInfo?.foreground?.name ?? "";
  if (fgName && isShellProgram(fgName)) {
    const detected = detectLlmFromTerminalInfo({
      hcAgent: hcTerm?.agent ?? "",
      agent,
      term,
      pane,
      getInfo,
    });
    if (!detected.isRunningLlm) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Summary Schema, History Identity & Prompt Builder
// ---------------------------------------------------------------------------

function hashString32(input) {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function stableHistoryId(it) {
  if (it && typeof it === "object" && typeof it.id === "string" && it.id.trim()) {
    return it.id.trim();
  }
  const key = [
    String(it?.task ?? it?.title ?? ""),
    String(it?.agent ?? it?.owner ?? ""),
    String(it?.tokens ?? ""),
    String(it?.repo ?? "").trim(),
    String(it?.branch ?? "").trim(),
    String(it?.status ?? ""),
    String(it?.updated_at ?? ""),
  ].join("\u0001");
  return `h_${hashString32(key)}`;
}

export function normHistoryItem(it, source = null, sourceIndex = -1, machine = null, path = "") {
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
    id: stableHistoryId(it),
    task: String(task),
    agent: String(agent),
    tokens,
    status,
    updated_at,
    repo,
    branch,
    _source: source,
    _index: sourceIndex,
    _machine: machine,
    _path: path,
  };
}

export function dedupeHistoryItems(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const id = it.id || stableHistoryId(it);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(it);
  }
  return out;
}

export function sameHistoryEntry(raw, target) {
  const norm = normHistoryItem(raw);
  if (!norm || !target) return false;
  if (target.id && norm.id === target.id) return true;
  return (
    norm.task === target.task &&
    norm.agent === target.agent &&
    norm.updated_at === target.updated_at &&
    String(norm.tokens) === String(target.tokens)
  );
}

export function removeHistoryFromArray(list, item) {
  if (!Array.isArray(list) || !item) return false;
  if (item.id) {
    const idIdx = list.findIndex((raw) => {
      const norm = normHistoryItem(raw);
      return norm && norm.id === item.id;
    });
    if (idIdx >= 0) {
      list.splice(idIdx, 1);
      return true;
    }
  }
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

export function parseChiefSummaryContent({
  jsonText = null,
  jsonPath = "",
  mdText = null,
  mdPath = "",
  historyText = null,
  historyPath = "",
  machine = null,
  source = "local",
} = {}) {
  let extraHistory = [];
  if (historyText && String(historyText).trim()) {
    try {
      const data = JSON.parse(String(historyText).replace(/^\uFEFF/, ""));
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.history)
          ? data.history
          : Array.isArray(data?.items)
            ? data.items
            : [];
      extraHistory = list
        .map((it, idx) => normHistoryItem(it, "history", idx, machine, historyPath))
        .filter(Boolean);
    } catch {
      extraHistory = [];
    }
  }

  if (jsonText && String(jsonText).trim()) {
    try {
      const data = JSON.parse(String(jsonText).replace(/^\uFEFF/, ""));
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        return {
          schema_version: SUMMARY_SCHEMA_VERSION,
          kind: "error",
          path: jsonPath,
          source: { machine, path: jsonPath, kind: source },
          error: "Invalid summary JSON: expected a JSON object",
          history: dedupeHistoryItems(extraHistory),
        };
      }
      const inlineHistory = Array.isArray(data.history)
        ? data.history.map((it, idx) => normHistoryItem(it, "summary", idx, machine, jsonPath)).filter(Boolean)
        : [];
      return {
        schema_version: Number.isInteger(data.schema_version) ? data.schema_version : SUMMARY_SCHEMA_VERSION,
        kind: "json",
        path: jsonPath,
        source: { machine, path: jsonPath, kind: source },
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
        history: dedupeHistoryItems([...inlineHistory, ...extraHistory]),
      };
    } catch (err) {
      return {
        schema_version: SUMMARY_SCHEMA_VERSION,
        kind: "error",
        path: jsonPath,
        source: { machine, path: jsonPath, kind: source },
        error: `Invalid summary JSON: ${err?.message ?? "parse error"}`,
        history: dedupeHistoryItems(extraHistory),
      };
    }
  }

  if (mdText && String(mdText).trim()) {
    return {
      schema_version: SUMMARY_SCHEMA_VERSION,
      kind: "text",
      path: mdPath,
      source: { machine, path: mdPath, kind: source },
      text: String(mdText).trim(),
      history: extraHistory,
    };
  }

  if (extraHistory.length > 0) {
    return {
      schema_version: SUMMARY_SCHEMA_VERSION,
      kind: "json",
      path: historyPath,
      source: { machine, path: historyPath, kind: source },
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

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolve the latest tracked item for a terminal address from `chiefSummary.items`.
 * Uses token boundary matching so e.g. `t1` never matches `t12` or `host/t1`.
 */
export function resolveChiefTrackedItem({ addr, chiefSummary = null } = {}) {
  const target = String(addr ?? "").trim();
  const items = Array.isArray(chiefSummary?.items) ? chiefSummary.items : [];
  if (!target || items.length === 0) return null;

  const boundaryRe = new RegExp(`(?:^|[\\s,(])${escapeRegExp(target)}(?:$|[\\s,):])`);
  let matched = null;
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const owner = String(it.owner ?? "").trim();
    if (!owner) continue;
    if (owner === target || boundaryRe.test(owner)) {
      const status = String(it.status ?? "").trim().toLowerCase();
      if (status) {
        matched = {
          task: String(it.task ?? ""),
          owner,
          status,
          note: String(it.note ?? ""),
        };
      }
    }
  }
  return matched;
}

/**
 * Compute per-machine status counts (`working`, `blocked`, `done`, `idle`, `error`, `unknown`)
 * and distinct active-agent vs live-terminal counts without double-counting.
 */
export function computeMachineAgentCounts({
  mAgents = [],
  mTerms = [],
  hcTermsByAddr = null,
  hcDetailsByAddr = null,
  paneByTerminal = null,
  chiefSummary = null,
} = {}) {
  const counts = { working: 0, blocked: 0, done: 0, idle: 0, error: 0, unknown: 0 };
  const countedAddrs = new Set();

  for (const a of mAgents) {
    const st = normalizeStatusValue(a?.status) || "unknown";
    if (counts[st] != null) counts[st]++;
    else counts.unknown++;
    if (a?.address) countedAddrs.add(a.address);
  }

  for (const tm of mTerms) {
    if (!tm?.address || countedAddrs.has(tm.address)) continue;
    const hcTerm = hcTermsByAddr?.get(tm.address) ?? null;
    const getInfo = hcDetailsByAddr?.get(tm.address) ?? null;
    const detected = detectLlmFromTerminalInfo({
      hcAgent: hcTerm?.agent ?? tm.program?.key ?? tm.program?.name ?? "",
      agent: null,
      term: tm,
      pane: paneByTerminal?.get(tm.address) ?? null,
      getInfo,
    });
    if (!detected.isRunningLlm) continue;

    let workState = extractAgentWorkState({
      hcTerm,
      agent: null,
      term: tm,
      getInfo,
      isRunningLlm: true,
    });
    if (workState === "unknown") {
      const tracked = resolveChiefTrackedItem({ addr: tm.address, chiefSummary });
      if (tracked?.status) workState = tracked.status;
    }
    if (counts[workState] != null) counts[workState]++;
    else counts.unknown++;
    countedAddrs.add(tm.address);
  }

  return {
    counts,
    activeAgents: countedAddrs.size,
    terminals: mTerms.length,
  };
}

export function buildChiefPrompt({ chiefAddr, chiefOs, panels, summaryPath = "" }) {
  const isWin = chiefOs === "windows";
  const resolvedSummaryPath =
    String(summaryPath ?? "").trim() ||
    (isWin ? "%USERPROFILE%\\.config\\herdr-app\\chief-summary.json" : "~/.config/herdr-app/chief-summary.json");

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
    `   - 비표준(OSC 7501 미지원) CLI(예: cline, aider)는 hc wait / hc send --wait 가 프로세스 종료까지 블로킹되므로 사용하지 말고, 작업 지시 시 반드시 "완료 또는 막힘 시 hc send ${chiefAddr} \\"...\\" 로 보고하라"는 역방향 콜백을 포함하라.`,
    "   - 콜백이 오지 않거나 응답이 멈춘 경우 hc read --lines 50 <target> 으로 화면을 직접 확인하라.",
    "   - 긴 보고서나 표는 TUI 뷰포트에서 잘리지 않도록 임시 파일에 저장하게 하고, hc send 로는 임시 파일 경로만 전달받아 읽어라.",
    multilineGuide,
    "",
    `4. Chief Summary 갱신 규칙 (${resolvedSummaryPath}):`,
    "   - 작업 상태 변경 또는 단계 완료 시마다 chief-summary.json을 갱신하라.",
    `   - 비표준 CLI(Cline 등)에 hc send로 프롬프트를 요청하고 응답을 기다릴 때는 chief-summary.json의 items[]에 해당 터미널 ID를 owner, status: "working"으로 즉시 기록하고, 응답을 받으면 done(또는 blocked/error)으로 갱신하라.`,
    `   - chief-summary.json을 갱신할 때는 반드시 현재 디스크의 파일(${resolvedSummaryPath})을 먼저 읽어서 최신 history[]를 기준으로 유지·누적하고, 이전 대화 컨텍스트에 남아 있던 history[]로 덮어쓰지 말라(UI에서 삭제된 항목이 복원되지 않도록 주의).`,
    "   - Latest 탭: schema_version(1), updated_at, chief, headline, summary, items[{task, owner, status, note}] 를 최신 상태로 유지한다.",
    "   - History 탭: 완료된 주요 작업은 기존 history[] 를 보존하면서 {id, task, agent, tokens, repo, branch, status, updated_at} 항목을 누적 기록한다.",
  ].join("\n");
}


/**
 * Shared terminal/agent view-model used by both Init and Cross-Machine Monitor
 * so state, CLI identity, session timestamps, and tokens are interpreted identically.
 */
export function resolveTerminalViewModel({
  addr = "",
  agent = null,
  terminal = null,
  hcTerminal = null,
  getInfo = null,
  pane = null,
  changedEntry = null,
  chiefSummary = null,
  now = Date.now(),
} = {}) {
  const rawState = hcTerminal?.state ?? terminal?.state ?? getInfo?.state ?? "";
  const terminalState =
    rawState === "live"
      ? "running"
      : rawState === "finished" || rawState === "exited"
        ? "exited"
        : "unknown";

  const rawProg = agent?.program ?? terminal?.program ?? null;
  const hcAgent = hcTerminal?.agent ?? rawProg?.key ?? rawProg?.name ?? "";
  const detected = detectLlmFromTerminalInfo({
    hcAgent,
    agent,
    term: terminal,
    pane,
    getInfo,
  });

  const fgName = getInfo?.foreground?.name ?? "";
  const staleAgentOverlay = Boolean(!detected.isRunningLlm && fgName && isShellProgram(fgName));
  const rawAgentStatus = staleAgentOverlay
    ? ""
    : extractAgentWorkState({
        hcTerm: hcTerminal,
        agent,
        term: terminal,
        getInfo,
        isRunningLlm: detected.isRunningLlm,
      });

  let agentStatus = rawAgentStatus || (detected.isRunningLlm ? "unknown" : "");
  let isChiefTracked = false;
  let chiefTrackedItem = null;
  if (agentStatus === "unknown" && addr) {
    const tracked = resolveChiefTrackedItem({ addr, chiefSummary });
    if (tracked?.status) {
      agentStatus = tracked.status;
      isChiefTracked = true;
      chiefTrackedItem = tracked;
    }
  }

  const cliProfile = detected.isRunningLlm ? getCliProfile(detected.name) : null;
  const cliId = cliProfile ? cliProfile.key : detected.isRunningLlm ? "unknown" : "";
  const cliName = detected.isRunningLlm ? detected.name : "";

  const { turnSinceMs, runtimeSinceMs, identityChanged } = computeSessionTimestamp({
    changedEntry,
    hcTerm: hcTerminal,
    getInfo,
    term: terminal,
  });
  const sinceAt = turnSinceMs || runtimeSinceMs;
  const elapsed = sinceAt > 0 && sinceAt <= now ? formatDuration(now - sinceAt) : "";
  const runtimeElapsed =
    runtimeSinceMs > 0 && runtimeSinceMs <= now ? formatDuration(now - runtimeSinceMs) : "";

  const turnRaw = hcTerminal?.turn ?? getInfo?.turn ?? null;
  const turn = turnRaw != null && Number(turnRaw) > 0 ? Number(turnRaw) : null;
  const tokens = extractStructuredTokens({
    getInfo,
    term: terminal,
    hcTerm: hcTerminal,
    agent,
  });

  const sessionId =
    getInfo?.session_id ??
    hcTerminal?.session_id ??
    terminal?.session_id ??
    (runtimeSinceMs ? `${addr}@${runtimeSinceMs}` : addr);

  return {
    terminalState,
    isRunningLlm: detected.isRunningLlm,
    staleAgentOverlay,
    cliId,
    cliName,
    cliProfile,
    agentStatus,
    isChiefTracked,
    chiefTrackedItem,
    sessionId,
    turn,
    turnSinceMs,
    runtimeSinceMs,
    identityChanged,
    elapsed,
    runtimeElapsed,
    tokens,
    fgName,
    rawProg,
  };
}
