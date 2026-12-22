/**
 * Nik's Settings Locks — Controls UI
 *
 * Adds lock icons to Foundry's Configure Controls window (ControlsConfig).
 */

import { KB_PREFIX } from "./constants.js";
import { getLockMap } from "./lock-store.js";
import { decorateGroup, bindGroupPicker } from "./lock-form.js";

/**
 * Initialize the controls UI hooks. Call during "setup".
 * The window is re-rendered when a lock on a keybinding changes (see onLockMapChanged in enforcer.js).
 */
export function initControlsUI() {
    Hooks.on("renderControlsConfig", (_app, html) => _onRenderControls(html));
}

/**
 * V14 DOM: <div class="form-group" data-action-id="core.characterSheet">
 *            <span class="label">Toggle Character Sheet</span>
 *            <ul class="form-fields flexcol"> ... </ul>
 *          </div>
 * @param {HTMLElement} html
 */
function _onRenderControls(html) {
    const map = getLockMap();
    for (const group of html.querySelectorAll(".form-group[data-action-id]")) {
        const actionKey = group.dataset.actionId;
        if (game.keybindings.actions.has(actionKey)) decorateGroup(group, KB_PREFIX + actionKey, map);
    }
    bindGroupPicker(html);
}
