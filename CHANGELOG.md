# Changelog

All notable changes to Nik's Settings Locks are documented in this file.

## [14.9.0] — 2026-12-22
### Fixed
- **Reset Defaults in Configure Controls** — It no longer resets locked keybindings.
- **Suggested values** — Settings that Foundry saves with the user no longer get the suggested value again on every new browser or device.
- **Locking an unsaved value** — Locking an item in Configure Settings now locks the value you see there, even before you save.
- **Lock Manager** — Dropdowns of some settings stored a wrong value, emptying a number field locked it to 0, and colors with transparency turned black. Values that don't fit a setting are now refused with a message.
- **More settings can be locked** — Settings with tags or several choices can now be locked.
- **Changes at the same moment** — When two people change locks at once, both changes are kept. If a change can't be saved, you now get a message.
- **Keyboard focus** — The Lock Manager keeps your place when a row updates.

### Changed
- **Lock Manager** — Locked settings use the same inputs as Configure Settings. Unlocked settings show your own value as text; lock one to set a value for players.
- **Foundry 14.371** — This is now the minimum version.

### Please check
- **Wrong or empty locked values** — If a dropdown or a setting with several choices was locked in the Lock Manager with an earlier version, open it there once and set its value again. Until then, locks without a valid value do nothing.
- **All keybindings at once** — A lock on Foundry's hidden "keybindings" setting (all controls together) no longer works and is listed as orphaned. Lock the single controls instead.

## [14.8.2] — 2026-12-06
### Changed
- **French translation**: 5 more strings reviewed by Kameleau. One text whose English changed recently shows in English until its updated French has been reviewed.

## [14.8.1] — 2026-11-30
### Changed
- **Foundry 14.371**: Verified with Foundry 14.371. Nothing else changes.

## [14.8.0] — 2026-11-30
### Added
- **Edit locked value** — The lock picker of every locked setting or control has a new entry, **Edit locked value…**. It opens a small window where you set the value players get, without changing your own. Settings use the same input as in Configure Settings; controls get a key recorder, so you no longer need to change your own bindings first. For items locked for everyone, the new value applies to you too.

### Changed
- **No more update prompt** — Changing your own value of an item with a suggested value or one locked for everyone no longer asks what to do. The lock takes your new value right away, players get it, and a notification names what was updated. To give players a different value than your own, use **Locked for players** or a suggested value and **Edit locked value…**.
- **Lock Manager** — The "Use my bindings" button on locked controls is replaced by an edit button that opens the key recorder. The window has a "Use my value" button instead.

## [14.7.1] — 2026-11-30
### Changed
- **French translation**: 1 text whose English changed recently shows in English until its updated French has been reviewed.

## [14.7.0] — 2026-11-28
### Added
- **API for other modules** — Other modules can read and change locks through `game.modules.get("niks-settings-locks").api`. See the README.
- **Orphaned locks of turned-off modules** — The Lock Manager now marks orphaned locks whose module is only turned off; they work again once you turn the module back on. "Remove All Orphaned" now asks first.

### Fixed
- **Prompt when nothing changed** — Saving Configure Settings no longer asks whether to send a suggested value to players when you didn't change that setting. Before, it asked on every save whenever your own value differed from the suggested one, and pressing Enter replaced the suggested value with yours.
- **Suggested values added again** — A suggested value that was removed and later added again now reaches players who got the earlier one. The same goes for imports, Clear All and removing orphaned locks.
- **Late settings** — Locks now also protect settings that a module registers late during loading.
- **Lock Manager** — Settings that store structured data showed "[object Object]". They're now edited as JSON.
- **Locked fields and the keyboard** — Locked settings and controls can no longer be reached with Tab, and Foundry's "Reset Defaults" button no longer resets locked settings.

