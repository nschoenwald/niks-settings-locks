/**
 * Nik's Settings Locks — Toolbar
 *
 * The export, import, re-send and clear buttons, shown in the Lock Manager and in this module's settings.
 * Every client applies the saved locks and updates its open windows in place, so the buttons don't re-render anything.
 */

import { removeLocks, resendSuggestedValues } from "./lock-store.js";
import { exportLocks, importLocks } from "./lock-transfer.js";

/**
 * @param {string} className  Class of the container
 * @returns {HTMLDivElement}
 */
export function createLockToolbar(className) {
    const container = document.createElement("div");
    container.classList.add(className);
    container.append(
        _button("fa-file-export", "NSL.Manager.ExportButton", exportLocks),
        _button("fa-file-import", "NSL.Manager.ImportButton", importLocks),
        _button("fa-rotate", "NSL.Manager.ReenforceButton", _resend),
        _button("fa-trash", "NSL.Manager.ClearAllButton", _clearAll, "nsl-btn-danger")
    );
    return container;
}

function _button(icon, label, onClick, ...classes) {
    const button = document.createElement("button");
    button.type = "button";
    button.classList.add("nsl-btn", ...classes);
    button.innerHTML = `<i class="fa-solid ${icon}" inert></i> <span></span>`;
    button.querySelector("span").textContent = game.i18n.localize(label);
    button.addEventListener("click", event => {
        event.preventDefault();
        onClick();
    });
    return button;
}

async function _resend() {
    const count = await resendSuggestedValues();
    if (!count) {
        ui.notifications.warn(game.i18n.localize("NSL.Notifications.NoSoftLocks"));
        return;
    }
    const key = count === 1 ? "NSL.Notifications.SoftLocksReenforcedOne" : "NSL.Notifications.SoftLocksReenforcedMany";
    ui.notifications.info(game.i18n.format(key, { count }));
}

async function _clearAll() {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize("NSL.Manager.ClearAllButton") },
        content: `<p>${game.i18n.localize("NSL.Manager.ClearAllConfirm")}</p>`,
        defaultYes: false
    });
    if (confirmed) await removeLocks("all");
}
