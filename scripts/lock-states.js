/**
 * Nik's Settings Locks — Lock States
 *
 * How each lock type looks and is described, for all windows.
 */

/**
 * The lock states in menu order. `type` is the stored lock type (null = unlocked).
 * CSS classes (`nsl-unlocked`, `nsl-soft`, …) keep the internal type names.
 */
export const LOCK_STATES = [
    { type: null, cssClass: "nsl-unlocked", icon: "fa-solid fa-lock-open", label: "NSL.LockType.None", hint: "NSL.LockHint.None" },
    { type: "hard", cssClass: "nsl-hard", icon: "fa-solid fa-lock", label: "NSL.LockType.Hard", hint: "NSL.LockHint.Hard" },
    { type: "player", cssClass: "nsl-player", icon: "fa-solid fa-user-lock", label: "NSL.LockType.Player", hint: "NSL.LockHint.Player" },
    { type: "soft", cssClass: "nsl-soft", icon: "fa-solid fa-thumbtack", label: "NSL.LockType.Soft", hint: "NSL.LockHint.Soft" }
];

/**
 * @param {string|null|undefined} type
 * @returns {typeof LOCK_STATES[number]}
 */
export function getLockState(type) {
    return LOCK_STATES.find(s => s.type === (type ?? null)) ?? LOCK_STATES[0];
}
