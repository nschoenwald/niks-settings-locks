/**
 * Nik's Settings Locks — Controls UI
 *
 * Injects lock toggle icons into the ControlsConfig (Configure Controls)
 * application for GM users, and shows lock indicators for players.
 */

import { KB_PREFIX, getLockMap, canManageLocks } from "./lock-store.js";
import { createLockIcon, updateLockIcon, bindLockPicker, changeLockType } from "./lock-picker.js";

// ---------------------------------------------------------------------------
//  Public API
// ---------------------------------------------------------------------------

/**
 * Initialize the controls UI hooks.
 */
export function initControlsUI() {
    // V14: the Configure Controls window is ControlsConfig (not KeybindingsConfig)
    Hooks.on("renderControlsConfig", (app, html) => _onRenderControls(app, html));
}

// ---------------------------------------------------------------------------
//  Hook Handler
// ---------------------------------------------------------------------------

/**
 * Called whenever the ControlsConfig renders.
 * Injects lock icons next to each keybinding action.
 */
function _onRenderControls(app, html) {
    if (!html || !html.querySelectorAll) return;

    const map = getLockMap();
    const isManager = canManageLocks();

    // V14 DOM: <div class="form-group" data-action-id="core.characterSheet">
    //            <span class="label">Toggle Character Sheet</span>
    //            <ul class="form-fields flexcol"> ... </ul>
    //          </div>
    const formGroups = html.querySelectorAll(".form-group[data-action-id]");

    for (const group of formGroups) {
        const actionKey = group.dataset.actionId;
        if (!actionKey || !game.keybindings.actions.has(actionKey)) continue;
        const lockKey = `${KB_PREFIX}${actionKey}`;
        _processFormGroup(group, lockKey, map, isManager);
    }

    // Lock picker for every lock icon in this window (bound once per window)
    if (isManager) bindLockPicker(html, (icon, type) => _onPickLock(icon, type));
}

/**
 * Process a single form-group: inject lock icon and apply disabling.
 */
function _processFormGroup(group, lockKey, map, isManager) {
    const lock = map[lockKey] ?? null;
    _injectLockIcon(group, lockKey, lock, isManager);

    // Disable inputs:
    // - "hard": disabled for ALL users
    // - "player": disabled for non-managers only
    _applyGroupLockState(group, lock, isManager);
}

/**
 * Disable or re-enable a keybinding form-group according to its lock.
 */
function _applyGroupLockState(group, lock, isManager) {
    const locked = lock?.type === "hard" || (!isManager && lock?.type === "player");
    group.classList.toggle("nsl-hard-locked", locked);
    // The overlay only blocks the mouse; inert keeps the keyboard out of the binding buttons too
    for (const fields of group.querySelectorAll(".form-fields")) fields.inert = locked;
}

// ---------------------------------------------------------------------------
//  Lock Icon Injection
// ---------------------------------------------------------------------------

/**
 * Inject a lock icon into a keybinding's form-group.
 */
function _injectLockIcon(group, lockKey, lock, isManager) {
    if (group.querySelector(".nsl-lock-icon")) return;

    const icon = createLockIcon(lockKey, lock, isManager);

    // V14 ControlsConfig uses <span class="label"> not <label>
    const label = group.querySelector("label") || group.querySelector("span.label");
    if (label) {
        label.prepend(icon);
    } else {
        group.prepend(icon);
    }
}

/**
 * Apply the lock type the GM picked for a keybinding.
 * The window is re-rendered once the locks are applied, which also shows bindings the lock changed.
 */
async function _onPickLock(icon, type) {
    const lockKey = icon.dataset.lockKey;
    if (!await changeLockType(lockKey, type)) return;

    const lock = getLockMap()[lockKey] ?? null;
    updateLockIcon(icon, lock, true);
    const group = icon.closest(".form-group");
    if (group) _applyGroupLockState(group, lock, true);
}
