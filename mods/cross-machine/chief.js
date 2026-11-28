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
