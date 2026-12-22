/**
 * Nik's Settings Locks — Enforcer
 *
 * Client-side enforcement logic. Responsibilities:
 * 1. On "ready": apply all locked values from the world lock map.
 * 2. Runtime: wrap ClientSettings.prototype.set and
 *    ClientKeybindings.prototype.set to block hard-locked changes.
 * 3. Lock map changes (onChange of the world setting, on every client): re-apply the locks.
 */

import { MODULE_ID, KB_PREFIX, KEYBINDINGS_SETTING, LOCKS_CHANGED_HOOK } from "./constants.js";
import { getLockMap, getLock, changeLocks, canManageLocks, diffLockKeys } from "./lock-store.js";
import { getTarget, toPlain } from "./lock-targets.js";
import { shouldApplySuggestion, markSuggestionApplied } from "./suggested-revs.js";
import { formatLogValue } from "./lock-log.js";

/** Lock keys being written right now (with the number of writes); their writes skip the set() wrappers. */
const _bypassKeys = new Map();

/** Lock applications run one after another, so two quick lock changes never interleave their writes. */
let _applyQueue = Promise.resolve();

/** The lock map as of the last lock map change this client handled; null until the world is ready. */
let _knownLockMap = null;

/** sessionStorage key holding the lock keys that forced the last reload on load (see _isReloadLoop). */
const RELOAD_GUARD_KEY = `${MODULE_ID}.loadReloadKeys`;

/**
 * Batching for the lock manager's own changes to items with a suggested value or locked for everyone: they update
 * the lock directly, and a whole form save is written to the lock map once.
 * @type {Map<string, {type: string, value: *}>}
 */
const _pendingLockUpdates = new Map();
let _lockUpdateTimeout = null;

/** Lock map writes for those changes that are in progress; a reload prompt waits for them (see _wrapReloadConfirm). */
const _lockUpdateWrites = new Set();

/** sessionStorage key holding the "Applied … locked item(s)" log of a load that forced a reload, shown again after it. */
const RELOAD_LOG_KEY = `${MODULE_ID}.reloadLog`;

/** The last "Applied … locked item(s)" log on this client, kept for a forced reload. */
let _lastAppliedLog = null;

/** The reload prompt currently shown, so a second request joins it instead of stacking another. */
let _reloadConfirm = null;

/**
 * Queue an update of a lock's value after the lock manager changed their own value of a locked item.
 * @param {"soft"|"hard"} type
 * @param {string} key    The lock key
 * @param {*} value       The lock manager's new value
 */
function _queueLockUpdate(type, key, value) {
    _pendingLockUpdates.set(key, { type, value });
    if (_lockUpdateTimeout !== null) clearTimeout(_lockUpdateTimeout);
    _lockUpdateTimeout = setTimeout(() => {
        const updates = new Map(_pendingLockUpdates);
        _pendingLockUpdates.clear();
        _lockUpdateTimeout = null;
        const write = _writeLockUpdates(updates)
            .catch(err => console.error(`${MODULE_ID} | Failed to update locks:`, err))
            .finally(() => _lockUpdateWrites.delete(write));
        _lockUpdateWrites.add(write);
    }, 100);
}

/**
 * Write queued lock value updates in one save.
 * Every client applies the saved locks, so players get the new value right away (a suggested value as a new
 * revision, so it reaches players who changed theirs too).
 * @param {Map<string, {type: string, value: *}>} updates
 */
async function _writeLockUpdates(updates) {
    const set = {};
    // A lock that was removed or changed to another type meanwhile is left alone
    for (const [key, { type, value }] of updates) set[key] = { value, expect: type };

    let changed;
    try {
        changed = await changeLocks({ set });
    } catch (err) {
        // A value locked for everyone binds the lock manager too: put it back when the lock couldn't be updated
        for (const [key, { type }] of updates) if (type === "hard") await applyLock(key);
        throw err;
    }

    const notify = (type, message) => {
        const names = changed.filter(key => updates.get(key)?.type === type).map(key => getTarget(key).name);
        if (names.length) ui.notifications.info(game.i18n.format(message, { names: names.join(", ") }));
    };
    notify("soft", "NSL.Notifications.SoftLockValueUpdated");
    notify("hard", "NSL.Notifications.HardLockValueUpdated");
}

/**
 * Resolve once no lock value update is queued or being written.
 */
async function _lockUpdatesSettled() {
    while (_lockUpdateTimeout !== null || _lockUpdateWrites.size) {
        if (_lockUpdateWrites.size) await Promise.allSettled([..._lockUpdateWrites]);
        else await new Promise(resolve => setTimeout(resolve, 50));
    }
}

// ---------------------------------------------------------------------------
//  Public API
// ---------------------------------------------------------------------------

