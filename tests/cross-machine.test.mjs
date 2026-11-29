import test from "node:test";
import assert from "node:assert/strict";

import {
  SUMMARY_SCHEMA_VERSION,
  DEFAULT_CLEAR_CHIEF_CONTEXT,
  extractAgentWorkState,
  extractStatusMessage,
  detectLlmFromTerminalInfo,
  getCliProfile,
  buildCliChoices,
  clearCommandForCli,
  shouldWaitForCliTurn,
  chiefLaunchArgvForCli,
  selectDefaultChiefAddr,
  validateChiefApply,
  resolveShellKind,
  formatLaunchCommand,
  parseChiefSummaryContent,
  stableHistoryId,
  normHistoryItem,
  removeHistoryFromArray,
  buildChiefPrompt,
  computeSessionTimestamp,
  extractStructuredTokens,
  approvalKeysForTerminal,
  shouldAutoApproveTerminal,
  isTerminalBlocked,
  resolveChiefTrackedItem,
  inferOsFromCwd,
  dedupeHistoryItems,
  computeMachineAgentCounts,
  CLI_PROFILES,
  resolveTerminalViewModel,
} from "../mods/cross-machine/lib.js";

test("1. Agent status mapping: structured objects, unreported, and non-LLM", () => {
  assert.equal(
    extractAgentWorkState({
      isRunningLlm: true,
      getInfo: { status: { state: "working", msg: "Running tests", app: "claude" } },
    }),
    "working",
  );
  assert.equal(
    extractAgentWorkState({
      isRunningLlm: true,
      getInfo: { status: { state: "blocked", msg: "Approve?" } },
    }),
    "blocked",
  );
  assert.equal(
    extractAgentWorkState({
      isRunningLlm: true,
      getInfo: { reported: false, status: { state: "idle" } },
    }),
    "unknown",
  );
  assert.equal(
    extractAgentWorkState({
      isRunningLlm: true,
      hcTerm: { reported: false },
      agent: { status: "working" },
    }),
    "unknown",
  );
  assert.equal(
    extractAgentWorkState({
      isRunningLlm: true,
      getInfo: {},
    }),
    "unknown",
  );
  assert.equal(
    extractAgentWorkState({
      isRunningLlm: false,
      agent: { status: "idle" },
    }),
    "",
  );
  assert.equal(
    extractStatusMessage({ getInfo: { status: { state: "blocked", msg: "Allow edit?" } } }),
    "Allow edit?",
  );
});

