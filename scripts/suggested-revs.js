/**
 * Nik's Settings Locks — Suggested Value Tracking
 *
 * Remembers which revision of each suggested value ("soft" lock) already reached this player, so it's only applied
 * once and players can change it afterwards. The record is kept where the setting itself is kept:
 * - Client settings and keybindings: in the browser, per world (localStorage).
 * - User settings: with the user, in a user setting of this module, so the record follows the player to other browsers
 *   and two players on one browser don't share it.
 */

import { MODULE_ID, SETTING_SUGGESTED_REVS } from "./constants.js";
import { getLockMap } from "./lock-store.js";

/** Before 14.5.1 the revisions were stored once per browser, shared by every world. */
const LEGACY_KEY = `${MODULE_ID}.softLockRevs`;

/** localStorage is shared by every world on the server, and locks belong to a world. */
const _storageKey = () => `${MODULE_ID}.softLockRevs.${game.world.id}`;

/**
 * Whether a suggested value still has to be applied for this player.
 * @param {import("./lock-targets.js").SettingTarget|import("./lock-targets.js").KeybindingTarget} target
 * @param {number} rev
 * @returns {Promise<boolean>}
 */
export async function shouldApplySuggestion(target, rev) {
    const local = _readLocal();
    if (!target.perUser) return (local[target.lockKey] ?? 0) < rev;

    const known = _readUser()[target.lockKey];
    if (known !== undefined) return known < rev;
    if (local[target.lockKey] === undefined) return true;

    // Before 14.9.0 user settings were tracked in the browser too: move that entry to the user, once
    const moved = local[target.lockKey];
    await _writeUser(target.lockKey, moved);
    delete local[target.lockKey];
    _writeLocal(local);
    return moved < rev;
}

/**
 * Remember that a suggested value reached this player.
 * @param {import("./lock-targets.js").SettingTarget|import("./lock-targets.js").KeybindingTarget} target
 * @param {number} rev
 */
export async function markSuggestionApplied(target, rev) {
    if (target.perUser) return _writeUser(target.lockKey, rev);
    _writeLocal({ ..._readLocal(), [target.lockKey]: rev });
}

function _readUser() {
    return game.settings.get(MODULE_ID, SETTING_SUGGESTED_REVS) ?? {};
}

async function _writeUser(lockKey, rev) {
    await game.settings.set(MODULE_ID, SETTING_SUGGESTED_REVS, { ..._readUser(), [lockKey]: rev });
}

/** @returns {Record<string, number>} */
function _readLocal() {
    try {
        const raw = localStorage.getItem(_storageKey());
        return raw ? JSON.parse(raw) : _migrateLegacy();
    } catch {
        return {};
    }
}

function _writeLocal(revs) {
    try {
        localStorage.setItem(_storageKey(), JSON.stringify(revs));
    } catch {
        // Storage unavailable: the suggested value is offered again on the next load
    }
}

/**
 * Build this world's record from the old one shared by all worlds, on the first load after updating.
 * Without it, every player would get every suggested value again and lose the changes they made.
 * Only entries that fit this world's suggested values are taken: a revision above the lock's own came from another
 * world, and skipping it lets that suggested value reach the player once, which the shared record wrongly prevented.
 * The old record is kept for the other worlds.
 */
function _migrateLegacy() {
    const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "{}") ?? {};
    const map = getLockMap();
    const revs = {};
    for (const [key, rev] of Object.entries(legacy)) {
        const lock = map[key];
        if (lock?.type === "soft" && Number.isFinite(rev) && rev <= (lock.rev ?? 0)) revs[key] = rev;
    }
    _writeLocal(revs);
    return revs;
}
