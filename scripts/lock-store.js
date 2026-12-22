/**
 * Nik's Settings Locks — Lock Store
 *
 * Data layer for the lock map, a world setting: a plain object keyed by lock key ("namespace.key" for settings,
 * "kb:namespace.action" for keybindings) with entries
 *   { type: "soft"|"hard"|"player", value: any, rev: number }
 *
 * Locks are never saved as a whole map. Every change is described on its own (see LockChange) and sent to one client,
 * the "writer", which applies the changes one after another to the current map. Two lock managers changing different
 * locks at the same moment therefore can't undo each other's change.
 */

import {
    MODULE_ID, KB_PREFIX, LOCK_TYPES, SETTING_LOCK_MAP, SETTING_MIN_ROLE, SETTING_ALLOW_SETTINGS_MODIFY
} from "./constants.js";
import { getTarget, toPlain } from "./lock-targets.js";

/** User query (CONFIG.queries) that sends a lock change to the writer. */
export const QUERY_CHANGE_LOCKS = `${MODULE_ID}.changeLocks`;

/** How long to wait for the writer's answer, in milliseconds. */
const QUERY_TIMEOUT = 10000;

/** Lock changes this client saves run one after another. */
let _writeQueue = Promise.resolve();

/**
 * @typedef {object} LockChange
 * @property {Record<string, {type?: string, value?: *, expect?: string|null}>} [set]
 *   Locks to add or update. A missing `type` or `value` keeps the lock's current one; an entry that would end up
 *   without a type or value is skipped. With `expect`, the entry is skipped unless the lock still has that type.
 * @property {string[]|"all"} [remove]  Locks to remove
 * @property {boolean} [resend]         Give every suggested value a new revision, so players get it again
 */

// ---------------------------------------------------------------------------
//  Role Check
// ---------------------------------------------------------------------------

/**
 * Check whether the current user has permission to manage locks.
 * @returns {boolean}
 */
export function canManageLocks() {
    return canUserManageLocks(game.user);
}

/**
 * Check whether a user may manage locks: their role is at least the configured minimum role,
 * or (unless the GM turned it off) they have Foundry's "Modify Configuration Settings" permission.
 * Falls back to GM-only if the settings haven't been registered yet.
 * @param {User} user
 * @returns {boolean}
 */
export function canUserManageLocks(user) {
    if (!user) return false;
    let minRole = CONST.USER_ROLES.GAMEMASTER;
    let allowSettingsModify = false;
    try {
        minRole = game.settings.get(MODULE_ID, SETTING_MIN_ROLE);
        allowSettingsModify = game.settings.get(MODULE_ID, SETTING_ALLOW_SETTINGS_MODIFY);
    } catch {
        // Settings not yet registered — fall back to GM-only
    }
    if (user.role >= minRole) return true;
    return allowSettingsModify && user.can("SETTINGS_MODIFY");
}

// ---------------------------------------------------------------------------
//  Reading Locks
// ---------------------------------------------------------------------------

/**
 * A copy of the full lock map.
 * @returns {Record<string, {type: string, value: *, rev: number}>}
 */
export function getLockMap() {
    let map;
    try {
        map = foundry.utils.deepClone(game.settings.get(MODULE_ID, SETTING_LOCK_MAP) ?? {});
    } catch {
        return {};
    }
    for (const [key, lock] of Object.entries(map)) lock.value = getTarget(key).repair(lock.value);
    return map;
}

/**
 * A copy of the lock of a single item.
 * @param {string} lockKey
 * @returns {{type: string, value: *, rev: number}|null}
 */
export function getLock(lockKey) {
    let lock;
    try {
        lock = game.settings.get(MODULE_ID, SETTING_LOCK_MAP)?.[lockKey];
    } catch {
        return null;
    }
    if (!lock) return null;
    // Only this entry is cloned: the set() wrappers call this for every setting change
    lock = foundry.utils.deepClone(lock);
    lock.value = getTarget(lockKey).repair(lock.value);
    return lock;
}

/**
 * The keys whose lock entries differ between two lock maps (added, removed, or changed type, value or revision).
 * @param {object} before
 * @param {object} after
 * @returns {Set<string>}
 */
export function diffLockKeys(before, after) {
    const keys = new Set();
    for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
        const a = before?.[key];
        const b = after?.[key];
        if (!a || !b || a.type !== b.type || a.rev !== b.rev || !foundry.utils.equals(a.value, b.value)) keys.add(key);
    }
    return keys;
}

// ---------------------------------------------------------------------------
//  Changing Locks
// ---------------------------------------------------------------------------

/**
 * Lock an item, or replace its lock.
 * @param {string} lockKey
 * @param {"soft"|"hard"|"player"} type
 * @param {*} [value]  Without one, an existing lock keeps its value
 * @returns {Promise<boolean>} Whether the lock was saved
 */
export async function setLock(lockKey, type, value) {
    return (await changeLocks({ set: { [lockKey]: { type, value } } })).length > 0;
}

/**
 * Change the value of an existing lock.
 * @param {string} lockKey
 * @param {*} value
 * @returns {Promise<boolean>} False if the item isn't locked anymore
 */
export async function setLockValue(lockKey, value) {
    return (await changeLocks({ set: { [lockKey]: { value } } })).length > 0;
}

/**
 * Remove locks.
 * @param {string[]|"all"} keys
 */
export async function removeLocks(keys) {
    await changeLocks({ remove: keys });
}

/**
 * Send every suggested value to players again, also to those who changed it.
 * @returns {Promise<number>} The number of suggested values
 */