test("2. CLI detection false positives: stale OSC 7501 and unknown CLIs", () => {
  assert.deepEqual(
    detectLlmFromTerminalInfo({
      hcAgent: "antigravity",
      agent: { app: "antigravity", program: { name: "Antigravity" } },
      getInfo: {
        foreground: {
          name: "powershell.exe",
          argv: ["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "-NoExit"],
        },
      },
    }),
    { isRunningLlm: false, name: "" },
  );

  assert.deepEqual(
    detectLlmFromTerminalInfo({
      hcAgent: "bash",
      getInfo: {
        foreground: { name: "my-custom-tool", argv: ["my-custom-tool", "--serve"] },
        title: "custom tool",
      },
    }),
    { isRunningLlm: false, name: "" },
  );

  assert.deepEqual(
    detectLlmFromTerminalInfo({
      hcAgent: "antigravity",
      agent: { app: "antigravity", program: { name: "Antigravity" } },
      getInfo: {
        foreground: { name: "agy.exe", argv: ["C:\\Users\\x\\agy.exe"] },
      },
    }),
    { isRunningLlm: true, name: "Antigravity" },
  );

  assert.deepEqual(
    detectLlmFromTerminalInfo({
      hcAgent: "powershell.exe",
      getInfo: {
        foreground: { name: "node.exe", argv: ["node.exe", "C:\\npm\\cline"] },
      },
    }),
    { isRunningLlm: true, name: "cline" },
  );
});

test("3. CLI capability profiles and buildCliChoices availability", () => {
  const claude = getCliProfile("claude");
  assert.equal(claude.statusReporting, "osc7501");
  assert.equal(claude.contextReset, "/clear");
  assert.equal(claude.turnCompletion, "wait");
  assert.equal(claude.launch.autoApproveFlag, "--dangerously-skip-permissions");

  const cline = getCliProfile("cline");
  assert.equal(cline.statusReporting, "none");
  assert.equal(cline.turnCompletion, "callback");
  assert.equal(shouldWaitForCliTurn("cline"), false);
  assert.equal(shouldWaitForCliTurn("claude"), true);

  const unknown = getCliProfile("custom-agent");
  assert.equal(unknown.detectable, false);
  assert.equal(unknown.launch.autoApproveFlag, null);
  assert.equal(unknown.contextReset, null);
  assert.equal(unknown.turnCompletion, "callback");

  const choices = buildCliChoices([
    { key: "claude", installed: true, run: ["claude"] },
    { key: "codex", installed: false, run: ["codex"] },
    { key: "gemini", run: ["gemini"] },
  ]);
  assert.deepEqual(
    choices.map((c) => ({ label: c.label, availability: c.availability, disabled: c.disabled })),
    [
      { label: "None", availability: "installed", disabled: false },
      { label: "claude", availability: "installed", disabled: false },
      { label: "codex (not installed)", availability: "not_installed", disabled: true },
      { label: "gemini (?)", availability: "unknown", disabled: false },
    ],
  );

  assert.deepEqual(chiefLaunchArgvForCli(["codex", "--no-daemon"]), [
    "codex",
    "--no-daemon",
    "--dangerously-bypass-approvals-and-sandbox",
  ]);
  assert.deepEqual(chiefLaunchArgvForCli(["npx", "claude"]), ["npx", "claude"]);
});

test("4. Chief selection validation: no silent fallback to rows[0]", () => {
  const rowsWithoutChief = [
    { address: "t1", where: "worker / 1", initialName: "worker1", isRunningLlm: false, selectedCli: "" },
    { address: "t2", where: "worker / 2", initialName: "worker2", isRunningLlm: true, selectedCli: "" },
  ];
  assert.equal(selectDefaultChiefAddr({ prevChiefAddr: null, rows: rowsWithoutChief }), null);
  assert.equal(selectDefaultChiefAddr({ prevChiefAddr: "t2", rows: rowsWithoutChief }), "t2");

  const rowsWithChief = [
    { address: "t1", where: "worker / 1", initialName: "worker1", isRunningLlm: false, selectedCli: "" },
    { address: "t3", where: "chief / 1", initialName: "Chief", isRunningLlm: false, selectedCli: "" },
  ];
  assert.equal(selectDefaultChiefAddr({ prevChiefAddr: null, rows: rowsWithChief }), "t3");

  assert.equal(validateChiefApply({ initChiefAddr: "t3", rows: rowsWithChief }).ok, false);
  assert.equal(
    validateChiefApply({
      initChiefAddr: "t3",
      rows: [{ address: "t3", isRunningLlm: false, selectedCli: "claude" }],
    }).ok,
    true,
  );
  assert.equal(validateChiefApply({ initChiefAddr: null, rows: rowsWithoutChief }).ok, false);
});

test("5. Context reset defaults", () => {
  assert.equal(DEFAULT_CLEAR_CHIEF_CONTEXT, false);
  assert.equal(clearCommandForCli("claude"), "/clear");
  assert.equal(clearCommandForCli("pi"), "/new");
  assert.equal(clearCommandForCli("unknown-cli"), null);
});

test("6. Windows and POSIX shell quoting (PowerShell, CMD, Bash, Zsh, Nushell)", () => {
  assert.equal(
    resolveShellKind({
      os: "windows",
      shellAgent: "powershell.exe",
      getInfo: { argv: ["C:\\Windows\\System32\\cmd.exe", "/k"] },
    }),
    "cmd",
  );
  assert.equal(
    resolveShellKind({ os: "windows", shellAgent: "nu.exe" }),
    "nu",
  );
  assert.equal(
    resolveShellKind({ os: "windows", shellAgent: "bash.exe" }),
    "posix",
  );

  // PowerShell preserves spaces and quotes
  assert.equal(
    formatLaunchCommand(["C:\\Program Files\\claude.exe", "--msg", "a  b 'c'"], "windows", "pwsh.exe"),
    "& 'C:\\Program Files\\claude.exe' --msg 'a  b ''c'''",
  );
  // CMD quoting
  assert.equal(
    formatLaunchCommand(["C:\\Program Files\\claude.exe", "--msg", "hello & world"], "windows", "cmd.exe"),
    '"C:\\Program Files\\claude.exe" --msg "hello & world"',
  );
  // Bash / Zsh quoting
  assert.equal(
    formatLaunchCommand(["/usr/local/bin/claude", "--msg", "it's  ok"], "linux", "zsh"),
    "/usr/local/bin/claude --msg 'it'\\''s  ok'",
  );
  // Nushell quoting
  assert.equal(
    formatLaunchCommand(["C:\\Program Files\\claude.exe", "--msg", "a b"], "windows", "nu.exe"),
    "^'C:\\Program Files\\claude.exe' --msg 'a b'",
  );
});

test("7. Summary schema compatibility and dynamic prompt path", () => {
  const legacy = parseChiefSummaryContent({
    jsonText: JSON.stringify({
      chief: "t1",
      headline: "Legacy summary",
      items: [{ task: "Build", owner: "t2", status: "working" }],
      history: [{ task: "Old", agent: "claude", tokens: "12k", updated_at: "2026-11-29" }],
    }),
    jsonPath: "/home/user/.config/herdr-app/chief-summary.json",
    machine: "vps-1",
    source: "remote",
  });
  assert.equal(legacy.schema_version, SUMMARY_SCHEMA_VERSION);
  assert.deepEqual(legacy.source, {
    machine: "vps-1",
    path: "/home/user/.config/herdr-app/chief-summary.json",
    kind: "remote",
  });
  assert.ok(legacy.history[0].id.startsWith("h_"));

  const prompt = buildChiefPrompt({
    chiefAddr: "t1",
    chiefOs: "windows",
    panels: [],
    summaryPath: "D:\\custom-herdr\\chief-summary.json",
  });
  assert.ok(prompt.includes("D:\\custom-herdr\\chief-summary.json"));
  assert.ok(!prompt.includes("%USERPROFILE%"));
});

test("8. History identity and deletion", () => {
  const itemA = normHistoryItem({ task: "Task A", agent: "claude", tokens: 100, updated_at: "t1" }, "summary", 0);
  const itemB = normHistoryItem({ id: "custom-id-2", task: "Task B", agent: "codex", tokens: 200 }, "summary", 1);
  assert.equal(itemA.id, stableHistoryId({ task: "Task A", agent: "claude", tokens: 100, updated_at: "t1" }));
  assert.equal(itemB.id, "custom-id-2");

  const list = [
    { task: "Task A", agent: "claude", tokens: 100, updated_at: "t1" },
    { id: "custom-id-2", task: "Task B", agent: "codex", tokens: 200 },
  ];
  assert.equal(removeHistoryFromArray(list, itemB), true);
  assert.equal(list.length, 1);
  assert.equal(removeHistoryFromArray(list, itemA), true);
  assert.equal(list.length, 0);
});

test("9. Session timestamp correctness, structured tokens, and auto-approval", () => {
  const recycled = computeSessionTimestamp({
    changedEntry: { at: 1000, createdMs: 500 },
    hcTerm: { created_ms: 9000, status_ms: 9500 },
  });
  assert.equal(recycled.identityChanged, true);
  assert.equal(recycled.turnSinceMs, 9500);
  assert.equal(recycled.runtimeSinceMs, 9000);

  assert.equal(
    extractStructuredTokens({
      getInfo: { report: { tokens: 4200 } },
      term: { tokens: 100 },
    }),
    4200,
  );

  assert.equal(approvalKeysForTerminal({ screenText: "[sudo] password for user:" }), null);
  assert.deepEqual(
    approvalKeysForTerminal({ screenText: "1. Error\n2. Warn\nContinue? [y/N]" }),
    ["y", "enter"],
  );
  assert.equal(
    shouldAutoApproveTerminal({
      now: 2000,
      lastAttempt: { at: 1000, statusMs: 10, msg: "x" },
      statusMs: 10,
      msg: "x",
      cooldownMs: 4000,
    }),
    false,
  );
  assert.equal(
    isTerminalBlocked({
      hcTerm: { state: "live", status: "blocked", agent: "antigravity" },
      getInfo: { status: { state: "blocked" }, foreground: { name: "powershell.exe", argv: ["powershell.exe"] } },
    }),
    false,
  );
});

test("10. resolveChiefTrackedItem: boundary matching and latest item priority", () => {
  const chiefSummary = {
    items: [
      { task: "Old task", owner: "t12", status: "working" },
      { task: "Review task", owner: "t12 (reviewer)", status: "done" },
      { task: "Remote task", owner: "168.110.98.191/t1", status: "working" },
    ],
  };

  assert.deepEqual(resolveChiefTrackedItem({ addr: "t12", chiefSummary }), {
    task: "Review task",
    owner: "t12 (reviewer)",
    status: "done",
    note: "",
  });
  assert.deepEqual(resolveChiefTrackedItem({ addr: "168.110.98.191/t1", chiefSummary }), {
    task: "Remote task",
    owner: "168.110.98.191/t1",
    status: "working",
    note: "",
  });
  // t1 must NOT match t12 or 168.110.98.191/t1
  assert.equal(resolveChiefTrackedItem({ addr: "t1", chiefSummary }), null);
  assert.equal(resolveChiefTrackedItem({ addr: "t1", chiefSummary: null }), null);
});

test("11. Follow-up edge cases: statusMsg priority, timestamp, blocked, cooldown, formatLaunchCommand", () => {
  // extractStatusMessage priority: getInfo.status.msg > hcTerm.status.msg > agent.msg > term.status.msg
  assert.equal(
    extractStatusMessage({
      getInfo: { status: { msg: "from-getInfo" } },
      hcTerm: { status: { msg: "from-hcTerm" } },
      agent: { msg: "from-agent" },
      term: { status: { msg: "from-term" } },
    }),
    "from-getInfo",
  );
  assert.equal(
    extractStatusMessage({
      hcTerm: { status: { msg: "from-hcTerm" } },
      agent: { msg: "from-agent" },
      term: { status: { msg: "from-term" } },
    }),
    "from-hcTerm",
  );
  assert.equal(
    extractStatusMessage({
      agent: { msg: "from-agent" },
      term: { status: { msg: "from-term" } },
    }),
    "from-agent",
  );
  assert.equal(
    extractStatusMessage({
      term: { status: { msg: "from-term" } },
    }),
    "from-term",
  );

  // computeSessionTimestamp when only changedEntry.at is present
  const onlyChanged = computeSessionTimestamp({
    changedEntry: { at: 5555 },
    hcTerm: {},
    getInfo: null,
    term: null,
  });
  assert.equal(onlyChanged.identityChanged, false);
  assert.equal(onlyChanged.turnSinceMs, 5555);
  assert.equal(onlyChanged.runtimeSinceMs, 0);

  // isTerminalBlocked: term.state !== "live" and getInfo === null
  assert.equal(
    isTerminalBlocked({
      term: { state: "finished", status: "blocked" },
    }),
    false,
  );
  assert.equal(
    isTerminalBlocked({
      hcTerm: { state: "live", status: "blocked" },
      agent: { status: "blocked" },
      getInfo: null,
    }),
    true,
  );

  // shouldAutoApproveTerminal: statusMs only changed, msg only changed
  assert.equal(
    shouldAutoApproveTerminal({
      now: 1600,
      lastAttempt: { at: 1000, statusMs: 100, msg: "same" },
      statusMs: 200,
      msg: "same",
    }),
    true,
  );
  assert.equal(
    shouldAutoApproveTerminal({
      now: 1600,
      lastAttempt: { at: 1000, statusMs: 100, msg: "first" },
      statusMs: 100,
      msg: "second",
    }),
    true,
  );

  // formatLaunchCommand: empty argv, whitespace/empty arg preservation, multi-arg special chars
  assert.equal(formatLaunchCommand([], "windows", "pwsh.exe"), "");
  assert.equal(formatLaunchCommand(["   ", ""], "linux", "bash"), "");
  assert.equal(
    formatLaunchCommand(["claude", "  ", "--prompt", "a&b | c $HOME"], "linux", "bash"),
    "claude '  ' --prompt 'a&b | c $HOME'",
  );
  assert.equal(
    formatLaunchCommand(["claude", "", "--prompt", "a&b | c ^d"], "windows", "cmd.exe"),
    'claude "" --prompt "a&b | c ^d"',
  );
});

test("12. Phase 1-7: inferOsFromCwd, shell golden tests, dedupeHistoryItems, invalid JSON, counts", () => {
  // inferOsFromCwd must not guess linux for POSIX / paths
  assert.equal(inferOsFromCwd("/Users/alice/repo"), null);
  assert.equal(inferOsFromCwd("/home/ubuntu/repo"), null);
  assert.equal(inferOsFromCwd("C:\\task\\herdr-manager"), "windows");
  assert.equal(inferOsFromCwd("\\\\wsl$\\Ubuntu\\home"), "windows");

  // CLI_PROFILES metadata fields
  assert.equal(CLI_PROFILES.claude.displayName, "Claude Code");
  assert.equal(CLI_PROFILES.pi.newSession, "/new");
  assert.ok(Array.isArray(CLI_PROFILES.codex.supportedShells) && CLI_PROFILES.codex.supportedShells.includes("powershell"));

  // Golden tests: Git Bash, WSL, macOS Zsh, Linux Zsh, Unknown/Unsupported shell
  assert.equal(
    resolveShellKind({ os: "windows", shellAgent: "C:\\Program Files\\Git\\bin\\bash.exe" }),
    "posix",
  );
  assert.equal(
    formatLaunchCommand(["claude", "--msg", "hi 'there'"], "windows", "C:\\Program Files\\Git\\bin\\bash.exe"),
    "claude --msg 'hi '\\''there'\\'''",
  );
  assert.equal(resolveShellKind({ os: "windows", shellAgent: "wsl.exe" }), "posix");
  assert.equal(resolveShellKind({ os: "macos", shellAgent: "/bin/zsh" }), "posix");
  assert.equal(resolveShellKind({ os: "linux", shellAgent: "/usr/bin/zsh" }), "posix");
  assert.equal(resolveShellKind({ os: "linux", shellAgent: "unknown_shell" }), "unsupported");
  assert.equal(formatLaunchCommand(["claude"], "linux", "unknown_shell"), null);

  // dedupeHistoryItems
  const dup1 = { id: "h_1", task: "A" };
  const dup2 = { id: "h_1", task: "A duplicate" };
  const uniq = { id: "h_2", task: "B" };
  assert.deepEqual(dedupeHistoryItems([dup1, dup2, uniq]), [dup1, uniq]);

  // Missing summary vs invalid JSON
  assert.equal(parseChiefSummaryContent({}), null);
  const invalid = parseChiefSummaryContent({
    jsonText: "{ broken json",
    jsonPath: "/tmp/chief-summary.json",
    machine: "vps-1",
    source: "remote",
  });
  assert.equal(invalid.kind, "error");
  assert.ok(invalid.error.includes("Invalid summary JSON"));
  assert.equal(invalid.source.machine, "vps-1");

  // computeMachineAgentCounts: error, unknown, activeAgents vs terminals, no double-count
  const countsRes = computeMachineAgentCounts({
    mAgents: [
      { address: "t1", status: "working" },
      { address: "t2", status: "error" },
    ],
    mTerms: [
      { address: "t1", state: "live" }, // already in mAgents
      { address: "t2", state: "live" }, // already in mAgents
      { address: "t3", state: "live", program: { key: "cline" } }, // unreported non-standard CLI
      { address: "t4", state: "live", program: { key: "powershell.exe" } }, // plain shell
    ],
    hcTermsByAddr: new Map([
      ["t3", { address: "t3", agent: "cline", reported: false }],
      ["t4", { address: "t4", agent: "powershell.exe" }],
    ]),
    chiefSummary: { items: [{ owner: "t3", status: "blocked" }] },
  });
  assert.equal(countsRes.counts.working, 1);
  assert.equal(countsRes.counts.error, 1);
  assert.equal(countsRes.counts.blocked, 1);
  assert.equal(countsRes.activeAgents, 3);
  assert.equal(countsRes.terminals, 4);
});


test("13. P1-1/P1-2: runtime non-LLM false positive guard and shared resolveTerminalViewModel", () => {
  // python script with `--model claude-3` must NOT be detected as claude CLI
  assert.deepEqual(
    detectLlmFromTerminalInfo({
      hcAgent: "python.exe",
      getInfo: {
        foreground: {
          name: "python.exe",
          argv: ["python.exe", "train.py", "--model", "claude-3"],
        },
      },
    }),
    { isRunningLlm: false, name: "" },
  );

  // bare node.exe without LLM entrypoint must NOT be treated as LLM
  assert.deepEqual(
    detectLlmFromTerminalInfo({
      hcAgent: "node.exe",
      getInfo: {
        foreground: { name: "node.exe", argv: ["node.exe", "server.js"] },
      },
    }),
    { isRunningLlm: false, name: "" },
  );

  // Shared ViewModel used by both Init and Monitor
  const vm = resolveTerminalViewModel({
    addr: "t12",
    hcTerminal: { address: "t12", state: "live", agent: "powershell.exe", reported: false },
    getInfo: {
      state: "live",
      created_ms: 1000,
      reported: false,
      foreground: { name: "node.exe", argv: ["node.exe", "C:\\npm\\cline\\bin\\cline"] },
    },
    chiefSummary: { items: [{ owner: "t12 (reviewer)", status: "working" }] },
    now: 61000,
  });
  assert.equal(vm.terminalState, "running");
  assert.equal(vm.isRunningLlm, true);
  assert.equal(vm.cliId, "cline");
  assert.equal(vm.agentStatus, "working");
  assert.equal(vm.isChiefTracked, true);
  assert.equal(vm.runtimeElapsed, "1m");
});