/**
 * Register the libWrapper wrappers. Call during "init" hook.
 * Locks are applied later, on "ready" and whenever the lock map changes.
 */
export function initEnforcer() {
    _wrapSettingsSet();
    _wrapKeybindingsSet();
    _wrapReloadConfirm();
}

/**
 * React to a change of the lock map world setting. `onChange` handler, runs on every client including the one
 * that saved the map, whoever saved it (a lock manager, the GM on a Trusted Player's behalf, a macro, another module).
 * Re-applies the locks, then fires LOCKS_CHANGED_HOOK so open windows update in place.
 * @param {string} [userId]  The user who changed the locks
 */
export function onLockMapChanged(userId) {
    if (!game.ready || _knownLockMap === null) return;
    const map = getLockMap();
    const lockKeys = diffLockKeys(_knownLockMap, map);
    _knownLockMap = map;
    if (!lockKeys.size) return;

    // The user who made the change already sees it; the "locks applied" notification is for everyone else
    applyLocks({ notify: userId !== game.userId })
        .then(changedKeys => {
            Hooks.callAll(LOCKS_CHANGED_HOOK, changedKeys, lockKeys);
            // ControlsConfig keeps its pending edits across renders, so a re-render is safe
            if ([...lockKeys].some(key => key.startsWith(KB_PREFIX))) _rerenderControlsConfigs();
        })
        .catch(err => console.error(`${MODULE_ID} | Failed to apply changed locks:`, err));
}

/**
 * Apply all locks from the world lock map to this client.
 * Called on "ready" and when the lock map changes. Runs after any lock application still in progress.
 * @param {object} [options]
 * @param {boolean} [options.onLoad=false]  Applying on world load: a needed reload happens right away for everyone
 * @param {boolean} [options.notify=true]   Show a notification when locks changed this client's values
 * @returns {Promise<Set<string>>} The lock keys whose values were changed on this client
 */
export function applyLocks(options = {}) {
    if (options.onLoad) _knownLockMap = getLockMap();
    return _enqueue(() => _applyLocks(options));
}

/**
 * Run a lock application after the ones already queued.
 * @param {() => Promise<*>} task
 * @returns {Promise<*>}
 */
function _enqueue(task) {
    const run = _applyQueue.then(task);
    _applyQueue = run.catch(() => {});
    return run;
}

async function _applyLocks({ onLoad = false, notify = true } = {}) {
    const map = getLockMap();
    const entries = Object.entries(map);
    const changedKeys = new Set();

    // The console is cleared by a forced reload: show what the load before it changed
    if (onLoad) _showLogFromBeforeReload();
    _lastAppliedLog = null;

    if (!entries.length) {
        if (onLoad) _clearReloadLoopGuard();
        return changedKeys;
    }

    let needsReload = false;
    const changeLines = [];

    for (const [lockKey, lock] of entries) {
        const previous = getTarget(lockKey).readPlain();
        const result = await _applyLockEntry(lockKey, lock);
        if (result.applied) {
            changedKeys.add(lockKey);
            changeLines.push(`${lockKey} (${lock.type} lock): ${formatLogValue(lockKey, previous)} → ${formatLogValue(lockKey, lock.value)}`);
        }
        if (result.needsReload) needsReload = true;
    }

    const applied = changedKeys.size;
    if (applied > 0) {
        _lastAppliedLog = `${MODULE_ID} | Applied ${applied} locked item(s):\n  ${changeLines.join("\n  ")}`;
        console.log(_lastAppliedLog);
    }
    if (applied > 0 && notify) {
        const localeKey = applied === 1 ? "NSL.Notifications.LocksAppliedOne" : "NSL.Notifications.LocksAppliedMany";
        ui.notifications?.info(game.i18n.format(localeKey, { count: applied }));
    }

    if (onLoad && !needsReload) _clearReloadLoopGuard();
    if (needsReload && onLoad && _isReloadLoop(changedKeys)) {
        console.error(`${MODULE_ID} | The same locks needed a reload again after reloading; not reloading to avoid a loop.`, [...changedKeys]);
    } else if (needsReload) _handleReload({ force: onLoad });
    return changedKeys;
}

/**
 * Apply a single lock from the world lock map to this client.
 * Used to put a value back when updating a lock that is locked for everyone failed.
 * @param {string} lockKey  "namespace.key" or "kb:namespace.action"
 * @returns {Promise<boolean>} Whether the value was changed on this client
 */
export function applyLock(lockKey) {
    return _enqueue(async () => {
        const lock = getLock(lockKey);
        if (!lock) return false;
        const result = await _applyLockEntry(lockKey, lock);
        if (result.needsReload) _handleReload();
        return result.applied;
    });
}

// ---------------------------------------------------------------------------
//  Lock Application Helpers
// ---------------------------------------------------------------------------