### Changed
- **Fewer notifications** — Players only get a notification when a lock actually changed one of their settings or controls, not on every lock change. The person who changed a lock no longer gets one either.
- **Lock Manager updates in place** — When locks change, only the affected rows update, so the list keeps its scroll position and what you're typing in other rows.
- **Live updates** — Locks now reach everyone whenever they change, also when another module or a macro changes them.

## [14.6.0] — 2026-11-22
### Added
- **French translation**: The module is now available in French, reviewed by Kameleau. Thank you!

## [14.5.2] — 2026-11-11
### Fixed
- **Console warnings** — The module no longer fills the browser console with deprecation warnings from Foundry V14 on load and when locks change.

## [14.5.1] — 2026-11-11
### Fixed
- **Suggested values with several worlds** — Players who play in more than one world in the same browser now get every world's suggested values. Before, a suggested value for a setting in one world could stop another world's suggested value for the same setting from ever reaching them. Values that players already received and changed afterwards are not sent again.

## [14.5.0] — 2026-11-11
### Added
- **Lock changes in the console** — When someone changes the locks, every client now shows in the browser console (F12) which locks were added, removed or changed, what they were before and after, and who made the change. When you log in, the console also lists the locks that changed since you last played in this browser. When locks change your own settings or controls, the console lists each one with its old and new value instead of only a count, and still shows that list after a reload the locks forced on login.

## [14.4.3] — 2026-11-07
### Fixed
- **Lock prompt and reload prompt** — Saving Configure Settings while a lock update prompt was already open could show libWrapper errors, open a second reload prompt, and turn off the module's protection of locked settings until the next reload. Locked settings and keybindings now stay protected for the whole session.

## [14.4.2] — 2026-11-04
### Removed
- Removed the French, Spanish, Italian, Brazilian Portuguese, Japanese, Polish and Czech translations. They were machine-translated and never checked by a native speaker. Players who use Foundry in one of these languages now see this module in English. Translations by native speakers are welcome as an issue or pull request.

## [14.4.1] — 2026-11-02

### Changed
- **Reloads on login are automatic again** — When locks applied while loading the world need a reload, everyone is reloaded automatically, GMs and other lock managers included, with no option to cancel or postpone. Lock changes made while you're already playing still ask lock managers first. If the same locks would need a reload again right after reloading, the module stops instead of reloading over and over.

### Fixed
- **Lock changes reach everyone right away** — Changing a lock now updates every connected client immediately, as described. Before, nobody else saw the change until they reloaded: players kept their old values, and the GM didn't see locks changed by a player or Assistant GM with the *Modify Configuration Settings* permission (or by another GM). After updating the module, restart the world once so Foundry picks up the change.
- **Reload prompt and lock prompt at the same time** — When you save a locked setting that needs a reload, the question whether to update the lock now comes first, and Foundry's reload prompt follows once you've answered. Before, both opened together, and reloading straight away could lose the lock change.

## [14.4.0] — 2026-11-02
### Added
- The module is now available in German, French, Spanish, Italian, Brazilian Portuguese, Japanese, Polish and Czech.

## [14.3.2] — 2026-10-31

### Fixed
- **"Applied 2 locks" on every load** — Locked controls whose action also has fixed, non-editable keys (for example some core controls) no longer count as changed every time you log in, so the notice only shows when a lock really changed your settings. Clients that were affected get their key bindings tidied up once on their next load.
- **Dropdown values edited in the Lock Manager** — Choosing a numeric option from a dropdown in the Lock Manager no longer makes the lock look changed on every load. For players this could also mean a reload on every login when the setting needs one.
- **Editing a suggested value in the Lock Manager** — Changing a suggested value no longer changes the GM's own setting. As described, only "Locked for everyone" applies to the GM. Editing a value that is locked for everyone now also asks you to reload when that setting needs it.
- **Cancelling an import** — Closing the file picker without choosing a file no longer leaves the import waiting.
- **Key names** — Locked key bindings are shown the same way as in Configure Controls (for example ⌘ on macOS).

## [14.3.1] — 2026-10-28

