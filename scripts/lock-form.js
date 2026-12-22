/**
 * Nik's Settings Locks — Lock State in Foundry's Forms
 *
 * Lock icons and blocked inputs for the form groups of Configure Settings and Configure Controls.
 */

import { getLockMap, canManageLocks } from "./lock-store.js";
import { createLockIcon, updateLockIcon, bindLockPicker, changeLockType } from "./lock-picker.js";

/**
 * Add the lock icon to a form group and block its inputs if they're locked for this user.
 * @param {HTMLElement} group
 * @param {string} lockKey
 * @param {object} map  The lock map
 */
export function decorateGroup(group, lockKey, map) {
    const lock = map[lockKey] ?? null;
    if (!group.querySelector(".nsl-lock-icon")) {
        const icon = createLockIcon(lockKey, lock, canManageLocks());
        // Configure Controls uses <span class="label"> instead of <label>
        (group.querySelector("label, span.label") ?? group).prepend(icon);
    }
    _applyLockState(group, lock);
}

/**
 * Let lock managers change locks with the icons in a window. Safe to call on every render.
 * @param {HTMLElement} html
 * @param {(group: HTMLElement|null, lockKey: string) => {value?: *, error?: string}} [getShownValue]
 *        The value the window currently shows for an item, to lock instead of the saved one
 */
export function bindGroupPicker(html, getShownValue) {
    if (!canManageLocks()) return;
    bindLockPicker(html, async (icon, type) => {
        const lockKey = icon.dataset.lockKey;
        const group = icon.closest(".form-group");
        const { value, error } = getShownValue?.(group, lockKey) ?? {};
        if (error && type && !getLockMap()[lockKey]) {
            ui.notifications.warn(error);
            return;
        }
        if (!await changeLockType(lockKey, type, value)) return;
        // The input shows a changed value once the locks are applied (LOCKS_CHANGED_HOOK)
        if (group) refreshGroup(group, icon, getLockMap());
    });
}

/**
 * Show a form group's current lock.
 * @param {HTMLElement} group
 * @param {HTMLElement} icon  Its lock icon
 * @param {object} map        The lock map
 */
export function refreshGroup(group, icon, map) {
    const lock = map[icon.dataset.lockKey] ?? null;
    updateLockIcon(icon, lock, canManageLocks());
    _applyLockState(group, lock);
}

/**
 * Block or unblock a form group's inputs: "hard" for all users, "player" for non-managers only.
 * The class adds an overlay that blocks the mouse, and inert keeps the keyboard out. The inputs are not disabled,
 * so they're still part of the submitted form data.
 */
function _applyLockState(group, lock) {
    const locked = lock?.type === "hard" || (lock?.type === "player" && !canManageLocks());
    group.classList.toggle("nsl-hard-locked", locked);
    for (const fields of group.querySelectorAll(".form-fields")) fields.inert = locked;
}
