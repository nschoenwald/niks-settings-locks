/**
 * Nik's Settings Locks — Export / Import
 */

import { MODULE_ID } from "./constants.js";
import { getLockMap, changeLocks, isValidEntry } from "./lock-store.js";

const EXPORT_FORMAT_VERSION = 1;

/**
 * Export the current locks as a JSON file download.
 */
export function exportLocks() {
    const map = getLockMap();
    if (!Object.keys(map).length) {
        ui.notifications.warn(game.i18n.localize("NSL.Notifications.NoLocksToExport"));
        return;
    }
    const payload = { format: MODULE_ID, version: EXPORT_FORMAT_VERSION, exportedAt: new Date().toISOString(), locks: map };
    foundry.utils.saveDataToFile(JSON.stringify(payload, null, 2), "application/json",
        `${game.i18n.localize("NSL.Export.Filename")}-${Date.now()}.json`);
    ui.notifications.info(game.i18n.localize("NSL.Notifications.ExportSuccess"));
}

/**
 * Let the user choose a JSON file and import its locks.
 */
export function importLocks() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.addEventListener("change", () => {
        const file = input.files?.[0];
        if (file) _importFile(file);
    });
    input.click();
}

/**
 * Import the locks of a file: they're added to the current ones and replace locks of the same items.
 * @param {File} file
 */
async function _importFile(file) {
    let locks;
    try {
        const data = JSON.parse(await file.text());
        if (data?.format !== MODULE_ID || foundry.utils.getType(data.locks) !== "Object") {
            ui.notifications.error(game.i18n.localize("NSL.Import.InvalidFormat"));
            return;
        }
        locks = data.locks;
    } catch (err) {
        console.error(`${MODULE_ID} | Import failed:`, err);
        ui.notifications.error(game.i18n.format("NSL.Notifications.ImportFailed", { error: err.message }));
        return;
    }

    const count = Object.keys(locks).length;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize("NSL.Import.DialogTitle") },
        content: `<p>${game.i18n.format(count === 1 ? "NSL.Import.ConfirmMessageOne" : "NSL.Import.ConfirmMessageMany", { count })}</p>`,
        defaultYes: false
    });
    if (!confirmed) return;

    const set = {};
    for (const [key, entry] of Object.entries(locks)) {
        if (isValidEntry(key, entry) && entry.type && entry.value !== undefined) set[key] = { type: entry.type, value: entry.value };
        else console.warn(`${MODULE_ID} | Skipping invalid lock entry: ${key}`, entry);
    }
    // Every client applies the new locks when they're saved; a failed save already told the user
    const imported = (await changeLocks({ set })).length;
    const successKey = imported === 1 ? "NSL.Notifications.ImportSuccessOne" : "NSL.Notifications.ImportSuccessMany";
    ui.notifications.info(game.i18n.format(successKey, { count: imported }));
}
