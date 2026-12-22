/**
 * Nik's Settings Locks — Settings UI
 *
 * Adds lock icons to Foundry's Configure Settings window (SettingsConfig), and this module's toolbar to its settings.
 */

import { MODULE_ID, LOCKS_CHANGED_HOOK } from "./constants.js";
import { getLockMap, canManageLocks } from "./lock-store.js";
import { getTarget } from "./lock-targets.js";
import { renderConflictBanner, shouldShowConflictBanner } from "./conflict-guard.js";
import { decorateGroup, bindGroupPicker, refreshGroup } from "./lock-form.js";
import { createLockToolbar } from "./lock-toolbar.js";
import { readFormValue } from "./lock-value-input.js";

/**
 * Initialize the settings UI hooks. Call during "setup".
 */
export function initSettingsUI() {
    Hooks.on("renderSettingsConfig", _onRenderSettingsConfig);
    Hooks.on(LOCKS_CHANGED_HOOK, _refreshOpenSettingsConfigs);
}

/**
 * @param {SettingsConfig} app
 * @param {HTMLElement} html  The application element
 */
function _onRenderSettingsConfig(app, html) {
    // Conflict Guard: for users who can resolve the conflict, show the warning banner and hide
    // Carolingian UI's duplicate lock icons. Players keep Carolingian's icons, because they explain
    // the inputs Carolingian UI still disables until the GM resolves the conflict.
    if (shouldShowConflictBanner()) {
        html.querySelectorAll(".sk-lock").forEach(el => el.remove());
        const bannerTarget = html.querySelector(".main") || html.querySelector("form") || html;
        renderConflictBanner(bannerTarget, () => app.render());
    }

    const map = getLockMap();
    const groups = new Map();
    for (const group of html.querySelectorAll(".form-group[data-setting-id]")) groups.set(group.dataset.settingId, group);
    // Settings without that attribute: find the input by its name
    for (const input of html.querySelectorAll(".form-group [name]")) {
        const name = input.getAttribute("name");
        if (!groups.has(name)) groups.set(name, input.closest(".form-group"));
    }
    for (const [key, group] of groups) {
        if (getTarget(key).lockable) decorateGroup(group, key, map);
    }

    // "Reset Defaults" resets every input in the form, locked ones included: put those back
    _guardResetDefaults(html);

    bindGroupPicker(html, _getShownValue);
    if (canManageLocks()) _injectToolbar(html);
}

/**
 * The value the form shows for a setting. It can differ from the saved one while the form has unsaved changes.
 * @param {HTMLElement} group
 * @param {string} settingKey
 * @returns {{value?: *, error?: string}}
 */
function _getShownValue(group, settingKey) {
    const form = group?.closest("form");
    const target = getTarget(settingKey);
    if (!form || !target.hasWorkingInput) return {};
    const shown = readFormValue(target, form, settingKey);
    return target.equals(shown.value, target.readPlain()) ? {} : shown;
}

/**
 * Update lock icons, input blocking and enforced values in every open SettingsConfig without re-rendering it, so
 * unsaved edits to other settings are kept. LOCKS_CHANGED_HOOK handler.
 * @param {Set<string>} [changedKeys]  Lock keys whose values were changed on this client
 */
function _refreshOpenSettingsConfigs(changedKeys = new Set()) {
    const map = getLockMap();
    for (const app of foundry.applications.instances.values()) {
        if (!(app instanceof foundry.applications.settings.SettingsConfig) || !app.rendered) continue;
        for (const icon of app.element.querySelectorAll(".nsl-lock-icon[data-lock-key]")) {
            const group = icon.closest(".form-group");
            if (!group) continue;
            refreshGroup(group, icon, map);
            if (changedKeys.has(icon.dataset.lockKey)) _syncInputValue(group, icon.dataset.lockKey);
        }
    }
}

/**
 * Show a setting's current client value in its form input.
 */
function _syncInputValue(group, settingKey) {
    const input = group.querySelector(`[name="${CSS.escape(settingKey)}"]`);
    if (!input) return;
    const value = getTarget(settingKey).readPlain();
    if (input instanceof HTMLInputElement && input.type === "checkbox") input.checked = !!value;
    else input.value = value ?? "";
}

/**
 * Put locked inputs back after Foundry's "Reset Defaults" button, which resets every input in the form.
 * Without this, saving afterwards tries to change the locked settings (blocked with a warning for players).
 * @param {HTMLElement} html
 */
function _guardResetDefaults(html) {
    const button = html.querySelector('[data-action="resetDefaults"]');
    if (!button || button.dataset.nslGuarded) return;
    button.dataset.nslGuarded = "true";
    // This listener runs before Foundry's action handler (which resets the inputs synchronously); restore after it
    button.addEventListener("click", () => setTimeout(() => _restoreLockedInputs(html), 0));
}

/**
 * Show the current (locked) value again in every locked input of a SettingsConfig window.
 * @param {HTMLElement} html
 */
function _restoreLockedInputs(html) {
    for (const group of html.querySelectorAll(".form-group.nsl-hard-locked")) {
        const settingKey = group.querySelector(".nsl-lock-icon[data-lock-key]")?.dataset.lockKey;
        if (!settingKey) continue;
        _syncInputValue(group, settingKey);
        group.querySelector(`[name="${CSS.escape(settingKey)}"]`)?.dispatchEvent(new Event("change", { bubbles: true }));
    }
}

/**
 * Add the toolbar after the Lock Manager button in this module's own settings.
 * @param {HTMLElement} html
 */
function _injectToolbar(html) {
    if (html.querySelector(".nsl-module-buttons")) return;
    const menuGroup = html.querySelector(`[data-key="${MODULE_ID}.lockManager"]`)?.closest(".form-group");
    const toolbar = createLockToolbar("nsl-module-buttons");
    if (menuGroup) menuGroup.after(toolbar);
    else html.querySelector(`[data-category-id="${MODULE_ID}"], [data-tab="${MODULE_ID}"]`)?.append(toolbar);
}
