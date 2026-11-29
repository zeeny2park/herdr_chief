// Herdr runtime IO wrappers for Cross-Machine monitor.
// Pure helpers live in `./lib.js` so they can be tested directly under `node --test`.

import { appHome, hc, readTextFile, writeTextFile } from "herdr";
import {
  joinAppPath,
  parseChiefSummaryContent,
  removeHistoryFromArray,
  buildChiefPrompt as buildChiefPromptPure,
} from "./lib.js";

export * from "./lib.js";

async function readRemoteTextFile(machine, path) {
  const res = await hc(["file", "read", "--on", machine, path]).catch((err) => ({
    code: 1,
    stderr: String(err?.message ?? err ?? "remote read failed"),
  }));
  if (res?.code === 0) return { ok: true, text: res.stdout ?? "", notFound: false };
  const errStr = String(res?.stderr ?? res?.stdout ?? "").trim();
  const notFound = /not found|no such file|enoent|cannot find/i.test(errStr);
  return { ok: false, text: null, notFound, error: errStr || `Failed to read ${path} on ${machine}` };
}

export async function readChiefSummary(machine = null) {
  if (machine) {
    const remoteJsonPath = "~/.config/herdr-app/chief-summary.json";
    const remoteMdPath = "~/.config/herdr-app/chief-summary.md";
    const remoteHistPath = "~/.config/herdr-app/chief-history.json";
    const [jsonRes, mdRes, histRes] = await Promise.all([
      readRemoteTextFile(machine, remoteJsonPath),
      readRemoteTextFile(machine, remoteMdPath),
      readRemoteTextFile(machine, remoteHistPath),
    ]);
    if (!jsonRes.ok && !jsonRes.notFound) {
      return {
        schema_version: 1,
        kind: "error",
        path: remoteJsonPath,
        source: { machine, path: remoteJsonPath, kind: "remote" },
        error: jsonRes.error,
        history: [],
      };
    }
    return parseChiefSummaryContent({
      jsonText: jsonRes.ok ? jsonRes.text : null,
      jsonPath: remoteJsonPath,
      mdText: mdRes.ok ? mdRes.text : null,
      mdPath: remoteMdPath,
      historyText: histRes.ok ? histRes.text : null,
      historyPath: remoteHistPath,
      machine,
      source: "remote",
    });
  }

  const base = appHome();
  const jsonPath = joinAppPath(base, "chief-summary.json");
  const mdPath = joinAppPath(base, "chief-summary.md");
  const histPath = joinAppPath(base, "chief-history.json");

  const [jsonText, historyText] = await Promise.all([
    readTextFile(jsonPath).catch(() => null),
    readTextFile(histPath).catch(() => null),
  ]);

  const parsed = parseChiefSummaryContent({
    jsonText,
    jsonPath,
    mdText: null,
    mdPath,
    historyText,
    historyPath: histPath,
    machine: null,
    source: "local",
  });
  if (parsed) return parsed;

  const mdText = await readTextFile(mdPath).catch(() => null);
  if (mdText && mdText.trim()) {
    return parseChiefSummaryContent({
      jsonText: null,
      jsonPath,
      mdText,
      mdPath,
      historyText,
      historyPath: histPath,
      machine: null,
      source: "local",
    });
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

export async function deleteHistoryItem(item) {
  if (!item || !item._source) return false;

  const isRemote = Boolean(item._machine);
  const readTarget = async (path) => {
    if (!isRemote) return readTextFile(path).catch(() => null);
    const res = await readRemoteTextFile(item._machine, path);
    return res.ok ? res.text : null;
  };
  const writeTarget = async (path, nextText, prevText) => {
    if (!isRemote) {
      await writeTextFile(path, nextText, prevText);
      return true;
    }
    const res = await hc([
      "file",
      "edit",
      "--on",
      item._machine,
      "--old",
      prevText,
      "--new",
      nextText,
      path,
    ]).catch(() => null);
    return res?.code === 0;
  };

  const base = isRemote ? "~/.config/herdr-app" : appHome();

  if (item._source === "summary") {
    const jsonPath = item._path || joinAppPath(base, "chief-summary.json");
    const jsonText = await readTarget(jsonPath);
    if (!jsonText || !jsonText.trim()) return false;
    const data = JSON.parse(jsonText.replace(/^\uFEFF/, ""));
    if (!data || typeof data !== "object" || !Array.isArray(data.history)) return false;
    if (!removeHistoryFromArray(data.history, item)) return false;
    return writeTarget(jsonPath, JSON.stringify(data, null, 2), jsonText);
  }

  if (item._source === "history") {
    const histPath = item._path || joinAppPath(base, "chief-history.json");
    const histText = await readTarget(histPath);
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
    return writeTarget(histPath, JSON.stringify(data, null, 2), histText);
  }

  return false;
}

export function buildChiefPrompt({ chiefAddr, chiefOs, panels, summaryPath }) {
  const resolved = summaryPath || joinAppPath(appHome(), "chief-summary.json");
  return buildChiefPromptPure({ chiefAddr, chiefOs, panels, summaryPath: resolved });
}
