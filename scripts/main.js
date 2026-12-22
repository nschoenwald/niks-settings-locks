/**
 * Nik's Settings Locks — Main Entry Point
 *
 * Registers world settings, wires up the enforcer and UI hooks,
 * and exposes the API other modules use (game.modules.get("niks-settings-locks").api).
 */

import {
    MODULE_ID, SETTING_LOCK_MAP, SETTING_MIN_ROLE, SETTING_ALLOW_SETTINGS_MODIFY, SETTING_SUGGESTED_REVS,
    LOCK_TYPES, KB_PREFIX, LOCKS_CHANGED_HOOK
} from "./constants.js";
import { canManageLocks, canUserManageLocks, registerLockQuery, getChangeAuthor, getLock, getLockMap } from "./lock-store.js";
import { getTarget } from "./lock-targets.js";
import { initEnforcer, applyLocks, onLockMapChanged } from "./enforcer.js";
import { initSettingsUI } from "./settings-ui.js";
import { initControlsUI } from "./controls-ui.js";
import { LockManagerApp, initLockManager } from "./lock-manager.js";
import { changeLockType } from "./lock-picker.js";
import { initLockValueEditor } from "./lock-value-editor.js";
import { checkConflictOnReady } from "./conflict-guard.js";
import { initLockLog, logLockMapChange } from "./lock-log.js";

// ---------------------------------------------------------------------------
//  Initialization
// ---------------------------------------------------------------------------

Hooks.once("init", () => {

    // Register the world setting that stores all lock data.
    // Only users with world-setting permission can write it; other lock managers go through the query below.
    game.settings.register(MODULE_ID, SETTING_LOCK_MAP, {
        name: "Lock Map",
        hint: "Internal storage for all settings locks. Do not modify manually.",
        scope: "world",
        config: false,
        type: Object,
        default: {},
        restricted: true,
        // Runs on every client when the lock map is saved, whoever saved it: log what changed and apply the locks
        onChange: (_value, options, userId) => {
            const author = getChangeAuthor(options, userId);
            logLockMapChange(author);
            onLockMapChanged(author);
        }
    });

    // Which suggested values of user settings already reached this user (see suggested-revs.js)
    game.settings.register(MODULE_ID, SETTING_SUGGESTED_REVS, {
        name: "Applied Suggested Values",
        scope: "user",
        config: false,
        type: Object,
        default: {}
    });

    // Register the minimum role setting
    game.settings.register(MODULE_ID, SETTING_MIN_ROLE, {
        name: game.i18n.localize("NSL.Settings.MinRoleName"),
        hint: game.i18n.localize("NSL.Settings.MinRoleHint"),
        scope: "world",
        config: true,
        type: Number,
        default: CONST.USER_ROLES.GAMEMASTER,
        choices: {
            [CONST.USER_ROLES.GAMEMASTER]: game.i18n.localize("NSL.Settings.RoleGM"),
            [CONST.USER_ROLES.ASSISTANT]: game.i18n.localize("NSL.Settings.RoleAssistant"),
            [CONST.USER_ROLES.TRUSTED]: game.i18n.localize("NSL.Settings.RoleTrusted")
        },
        restricted: true,
        requiresReload: true
    });

    // Also let users with Foundry's "Modify Configuration Settings" permission manage locks (opt-out)
    game.settings.register(MODULE_ID, SETTING_ALLOW_SETTINGS_MODIFY, {
        name: game.i18n.localize("NSL.Settings.AllowSettingsModifyName"),
        hint: game.i18n.localize("NSL.Settings.AllowSettingsModifyHint"),
        scope: "world",
        config: true,
        type: Boolean,
        default: true,
        restricted: true,
        requiresReload: true
    });

    // Lock changes of all lock managers are saved by one client, one after another
    registerLockQuery();

    // Register a menu button to open the Lock Manager.
    // Restricted menus are hidden from users without world-setting permission; "ready" lifts this for lock managers.
    game.settings.registerMenu(MODULE_ID, "lockManager", {
        name: game.i18n.localize("NSL.Settings.OpenManager"),
        hint: game.i18n.localize("NSL.Settings.OpenManagerHint"),
        label: game.i18n.localize("NSL.Settings.OpenManager"),
        icon: "fa-solid fa-lock",
        type: LockManagerApp,
        restricted: true
    });

    // Register libWrapper wrappers (must happen early, before any set() calls)
    initEnforcer();

    // API for other modules (e.g. Nik's Action HUD), so they don't need to read or write the lock map themselves
    game.modules.get(MODULE_ID).api = Object.freeze({
        LOCK_TYPES: [...LOCK_TYPES],
        KB_PREFIX,
        LOCKS_CHANGED_HOOK,
        canManageLocks,
        canUserManageLocks,
        getLock,
        getLockMap,
        /**
         * Change the lock of a setting ("namespace.key") or keybinding ("kb:namespace.action").
         * @param {string} lockKey
         * @param {"soft"|"hard"|"player"|null} type  null removes the lock
         * @returns {Promise<boolean>} Whether the lock changed
         */
        changeLockType: async (lockKey, type) => {
            if (!canManageLocks()) throw new Error(`${MODULE_ID} | You are not allowed to manage settings locks.`);
            if (type !== null && !LOCK_TYPES.includes(type)) throw new Error(`${MODULE_ID} | Invalid lock type: ${type}`);
            if (type !== null && !getTarget(lockKey).lockable) throw new Error(`${MODULE_ID} | This can't be locked: ${lockKey}`);
            return changeLockType(lockKey, type);
        }
    });

    console.log(`${MODULE_ID} | Initialized.`);
});

Hooks.once("setup", () => {
    // Initialize the settings UI hooks (renderSettingsConfig)
    initSettingsUI();
    // Initialize the controls UI hooks (renderControlsConfig)
    initControlsUI();
    // Keep open Lock Manager windows up to date when locks change
    initLockManager();
    // Close or update open "Edit locked value" windows when locks change
    initLockValueEditor();
});

Hooks.once("ready", async () => {
    // Show the Lock Manager button to every lock manager, including roles below Assistant GM
    if (canManageLocks()) {
        const menu = game.settings.menus.get(`${MODULE_ID}.lockManager`);
        if (menu) menu.restricted = false;
    }

    // Base for the lock change log in the console
    initLockLog();

    // Apply all locks on this client; a reload they need happens right away, without asking
    await applyLocks({ onLoad: true });
    // Check for overlapping module lock settings (Carolingian UI)
    checkConflictOnReady();
});