### Changed
- **Lock picker order** — The menu now lists Unlocked, Locked for everyone, Locked for players, then Suggested value.

### Fixed
- **Lock picker scrolling** — All options in the lock picker are visible at once; you no longer have to scroll the menu.

## [14.3.0] — 2026-10-28

### Added
- **Users who can modify settings can manage locks** — Anyone with Foundry's *Modify Configuration Settings* permission can now use Nik's Settings Locks, whatever their role. This is on by default; turn off **Allow Users Who Can Modify Settings** in the module settings to go back to role-only access.
  - Assistant GMs have this permission by default, so they can now manage locks even if the minimum role is set to Game Master.
  - Lock managers aren't affected by suggested values or player locks. If you give this permission to regular players, consider turning the setting off.

## [14.2.0] — 2026-10-26

### Added
- **Lock picker** — Clicking a lock icon (in Configure Settings, Configure Controls or the Lock Manager) now opens a small menu listing every lock option with a short explanation, with the current one ticked. No more clicking through states or remembering right-click order. The icons can also be reached and opened with the keyboard (Tab, then Enter or Space).
- **Locked for players** — A new lock option (blue user-lock icon) that keeps players on a value while the GM keeps their own personal setting. Changing your own setting as GM doesn't change what players get.
- **Set players' locked controls from your own** — In the Lock Manager, controls that are locked for players have a button that copies your current key bindings into the lock.
- **Carolingian UI conflict warning** — If Carolingian UI's "Enable client settings lock for core and other modules" is turned on, GMs see a banner in Configure Settings and the Lock Manager with a one-click button to turn it off (followed by a reload prompt). Carolingian's duplicate lock icons are hidden for GMs while the banner is shown.

### Changed
- **Clearer names and icons** — Soft Lock is now **Suggested value** (pin icon), Hard Lock is now **Locked for everyone** (lock icon), and the new option is **Locked for players** (user-lock icon). Each option has its own icon shape, not just its own colour. Existing locks keep working unchanged.
- **Switching lock options keeps the locked value** — Locking an unlocked item uses your current value. Changing an existing lock to another option keeps its locked value; switching to "Locked for everyone" applies that value to you as well.
- **Changing something locked for everyone now asks first** — If you change a setting or control that is locked for everyone (for example from a sub-menu or another module), you're asked whether to update it for everyone or undo your change. Before, the new value silently went to every player.
- **GMs no longer receive suggested values** — Suggested values are applied to players only. GMs, including co-GMs, keep their own values.
- **No surprise reloads for GMs** — When a lock change needs a reload on a GM's client (for example after importing locks), the GM is asked first instead of being reloaded automatically.
- **Clearer update prompt** — The prompt after changing locked items now shows the old and new value for each item.

### Fixed
- **Trusted Player lock managers** — If the minimum role for managing locks is set to Trusted Player, those users can now open the Lock Manager and save lock changes (a GM must be logged in). Before, their changes failed with a permission error.
- **Re-send message** — Re-sending suggested values (formerly "Re-enforce Soft Locks") now correctly says connected players get them right away, not only on their next login.
- **Multiple GMs** — Co-GMs and Assistant GMs now receive lock changes live, and their open Lock Manager windows update.
- **Open Configure Settings windows keep unsaved edits** — When the GM changes a lock, other users' open Configure Settings windows update their lock icons and locked values without discarding changes they haven't saved.
- **Importing locks** — Imported locks take effect immediately, without a reload.
- **Removing locks** — Clearing all locks or removing the last lock now unblocks settings immediately instead of after a reload, and settings re-enable as soon as a lock is removed.
- **Settings with custom inputs** — Lock icons now also appear on settings that use special inputs such as color or range pickers.
- **Light apps on a dark interface** — Lock icons and the Lock Manager are readable when Core Interface is dark and Core Apps is light (and vice versa).
- **Clearer message for players** — Trying to change a setting locked for players now says the GM has locked it for players.

## [14.1.0] — 2026-08-01

