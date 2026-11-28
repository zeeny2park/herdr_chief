# Herdr Chief (`herdr_chief`)

A lightweight cross-machine monitoring mod set and layout for **Herdr** (`herdr-app` + `herdr-core` / `hc`).
Designed for a **Chief-of-Staff** workflow where an LLM CLI orchestrates local and remote workers (`hc run --on`, `hc send`, `hc read`) while you monitor everything from a clean right-hand panel in Herdr.

## Components

- **`mods/cross-machine/`** (`mod.json`, `main.js`, `chief.js`)
  - **Chief Summary panel** with **`Latest`** and **`History`** tabs:
    - `Latest`: displays `headline`, `summary`, `items` (`task`, `owner`, `status`, `note`), `chief`, and `updated_at`.
    - `History`: displays completed/large tasks with `task`, `agent`, formatted `tokens` (e.g. `12.4k`, `1.2M`), `status`, and `updated_at`.
  - **Cross-Machine Agent & Terminal Monitor**:
    - Groups live agents and terminals by machine (**Local** + non-temporary remote machines from `hc machine ls --json`).
    - Shows each agent's address (`t1`, `t7`, `168.110.98.191/t1`), label, program kind, status (`working` / `blocked` / `done` / `idle`), elapsed time since last status change, and `cwd`.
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
- **Focus an Agent**: Click any agent/terminal row in the panel to jump directly to its pane (`pane.focus`).
- **Open as Floating Window**: Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run **`Cross-Machine Orchestrator`**.

---

## Updating Chief Summary from Your Chief LLM CLI

The Chief Summary panel reads from `<HERDR_APP_HOME>`:

1. **Primary JSON**: `<HERDR_APP_HOME>/chief-summary.json` (Windows: `%USERPROFILE%\.config\herdr-app\chief-summary.json`)
2. **Markdown fallback**: `<HERDR_APP_HOME>/chief-summary.md` (rendered as plain text if `chief-summary.json` is missing)
3. **Optional separate history**: `<HERDR_APP_HOME>/chief-history.json` (merged with `history` from `chief-summary.json`)

The panel loads immediately on open, refreshes every 12 seconds while the window is visible, and has a manual **`Refresh`** button.

### JSON Schema (`chief-summary.json`)

See [`examples/chief-summary.example.json`](examples/chief-summary.example.json):

```json
{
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
      "task": "Completed milestone",
      "agent": "claude (t7)",
      "tokens": 18400,
      "status": "done",
      "updated_at": "2026-11-28 12:44"
    }
  ]
}
```
