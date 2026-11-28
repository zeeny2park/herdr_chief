// Cross-Machine Monitor: Chief Summary panel + live local/remote machine,
// agent status, elapsed time, and cwd. Click any agent row to focus its pane.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import {
  machines,
  spaces,
  agents,
  terminals,
  panes,
  theme,
  run,
  hc,
  appHome,
  checking,
  props,
  openOverlay,
  closeOverlay,
  knownAgents,
  window,
  nextCommand,
} from "herdr";
import {
  machineOfAddress,
  formatDuration,
  formatTokens,
  joinAppPath,
  readChiefSummary,
  readWindowHistoryHeight,
  deleteHistoryItem,
  isShellProgram,
  detectLlmFromTerminalInfo,
  inferOsFromCwd,
  parseUnameOs,
  formatLaunchCommand,
  parseTokensFromOutput,
  defaultCliProg,
  buildCliChoices,
  clearCommandForCli,
  buildChiefPrompt,
} from "./chief.js";

const I = (name) => `mods/workspace-chrome/${name}.svg`;
const STATUS_LABEL = {
  blocked: "Blocked",
  done: "Done",
  working: "Working",
  idle: "Idle",
  finished: "Finished",
  live: "Live",
};

function programIcon(prog, size, color) {
  if (!prog?.icon) return svg(I("terminal")).size(size).flex_none().text_color(color);
  return prog.tint
    ? svg(prog.icon).size(size).flex_none().text_color(color)
    : image(prog.icon).w(size).h(size).flex_none();
}