### Added
- **Hidden Settings Filter in Lock Manager** — Added a "Show hidden only" toggle checkbox to the Lock Manager toolbar. This filters the list to display only module and core settings that are registered with `config: false` (settings managed via sub-menus or custom UIs rather than standard Game Settings). Combines with search text, lock status, and type filters. State is preserved across window re-renders.

## [14.0.9] — 2026-07-31

### Fixed
- **Lock Manager Layout & Scrolling** — Resolved issue where table content exceeded the window boundary without triggering vertical scrollbars. Configured the Lock Manager container with flexbox height constraints and `min-height: 0` so the table wrapper scrolls smoothly. Unified the main locks list and orphaned locks section inside a single scrollable container to eliminate static dual-list splits.
- **Lock Manager Search Filtering** — Search queries are now tokenized by whitespace, allowing multi-term matching (e.g. searching "core audio"). Expanded the search index to include setting descriptions (hints), lock keys, namespaces, and lock status ("soft", "hard", "locked", "unlocked").
- **Search Clear Support** — Added listener support for browser search input clear events.

## [14.0.8] — 2026-07-13

### Fixed
- **Soft Lock Updates Not Syncing** — When the GM modifies a setting or keybinding that is currently locked via the standard settings menus or the Lock Manager, the new value is now automatically recorded into the world lock store so it applies to players.
- **Soft Lock Update Prompt** — Added an interactive popup when the GM batch-edits multiple soft-locked settings. The GM can selectively choose whether each changed setting updates the global soft lock for players, or remains purely local.


## [14.0.7] — 2026-06-19

### Added
- **Configurable Minimum Role** — New world setting to control which user role can view and manage locks. Options are Game Master (default), Assistant Game Master, and Trusted Player. Higher roles are always included — for example, selecting Trusted Player also grants access to Assistant GMs and Game Masters. The setting requires a reload to take effect and can only be changed by a Game Master.

## [14.0.6] — 2026-06-19

### Fixed
- **Lock Manager scroll/filter reset** — Toggling a lock in the Lock Manager no longer resets the scroll position, filter text, "show locked only" checkbox, or type filter. All UI state is now preserved across re-renders.

## [14.0.5] — 2026-06-18

### Added
- **Forced reload for reload-required locks** — When locked settings that require a page reload are applied, the client now automatically reloads after a brief notification instead of just warning the user.

## [14.0.4] — 2026-06-18

### Fixed
- **Permission error with world-scoped settings** — Added scope guards to the enforcement wrapper and hard-lock set. If a world-scoped setting key ever ended up in the lock map (e.g. via JSON import), the wrapper could attempt to write the lock value from a non-GM client, causing a `"User lacks permission to update Setting"` error. The wrapper now verifies scope before intervening and silently passes through any write to a non-client-scoped setting.

## [14.0.3] — 2026-06-17

### Added
- **Hidden/Menu Settings in Lock Manager** — Settings that are managed through sub-menus (e.g. core interface settings, AV configuration) now appear in the Lock Manager. These were previously excluded because they don't show up in the main Settings Configuration window. A small `MENU` tag indicates which settings come from sub-menus. The module's own internal settings remain excluded.
- **Type Filter Buttons** — The Lock Manager toolbar now has segmented filter buttons (All / ⚙️ Settings / ⌨️ Controls) to quickly narrow the list to only settings or only keybinding controls. Works in combination with the text search and "Show locked only" filters.

## [14.0.2] — 2026-06-15

