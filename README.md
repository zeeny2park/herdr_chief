# Herdr Chief (`herdr_chief`)

A lightweight cross-machine monitoring mod set and layout for **Herdr** (`herdr-app` + `herdr-core` / `hc`).
Designed for a **Chief-of-Staff** workflow where an LLM CLI orchestrates local and remote workers (`hc run --on`, `hc send`, `hc read`) while you monitor everything from a clean right-hand panel in Herdr.

## Components

- **`mods/cross-machine/`** (`mod.json`, `main.js`, `chief.js`)
  - **Init Orchestration Dialog (`Init`)**:
    - Configure and launch a cross-machine session from a single modal:
      - Pick the **Chief** terminal, rename panels inline (synced via `pane.rename`), and inspect each panel's OS and `cwd`.
      - **Non-standard CLI detection**: Detects running CLIs without OSC 7501 (e.g. `cline`, `claude`, `codex`, `gemini`, `aider`, `pi`, `opencode`) via `hc get` (`foreground.argv` and terminal title) and shows a `Running: <cli>` badge with its CLI icon.
      - **Launch CLI chips with icons**: Select a CLI to launch per panel (`None`, `gemini`, `codex --no-daemon`, `cline`, and installed CLIs from `hc`, excluding `copilot` and `omp`), with OS-aware command escaping (PowerShell, `cmd`, POSIX) and automatic `.exe`/`.cmd`/`.bat`/`.ps1` normalization for icon matching.
      - **`Clear Chief context` toggle**: Optionally sends `/clear` (or `/new` for `pi`) to an already-running Chief before dispatching the new orchestration prompt.
      - **Auto-generated Chief prompt**: Includes `hc --skill` onboarding, live panel roster, non-standard CLI callback/temp-file rules, and the disk-first `history[]` preservation rule.
  - **Chief Summary panel** with **`Latest`** and **`History`** tabs:
    - `Latest`: displays `headline`, `summary`, `items` (`task`, `owner`, `status`, `note`), `chief`, and `updated_at`.
    - `History`: compact scrollable list (`120–220px`) displaying completed/large tasks with `task`, `agent`, formatted `tokens` (e.g. `12.4k`, `1.2M`), `repo`/`branch`, `status`, `updated_at`, and per-item **delete** (`×`) persistence.
  - **Cross-Machine Agent & Terminal Monitor**:
    - Groups live agents and terminals by machine (**Local** + non-temporary remote machines from `hc machine ls --json`).
    - Shows each agent's address (`t1`, `t7`, `vps/t1`), custom name/label, detected CLI icon & program kind, status (`working` / `blocked` / `done` / `idle`), elapsed time since last status change, icon-pill badges with tooltips, and `cwd`.
    - Click any row to focus its terminal pane (`pane.focus`).
    - Also available as a command-palette overlay (`Cross-Machine Orchestrator` via `mod.open`).
- **`mods/tabs-chief/`** (`mod.json`, `main.js`, `*.svg`)
  - Personal clone of the shipped `tabs` mod that adds the **`Chief`** toggle button next to `Files` and `Changes` in the top tab bar.
- **`layouts/chief.json`**
  - Personal clone of the `main` layout wired to `tabs-chief` and docking `cross-machine` inside the right-side `panel-body` stack.
- **`examples/chief-summary.example.json`**
  - Sample schema for `chief-summary.json`.

---

## Installation

> Herdr home defaults to:
> - **Windows**: `%USERPROFILE%\.config\herdr-app`
> - **macOS / Linux**: `~/.config/herdr-app`
> (Override with `HERDR_APP_HOME` if set.)

### Windows (PowerShell)

```powershell
git clone https://github.com/zeeny2park/herdr_chief.git
cd herdr_chief
.\install.ps1 -SwitchLayout
```

Or without `-SwitchLayout`, then switch manually:

```powershell
.\install.ps1
herdr-app do layout.switch --name chief
```

### macOS / Linux (Bash)

```bash
git clone https://github.com/zeeny2park/herdr_chief.git
cd herdr_chief
chmod +x install.sh
./install.sh --switch
```

