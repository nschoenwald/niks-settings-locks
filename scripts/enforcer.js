/**
 * Nik's Settings Locks — Enforcer
 *
 * Client-side enforcement logic. Responsibilities:
 * 1. On "ready": apply all locked values from the world lock map.
 * 2. Runtime: wrap ClientSettings.prototype.set and
 *    ClientKeybindings.prototype.set to block hard-locked changes.
 * 3. Lock map changes (onChange of the world setting, on every client): re-apply the locks.
 */

import {
    MODULE_ID, KB_PREFIX,
    getLockMap, setLockMap, getLock, nextRev, shouldApplySoftLock, markSoftLockApplied,
    canManageLocks, getEditableBindings, diffLockKeys, LOCKS_CHANGED_HOOK
} from "./lock-store.js";
import { lockDisplayName } from "./format.js";
import { formatLogValue } from "./lock-log.js";

/** Lock keys whose value this module is writing right now; their writes skip the set() wrappers. */
const _bypassKeys = new Set();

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
 * Write queued lock value updates to the lock map in one save.
 * Every client applies the saved lock map, so players get the new value right away (a suggested value as a new
 * revision, so it reaches players who changed theirs too).
 * @param {Map<string, {type: string, value: *}>} updates
 */
async function _writeLockUpdates(updates) {
    const map = getLockMap();
    const updated = { soft: [], hard: [] };
    for (const [key, { type, value }] of updates) {
        // The lock was removed or changed to another type meanwhile: leave it alone
        if (map[key]?.type !== type) continue;
        map[key] = { type, value, rev: nextRev(map[key].rev) };
        updated[type].push(key);
    }
    if (!updated.soft.length && !updated.hard.length) return;

    try {
        await setLockMap(map);
    } catch (err) {
        // A value locked for everyone binds the lock manager too: put it back when the lock couldn't be updated
        for (const key of updated.hard) await applyLock(key);
        throw err;
    }

    const names = list => list.map(lockDisplayName).join(", ");
    if (updated.soft.length) ui.notifications.info(game.i18n.format("NSL.Notifications.SoftLockValueUpdated", { names: names(updated.soft) }));
    if (updated.hard.length) ui.notifications.info(game.i18n.format("NSL.Notifications.HardLockValueUpdated", { names: names(updated.hard) }));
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
 * @param {string} [userId]  The user who saved the lock map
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
        const previous = _currentValue(lockKey);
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
        return result.applied > 0;
    });
}

// ---------------------------------------------------------------------------
//  Lock Application Helpers
// ---------------------------------------------------------------------------

/**
 * This client's current value for a lock key, for the console log.
 * @param {string} lockKey  "namespace.key" or "kb:namespace.action"
 * @returns {*} The value, or undefined if it can't be read
 */
function _currentValue(lockKey) {
    try {
        if (lockKey.startsWith(KB_PREFIX)) return getEditableBindings(lockKey.slice(KB_PREFIX.length));
        const config = game.settings.settings.get(lockKey);
        if (!config || (config.scope !== "client" && config.scope !== "user")) return undefined;
        return game.settings.get(config.namespace, config.key);
    } catch {
        return undefined;
    }
}

/**
 * Apply one lock entry, dispatching to the setting or keybinding handler.
 * @returns {Promise<{applied: number, needsReload: boolean}>}
 */