/**
 * Apply one lock to this client.
 * "Locked for everyone" binds every user. The other types only bind players: managers keep personal values.
 * @param {string} lockKey
 * @param {{type: string, value: *, rev: number}} lock
 * @returns {Promise<{applied: boolean, needsReload: boolean}>}
 */
async function _applyLockEntry(lockKey, lock) {
    const { type, value, rev } = lock;
    const unchanged = { applied: false, needsReload: false };
    const target = getTarget(lockKey);
    if (!target.lockable || !target.writable) return unchanged;
    if (type !== "hard" && canManageLocks()) return unchanged;
    if (!target.isUsable(value)) {
        console.warn(`${MODULE_ID} | The lock on ${lockKey} has no usable value and is ignored. Set its value again in the Lock Manager.`);
        return unchanged;
    }

    try {
        if (type === "soft" && !await shouldApplySuggestion(target, rev)) return unchanged;
        const applied = !target.equals(target.read(), value);
        if (applied) await _withBypass(lockKey, () => target.write(value));
        if (type === "soft") {
            await markSuggestionApplied(target, rev)
                .catch(err => console.warn(`${MODULE_ID} | Failed to remember the suggested value of ${lockKey}:`, err));
        }
        return { applied, needsReload: applied && target.requiresReload };
    } catch (err) {
        console.warn(`${MODULE_ID} | Failed to apply the ${type} lock on ${lockKey}:`, err);
        return unchanged;
    }
}

/**
 * Whether the locks applied on this load are the same ones that forced the previous reload in this tab,
 * i.e. their values didn't stick and reloading again would loop. Remembers this load's keys otherwise.
 * @param {Set<string>} changedKeys
 * @returns {boolean}
 */
function _isReloadLoop(changedKeys) {
    const keys = JSON.stringify([...changedKeys].sort());
    try {
        if (sessionStorage.getItem(RELOAD_GUARD_KEY) === keys) {
            sessionStorage.removeItem(RELOAD_GUARD_KEY);
            return true;
        }
        sessionStorage.setItem(RELOAD_GUARD_KEY, keys);
    } catch {
        // Storage unavailable: reload anyway
    }
    return false;
}

/**
 * Forget the keys of the last forced reload (a load that needed none ends any loop).
 */
function _clearReloadLoopGuard() {
    try {
        sessionStorage.removeItem(RELOAD_GUARD_KEY);
    } catch {
        // Storage unavailable
    }
}

/**
 * Log again what the locks changed on the load before a forced reload, which cleared the console.
 */
function _showLogFromBeforeReload() {
    let log;
    try {
        log = sessionStorage.getItem(RELOAD_LOG_KEY);
        sessionStorage.removeItem(RELOAD_LOG_KEY);
    } catch {
        return;
    }
    if (log) console.log(`${MODULE_ID} | Before the last reload:\n${log}`);
}

/**
 * Handle a lock that changed a setting which requires a reload.
 * Players are reloaded automatically; managers are asked first so they never lose work,
 * except on world load (`force`), where there is no work to lose and everyone is reloaded.
 * @param {object} [options]
 * @param {boolean} [options.force=false]  Reload without asking, also for managers
 */
function _handleReload({ force = false } = {}) {
    if (canManageLocks() && !force) {
        foundry.applications.settings.SettingsConfig.reloadConfirm({ world: false });
        return;
    }
    ui.notifications?.warn(game.i18n.localize("NSL.Notifications.ReloadForcing"));
    if (_lastAppliedLog) {
        try {
            sessionStorage.setItem(RELOAD_LOG_KEY, _lastAppliedLog);
        } catch {
            // Storage unavailable: the log is lost with the reload
        }
    }
    setTimeout(() => window.location.reload(), 1500);
}

// ---------------------------------------------------------------------------
//  Internals — Wrappers
// ---------------------------------------------------------------------------

/**
 * Write a value without going through the set() wrappers' checks.
 * Only this key is let through, so other writes made meanwhile are still checked.
 * @param {string} lockKey  "namespace.key" or "kb:namespace.action"
 * @param {() => Promise<*>} write
 */
async function _withBypass(lockKey, write) {
    _bypassKeys.set(lockKey, (_bypassKeys.get(lockKey) ?? 0) + 1);
    try {
        return await write();
    } finally {
        const left = _bypassKeys.get(lockKey) - 1;
        if (left) _bypassKeys.set(lockKey, left);
        else _bypassKeys.delete(lockKey);
    }
}

/**
 * Write a new value of a setting or keybinding, as far as its lock allows it.
 * The lock is read on every call rather than cached, so settings that a module registers late are protected too.
 * @param {string} lockKey
 * @param {*} value                          The new value; undefined resets to the default
 * @param {(value: *) => Promise<*>} write   Calls the original set()
 */