### Manual Installation

1. Copy `mods/cross-machine/` and `mods/tabs-chief/` into `<HERDR_APP_HOME>/mods/`.
2. Copy `layouts/chief.json` into `<HERDR_APP_HOME>/layouts/chief.json`.
3. Verify both mods:
   ```sh
   herdr-app check ~/.config/herdr-app/mods/cross-machine
   herdr-app check ~/.config/herdr-app/mods/tabs-chief
   ```
4. Switch to the `chief` layout:
   ```sh
   herdr-app do layout.switch --name chief
   ```

---

## Usage

- **Toggle Right Panel**: Click **`Chief`** in the top-right tab bar (next to `Files` and `Changes`) to show or hide the `cross-machine` monitor in the right panel.
- **Initialize Orchestration**: Click **`Init`** in the `cross-machine` header to assign the Chief terminal, rename panels, optionally launch CLIs on idle/shell panels, toggle **`Clear Chief context`**, and dispatch the Chief prompt automatically.
- **Focus an Agent**: Click any agent/terminal row in the panel to jump directly to its pane (`pane.focus`).
- **Open as Floating Window**: Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run **`Cross-Machine Orchestrator`**.

---

## Updating Chief Summary from Your Chief LLM CLI

The Chief Summary panel reads from `<HERDR_APP_HOME>`:

1. **Primary JSON**: `<HERDR_APP_HOME>/chief-summary.json` (Windows: `%USERPROFILE%\.config\herdr-app\chief-summary.json`)
2. **Markdown fallback**: `<HERDR_APP_HOME>/chief-summary.md` (rendered as plain text if `chief-summary.json` is missing)
3. **Optional separate history**: `<HERDR_APP_HOME>/chief-history.json` (merged with `history` from `chief-summary.json`)

The panel loads immediately on open, refreshes every 12 seconds while the window is visible, and has a **`Refresh`** button in the main header.

### JSON Schema (`chief-summary.json`)

See [`examples/chief-summary.example.json`](examples/chief-summary.example.json):

```json
{
  "schema_version": 1,
  "updated_at": "2026-11-28T13:45:00+09:00",
  "chief": "t1",
  "headline": "Short status headline",
  "summary": "1-3 line summary of current cross-machine work.",
  "items": [
    {
      "task": "Task title",
      "owner": "vps/t1",
      "status": "working",
      "note": "Optional detail"
    }
  ],
  "history": [
    {
      "id": "hist-init-cross-machine-001",
      "task": "Completed milestone",
      "agent": "claude (t7)",
      "tokens": 18400,
      "repo": "zeeny2park/herdr_chief",
      "branch": "main",
      "status": "done",
      "updated_at": "2026-11-28 12:44"
    }
  ]
}
```

---

## Chief LLM Agent Operating Guide

When assigning an LLM CLI session as your **Chief** (orchestrator across local and remote workers such as `t7` or `vps/t1`), include the rules below in its initial prompt or `AGENTS.md`.

### 1. Updating the Chief Summary Panel (`Latest` & `History`)

- Ask the Chief agent to update `~/.config/herdr-app/chief-summary.json` (Windows: `%USERPROFILE%\.config\herdr-app\chief-summary.json`) whenever a task state changes or a milestone finishes.
- **Disk-first `history[]` rule**: Always read `chief-summary.json` from disk immediately before writing so entries deleted from the `History` tab UI are never restored from conversation memory.
- **`Latest` tab**: Keep `updated_at`, `chief`, `headline`, `summary`, and `items[]` (`task`, `owner`, `status`, `note`) current for active work.
- **`History` tab**: Append completed major tasks to `history[]` (`task`, `agent`, `tokens`, optional `repo` and `branch`, `status`, `updated_at`)—or write them to `chief-history.json`—preserving previous entries. Each row can also be deleted directly from the UI (`×`).

### 2. Working with Non-Standard CLIs (e.g., Cline / No OSC 7501)