async function _applyLockEntry(lockKey, lock) {
    if (lockKey.startsWith(KB_PREFIX)) {
        return { applied: await _applyKeybindingLock(lockKey, lock), needsReload: false };
    }
    return _applySettingLock(lockKey, lock);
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
//  Setting Lock Application
// ---------------------------------------------------------------------------

async function _applySettingLock(settingKey, lock) {
    const { type, value, rev } = lock;
    const [namespace, ...keyParts] = settingKey.split(".");
    const key = keyParts.join(".");

    const config = game.settings.settings.get(settingKey);
    if (!config) return { applied: 0, needsReload: false };
    if (config.scope !== "client" && config.scope !== "user") return { applied: 0, needsReload: false };

    const isPlayerLock = type === "player";
    const isHardLock = type === "hard";

    if (isHardLock || isPlayerLock) {
        // Player locks are only enforced on non-managers; managers keep personal settings
        if (isPlayerLock && canManageLocks()) {
            return { applied: 0, needsReload: false };
        }

        try {
            const current = game.settings.get(namespace, key);
            if (!_settingValuesEqual(settingKey, current, value)) {
                await _withBypass(settingKey, () => game.settings.set(namespace, key, value));
                return { applied: 1, needsReload: !!config.requiresReload };
            }
        } catch (err) {
            console.warn(`${MODULE_ID} | Failed to enforce ${type} lock on ${settingKey}:`, err);
        }
    } else if (type === "soft") {
        // Soft locks are recommended defaults for player clients — managers keep personal values
        if (canManageLocks()) {
            return { applied: 0, needsReload: false };
        }

        if (shouldApplySoftLock(settingKey, rev)) {
            try {
                const current = game.settings.get(namespace, key);
                if (!_settingValuesEqual(settingKey, current, value)) {
                    await _withBypass(settingKey, () => game.settings.set(namespace, key, value));
                    markSoftLockApplied(settingKey, rev);
                    return { applied: 1, needsReload: !!config.requiresReload };
                }
                markSoftLockApplied(settingKey, rev);
            } catch (err) {
                console.warn(`${MODULE_ID} | Failed to enforce soft lock on ${settingKey}:`, err);
            }
        }
    }

    return { applied: 0, needsReload: false };
}

// ---------------------------------------------------------------------------
//  Keybinding Lock Application
// ---------------------------------------------------------------------------

async function _applyKeybindingLock(lockKey, lock) {
    const { type, value, rev } = lock;
    const actionKey = lockKey.slice(KB_PREFIX.length); // remove "kb:" prefix
    const [namespace, ...actionParts] = actionKey.split(".");
    const action = actionParts.join(".");

    // Verify the keybinding action exists
    const actionConfig = game.keybindings.actions.get(actionKey);
    if (!actionConfig) return 0;

    const isPlayerLock = type === "player";
    const isHardLock = type === "hard";

    if (isHardLock || isPlayerLock) {
        // Player locks are only enforced on non-managers
        if (isPlayerLock && canManageLocks()) {
            return 0;
        }

        try {
            const current = getEditableBindings(actionKey);
            if (!_valuesEqual(current, value)) {
                await _withBypass(lockKey, () => game.keybindings.set(namespace, action, value));
                return 1;
            }
        } catch (err) {
            console.warn(`${MODULE_ID} | Failed to enforce ${type} lock on keybinding ${actionKey}:`, err);
        }
    } else if (type === "soft") {
        // Soft locks are recommended defaults for player clients — managers keep personal values
        if (canManageLocks()) {
            return 0;
        }

        if (shouldApplySoftLock(lockKey, rev)) {
            try {
                const current = getEditableBindings(actionKey);
                if (!_valuesEqual(current, value)) {
                    await _withBypass(lockKey, () => game.keybindings.set(namespace, action, value));
                    markSoftLockApplied(lockKey, rev);
                    return 1;
                }
                markSoftLockApplied(lockKey, rev);
            } catch (err) {
                console.warn(`${MODULE_ID} | Failed to enforce soft lock on keybinding ${actionKey}:`, err);
            }
        }
    }

    return 0;
}

// ---------------------------------------------------------------------------
//  Internals — Wrappers
// ---------------------------------------------------------------------------

/**
 * Write a locked value without going through the set() wrappers' checks.
 * Only this key is let through, so other writes made meanwhile are still checked.
 * @param {string} lockKey  "namespace.key" or "kb:namespace.action"
 * @param {() => Promise<*>} write
 */
async function _withBypass(lockKey, write) {
    _bypassKeys.add(lockKey);
    try {
        return await write();
    } finally {
        _bypassKeys.delete(lockKey);
    }
}

/**
 * Whether a setting can be locked: only client and user settings. World settings must never be enforced from
 * non-GM clients (that causes permission errors).
 * @param {string} settingKey
 */
function _isLockableSetting(settingKey) {
    const scope = game.settings.settings.get(settingKey)?.scope;
    return scope === "client" || scope === "user";
}

/**
 * Show the "this is locked" warning for a blocked change.
 * @param {object} lock
 * @param {string} name  The setting's or action's display name
 */
function _warnBlocked(lock, name) {
    const notifKey = lock.type === "player" ? "NSL.Notifications.PlayerLockBlocked" : "NSL.Notifications.HardLockBlocked";
    ui.notifications.warn(game.i18n.format(notifKey, { name }));
}

/**
 * Wrap ClientSettings.prototype.set to block locked setting changes.
 * The lock map is read on every call rather than cached, so settings that a module registers late are protected too.
 */
function _wrapSettingsSet() {
    libWrapper.register(MODULE_ID, "foundry.helpers.ClientSettings.prototype.set", async function (wrapped, namespace, key, value, ...rest) {
        const settingKey = `${namespace}.${key}`;
        if (_bypassKeys.has(settingKey)) return wrapped(namespace, key, value, ...rest);

        const lock = getLock(settingKey);
        if (!lock || !_isLockableSetting(settingKey)) return wrapped(namespace, key, value, ...rest);

        if (canManageLocks()) {
            // Player locks: the GM's value is personal, nothing to do.
            // Suggested values and values locked for everyone follow the GM's change (see _queueLockUpdate).
            if (lock.type !== "hard" && lock.type !== "soft") return wrapped(namespace, key, value, ...rest);
            let previous;
            try {
                previous = game.settings.get(namespace, key);
            } catch {
                previous = undefined;
            }
            const result = await wrapped(namespace, key, value, ...rest);
            // Saving Configure Settings sets every setting in the form, changed or not: only actual changes count
            if (!_settingValuesEqual(settingKey, value, lock.value) && !_settingValuesEqual(settingKey, value, previous)) {
                _queueLockUpdate(lock.type, settingKey, value);
            }
            return result;
        }

        if (lock.type !== "hard" && lock.type !== "player") return wrapped(namespace, key, value, ...rest);
        if (_settingValuesEqual(settingKey, value, lock.value)) return wrapped(namespace, key, value, ...rest);

        const config = game.settings.settings.get(settingKey);
        _warnBlocked(lock, config?.name ? game.i18n.localize(config.name) : settingKey);
        return wrapped(namespace, key, lock.value, ...rest);
    }, "WRAPPER");
}

/**
 * Wrap ClientKeybindings.prototype.set to block locked keybinding changes.
 */
function _wrapKeybindingsSet() {
    libWrapper.register(MODULE_ID, "foundry.helpers.interaction.ClientKeybindings.prototype.set", async function (wrapped, namespace, action, bindings, ...rest) {
        const actionKey = `${namespace}.${action}`;
        const lockKey = `${KB_PREFIX}${actionKey}`;
        if (_bypassKeys.has(lockKey)) return wrapped(namespace, action, bindings, ...rest);

        const lock = getLock(lockKey);
        if (!lock) return wrapped(namespace, action, bindings, ...rest);

        if (canManageLocks()) {
            // Player locks: the GM's bindings are personal, nothing to do
            if (lock.type !== "hard" && lock.type !== "soft") return wrapped(namespace, action, bindings, ...rest);
            let previous;
            try {
                previous = getEditableBindings(actionKey);
            } catch {
                previous = undefined;
            }
            const result = await wrapped(namespace, action, bindings, ...rest);
            if (!_valuesEqual(bindings, lock.value) && !_valuesEqual(bindings, previous)) {
                _queueLockUpdate(lock.type, lockKey, bindings);
            }
            return result;
        }

        if (lock.type !== "hard" && lock.type !== "player") return wrapped(namespace, action, bindings, ...rest);
        if (_valuesEqual(bindings, lock.value)) return wrapped(namespace, action, bindings, ...rest);

        const actionConfig = game.keybindings.actions.get(actionKey);
        _warnBlocked(lock, actionConfig?.name ? game.i18n.localize(actionConfig.name) : actionKey);
        return wrapped(namespace, action, lock.value, ...rest);
    }, "WRAPPER");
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

// ---------------------------------------------------------------------------
//  Deep Equality
// ---------------------------------------------------------------------------

/**
 * Deep equality check for setting/keybinding values.
 * Locked values are stored as JSON, while game.settings.get() can return class instances
 * (DataModels, Sets…), so both sides are compared in their JSON form.
 */
function _valuesEqual(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return false;
    try {
        return foundry.utils.equals(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
    } catch {
        return false;
    }
}

/**
 * Compare two values of a setting as the setting would store them: both are read back through the
 * setting's type, as game.settings.get() does. A locked value saved as "1" for a Number setting
 * therefore equals the 1 that game.settings.get() returns.
 * @param {string} settingKey
 */
function _settingValuesEqual(settingKey, a, b) {
    return _valuesEqual(_asSettingValue(settingKey, a), _asSettingValue(settingKey, b));
}

/**
 * The value game.settings.get() would return after the setting was set to `value`.
 * @param {string} settingKey
 * @param {*} value
 */
function _asSettingValue(settingKey, value) {
    if (value === undefined) return value;
    try {
        return new foundry.documents.Setting({ key: settingKey, value: JSON.stringify(value) }).value;
    } catch {
        return value;
    }
}
