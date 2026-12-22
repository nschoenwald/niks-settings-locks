/**
 * Nik's Settings Locks — Value Formatting
 *
 * Shared helpers for showing values to users. Use getTarget(lockKey).format(value) for a locked item's value.
 */

/**
 * Format a single keybinding as a readable key combo, the way Configure Controls shows it (e.g. "Control + Shift + K").
 * @param {{key: string, logicalKey?: string, modifiers?: string[]}} binding
 * @returns {string}
 */
export function formatBinding(binding) {
    if (!binding?.key) return "—";
    // humanizeBinding() fails on bindings without a modifiers array
    return foundry.applications.sidebar.apps.ControlsConfig.humanizeBinding({ ...binding, modifiers: binding.modifiers ?? [] });
}

/**
 * Format a plain value as short text.
 * @param {*} value
 * @returns {string}
 */
export function formatPlain(value) {
    if (value === undefined || value === null || value === "") return "—";
    if (typeof value === "boolean") return game.i18n.localize(value ? "Yes" : "No");
    if (typeof value === "object") {
        const text = JSON.stringify(value);
        return text.length > 60 ? `${text.slice(0, 57)}…` : text;
    }
    return String(value);
}
