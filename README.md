# Nik's Settings Locks

[![Latest Downloads](https://img.shields.io/github/downloads/nschoenwald/niks-settings-locks/latest/module.zip?label=latest%20downloads)](https://github.com/nschoenwald/niks-settings-locks/releases/latest)
[![Total Downloads](https://img.shields.io/github/downloads/nschoenwald/niks-settings-locks/module.zip?label=total%20downloads)](https://github.com/nschoenwald/niks-settings-locks/releases)

A [FoundryVTT](https://foundryvtt.com/) module that lets the GM **suggest** or **lock** client settings and keybinding controls for all connected players.

Requires [libWrapper](https://foundryvtt.com/packages/lib-wrapper).

---

## Compatibility

- **Foundry VTT**: V14+
- **System**: System-agnostic (works with any game system)
- **Dependency**: Requires [libWrapper](https://foundryvtt.com/packages/lib-wrapper)

---

## Features

- **Locked for everyone** 🔴 — Everyone, including the GM, is kept on the locked value. The UI input is disabled and changes are blocked programmatically.
- **Locked for players** 🔵 — Players are kept on the locked value, while the GM keeps their own personal setting.
- **Suggested value** 📌 — Players get the GM's value once and can change it afterwards. The GM can re-send suggested values at any time.
- **Lock Picker** — Click any lock icon to choose an option from a menu that explains each one. Works with the keyboard too (Tab to the icon, then Enter or Space).
- **Conflict Guard** 🛡️ — Detects when Carolingian UI's generic settings lock is turned on and shows GMs a banner with a one-click button to turn it off. While the banner is shown, Carolingian's duplicate lock icons are hidden for the GM (players still see them, since Carolingian keeps enforcing its locks until it's turned off).
- **Settings Support** — Lock any client/user scoped setting from any module, system, or core — including settings managed through sub-menus (e.g. core interface settings, AV configuration).
- **Controls Support** — Lock keybinding (control) configurations, ensuring consistent hotkeys across all clients.
- **Inline Lock Icons** — Lock icons appear next to every lockable item in both the Configure Settings and Configure Controls windows. Locked fields can't be changed with the mouse or the keyboard, and Foundry's **Reset Defaults** button leaves them alone.
- **Lock Manager** — A dedicated management window with a filterable table of all lockable settings and controls, type-appropriate value editors, keybinding display, type filter buttons (All / Settings / Controls), and quick toggles to filter for locked or hidden settings. Settings that store structured data are edited as JSON. When locks change, only the affected rows update, so your scroll position and other edits are kept.
- **Edit Locked Value** — Choose **Edit locked value…** in the lock picker of any locked item to change the value players get without touching your own. Settings use the same input as Configure Settings (structured values as JSON), controls get a key recorder. Only for **Locked for everyone** does the new value also apply to you.
- **Your changes follow** — When you change your own value of an item with a suggested value or one locked for everyone (for example in a settings sub-menu), the lock takes your new value right away and players get it. A notification names the items that were updated. Saving Configure Settings without changing a locked item changes nothing.
- **Re-send Suggested Values** — Send all suggested values to players again, even to players who changed them. Connected players get them right away, others on their next login.
- **Export / Import** — Save and restore lock configurations as JSON files, including setting and keybinding locks.
- **Clear All Locks** — Remove all locks at once from both the Settings Config and the Lock Manager.
- **Orphaned Locks** — The Lock Manager lists locks whose setting or control isn't registered right now and marks those whose module is only turned off (they work again once it's turned back on). Removing all of them asks first.
- **Live Enforcement** — Whenever the locks change, all connected clients apply them right away, whoever made the change (the GM, another lock manager, or another module). Players only get a notification when a lock actually changed one of their settings or controls. Locked settings stay protected even when a module registers them late.
- **Console Log** — Every client writes lock changes to the browser console (F12): which locks were added, removed or changed, from what to what, and by whom. On load, it lists the locks that changed since that browser last connected. When locks change a client's own settings or controls, the console lists each one with its old and new value, and still shows that list after a reload the locks forced.

## Lock Behavior

| | Suggested value | Locked for players | Locked for everyone |
|---|---|---|---|
| Icon | 📌 Yellow pin | 🔵 Blue user-lock | 🔴 Red lock |
| Applied to players | Once (until re-sent) | Every load | Every load |
| Player can change it | ✓ | ✗ Blocked | ✗ Blocked |
| Applied to the GM | ✗ | ✗ (GM keeps their own value) | ✓ |
| Input disabled | No | Yes (players only) | Yes (everyone) |
| Changing the locked value | **Edit locked value…** (your own value stays), or change your own value | **Edit locked value…** or the Lock Manager (your own value stays) | **Edit locked value…**, or change the value in a sub-menu |

Locking an unlocked item uses your current value. Changing an existing lock to another option keeps its locked value; switching to **Locked for everyone** applies that value to you as well.

**Several worlds on one server:** Foundry saves client settings and controls in the browser, so every world on the same server shares them. If two worlds lock the same item to different values, each world sets its own value again whenever it's loaded. Suggested values are tracked per world, so each world's suggested values reach players once.

### Who can manage locks

Two settings control who can manage locks:

- **Minimum Role for Lock Management** — Game Master (default), Assistant GM or Trusted Player. Trusted Players can't save world settings themselves, so their changes are saved through a logged-in GM — a GM must be online for them to change locks.
- **Allow Users Who Can Modify Settings** (on by default) — anyone with Foundry's *Modify Configuration Settings* permission can also manage locks, whatever their role. Assistant GMs have this permission by default.

Lock managers aren't affected by suggested values or player locks (only by "Locked for everyone"). If you grant *Modify Configuration Settings* to regular players, turn the second setting off so locks still apply to them.

## Usage

### Configure Settings and Configure Controls
1. Open **Settings → Configure Settings** or **Settings → Configure Controls**
2. A lock icon appears to the left of each client/user setting and each control
3. **Click** the icon (or Tab to it and press Enter) to open the lock picker, then choose an option
4. Changes are saved immediately and sent to all connected clients
5. On a locked item, choose **Edit locked value…** in the picker to set the value players get without changing your own

Players see the icon only on items that have a suggested value or are locked; hovering it explains what the GM set.

### Lock Manager
1. Open **Settings → Module Settings → Nik's Settings Locks → Open Lock Manager**
2. Browse, filter, and manage locks for all settings and controls in one place
3. Settings show type-appropriate input controls; keybindings show key combo badges with a button to edit the locked bindings
4. Use the toolbar buttons to export, import, re-send suggested values, or clear all locks

### Re-sending Suggested Values
A suggested value is applied to each player only once, so players can change it afterwards. Clicking **Re-send Suggested Values** sends all suggested values again: connected players get them right away, others on their next login. Removing a suggested value and adding it again also sends it again.

## API for other modules

Other modules can read and change locks through `game.modules.get("niks-settings-locks").api` instead of reading or writing the lock map themselves:

| Member | Description |
|---|---|
| `LOCK_TYPES` | `["soft", "hard", "player"]` (Suggested value, Locked for everyone, Locked for players) |
| `KB_PREFIX` | `"kb:"`, the prefix of keybinding lock keys (`"kb:namespace.action"`); settings use `"namespace.key"` |
| `canManageLocks()` / `canUserManageLocks(user)` | Whether the current / a given user may manage locks |
| `getLock(lockKey)` / `getLockMap()` | `{type, value, rev}` of one lock (or `null`), or all locks |
| `changeLockType(lockKey, type)` | Lock with `"soft"`, `"hard"` or `"player"`, or unlock with `null`. Uses the current value when locking an unlocked item. Works for lock managers who can't save world settings (Trusted Players) too, through a logged-in GM. Resolves to whether the lock changed. |
| `LOCKS_CHANGED_HOOK` | Hook fired on every client after the locks changed and were applied: `(changedKeys, lockKeys)`, the keys whose values changed on this client and the keys whose locks changed |

## Dependencies

- **[libWrapper](https://foundryvtt.com/packages/lib-wrapper)** — Required for safe method wrapping in Foundry V14.

---

## Languages

🇬🇧 English · 🇩🇪 Deutsch · 🇫🇷 Français (thanks Kameleau)

Translations into other languages by native speakers are welcome as an issue or pull request.

---

## Modules by Nik

### 🧩 Nik's Tweaks
* **[Nik's Foundry Tweaks](https://github.com/nschoenwald/niks-foundry-tweaks)** – System-independent quality-of-life tweaks and the shared settings dashboard of Nik's Tweaks modules.

### 🎲 D&D 5e Specific
* **[Nik's DnD5e Tweaks](https://github.com/nschoenwald/niks-dnd5e-tweaks)** – Consolidated collection of quality-of-life enhancements and combat automation tweaks for DnD5e.
* **[Nik's Give & Take](https://github.com/nschoenwald/niks-give-and-take)** – Players hand items and money to other characters and the party, and take them from the party's stash.

### ⚔️ Combat & Token Tools
* **[Nik's Action HUD](https://github.com/nschoenwald/niks-action-hud)** – Sleek, modern canvas-docked Action HUD for quick access to attacks, spells, inventory, and utility rolls.
* **[Nik's Effects Panel](https://github.com/nschoenwald/niks-effects-panel)** – Floating panel next to the sidebar that shows the selected token's active effects, to check, disable or remove them without opening the character sheet.
* **[Nik's Token Tags](https://github.com/nschoenwald/niks-token-tags)** – Automatically numbers duplicate combatant NPCs (A, B, C…) with color-coded letter overlays.
* **[Nik's Shared NPC Initiative](https://github.com/nschoenwald/niks-shared-npc-initiative)** – Groups NPCs of the same type in combat so they share a single initiative roll.
* **[Nik's Movement Control](https://github.com/nschoenwald/niks-movement-control)** – GM controls to toggle player movement and automatically restrict/allow movement on combat start and end.
* **[Nik's Token Motion](https://github.com/nschoenwald/niks-token-motion)** – Tokens hop square by square like miniatures, lift and set down like chess pieces, or glide smoothly, and long moves no longer crawl across the map.
* **[Nik's Tiny Change Logs](https://github.com/nschoenwald/niks-tiny-changelogs)** – Compact, single-line chat messages logging token HP and Temp HP changes.

### 🎨 Visuals & Display
* **[Nik's Dynamic Roll Area](https://github.com/nschoenwald/niks-dynamic-roll-area)** – Dynamically restricts Dice So Nice 3D dice rolling area to exclude the sidebar / chat log across all screen resolutions and window sizes.

### ⚙️ Utilities & System Management
* **[Nik's Settings Locks](https://github.com/nschoenwald/niks-settings-locks)** – Soft-lock and hard-lock client settings and keybindings across all connected players.
* **[Nik's Compendium Search Tweaks](https://github.com/nschoenwald/niks-compendium-search-tweaks)** – Configure which compendium packs are included or excluded from native sidebar search.
* **[Nik's Copy Environment](https://github.com/nschoenwald/niks-copy-environment)** – Copy the list of systems, modules, and versions, and export/import game and player settings.
* **[Nik's Show & Tell](https://github.com/nschoenwald/niks-show-and-tell)** – Share popout images to chat and paste image files directly into chat messages.
* **[Nik's Zoom / Pan Options](https://github.com/nschoenwald/niks-zoom-pan-options)** – Touchpad and scroll wheel pan/zoom controls and canvas navigation enhancements.
* **[Nik's Scene Transformations](https://github.com/nschoenwald/niks-scene-transformations)** – Rotate scenes or add playable space around them, with tokens, walls, lights, tiles and regions moved along so everything stays in place.
* **[Nik's Wall Height](https://github.com/nschoenwald/niks-wall-height)** – Give walls a bottom and top elevation, so tokens, lights and sounds above or below a wall ignore it.
* **[Nik's Scene Defaults](https://github.com/nschoenwald/niks-scene-defaults)** – Set your own defaults for new scenes (grid, vision, fog, lighting, background and more), so you don't have to change them on every scene.