export default class CrossMachine extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.isInitMode = Boolean(_props?.mode === "init" || props()?.mode === "init");
    this.hcMachines = [];
    this.tempMachines = new Set();
    this.refreshing = false;

    this.chiefSummary = null;
    this.summaryTab = "latest"; // "latest" | "history"
    this.historyHeight = 200;
    this.filterMachine = "__all__";
    this.folded = new Set();
    this.hcDetailsByAddr = new Map();
    this.hcTermsByAddr = new Map();

    this.initLoading = false;
    this.initApplying = false;
    this.initError = null;
    this.initRows = [];
    this.initChiefAddr = null;
    this.initCliChoices = [];
    this.initInputs = new Map();
    this.initClearChiefContext = true;

    try {
      this.changed = JSON.parse(localStorage.getItem("cm_changed") ?? "{}");
    } catch {
      this.changed = {};
    }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) {
      this.changed = {};
    }

    if (checking()) return;

    if (this.isInitMode) {
      this.loadInitData(cx);
    } else {
      this.refreshAll(cx);

      // Gentle 12s polling only while the window is visible.
      cx.timer.every(12000, (cx) => {
        if (window()?.visible === false) return;
        this.refreshAll(cx);
      });
    }

    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "focus") {
          this.handle.focus();
          cx.notify();
        }
      }
    });
  }

  trackAgents(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) {
      if (!listed.has(k) && now - c.at > 7 * 86400000) delete this.changed[k];
    }
    try {
      localStorage.setItem("cm_changed", JSON.stringify(this.changed));
    } catch { /* ignore */ }
  }

  refreshAll(cx) {
    this.refreshMachines(cx);
    this.refreshSummary(cx);
    this.refreshWindowHeight(cx);
  }

  refreshWindowHeight(cx) {
    cx.spawn(async (cx) => {
      const nextH = await readWindowHistoryHeight().catch(() => 200);
      if (nextH !== this.historyHeight) {
        this.historyHeight = nextH;
        cx.notify();
      }
    });
  }

  removeHistoryItem(it, idx, cx) {
    if (this.chiefSummary && Array.isArray(this.chiefSummary.history)) {
      this.chiefSummary = {
        ...this.chiefSummary,
        history: this.chiefSummary.history.filter((_, i) => i !== idx),
      };
      cx.notify();
    }
    cx.spawn(async (cx) => {
      await deleteHistoryItem(it).catch(() => false);
      this.refreshSummary(cx);
    });
  }

  refreshSummary(cx) {
    cx.spawn(async (cx) => {
      this.chiefSummary = await readChiefSummary().catch(() => null);
      cx.notify();
    });
  }

  readCustomNames() {
    try {
      const parsed = JSON.parse(localStorage.getItem("cm_names") ?? "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  writeCustomName(addr, name) {
    const map = this.readCustomNames();
    if (name) map[addr] = name;
    else delete map[addr];
    try {
      localStorage.setItem("cm_names", JSON.stringify(map));
    } catch { /* ignore */ }
  }

  refreshMachines(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      try {
        const [r, lsRes] = await Promise.all([
          hc(["machine", "ls", "--json"]).catch(() => null),
          hc(["ls", "--json"]).catch(() => null),
        ]);
        if (r?.code === 0) {
          const all = JSON.parse(r.stdout || "{}").machines ?? [];
          this.tempMachines = new Set(all.filter((m) => m.temporary).map((m) => m.name));
          this.hcMachines = all.filter((m) => !m.temporary);
        }
        if (lsRes?.code === 0) {
          const liveTerms = (JSON.parse(lsRes.stdout || "{}").terminals ?? []).filter(
            (tm) => !tm.state || tm.state === "live",
          );
          const agentByAddr = new Map();
          for (const a of agents()) agentByAddr.set(a.address, a);
          const termByAddr = new Map();
          for (const tm of terminals()) termByAddr.set(tm.address, tm);

          const nextHcTerms = new Map();
          const needDetails = [];
          for (const hcTerm of liveTerms) {
            const addr = hcTerm.address;
            nextHcTerms.set(addr, hcTerm);
            const ag = agentByAddr.get(addr);
            const tm = termByAddr.get(addr);
            const progHint = String(tm?.program?.key || tm?.program?.name || hcTerm.agent || "").toLowerCase();
            if (
              !ag ||
              isShellProgram(hcTerm.agent) ||
              /^(node|node\.exe|python|python3|python\.exe)$/i.test(progHint)
            ) {
              needDetails.push(addr);
            }
          }
          this.hcTermsByAddr = nextHcTerms;

          if (needDetails.length > 0) {
            await Promise.all(
              needDetails.map(async (addr) => {
                const g = await Promise.race([
                  hc(["get", "--json", addr]).catch(() => null),
                  cx.sleep(1500).then(() => null),
                ]);
                if (g?.code === 0) {
                  try {
                    this.hcDetailsByAddr.set(addr, JSON.parse(g.stdout || "{}"));
                  } catch { /* ignore */ }
                }
              }),
            );
          }
        }
      } catch {
        // Keep last known machine list.
      } finally {
        this.refreshing = false;
        cx.notify();
      }
    });
  }

  releaseInitInputs() {
    for (const input of this.initInputs.values()) {
      try { input.release(); } catch { /* ignore */ }
    }
    this.initInputs.clear();
  }

  close() {
    if (this.isInitMode) this.releaseInitInputs();
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  key(e, cx) {
    if (e.key === "escape" && props()?.overlay) {
      this.close();
      cx.stop_propagation();
    }
  }

  buildModel() {
    const now = Date.now();
    const docMachines = machines();
    const allSpaces = spaces();
    const allAgents = agents();
    const allTerminals = terminals();
    const allPanes = panes();

    this.trackAgents(allAgents, now);

    const paneByTerminal = new Map();
    for (const p of allPanes) if (p.terminal) paneByTerminal.set(p.terminal, p);

    const agentByAddr = new Map();
    for (const a of allAgents) agentByAddr.set(a.address, a);

    const termByAddr = new Map();
    for (const tm of allTerminals) termByAddr.set(tm.address, tm);

    const tabNameById = new Map();
    for (const sp of allSpaces) {
      for (const tb of sp.tabs ?? []) tabNameById.set(tb.id, tb.name);
    }
    this.tabNameById = tabNameById;
    this.customNames = this.readCustomNames();

    const hcByName = new Map();
    for (const m of this.hcMachines) hcByName.set(m.name, m);

    const docByName = new Map();
    for (const m of docMachines) docByName.set(m.name ?? null, m);

    const machineNames = [null];
    for (const m of this.hcMachines) if (!machineNames.includes(m.name)) machineNames.push(m.name);
    for (const m of docMachines) {
      if (m.name && !this.tempMachines.has(m.name) && !machineNames.includes(m.name)) machineNames.push(m.name);
    }

    const liveTerms = allTerminals.filter((t) => {
      if (t.state !== "live") return false;
      const m = machineOfAddress(t.address);
      return !m || !this.tempMachines.has(m);
    });

    const machineRecords = machineNames.map((name) => {
      const doc = docByName.get(name);
      const hcInfo = name ? hcByName.get(name) : null;
      const mSpaces = allSpaces.filter((s) => (s.machine ?? null) === name);
      const mAgents = allAgents.filter((a) => machineOfAddress(a.address) === name);
      const mTerms = liveTerms.filter((t) => machineOfAddress(t.address) === name);
      const counts = { working: 0, blocked: 0, done: 0, idle: 0 };
      for (const a of mAgents) if (counts[a.status] != null) counts[a.status]++;

      const connState = name === null ? (doc?.layout ?? "ready") : (hcInfo?.state ?? doc?.layout ?? "unknown");
      return {
        name,
        key: name ?? "local",
        label: name ?? "Local",
        connState,
        version: hcInfo?.version ?? null,
        spaces: mSpaces,
        agents: mAgents,
        terminals: mTerms,
        counts,
      };
    });

    return { now, machineRecords, agentByAddr, termByAddr, paneByTerminal };
  }

  connColor(t, connState) {
    if (connState === "connected" || connState === "ready") return t.done;
    if (connState === "loading") return t.working;
    if (connState === "needs_login" || connState === "unavailable" || connState === "unreachable") return t.blocked;
    return t.dim;
  }

  pill(t, text, color, id) {
    const el = div().px(5).py(1).rounded(4).bg(color + "1c").text_size(10).font_medium().text_color(color).child(text);
    return id ? el.id(id) : el;
  }

  iconPill(t, iconName, count, color, tooltipText, id) {
    const el = h_flex()
      .gap(3)
      .px(5)
      .py(1)
      .rounded(4)
      .bg(color + "1c")
      .items_center()
      .child(svg(I(iconName)).size(10).flex_none().text_color(color))
      .child(div().text_size(10).font_medium().text_color(color).child(`${count}`));
    if (tooltipText) el.tooltip(tooltipText);
    return id ? el.id(id) : el;
  }

  btn(t, id, label, onClick, opts = {}) {
    const bg = opts.accent ? t.accent : t.raised;
    const fg = opts.accent ? t.accent_foreground : t.foreground;
    return div()
      .id(id)
      .px(7)
      .py(2)
      .rounded(5)
      .bg(bg)
      .text_size(10.5)
      .font_medium()
      .text_color(fg)
      .cursor_pointer()
      .hover((s) => s.opacity(0.86))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(label);
  }

  focusTarget(addr, paneByTerminal) {
    if (!addr) return;
    const p = paneByTerminal.get(addr);
    if (p) run("pane.focus", { pane: p.pane });
    else run("pane.focus", { terminal: addr });
  }

  renderChiefSummary(t) {
    const s = this.chiefSummary;
    const summaryPathHint = joinAppPath(appHome(), "chief-summary.json");
    const history = s?.history ?? [];
    const hasLatest = Boolean(s && (s.kind === "text" || s.headline || s.summary || s.items?.length));

    return v_flex()
      .id("cm-chief-summary")
      .p(9)
      .gap(6)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .gap(5)
          .items_center()
          .child(svg(I("file-text")).size(13).flex_none().text_color(t.accent))
          .child(div().text_size(12).font_semibold().text_color(t.foreground).child("Chief Summary"))
          .child(div().flex_1())
          .child(this.btn(t, "cm-sum-tab-latest", "Latest", (cx) => { this.summaryTab = "latest"; cx.notify(); }, { accent: this.summaryTab === "latest" }))
          .child(this.btn(t, "cm-sum-tab-history", history.length ? `History (${history.length})` : "History", (cx) => { this.summaryTab = "history"; cx.notify(); }, { accent: this.summaryTab === "history" })),
      )
      .when(this.summaryTab === "latest", (el) =>
        el
          .when(!hasLatest, (sub) =>
            sub.child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(`No summary yet (${summaryPathHint})`),
            ),
          )
          .when(Boolean(s?.chief || s?.updated_at), (sub) =>
            sub.child(
              h_flex()
                .gap(6)
                .items_center()
                .when(Boolean(s?.chief), (row) => row.child(this.pill(t, s.chief, t.accent)))
                .when(Boolean(s?.updated_at), (row) => row.child(div().text_size(10).text_color(t.dim).child(s.updated_at))),
            ),
          )
          .when(s?.kind === "text", (sub) =>
            sub.child(
              div()
                .p(7)
                .rounded(6)
                .bg(t.background)
                .text_size(11)
                .text_color(t.foreground)
                .child(s.text),
            ),
          )
          .when(s?.kind === "json" && hasLatest, (sub) =>
            sub
              .when(Boolean(s.headline), (row) =>
                row.child(div().text_size(12).font_semibold().text_color(t.foreground).child(s.headline)),
              )
              .when(Boolean(s.summary), (row) =>
                row.child(div().text_size(11).text_color(t.muted).child(s.summary)),
              )
              .when(s.items?.length > 0, (row) =>
                row.child(
                  v_flex()
                    .gap(4)
                    .pt(2)
                    .children(
                      s.items.map((it, idx) => {
                        const col = t[it.status] ?? t.muted;
                        return v_flex()
                          .id(`cm-sum-item-${idx}`)
                          .px(7)
                          .py(4)
                          .gap(2)
                          .rounded(6)
                          .bg(t.background)
                          .child(
                            h_flex()
                              .gap(5)
                              .items_center()
                              .when(Boolean(it.status), (r) => r.child(this.pill(t, it.status, col)))
                              .when(Boolean(it.owner), (r) => r.child(div().text_size(10.5).font_semibold().text_color(t.muted).child(it.owner)))
                              .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.foreground).child(it.task || "(untitled)")),
                          )
                          .when(Boolean(it.note), (r) =>
                            r.child(div().text_size(10.5).text_color(t.dim).child(it.note)),
                          );
                      }),
                    ),
                ),
              ),
          ),
      )
      .when(this.summaryTab === "history", (el) =>
        el
          .when(history.length === 0, (sub) =>
            sub.child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child("No history yet (chief-summary.json history[] or chief-history.json)"),
            ),
          )
          .when(history.length > 0, (sub) =>
            sub.child(
              v_flex()
                .id("cm-history-scroll")
                .h(this.historyHeight)
                .min_h(0)
                .gap(4)
                .overflow_y_scroll()
                .children(
                  history.map((it, idx) => {
                    const tok = formatTokens(it.tokens);
                    const col = t[it.status] ?? t.muted;
                    const repoLabel = it.repo
                      ? (it.branch ? `${it.repo} (${it.branch})` : it.repo)
                      : (it.branch ? `(${it.branch})` : "");
                    return v_flex()
                      .id(`cm-hist-item-${idx}`)
                      .px(7)
                      .py(5)
                      .gap(2)
                      .rounded(6)
                      .bg(t.background)
                      .child(
                        h_flex()
                          .gap(5)
                          .items_center()
                          .min_w(0)
                          .when(Boolean(it.status), (r) => r.child(this.pill(t, it.status, col)))
                          .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.foreground).child(it.task || "(untitled)"))
                          .when(Boolean(tok), (r) => r.child(this.pill(t, `${tok} tok`, t.accent)))
                          .child(
                            div()
                              .id(`cm-hist-del-${idx}`)
                              .p(2)
                              .rounded(4)
                              .cursor_pointer()
                              .tooltip("Delete history item")
                              .hover((s) => s.bg(t.blocked + "22"))
                              .on_click((_e, cx) => {
                                cx.stop_propagation();
                                this.removeHistoryItem(it, idx, cx);
                              })
                              .child(svg(I("x")).size(10).flex_none().text_color(t.dim)),
                          ),
                      )
                      .when(Boolean(repoLabel), (r) =>
                        r.child(
                          h_flex()
                            .gap(4)
                            .items_center()
                            .min_w(0)
                            .child(svg(I("git-branch")).size(10).flex_none().text_color(t.dim))
                            .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.muted).child(repoLabel)),
                        ),
                      )
                      .when(Boolean(it.agent || it.updated_at), (r) =>
                        r.child(
                          h_flex()
                            .gap(6)
                            .items_center()
                            .when(Boolean(it.agent), (row) => row.child(div().text_size(10.5).text_color(t.muted).child(it.agent)))
                            .child(div().flex_1())
                            .when(Boolean(it.updated_at), (row) => row.child(div().text_size(10).text_color(t.dim).child(it.updated_at))),
                        ),
                      );
                  }),
                ),
            ),
          ),
      );
  }

  renderAgentRow(t, item, now, agentByAddr, termByAddr, paneByTerminal, spaceFolder) {
    const addr = item.address;
    const agent = agentByAddr.get(addr);
    const term = termByAddr.get(addr);
    const pane = paneByTerminal.get(addr);

    const status = agent?.status ?? term?.status ?? null;
    const prog = agent?.program ?? term?.program ?? item.program ?? null;
    const getInfo = this.hcDetailsByAddr?.get(addr) ?? null;
    const hcTerm = this.hcTermsByAddr?.get(addr) ?? null;
    const detected = detectLlmFromTerminalInfo({
      hcAgent: hcTerm?.agent ?? prog?.key ?? prog?.name ?? "",
      agent,
      term,
      pane,
      getInfo,
    });
    const progName = detected.isRunningLlm
      ? detected.name
      : (prog?.name || agent?.app || "");
    const tabName = pane?.tab ? (this.tabNameById?.get(pane.tab) ?? "") : "";
    const nonAutoTabName = tabName && !/^\d+$/.test(tabName) ? tabName : "";
    const customName = this.customNames?.[addr] ?? "";
    const labelName =
      term?.name || agent?.pane_name || pane?.name || nonAutoTabName || customName || "";
    const cwd = pane?.cwd ?? term?.cwd ?? spaceFolder ?? "";
    const sinceAt = this.changed[addr]?.at ?? 0;
    const elapsed = sinceAt ? formatDuration(now - sinceAt) : "";

    const isFocused = Boolean(agent?.focused || pane?.focused);
    const dotColor = status ? (t[status] ?? t.dim) : t.dim;

    return v_flex()
      .id(`cm-agent-${addr}`)
      .px(7)
      .py(5)
      .gap(2)
      .rounded(6)
      .cursor_pointer()
      .when(isFocused, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); this.focusTarget(addr, paneByTerminal); })
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .min_w(0)
          .child(div().size(7).rounded(4).flex_none().bg(dotColor))
          .child(programIcon(prog, 13, t.foreground))
          .child(div().text_size(11).font_semibold().text_color(t.foreground).child(addr))
          .when(Boolean(labelName && labelName !== addr), (el) =>
            el.child(div().text_size(11).font_medium().text_color(t.accent).child(labelName)),
          )
          .when(Boolean(progName), (el) =>
            el.child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(progName)),
          )
          .when(!progName, (el) => el.child(div().flex_1()))
          .when(Boolean(elapsed), (el) => el.child(div().text_size(10).text_color(t.dim).child(elapsed)))
          .when(Boolean(status), (el) => el.child(this.pill(t, STATUS_LABEL[status] ?? status, dotColor)))
          .when(!pane, (el) => el.child(this.pill(t, "bg", t.dim))),
      )
      .when(Boolean(cwd), (el) =>
        el.child(div().pl(13).truncate().text_size(10).text_color(t.dim).child(cwd)),
      );
  }

  renderMachineSection(t, m, now, agentByAddr, termByAddr, paneByTerminal) {
    const collapsed = this.folded.has(m.key);
    const connCol = this.connColor(t, m.connState);
    const seenAddrs = new Set();
    const spaceGroups = [];

    for (const sp of m.spaces) {
      const tabIds = new Set((sp.tabs ?? []).map((tb) => tb.id));
      const spItems = [];
      for (const a of m.agents) {
        if (a.space === sp.id || tabIds.has(a.tab)) { seenAddrs.add(a.address); spItems.push(a); }
      }
      for (const tm of m.terminals) {
        if (seenAddrs.has(tm.address)) continue;
        const p = paneByTerminal.get(tm.address);
        if (p && tabIds.has(p.tab)) { seenAddrs.add(tm.address); spItems.push(tm); }
      }
      spaceGroups.push({ id: sp.id, name: sp.name || sp.folder || "~", folder: sp.folder, active: sp.active, items: spItems });
    }

    const unattached = [
      ...m.agents.filter((a) => !seenAddrs.has(a.address)),
      ...m.terminals.filter((tm) => !seenAddrs.has(tm.address) && !m.agents.some((a) => a.address === tm.address)),
    ];

    return v_flex()
      .id(`cm-machine-${m.key}`)
      .p(8)
      .gap(4)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .cursor_pointer()
          .on_click((_e, cx) => {
            cx.stop_propagation();
            collapsed ? this.folded.delete(m.key) : this.folded.add(m.key);
            cx.notify();
          })
          .child(svg(I(collapsed ? "chevron-right" : "chevron-down")).size(11).text_color(t.dim))
          .child(svg(I(m.name ? "server" : "monitor")).size(13).text_color(t.foreground))
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(m.label))
          .child(this.pill(t, m.connState, connCol))
          .when(m.counts.blocked > 0, (el) =>
            el.child(this.iconPill(t, "x", m.counts.blocked, t.blocked, `Blocked: ${m.counts.blocked}`, `cm-m-${m.key}-blocked`)),
          )
          .when(m.counts.working > 0, (el) =>
            el.child(this.iconPill(t, "spinner", m.counts.working, t.working, `Working: ${m.counts.working}`, `cm-m-${m.key}-working`)),
          )
          .child(this.iconPill(t, "terminal", m.terminals.length, t.dim, `Terminals: ${m.terminals.length}`, `cm-m-${m.key}-terms`)),
      )
      .when(!collapsed, (el) =>
        el
          .when(spaceGroups.length === 0 && unattached.length === 0, (el) =>
            el.child(div().px(6).py(3).text_size(11).text_color(t.dim).child("No spaces or live terminals.")),
          )
          .children(
            spaceGroups.map((sp) =>
              v_flex()
                .pl(4)
                .gap(2)
                .child(
                  h_flex()
                    .gap(5)
                    .pt(2)
                    .items_center()
                    .cursor_pointer()
                    .on_click((_e, cx) => { cx.stop_propagation(); run("space.select", { id: sp.id }); })
                    .child(svg(I("layers")).size(11).text_color(sp.active ? t.accent : t.dim))
                    .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(sp.active ? t.foreground : t.muted).child(sp.name)),
                )
                .children(sp.items.map((item) => this.renderAgentRow(t, item, now, agentByAddr, termByAddr, paneByTerminal, sp.folder))),
            ),
          )
          .when(unattached.length > 0, (el) =>
            el.child(
              v_flex()
                .pl(4)
                .gap(2)
                .child(div().pt(2).text_size(10).text_color(t.dim).child("Background"))
                .children(unattached.map((item) => this.renderAgentRow(t, item, now, agentByAddr, termByAddr, paneByTerminal, ""))),
            ),
          ),
      );
  }

  loadInitData(cx) {
    if (this.initLoading) return;
    this.initLoading = true;
    this.initError = null;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const lsRes = await hc(["ls", "--json"]).catch(() => null);
        const rawTerms =
          lsRes?.code === 0 ? (JSON.parse(lsRes.stdout || "{}").terminals ?? []) : [];
        const liveTerms = rawTerms.filter((tm) => !tm.state || tm.state === "live");

        const uniqueMachines = [null];
        for (const tm of liveTerms) {
          const m = machineOfAddress(tm.address);
          if (m && !uniqueMachines.includes(m)) uniqueMachines.push(m);
        }

        const localOs = window()?.platform ?? "linux";
        const machineResults = await Promise.all(
          uniqueMachines.map(async (m) => {
            const [known, unameRes] = await Promise.all([
              knownAgents({ on: m }).catch(() => []),
              m
                ? Promise.race([
                    hc(["exec", "--on", m, "uname", "-s"]).catch(() => null),
                    cx.sleep(3000).then(() => null),
                  ])
                : Promise.resolve(null),
            ]);
            const sampleTerm = liveTerms.find((tm) => machineOfAddress(tm.address) === m);
            const os = m
              ? (parseUnameOs(unameRes?.code === 0 ? unameRes.stdout : "") ??
                inferOsFromCwd(sampleTerm?.cwd) ??
                "linux")
              : localOs;
            return { key: m ?? "__local__", os, choices: buildCliChoices(known) };
          }),
        );

        const osByMachine = new Map();
        const choicesByMachine = new Map();
        for (const res of machineResults) {
          osByMachine.set(res.key, res.os);
          choicesByMachine.set(res.key, res.choices);
        }

        const paneByTerminal = new Map();
        const paneCountByTab = new Map();
        for (const p of panes()) {
          if (p.terminal) paneByTerminal.set(p.terminal, p);
          if (p.tab) paneCountByTab.set(p.tab, (paneCountByTab.get(p.tab) ?? 0) + 1);
        }

        const tabNameById = new Map();
        for (const sp of spaces()) {
          for (const tb of sp.tabs ?? []) tabNameById.set(tb.id, tb.name);
        }
        const customNames = this.readCustomNames();

        const agentByAddr = new Map();
        for (const a of agents()) agentByAddr.set(a.address, a);

        const termByAddr = new Map();
        for (const tm of terminals()) termByAddr.set(tm.address, tm);

        this.releaseInitInputs();
        const now = Date.now();

        // Query `hc get --json` in parallel for live terminals to detect
        // non-standard CLIs (e.g. Cline running inside powershell.exe/node.exe)
        // via foreground.argv / title and obtain created_ms/status_ms.
        const getInfoByAddr = new Map();
        await Promise.all(
          liveTerms.map(async (hcTerm) => {
            const addr = hcTerm.address;
            const g = await Promise.race([
              hc(["get", "--json", addr]).catch(() => null),
              cx.sleep(1500).then(() => null),
            ]);
            if (g?.code === 0) {
              try {
                const parsed = JSON.parse(g.stdout || "{}");
                getInfoByAddr.set(addr, parsed);
                this.hcDetailsByAddr.set(addr, parsed);
              } catch { /* ignore */ }
            }
          }),
        );

        const rows = liveTerms.map((hcTerm) => {
          const addr = hcTerm.address;
          const machine = machineOfAddress(addr);
          const mKey = machine ?? "__local__";
          const pane = paneByTerminal.get(addr) ?? null;
          const agent = agentByAddr.get(addr) ?? null;
          const term = termByAddr.get(addr) ?? null;
          const getInfo = getInfoByAddr.get(addr) ?? null;

          const tabId = pane?.tab ?? null;
          const tabPaneCount = tabId ? (paneCountByTab.get(tabId) ?? 1) : 0;
          const rawTabName = tabId ? (tabNameById.get(tabId) ?? "") : "";
          const nonAutoTabName = rawTabName && !/^\d+$/.test(rawTabName) ? rawTabName : "";

          const initialName =
            pane?.name ||
            term?.name ||
            agent?.pane_name ||
            nonAutoTabName ||
            customNames[addr] ||
            "";
          const inputState = InputState.new({ placeholder: "Terminal name", value: initialName });
          this.initInputs.set(addr, inputState);

          const hcAgent = hcTerm.agent ?? "";
          const cwd = hcTerm.cwd ?? pane?.cwd ?? term?.cwd ?? "";
          const rowOs = osByMachine.get(mKey) ?? inferOsFromCwd(cwd) ?? localOs;
          const detected = detectLlmFromTerminalInfo({ hcAgent, agent, term, pane, getInfo });
          const isRunningLlm = detected.isRunningLlm;
          const runningLlmName = detected.name;
          const runningProg = agent?.program?.icon
            ? agent.program
            : isRunningLlm
              ? term?.program?.icon && !/^(node|python)/i.test(term?.program?.key ?? "")
                ? term.program
                : defaultCliProg(runningLlmName)
              : null;
          const runningStatus =
            agent?.status ?? hcTerm.status ?? getInfo?.status ?? (isRunningLlm ? "live" : "");

          const sessionName =
            initialName || hcTerm.where || "";
          const turnVal = hcTerm.turn ?? getInfo?.turn;
          const sessionTurn =
            turnVal != null && Number(turnVal) > 0 ? `turn ${turnVal}` : "";
          const sinceTs =
            this.changed[addr]?.at ??
            hcTerm.status_ms ??
            getInfo?.status_ms ??
            term?.created_ms ??
            hcTerm.created_ms ??
            getInfo?.created_ms ??
            0;
          const sessionElapsed =
            sinceTs > 0 && sinceTs <= now ? formatDuration(now - sinceTs) : "";
          const sessionTokens =
            term?.report?.tokens ?? term?.tokens ?? hcTerm?.tokens ?? agent?.tokens ?? null;

          return {
            address: addr,
            machine,
            os: rowOs,
            shellAgent: hcAgent,
            where: hcTerm.where ?? "",
            cwd,
            paneId: pane?.pane ?? null,
            tabId,
            tabPaneCount,
            initialName,
            isRunningLlm,
            runningLlmName,
            runningProg,
            runningStatus,
            sessionName,
            sessionTurn,
            sessionElapsed,
            sessionTokens,
            cliChoices: choicesByMachine.get(mKey) ?? buildCliChoices([]),
            selectedCli: "",
          };
        });

        this.initRows = rows;
        if (!this.initChiefAddr || !rows.some((r) => r.address === this.initChiefAddr)) {
          const chiefMatch = rows.find(
            (r) =>
              r.where.toLowerCase().startsWith("chief") ||
              r.initialName.toLowerCase() === "chief",
          );
          this.initChiefAddr = chiefMatch?.address ?? rows[0]?.address ?? null;
        }

        // Non-blocking enrichment for running LLM rows missing elapsed or tokens.
        for (const row of rows) {
          if (!row.isRunningLlm) continue;
          if (row.sessionElapsed && row.sessionTokens != null) continue;
          cx.spawn(async (cx) => {
            let updated = false;
            if (!row.sessionElapsed) {
              const g = await Promise.race([
                hc(["get", "--json", row.address]).catch(() => null),
                cx.sleep(1500).then(() => null),
              ]);
              if (g?.code === 0) {
                try {
                  const info = JSON.parse(g.stdout || "{}");
                  const ts = info.status_ms ?? info.created_ms ?? 0;
                  if (ts > 0 && ts <= Date.now()) {
                    row.sessionElapsed = formatDuration(Date.now() - ts);
                    updated = true;
                  }
                } catch { /* ignore */ }
              }
            }
            if (row.sessionTokens == null) {
              const rd = await Promise.race([
                hc(["read", "--lines", "8", row.address]).catch(() => null),
                cx.sleep(1500).then(() => null),
              ]);
              if (rd?.code === 0) {
                const tok = parseTokensFromOutput(rd.stdout);
                if (tok != null && tok !== "") {
                  row.sessionTokens = tok;
                  updated = true;
                }
              }
            }
            if (updated) cx.notify();
          });
        }
      } catch (err) {
        this.initError = String(err?.message ?? err ?? "Failed to load terminals");
      } finally {
        this.initLoading = false;
        cx.notify();
      }
    });
  }

  applyInit(cx) {
    if (this.initApplying || this.initLoading) return;
    this.initApplying = true;
    this.initError = null;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const panelSnapshots = [];
        let chiefNewlyLaunched = false;
        let chiefCli = "";
        let chiefOs = window()?.platform ?? "linux";

        for (const row of this.initRows) {
          const input = this.initInputs.get(row.address);
          const nextName = (input ? input.value() : row.initialName).trim();

          if (nextName !== row.initialName) {
            if (row.paneId) {
              await run("pane.rename", { pane: row.paneId, name: nextName });
            }
            if (row.tabId && row.tabPaneCount <= 1) {
              await run("tab.rename", { id: row.tabId, name: nextName });
            }
            this.writeCustomName(row.address, nextName);
          }

          let activeCli = row.isRunningLlm ? row.runningLlmName : row.selectedCli;
          if (!row.isRunningLlm && row.selectedCli) {
            const choice = row.cliChoices.find((c) => c.cmd === row.selectedCli);
            const argv = choice?.argv?.length ? choice.argv : [row.selectedCli];
            const launchCmd = formatLaunchCommand(argv, row.os, row.shellAgent);
            if (launchCmd) {
              await hc(["send", row.address, launchCmd]);
              if (row.address === this.initChiefAddr) {
                chiefNewlyLaunched = true;
              }
            }
          }

          if (row.address === this.initChiefAddr) {
            chiefCli = activeCli;
            chiefOs = row.os;
          }

          panelSnapshots.push({
            address: row.address,
            os: row.os,
            name: nextName || row.initialName,
            cli: activeCli || "shell",
            cwd: row.cwd,
          });
        }

        if (this.initChiefAddr) {
          if (chiefNewlyLaunched) {
            if (chiefCli.toLowerCase().includes("cline")) {
              await cx.sleep(3000);
            } else {
              await Promise.race([
                hc(["wait", this.initChiefAddr]).catch(() => null),
                cx.sleep(15000),
              ]);
              await cx.sleep(800);
            }
          } else if (this.initClearChiefContext) {
            const clearCmd = clearCommandForCli(chiefCli);
            await hc(["send", this.initChiefAddr, clearCmd]);
            if (chiefCli.toLowerCase().includes("cline")) {
              await cx.sleep(1500);
            } else {
              await Promise.race([
                hc(["wait", this.initChiefAddr]).catch(() => null),
                cx.sleep(8000),
              ]);
              await cx.sleep(500);
            }
          }

          const prompt = buildChiefPrompt({
            chiefAddr: this.initChiefAddr,
            chiefOs,
            panels: panelSnapshots,
          });
          await hc(["send", this.initChiefAddr, prompt]);
        }

        this.initApplying = false;
        this.close();
      } catch (err) {
        this.initApplying = false;
        this.initError = String(err?.message ?? err ?? "Apply failed");
        cx.notify();
      }
    });
  }

  renderInitDialog(t) {
    return v_flex()
      .id("cm-init-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .h_full()
      .min_h(0)
      .p(12)
      .gap(8)
      .bg(t.chrome)
      .text_color(t.foreground)
      // Header
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(svg(I("server")).size(14).text_color(t.accent))
          .child(div().text_size(13).font_semibold().child("Init Orchestration"))
          .child(div().flex_1())
          .child(this.btn(t, "cm-init-refresh", this.initLoading ? "…" : "Refresh", (cx) => this.loadInitData(cx)))
          .child(this.btn(t, "cm-init-close", "Esc", () => this.close())),
      )
      .when(Boolean(this.initError), (el) =>
        el.child(
          div()
            .px(8)
            .py(5)
            .rounded(6)
            .bg(t.blocked + "22")
            .text_size(11)
            .text_color(t.blocked)
            .child(this.initError),
        ),
      )
      // Body
      .child(
        v_flex()
          .id("cm-init-list")
          .flex_1()
          .min_h(0)
          .gap(6)
          .overflow_y_scroll()
          .when(this.initLoading && this.initRows.length === 0, (el) =>
            el.child(div().p(12).text_size(11).text_color(t.dim).child("Loading live terminals…")),
          )
          .when(!this.initLoading && this.initRows.length === 0, (el) =>
            el.child(div().p(12).text_size(11).text_color(t.dim).child("No live terminals found.")),
          )
          .children(
            this.initRows.map((row, idx) => {
              const isChief = this.initChiefAddr === row.address;
              const inputState = this.initInputs.get(row.address);
              return v_flex()
                .id(`cm-init-row-${idx}`)
                .p(8)
                .gap(5)
                .rounded(8)
                .bg(t.surface)
                .border_1()
                .border_color(isChief ? t.accent : t.border)
                .child(
                  h_flex()
                    .gap(6)
                    .items_center()
                    .min_w(0)
                    // Chief single-select radio toggle
                    .child(
                      h_flex()
                        .id(`cm-init-chief-${idx}`)
                        .gap(4)
                        .px(6)
                        .py(2)
                        .rounded(5)
                        .bg(isChief ? t.accent + "24" : t.raised)
                        .items_center()
                        .cursor_pointer()
                        .on_click((_e, cx) => {
                          cx.stop_propagation();
                          this.initChiefAddr = isChief ? null : row.address;
                          cx.notify();
                        })
                        .child(
                          div()
                            .size(9)
                            .rounded(5)
                            .border_1()
                            .border_color(isChief ? t.accent : t.dim)
                            .when(isChief, (el) => el.bg(t.accent)),
                        )
                        .child(
                          div()
                            .text_size(10.5)
                            .font_semibold()
                            .text_color(isChief ? t.accent : t.muted)
                            .child("Chief"),
                        ),
                    )
                    .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(row.address))
                    .when(Boolean(row.where), (el) => el.child(this.pill(t, row.where, t.dim)))
                    .when(Boolean(row.os), (el) => el.child(this.pill(t, row.os, t.muted)))
                    .child(div().flex_1())
                    .when(Boolean(inputState), (el) =>
                      el.child(
                        div()
                          .w(165)
                          .h(26)
                          .px(6)
                          .rounded(5)
                          .bg(t.background)
                          .border_1()
                          .border_color(t.border)
                          .flex()
                          .items_center()
                          .child(
                            Input.new(inputState)
                              .w_full()
                              .text_size(11)
                              .text_color(t.foreground),
                          ),
                      ),
                    ),
                )
                .when(Boolean(row.cwd), (el) =>
                  el.child(div().truncate().text_size(10).text_color(t.dim).child(row.cwd)),
                )
                .child(
                  h_flex()
                    .gap(4)
                    .flex_wrap()
                    .items_center()
                    .when(row.isRunningLlm, (el) =>
                      el
                        .child(
                          h_flex()
                            .gap(4)
                            .px(5)
                            .py(1)
                            .rounded(4)
                            .bg(t.done + "1c")
                            .items_center()
                            .child(programIcon(row.runningProg, 11, t.done))
                            .child(
                              div()
                                .text_size(10)
                                .font_medium()
                                .text_color(t.done)
                                .child(`Running: ${row.runningLlmName}`),
                            ),
                        )
                        .when(Boolean(row.runningStatus), (sub) =>
                          sub.child(this.pill(t, STATUS_LABEL[row.runningStatus] ?? row.runningStatus, t[row.runningStatus] ?? t.muted)),
                        )
                        .when(Boolean(row.sessionName), (sub) =>
                          sub.child(div().text_size(10.5).font_medium().text_color(t.muted).child(row.sessionName)),
                        )
                        .when(Boolean(row.sessionTurn), (sub) =>
                          sub.child(div().text_size(10).text_color(t.dim).child(row.sessionTurn)),
                        )
                        .when(Boolean(row.sessionElapsed), (sub) =>
                          sub.child(div().text_size(10).text_color(t.dim).child(row.sessionElapsed)),
                        )
                        .when(row.sessionTokens != null && row.sessionTokens !== "", (sub) =>
                          sub.child(this.pill(t, `${formatTokens(row.sessionTokens)} tok`, t.accent)),
                        ),
                    )
                    .when(!row.isRunningLlm, (el) =>
                      el
                        .child(div().text_size(10).text_color(t.muted).child("Launch CLI:"))
                        .children(
                          row.cliChoices.map((choice, cIdx) => {
                            const selected = row.selectedCli === choice.cmd;
                            const bg = selected ? t.accent : t.raised;
                            const fg = selected ? t.accent_foreground : t.foreground;
                            return h_flex()
                              .id(`cm-init-cli-${idx}-${cIdx}`)
                              .gap(4)
                              .px(7)
                              .py(2)
                              .rounded(5)
                              .bg(bg)
                              .items_center()
                              .cursor_pointer()
                              .hover((s) => s.opacity(0.86))
                              .on_click((_e, cx) => {
                                cx.stop_propagation();
                                row.selectedCli = choice.cmd;
                                cx.notify();
                              })
                              .when(Boolean(choice.prog), (btnEl) =>
                                btnEl.child(programIcon(choice.prog, 11, fg)),
                              )
                              .child(
                                div()
                                  .text_size(10.5)
                                  .font_medium()
                                  .text_color(fg)
                                  .child(choice.label),
                              );
                          }),
                        ),
                    ),
                );
            }),
          ),
      )
      // Footer
      .child(
        h_flex()
          .gap(6)
          .pt(4)
          .items_center()
          .child(
            div()
              .flex_1()
              .truncate()
              .text_size(10.5)
              .text_color(t.muted)
              .child(this.initChiefAddr ? `Chief: ${this.initChiefAddr}` : "No Chief selected"),
          )
          .child(
            h_flex()
              .id("cm-init-clear-ctx")
              .gap(5)
              .px(7)
              .py(3)
              .rounded(5)
              .bg(t.raised)
              .items_center()
              .cursor_pointer()
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.initClearChiefContext = !this.initClearChiefContext;
                cx.notify();
              })
              .child(
                h_flex()
                  .size(12)
                  .rounded(3)
                  .border_1()
                  .border_color(this.initClearChiefContext ? t.accent : t.dim)
                  .items_center()
                  .justify_center()
                  .when(this.initClearChiefContext, (el) =>
                    el
                      .bg(t.accent)
                      .child(svg(I("check")).size(9).flex_none().text_color(t.accent_foreground)),
                  ),
              )
              .child(
                div()
                  .text_size(10.5)
                  .font_medium()
                  .text_color(this.initClearChiefContext ? t.foreground : t.muted)
                  .child("Clear Chief context"),
              ),
          )
          .child(this.btn(t, "cm-init-cancel", "취소 / Esc", () => this.close()))
          .child(
            this.btn(
              t,
              "cm-init-apply",
              this.initApplying ? "Applying…" : "확인 / Apply",
              (cx) => this.applyInit(cx),
              { accent: true },
            ),
          ),
      );
  }

  render() {
    const t = theme();
    if (this.isInitMode || props()?.mode === "init") {
      return this.renderInitDialog(t);
    }
    const { now, machineRecords, agentByAddr, termByAddr, paneByTerminal } = this.buildModel();
    const totalAgents = machineRecords.reduce((n, m) => n + m.agents.length, 0);
    const totalWorking = machineRecords.reduce((n, m) => n + m.counts.working, 0);
    const totalBlocked = machineRecords.reduce((n, m) => n + m.counts.blocked, 0);
    const visibleRecords =
      this.filterMachine === "__all__"
        ? machineRecords
        : machineRecords.filter((m) => m.key === this.filterMachine);

    return v_flex()
      .id("cross-machine-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .h_full()
      .min_h(0)
      .p(10)
      .gap(8)
      .bg(t.chrome)
      .text_color(t.foreground)
      // Header
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(svg(I("server")).size(14).text_color(t.accent))
          .child(div().text_size(13).font_semibold().child("Chief"))
          .child(this.iconPill(t, "server", machineRecords.length, t.dim, `Machines: ${machineRecords.length}`, "cm-h-machines"))
          .child(this.iconPill(t, "terminal", totalAgents, t.muted, `Agents: ${totalAgents}`, "cm-h-agents"))
          .when(totalWorking > 0, (el) =>
            el.child(this.iconPill(t, "spinner", totalWorking, t.working, `Working: ${totalWorking}`, "cm-h-working")),
          )
          .when(totalBlocked > 0, (el) =>
            el.child(this.iconPill(t, "x", totalBlocked, t.blocked, `Blocked: ${totalBlocked}`, "cm-h-blocked")),
          )
          .child(div().flex_1())
          .child(this.btn(t, "cm-refresh", this.refreshing ? "…" : "Refresh", (cx) => this.refreshAll(cx)))
          .child(
            this.btn(t, "cm-init", "Init", () =>
              openOverlay({ mod: "cross-machine", kind: "dialog", width: 720, height: 560, props: { mode: "init" } }),
            ),
          )
          .when(Boolean(props()?.overlay), (el) =>
            el.child(this.btn(t, "cm-close", "Esc", () => this.close())),
          ),
      )
      // Scrollable body
      .child(
        v_flex()
          .id("cm-scroll")
          .flex_1()
          .min_h(0)
          .gap(8)
          .overflow_y_scroll()
          .child(this.renderChiefSummary(t))
          // Machine filter bar
          .child(
            h_flex()
              .gap(4)
              .flex_wrap()
              .items_center()
              .child(this.btn(t, "cm-f-all", "All", (cx) => { this.filterMachine = "__all__"; cx.notify(); }, { accent: this.filterMachine === "__all__" }))
              .children(
                machineRecords.map((m) =>
                  this.btn(t, `cm-f-${m.key}`, m.label, (cx) => { this.filterMachine = m.key; cx.notify(); }, {
                    accent: this.filterMachine === m.key,
                  }),
                ),
              ),
          )
          .children(visibleRecords.map((m) => this.renderMachineSection(t, m, now, agentByAddr, termByAddr, paneByTerminal))),
      );
  }
}