### Fixed
- **Socket listener registered too early** — Moved socket listener registration from the `init` hook to `ready`, where `game.socket` is guaranteed to be available.
- **GM self-notification** — The GM no longer receives their own "Locks have been updated by the GM" notification when changing locks. Socket listener now skips re-application for the GM sender.
- **Filter checkbox ignored** — The "Show locked only" checkbox in the Lock Manager was silently ignored due to an incorrect default parameter. Now works correctly.
- **innerHTML with user strings** — Setting names and hints in the Lock Manager are now set via `textContent` instead of `innerHTML`, preventing potential HTML injection from module-provided strings.
- **Import validation** — Imported lock entries are now validated to have a valid type (`soft` or `hard`). Invalid entries are skipped with a console warning.
- **Soft lock cleanup** — Removing a lock now also cleans up the corresponding soft-lock revision entry from localStorage, preventing stale data buildup.

### Improved
- **V14 DataField support** — The Lock Manager type resolver now handles V14 `DataField` types (`BooleanField`, `NumberField`, `StringField`, `ObjectField`, `ArrayField`, `ColorField`) alongside classic constructor types.
- **Object/Array value editing** — Settings of type `Object` or `Array` now display as a JSON textarea in the Lock Manager instead of showing `[object Object]`.
- **Deep equality** — Value comparison now uses `foundry.utils.objectsEqual()` (V14+) for order-independent object comparison, falling back to `JSON.stringify` only when unavailable.
- **Safer app re-rendering** — Socket updates now use `foundry.applications.instances` (V14) to find and re-render open config windows instead of class-level `.instances()` which may not exist.
- **Race condition guard** — Lock cycling in the Lock Manager now uses an in-progress flag to prevent rapid double-clicks from causing stale reads.
- **Empty state** — The Lock Manager now shows a "No lockable items match your filter" message when filtering yields no results.
- **Removed unused i18n keys** — Cleaned up localization keys that were defined but never referenced in code (`LockSet`, `LockRemoved`, `GMOnly`, `Export.DialogTitle`).
- **Module description** — Updated `module.json` description to mention keybinding controls alongside settings.

## [14.0.1] — 2026-06-15

### Added
- **Keybinding (Controls) Lock Support** — Lock keybinding configurations the same way as settings. Lock icons appear in the Configure Controls window with the same click/right-click cycling.
- **Lock Manager: Keybinding Entries** — The Lock Manager now lists both settings and keybindings. A new Type column with ⚙️/⌨️ icons distinguishes between them. Keybinding values display as key combo badges (e.g. `Ctrl + Shift + A`).
- **Orphaned Lock Detection** — The Lock Manager now detects locks that reference unregistered settings or controls (e.g. from uninstalled modules). An "Orphaned Locks" section appears at the bottom with individual and bulk delete options.
- **Re-enforce Soft Locks** — New button (in both Settings Config and Lock Manager) to re-publish all soft locks with a bumped revision, so players receive the GM's values again on their next login.
- **Clear All Locks** — New button to remove all locks at once, available in both the Settings Config module section and the Lock Manager toolbar.
- **GM Runtime Exemption** — GMs are no longer blocked by lock enforcement at runtime. Locks are still applied to GM clients on page load, but GMs can freely change settings and controls while managing locks.

### Changed
- **Proper Singular/Plural** — All notification messages now use correct singular and plural forms instead of `lock(s)`.
- **Localization** — Tooltip and notification strings updated to be generic (covering both settings and controls).

### Fixed
- **SettingsConfig Save Errors** — Resolved crashes when saving settings that were hard-locked, by using libWrapper (WRAPPER type) instead of manual monkey-patching for `ClientSettings.prototype.set`.

## [14.0.0] — 2026-06-11

### Added
- Initial release for Foundry VTT V14.
- **Hard Lock** 🔴 — Forces settings to the GM's value. Players cannot change them.
- **Soft Lock** 🟡 — Applies the GM's value once. Players may override permanently.
- **Inline Lock Icons** — Lock toggles in the Settings Configuration window.
- **Lock Manager** — Dedicated ApplicationV2 window for managing all locks with type-appropriate value editors.
- **Export / Import** — Save and restore lock configurations as JSON.
- **Live Enforcement** — Socket-based real-time lock broadcasting to all clients.
- **libWrapper Integration** — Safe method wrapping via lib-wrapper dependency.