async function _guardedWrite(lockKey, value, write) {
    if (_bypassKeys.has(lockKey)) return write(value);
    const lock = getLock(lockKey);
    if (!lock) return write(value);
    const target = getTarget(lockKey);
    if (!target.lockable) return write(value);

    if (canManageLocks()) {
        // Player locks: the manager's value is personal, nothing to do.
        // Suggested values and values locked for everyone follow the manager's change (see _queueLockUpdate).
        if (lock.type === "player") return write(value);
        const previous = target.readPlain();
        const result = await write(value);
        // Compare what was stored: `value` can be undefined (reset) or in another form.
        // Saving Configure Settings sets every setting in the form, changed or not: only actual changes count
        const current = target.readPlain();
        if (!target.equals(current, lock.value) && !target.equals(current, previous)) _queueLockUpdate(lock.type, lockKey, current);
        return result;
    }

    if (lock.type === "soft" || !target.isUsable(lock.value)) return write(value);
    if (target.equals(value === undefined ? target.defaultValue : value, lock.value)) return write(value);

    const notifKey = lock.type === "player" ? "NSL.Notifications.PlayerLockBlocked" : "NSL.Notifications.HardLockBlocked";
    ui.notifications.warn(game.i18n.format(notifKey, { name: target.name }));
    return write(lock.value);
}

/**
 * Wrap ClientSettings.prototype.set to block locked setting changes.
 */
function _wrapSettingsSet() {
    libWrapper.register(MODULE_ID, "foundry.helpers.ClientSettings.prototype.set", async function (wrapped, namespace, key, value, ...rest) {
        const settingKey = `${namespace}.${key}`;
        // "Reset Defaults" in Configure Controls writes the stored keybindings directly instead of each keybinding
        if (settingKey === KEYBINDINGS_SETTING && !_bypassKeys.has(settingKey)) value = _keepLockedKeybindings(value);
        return _guardedWrite(settingKey, value, v => wrapped(namespace, key, v, ...rest));
    }, "WRAPPER");
}

/**
 * Wrap ClientKeybindings.prototype.set to block locked keybinding changes.
 */
function _wrapKeybindingsSet() {
    libWrapper.register(MODULE_ID, "foundry.helpers.interaction.ClientKeybindings.prototype.set", async function (wrapped, namespace, action, bindings, ...rest) {
        // The original stores the keybinding in KEYBINDINGS_SETTING; the lock was already checked here
        return _guardedWrite(`${KB_PREFIX}${namespace}.${action}`, bindings,
            b => _withBypass(KEYBINDINGS_SETTING, () => wrapped(namespace, action, b, ...rest)));
    }, "WRAPPER");
}

/**
 * Put the bindings that are locked for this user into a value for all stored keybindings.
 * @param {object} [stored]  Stored bindings by action; undefined resets all to their defaults
 * @returns {object}
 */
function _keepLockedKeybindings(stored) {
    if (stored !== undefined && foundry.utils.getType(stored) !== "Object") return stored;
    const isManager = canManageLocks();
    const result = { ...stored };
    for (const [lockKey, lock] of Object.entries(getLockMap())) {
        if (!lockKey.startsWith(KB_PREFIX) || lock.type === "soft" || (isManager && lock.type === "player")) continue;
        const target = getTarget(lockKey);
        if (target.lockable && target.writable && target.isUsable(lock.value)) result[target.key] = toPlain(lock.value);
    }
    return result;
}

/**
 * Wrap SettingsConfig.reloadConfirm so Foundry's reload prompt waits until the lock updates are saved.
 * Saving Configure Settings sets the values (which queues the lock updates) and then asks to reload right away;
 * reloading before the lock map was saved would lose the lock change.
 * A second reload request (e.g. from _handleReload) joins the open prompt.
 */
function _wrapReloadConfirm() {
    libWrapper.register(MODULE_ID, "foundry.applications.settings.SettingsConfig.reloadConfirm", async function (wrapped, options = {}, ...rest) {
        await _lockUpdatesSettled();
        if (_reloadConfirm && (_reloadConfirm.world || !options.world)) return _reloadConfirm.promise;
        const entry = { promise: wrapped(options, ...rest), world: !!options.world };
        _reloadConfirm = entry;
        try {
            return await entry.promise;
        } finally {
            if (_reloadConfirm === entry) _reloadConfirm = null;
        }
    }, "MIXED"); // MIXED: a request that joins the open prompt returns its promise without calling the original
}

/**
 * Re-render every open Configure Controls window.
 */
function _rerenderControlsConfigs() {
    const ControlsConfig = foundry.applications.sidebar.apps.ControlsConfig;
    for (const app of foundry.applications.instances.values()) {
        if (app instanceof ControlsConfig && app.rendered) app.render();
    }
}
