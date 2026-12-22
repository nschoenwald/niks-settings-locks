/**
 * Nik's Settings Locks — Setting Value Input
 *
 * The input for a setting's locked value, shared by the Lock Manager and the "Edit locked value" window: the same
 * field Configure Settings shows, or JSON for structured values. The input is named "value" and has to be in a form.
 */

import { MODULE_ID } from "./constants.js";
import { toPlain } from "./lock-targets.js";

/**
 * @param {import("./lock-targets.js").SettingTarget} target
 * @param {*} value
 * @returns {HTMLElement}
 */
export function createValueInput(target, value) {
    const { field, folder, json } = target.editor;
    value = toPlain(value);
    if (folder) return foundry.applications.elements.HTMLFilePickerElement.create({ name: "value", type: "folder", value: value ?? "" });
    if (!json) {
        try {
            const config = { name: "value", value, localize: true };
            if (target.choices) config.choices = target.choices;
            if (target.config.type === field && target.config.input) config.input = target.config.input;
            return field.toInput(config);
        } catch (err) {
            // Fields without their own input fall back to JSON
            console.debug(`${MODULE_ID} | No input for ${target.lockKey}, editing it as JSON:`, err);
        }
    }
    const textarea = document.createElement("textarea");
    textarea.name = "value";
    textarea.classList.add("nsl-value-json");
    textarea.dataset.nslJson = "true";
    textarea.value = JSON.stringify(value, null, 2) ?? "";
    return textarea;
}

/**
 * Read and check the value of an input made by createValueInput().
 * @param {import("./lock-targets.js").SettingTarget} target
 * @param {HTMLFormElement} form
 * @returns {{value?: *, error?: string}}
 */
export function readValueInput(target, form) {
    const element = form.elements.namedItem("value");
    if (!element?.dataset?.nslJson) return readFormValue(target, form, "value");
    let raw;
    try {
        raw = JSON.parse(element.value);
    } catch {
        return { error: game.i18n.localize("NSL.Manager.InvalidJSON") };
    }
    return target.clean(raw);
}

/**
 * Read and check a setting's value from any form that uses Foundry's inputs.
 * @param {import("./lock-targets.js").SettingTarget} target
 * @param {HTMLFormElement} form
 * @param {string} name  The input's name
 * @returns {{value?: *, error?: string}}  Empty if the form has no such input
 */
export function readFormValue(target, form, name) {
    const data = new foundry.applications.ux.FormDataExtended(form).object;
    return name in data ? target.clean(data[name]) : {};
}
