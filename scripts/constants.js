/**
 * Nik's Settings Locks — Constants
 *
 * Identifiers shared by all parts of the module.
 */

export const MODULE_ID = "niks-settings-locks";

export const SETTING_LOCK_MAP = "lockMap";
export const SETTING_MIN_ROLE = "minimumRole";
export const SETTING_ALLOW_SETTINGS_MODIFY = "allowSettingsModify";
export const SETTING_SUGGESTED_REVS = "suggestedRevs";

/** Prefix of keybinding lock keys ("kb:namespace.action"); settings use "namespace.key". */
export const KB_PREFIX = "kb:";

/** Foundry's client setting that stores every changed keybinding. */
export const KEYBINDINGS_SETTING = "core.keybindings";

/** All valid lock types. */
export const LOCK_TYPES = ["soft", "hard", "player"];

/**
 * Hook fired on every client after it re-applied the locks because the lock map changed.
 * Receives the Set of lock keys whose values were changed on this client, and the Set of lock keys whose lock
 * entries were added, removed or changed.
 */
export const LOCKS_CHANGED_HOOK = `${MODULE_ID}.locksChanged`;