- **No turn-level `hc wait`**: CLIs that do not emit OSC 7501 status reports have no `working`/`done` state, so `hc wait <t>` and `hc send --wait <t>` block until the **process exits**, not until a turn finishes.
- **Require reverse callback**: Always include `"Report back with hc send <chief_id> \"...\" when done or stuck"` in the worker's prompt.
- **Allow temp files for long outputs**: To avoid TUI viewport clipping on long tables or reports, explicitly allow the worker to write its report to a temporary file and send only the file path via `hc send`.
- **Fallback inspection**: If a worker goes quiet or omits the callback, inspect its screen directly with `hc read --lines 50 <t>`.
- **PowerShell quoting safety**: When calling `hc send` from Windows PowerShell, avoid nested quote breakage by storing the message in a single-quoted here-string first:
  ```powershell
  $msg = @'
  Done: details in /tmp/report.md
  '@
  hc send t1 $msg
  ```

### 3. Copy-Paste Chief Prompt Templates

> Note: Clicking **`Init`** in the `cross-machine` panel generates and sends this prompt automatically with your live panel roster.

#### 한국어 템플릿

```text
너는 cross-machine 작업을 조율하는 Chief(비서실장) 에이전트다. 내 터미널 ID는 $HC_TERMINAL_ID 이다.
1. 작업 상태가 바뀌거나 단계가 끝날 때마다 %USERPROFILE%\.config\herdr-app\chief-summary.json (macOS/Linux: ~/.config/herdr-app/chief-summary.json)을 갱신하라.
   - 갱신 시 반드시 디스크의 최신 파일을 먼저 읽어 현재 history[]를 기준으로 유지·누적하고, 이전 대화 컨텍스트의 history[]로 덮어쓰지 말라(UI에서 삭제된 항목 복원 방지).
   - Latest 탭용: updated_at, chief, headline, summary, items[{task, owner, status, note}]를 최신 상태로 유지한다.
   - History 탭용: 완료된 주요 작업은 기존 history[]를 보존하면서 {task, agent, tokens, status, updated_at} 항목을 누적 기록한다.
2. 워커(예: t7, vps/t1)에 작업을 보낼 때:
   - Cline 등 OSC 7501 미지원 CLI는 hc wait / hc send --wait가 프로세스 종료까지 대기하므로 사용하지 말고, 프롬프트에 반드시 "완료 또는 막힘 시 hc send $HC_TERMINAL_ID 로 보고하라"는 역방향 콜백을 포함하라.
   - 긴 표나 보고서는 TUI 뷰포트에서 잘리지 않도록 임시 파일에 저장하게 허용하고, 파일 경로만 hc send로 전달받으라.
   - 콜백이 오지 않으면 hc read --lines 50 <target> 으로 화면을 확인하라.
   - Windows PowerShell에서 hc send 호출 시 중첩 따옴표 깨짐을 막기 위해 $msg = @' ... '@ here-string을 사용하라.
```

#### English Template

```text
You are the Chief orchestrator coordinating local and remote workers (e.g., t7, vps/t1). Your terminal ID is $HC_TERMINAL_ID.
1. Update ~/.config/herdr-app/chief-summary.json (Windows: %USERPROFILE%\.config\herdr-app\chief-summary.json) on every state change or completed stage:
   - Always read the latest chief-summary.json from disk before writing so you preserve current history[] and never restore items deleted from the UI.
   - Latest tab: update updated_at, chief, headline, summary, and items[{task, owner, status, note}].
   - History tab: append completed major tasks to history[{task, agent, tokens, status, updated_at}] without overwriting prior entries.
2. When delegating to workers:
   - Non-standard CLIs (e.g., Cline without OSC 7501) do not report turn completion, so hc wait / hc send --wait will block until process exit. Instead, always instruct them: "Report back with hc send $HC_TERMINAL_ID when done or stuck."
   - For long tables or reports, explicitly allow writing to a temporary file and sending only the path via hc send to avoid TUI viewport clipping.
   - If a worker misses its callback, inspect its output with hc read --lines 50 <target>.
   - In Windows PowerShell, pass hc send messages via a single-quoted here-string ($msg = @' ... '@) to avoid nested-quote issues.
```


