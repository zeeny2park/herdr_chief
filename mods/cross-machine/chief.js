// Helpers for Cross-Machine monitor: Chief Summary / History reader,
// token formatting, and duration formatting.

import { appHome, readTextFile } from "herdr";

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

function normHistoryItem(it) {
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
  };
}

async function readHistoryFile(path) {
  const text = await readTextFile(path).catch(() => null);
  if (!text || !text.trim()) return [];
  try {
    const data = JSON.parse(text.replace(/^\uFEFF/, ""));
    const list = Array.isArray(data) ? data : Array.isArray(data?.history) ? data.history : Array.isArray(data?.items) ? data.items : [];
    return list.map(normHistoryItem).filter(Boolean);
  } catch {
    return [];
  }
}

export async function readChiefSummary() {
  const base = appHome();
  const jsonPath = `${base}/chief-summary.json`;
  const mdPath = `${base}/chief-summary.md`;
  const histPath = `${base}/chief-history.json`;

  const [jsonText, extraHistory] = await Promise.all([
    readTextFile(jsonPath).catch(() => null),
    readHistoryFile(histPath),
  ]);

  if (jsonText && jsonText.trim()) {
    try {
      const data = JSON.parse(jsonText.replace(/^\uFEFF/, ""));
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const inlineHistory = Array.isArray(data.history) ? data.history.map(normHistoryItem).filter(Boolean) : [];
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

const SHELL_NAMES = new Set([
  "powershell.exe",
  "powershell",
  "pwsh.exe",
  "pwsh",
  "cmd.exe",
  "cmd",
  "bash",
  "bash.exe",
  "zsh",
  "sh",
  "fish",
  "nu",
  "nu.exe",
  "wsl.exe",
  "wsl",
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

export function buildCliChoices(knownList) {
  const choices = [{ label: "None", cmd: "" }];
  const seen = new Set();

  for (const item of knownList ?? []) {
    if (!item || item.shell) continue;
    if (item.installed === false) continue;
    const cmd = Array.isArray(item.run) && item.run.length > 0
      ? item.run.join(" ").trim()
      : String(item.key ?? "").trim();
    if (!cmd) continue;
    const norm = cmd.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    choices.push({ label: item.key || item.name || cmd, cmd });
  }

  if (!seen.has("cline")) {
    choices.push({ label: "cline", cmd: "cline" });
  }

  return choices;
}

export function buildChiefPrompt({ chiefAddr, panels, summaryPath }) {
  const panelLines = (panels ?? []).map((p) => {
    const roleTag = p.address === chiefAddr ? " [CHIEF]" : "";
    const nameStr = p.name || "(unnamed)";
    const cliStr = p.cli || "shell";
    const cwdStr = p.cwd || "-";
    return `- ${p.address}${roleTag} | name: ${nameStr} | cli: ${cliStr} | cwd: ${cwdStr}`;
  });

  return [
    `너는 cross-machine 작업을 조율하는 Chief(비서실장) 에이전트다. 너의 터미널 ID는 ${chiefAddr} 이다.`,
    "",
    "1. 시작 전 반드시 `hc --skill` 을 실행해 hc CLI 사용법과 규칙을 확인하라.",
    "",
    "2. 현재 구성된 패널 목록:",
    ...(panelLines.length ? panelLines : ["- (감지된 패널 없음)"]),
    "",
    "3. 다른 LLM CLI 워커와의 협업 규칙:",
    `   - 표준 OSC 7501 지원 에이전트(claude, codex, gemini, agy, antigravity 등)는 hc send <target> 및 hc wait <target> 로 턴 완료/상태를 추적할 수 있다.`,
    `   - Cline 등 비표준(OSC 7501 미지원) CLI는 hc wait / hc send --wait 가 프로세스 종료까지 블로킹되므로 사용하지 말고, 작업 지시 시 반드시 "완료 또는 막힘 시 hc send ${chiefAddr} \\"...\\" 로 보고하라"는 역방향 콜백을 포함하라.`,
    `   - 콜백이 오지 않거나 응답이 멈춘 경우 hc read --lines 50 <target> 으로 화면을 직접 확인하라.`,
    "   - 긴 보고서나 표는 TUI 뷰포트에서 잘리지 않도록 임시 파일에 저장하게 하고, hc send 로는 임시 파일 경로만 전달받아 읽어라.",
    "",
    `4. Chief Summary 갱신 규칙 (${summaryPath}):`,
    "   - 작업 상태 변경 또는 단계 완료 시마다 chief-summary.json을 갱신하라.",
    "   - Latest 탭: updated_at, chief, headline, summary, items[{task, owner, status, note}] 를 최신 상태로 유지한다.",
    "   - History 탭: 완료된 주요 작업은 기존 history[] 를 보존하면서 {task, agent, tokens, repo, branch, status, updated_at} 항목을 누적 기록한다.",
  ].join("\n");
}