export async function resendSuggestedValues() {
    return (await changeLocks({ resend: true })).length;
}

/**
 * Save a lock change through the writer. Tells the user when it failed, and then rejects.
 * @param {LockChange} change
 * @returns {Promise<string[]>} The keys of the changed locks
 */
export async function changeLocks(change) {
    change = _plainChange(change);
    try {
        const writer = _getWriter();
        if (!writer) throw new Error(game.i18n.localize("NSL.Notifications.NoActiveGM"));
        if (writer.isSelf) return await _saveChange(change, game.userId);
        try {
            return await writer.query(QUERY_CHANGE_LOCKS, { change }, { timeout: QUERY_TIMEOUT });
        } catch (err) {
            // The writer didn't answer (e.g. a frozen tab): save it here if this user may
            if (!game.user.can("SETTINGS_MODIFY")) throw err;
            console.warn(`${MODULE_ID} | ${writer.name} didn't save the lock change, saving it directly:`, err);
            return await _saveChange(change, game.userId);
        }
    } catch (err) {
        ui.notifications.error(game.i18n.format("NSL.Notifications.SaveFailed", { error: err.message }));
        throw err;
    }
}

/**
 * Register the query handler that saves lock changes for other lock managers.
 * The querying user comes from the server, so it can be trusted.
 */
export function registerLockQuery() {
    CONFIG.queries[QUERY_CHANGE_LOCKS] = async ({ change } = {}, { user } = {}) => {
        if (!canUserManageLocks(user)) throw new Error("You are not allowed to manage settings locks.");
        _validateChange(change);
        return _saveChange(change, user.id);
    };
}

/**
 * The user whose client saves lock changes: the same one for everybody, the connected user with the highest role
 * who may save world settings.
 * @returns {User|null}
 */
function _getWriter() {
    return game.users.getDesignatedUser(user => user.active && user.can("SETTINGS_MODIFY"));
}

/**
 * Apply a change to the current lock map and save it, after the changes already waiting.
 * @param {LockChange} change
 * @param {string} userId  Who made the change
 * @returns {Promise<string[]>}
 */
function _saveChange(change, userId) {
    const run = _writeQueue.then(async () => {
        const before = getLockMap();
        const { map, changed } = applyChange(before, change);
        // The author travels with the update, so other clients don't take the writer for the author
        if (changed.length) await game.settings.set(MODULE_ID, SETTING_LOCK_MAP, map, { [MODULE_ID]: { userId } });
        return changed;
    });
    _writeQueue = run.catch(() => {});
    return run;
}

/**
 * Who changed the lock map, for its onChange handler.
 * @param {object} options  The update options
 * @param {string} userId   The user whose client saved it
 * @returns {string}
 */
export function getChangeAuthor(options, userId) {
    return options?.[MODULE_ID]?.userId ?? userId;
}

/**
 * Apply a change to a copy of a lock map.
 * @param {object} current
 * @param {LockChange} change
 * @returns {{map: object, changed: string[]}}
 */
export function applyChange(current, { set = {}, remove = [], resend = false }) {
    const map = { ...current };
    const changed = new Set();

    for (const key of remove === "all" ? Object.keys(map) : remove) {
        if (!(key in map)) continue;
        delete map[key];
        changed.add(key);
    }
    if (resend) {
        for (const [key, lock] of Object.entries(map)) {
            if (lock.type !== "soft") continue;
            map[key] = { ...lock, rev: nextRev(lock.rev) };
            changed.add(key);
        }
    }
    for (const [key, entry] of Object.entries(set)) {
        const lock = map[key];
        if (entry.expect !== undefined && entry.expect !== (lock?.type ?? null)) continue;
        const type = entry.type ?? lock?.type;
        const value = entry.value === undefined ? lock?.value : entry.value;
        if (!type || value === undefined) continue;
        map[key] = { type, value, rev: nextRev(lock?.rev) };
        changed.add(key);
    }
    return { map, changed: [...changed] };
}

/**
 * A new revision number for a lock, higher than any it had before.
 * Revisions are based on the time instead of counting up from the lock's last one: a removed lock has no last
 * revision, and players still have the revision of the suggested value they last got on record. A lock added
 * again with revision 1 would never reach them.
 * @param {number} [previousRev]
 * @returns {number}
 */
export function nextRev(previousRev) {
    return Math.max((previousRev ?? 0) + 1, Date.now());
}

/** A change with all values in their stored form. */
function _plainChange(change) {
    if (!change.set) return change;
    const set = {};
    for (const [key, entry] of Object.entries(change.set)) set[key] = { ...entry, value: toPlain(entry.value) };
    return { ...change, set };
}

/**
 * Whether a lock entry (from a file or another client) is well-formed.
 * @param {string} key
 * @param {{type?: string, value?: *}} entry
 */
export function isValidEntry(key, entry) {
    if (!key.includes(".") || foundry.utils.getType(entry) !== "Object") return false;
    if (entry.type !== undefined && !LOCK_TYPES.includes(entry.type)) return false;
    return !key.startsWith(KB_PREFIX) || entry.value === undefined || Array.isArray(entry.value);
}

/** Throws if a change from another client is malformed. */
function _validateChange(change) {
    if (foundry.utils.getType(change) !== "Object") throw new Error("Invalid lock change.");
    const { set = {}, remove = [] } = change;
    if (foundry.utils.getType(set) !== "Object" || (remove !== "all" && !Array.isArray(remove))) throw new Error("Invalid lock change.");
    for (const [key, entry] of Object.entries(set)) {
        if (!isValidEntry(key, entry)) throw new Error(`Invalid lock entry: ${key}`);
    }
}