---

## CLI Capability Matrix

The centralized CLI registry (`mods/cross-machine/lib.js`) separates **detection**, **installation availability** (`knownAgents`), **launch flags**, **status reporting**, **turn completion**, and **context reset**:

| CLI | Status Reporting | Turn Completion | Context Reset | New Session | Auto-Approve Flag (Chief) |
|---|---|---|---|---|---|
| `claude` / `claude-code` | `osc7501` | `wait` | `/clear` | `/clear` | `--dangerously-skip-permissions` |
| `agy` / `antigravity` | `osc7501` | `wait` | `/clear` | `/clear` | `--dangerously-skip-permissions` |
| `codex` | `osc7501` | `wait` | `/clear` | `/clear` | `--dangerously-bypass-approvals-and-sandbox` |
| `gemini` | `osc7501` | `wait` | `/clear` | `/clear` | `--yolo` |
| `pi` | `osc7501` | `wait` | `/new` | `/new` | `null` |
| `opencode` | `osc7501` | `wait` | `/clear` | `/new` | `null` |
| `cline` | `none` | `callback` | `null` | `null` | `--yolo` |
| `aider` | `none` | `callback` | `/clear` | `null` | `--yes-always` |
| Unknown / Custom | `none` | `callback` | `null` | `null` | `null` |

- Uninstalled CLIs (`installed: false`) are never shown as installed launch options.
- Non-standard CLIs (`reported: false`) display `Unknown` unless tracked in `chief-summary.json` `items[]`, in which case the Chief-tracked state (`Working (Chief)`, `Done (Chief)`, etc.) is shown.

---

## Upgrade, Removal & Upstream Compatibility

- **Supported Herdr Version**: Built against Herdr `0.1.18` (`herdr-app` + `herdr-core`). Does not modify `herdr-core` or duplicate core transport/lifecycle guarantees.
- **Upgrade Behavior**: Running `.\install.ps1` or `./install.sh` copies only changed plugin files (`mods/cross-machine`, `mods/tabs-chief`, `layouts/chief.json`) and validates JSON/mods without touching `chief-summary.json`, `chief-history.json`, or other user configs.
- **Safe Removal**:
  - Windows: `.\install.ps1 -Uninstall`
  - macOS / Linux: `./install.sh --uninstall`
  Removes only `mods/cross-machine`, `mods/tabs-chief`, and `layouts/chief.json` while preserving user summary/history data.
- **Upstream Update Strategy**: Keep custom logic isolated inside `mods/cross-machine/` and `mods/tabs-chief/` (cloned from upstream `tabs` at `0.1.18`). When upgrading Herdr upstream, diff `mods/tabs-chief/main.js` and `layouts/chief.json` against the new upstream `tabs` mod and `main` layout, then re-run `herdr-app check`.

---

## Testing

Run the plugin-level unit/regression tests (Node.js built-in `node:test`, zero external dependencies) and Herdr mod validation:

```sh
node --test tests/cross-machine.test.mjs
node --check mods/cross-machine/lib.js
node --check mods/cross-machine/chief.js
node --check mods/cross-machine/main.js
node --check mods/tabs-chief/main.js
herdr-app check mods/cross-machine
herdr-app check mods/tabs-chief
```

---

## Known Limitations

- **GPUI Runtime UI Rendering**: `mods/cross-machine/main.js` and `mods/tabs-chief/main.js` UI interactions depend on the `herdr-app` GPUI runtime and are verified via `herdr-app check` rather than headless DOM tests.
- **Non-Standard CLI Tracking**: CLIs without OSC 7501 (`reported: false`, e.g., Cline) cannot emit turn-level states directly from `herdr-core`; their `working`/`done`/`blocked` state in the Chief panel relies on Chief updating `chief-summary.json` `items[]`.
- **macOS / Linux Live Execution**: Windows PowerShell/CMD/Git Bash/WSL and POSIX quoting rules are covered by golden unit tests; live runtime execution on macOS/Linux hosts should be verified on the target OS.
