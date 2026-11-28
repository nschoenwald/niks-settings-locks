/**
 * Nik's Settings Locks — Lock Manager
 *
 * A dedicated ApplicationV2 window for managing all settings and keybinding locks.
 * Provides a filterable list of all lockable items with their current
 * lock state, type-appropriate value editors, and bulk operations.
 */

import {
    MODULE_ID, KB_PREFIX, LOCKS_CHANGED_HOOK,
    getLockMap, setLock, removeLock, setLockMap,
    exportLocks, importLocks, reenforceSoftLocks, getEditableBindings
} from "./lock-store.js";
import { renderConflictBanner } from "./conflict-guard.js";
import { formatBinding } from "./format.js";
import { createLockIcon, getLockState, bindLockPicker, changeLockType } from "./lock-picker.js";

/** Above this many changed rows, the Lock Manager re-renders instead of replacing rows one by one. */
const MAX_ROWS_REFRESHED_IN_PLACE = 50;

/**
 * Keep open Lock Manager windows up to date when the locks change. Call during "setup".
 */
export function initLockManager() {
    Hooks.on(LOCKS_CHANGED_HOOK, (changedKeys = new Set(), lockKeys = new Set()) => {
        const keys = new Set([...lockKeys, ...changedKeys]);
        for (const app of foundry.applications.instances.values()) {
            if (app instanceof LockManagerApp && app.rendered) app.refreshRows(keys);
        }
    });
}

// ---------------------------------------------------------------------------
//  Lock Manager Application
// ---------------------------------------------------------------------------

export class LockManagerApp extends foundry.applications.api.ApplicationV2 {

    static DEFAULT_OPTIONS = {
        id: "nsl-lock-manager",
        classes: ["nsl-lock-manager"],
        tag: "div",
        window: {
            title: "NSL.Manager.Title",
            icon: "fa-solid fa-lock",
            resizable: true
        },
        position: {
            width: 780,
            height: 640
        }
    };

    /** Guard against overlapping lock changes. */
    _lockChangeInProgress = false;

    /** @override */
    _onFirstRender(context, options) {
        super._onFirstRender(context, options);
        // Lock picker for every row's lock control (the window element persists across renders)
        bindLockPicker(this.element, (target, type) => this._changeLock(target.dataset.lockKey, type));
    }

    /** @override */
    async _prepareContext() {
        const map = getLockMap();
        const items = [];

        for (const [key, config] of game.settings.settings.entries()) {
            const item = this._buildSettingItem(key, config, map);
            if (item) items.push(item);
        }
        for (const [actionKey, actionConfig] of game.keybindings.actions.entries()) {
            const item = this._buildKeybindingItem(actionKey, actionConfig, map);
            if (item) items.push(item);
        }

        // Sort by module title, then item name
        items.sort((a, b) => {
            const modCmp = a.moduleTitle.localeCompare(b.moduleTitle);
            if (modCmp !== 0) return modCmp;
            return a.name.localeCompare(b.name);
        });

        // --- Find Orphaned Locks ---
        // Locks whose setting/keybinding isn't registered (module turned off or uninstalled, setting removed)
        const knownLockKeys = new Set(items.map(i => i.lockKey));
        const orphaned = [];
        for (const [lockKey, lock] of Object.entries(map)) {
            if (knownLockKeys.has(lockKey)) continue;

            const isKeybinding = lockKey.startsWith(KB_PREFIX);
            const rawKey = isKeybinding ? lockKey.slice(KB_PREFIX.length) : lockKey;
            const [namespace] = rawKey.split(".");
            const module = game.modules.get(namespace);

            orphaned.push({
                lockKey,
                key: rawKey,
                itemType: isKeybinding ? "keybinding" : "setting",
                namespace,
                // Installed but turned off: the lock works again once the module is turned back on
                moduleInactive: !!module && !module.active,
                moduleTitle: module?.title ?? namespace,
                lockType: lock.type,
                effectiveValue: lock.value
            });
        }

        orphaned.sort((a, b) => a.key.localeCompare(b.key));

        return { items, orphaned, map };
    }

    /**
     * The title shown for a setting's or keybinding's namespace.
     * @param {string} namespace
     */
    _moduleTitle(namespace) {
        if (namespace === "core") return "Core";
        const mod = game.modules.get(namespace);
        if (mod) return mod.title;
        if (namespace === game.system.id) return game.system.title;
        return namespace;
    }

    /**
     * Build the row data of a setting, or null if it can't be locked.
     * @param {string} key
     * @param {object} config  The setting's registration
     * @param {object} map     The lock map
     */
    _buildSettingItem(key, config, map) {
        if (config.scope !== "client" && config.scope !== "user") return null;

        // Skip our own module's internal settings (e.g. lockMap storage)
        const [namespace] = key.split(".");
        if (namespace === MODULE_ID) return null;

        const lock = map[key] ?? null;

        let currentValue;
        try {
            currentValue = game.settings.get(config.namespace, config.key);
        } catch {
            currentValue = undefined;
        }

        const effectiveValue = lock ? lock.value : currentValue;
        const fieldChoices = config.type instanceof foundry.data.fields.DataField ? config.type.choices : null;
        const choices = config.choices ?? (typeof fieldChoices === "function" ? fieldChoices() : fieldChoices) ?? null;

        return {
            key,
            lockKey: key,
            itemType: "setting",
            namespace,
            moduleTitle: this._moduleTitle(namespace),
            name: config.name ? game.i18n.localize(config.name) : key,
            hint: config.hint ? game.i18n.localize(config.hint) : "",
            lockType: lock?.type ?? "none",
            effectiveValue,
            currentValue,
            meta: {
                type: _resolveType(config.type),
                choices,
                range: config.range ?? null,
                filePicker: config.filePicker ?? false,
                isColor: _isColorType(config.type, effectiveValue)
            },
            requiresReload: !!config.requiresReload,
            isHidden: config.config === false
        };
    }

    /**
     * Build the row data of a keybinding action, or null if it can't be locked.
     * @param {string} actionKey
     * @param {object} actionConfig  The action's registration
     * @param {object} map           The lock map
     */
    _buildKeybindingItem(actionKey, actionConfig, map) {
        // Skip uneditable-only keybindings
        if (actionConfig.editable?.length === 0 && actionConfig.uneditable?.length > 0) return null;

        const lockKey = `${KB_PREFIX}${actionKey}`;
        const lock = map[lockKey] ?? null;
        const [namespace] = actionKey.split(".");

        let currentValue;
        try {
            currentValue = getEditableBindings(actionKey);
        } catch {
            currentValue = [];
        }

        return {
            key: actionKey,
            lockKey,
            itemType: "keybinding",
            namespace,
            moduleTitle: this._moduleTitle(namespace),
            name: actionConfig.name ? game.i18n.localize(actionConfig.name) : actionKey,
            hint: actionConfig.hint ? game.i18n.localize(actionConfig.hint) : "",
            lockType: lock?.type ?? "none",
            effectiveValue: lock ? lock.value : currentValue,
            currentValue,
            meta: { type: "Keybinding" },
            requiresReload: false
        };
    }

    /**
     * Build the row data for a lock key, or null if it isn't a lockable setting or keybinding.
     * @param {string} lockKey
     * @param {object} map  The lock map
     */
    _buildItem(lockKey, map) {
        if (lockKey.startsWith(KB_PREFIX)) {
            const actionKey = lockKey.slice(KB_PREFIX.length);
            const actionConfig = game.keybindings.actions.get(actionKey);
            return actionConfig ? this._buildKeybindingItem(actionKey, actionConfig, map) : null;
        }
        const config = game.settings.settings.get(lockKey);
        return config ? this._buildSettingItem(lockKey, config, map) : null;
    }

    /**
     * Replace the rows of the given lock keys in place, so the scroll position and values being edited in other
     * rows are kept. Falls back to a full render when the orphaned locks are affected or many rows changed.
     * @param {Set<string>} keys
     */
    refreshRows(keys) {
        if (!this.rendered || !keys?.size) return;
        if (keys.size > MAX_ROWS_REFRESHED_IN_PLACE) return this.render();

        const map = getLockMap();
        const replacements = [];
        for (const key of keys) {
            const row = this.element.querySelector(`.nsl-manager-row[data-lock-key="${CSS.escape(key)}"]`);
            // A lock on an item without a row (orphaned, or no longer orphaned): the orphan list changes
            if (!row || row.classList.contains("nsl-orphaned-row")) {
                if (map[key] || row) return this.render();
                continue;
            }
            const item = this._buildItem(key, map);
            if (!item) return this.render();
            replacements.push([row, item]);
        }
        for (const [row, item] of replacements) row.replaceWith(this._buildRow(item));

        const filterInput = this.element.querySelector(".nsl-filter-input");
        this._applyFilter(this.element, filterInput?.value ?? "");
    }

    /** @override */
    async _renderHTML(context) {
        const { items, orphaned } = context;
        const container = document.createElement("div");
        container.classList.add("nsl-manager-content");

        // --- Toolbar ---
        const toolbar = document.createElement("div");
        toolbar.classList.add("nsl-manager-toolbar");

        const filterInput = document.createElement("input");
        filterInput.type = "search";
        filterInput.placeholder = game.i18n.localize("NSL.Manager.FilterPlaceholder");
        filterInput.classList.add("nsl-filter-input");
        const onFilterInput = () => this._applyFilter(container, filterInput.value);
        filterInput.addEventListener("input", onFilterInput);
        filterInput.addEventListener("search", onFilterInput);

        const showLockedCheckbox = document.createElement("label");
        showLockedCheckbox.classList.add("nsl-show-locked-toggle");
        showLockedCheckbox.innerHTML = `<input type="checkbox" class="nsl-show-locked-checkbox"> ${game.i18n.localize("NSL.Manager.ShowLockedOnly")}`;
        showLockedCheckbox.querySelector("input").addEventListener("change", (e) => {
            this._applyFilter(container, filterInput.value, e.target.checked);
        });

        const showHiddenCheckbox = document.createElement("label");
        showHiddenCheckbox.classList.add("nsl-show-hidden-toggle");
        showHiddenCheckbox.innerHTML = `<input type="checkbox" class="nsl-show-hidden-checkbox"> ${game.i18n.localize("NSL.Manager.ShowHiddenOnly")}`;
        showHiddenCheckbox.querySelector("input").addEventListener("change", (e) => {
            this._applyFilter(container, filterInput.value, undefined, e.target.checked);
        });

        // --- Type filter buttons ---
        const typeFilter = document.createElement("div");
        typeFilter.classList.add("nsl-type-filter");

        const types = [
            { value: "all", label: game.i18n.localize("NSL.Manager.FilterAll"), icon: null },
            { value: "setting", label: game.i18n.localize("NSL.Manager.FilterSettings"), icon: "fa-solid fa-gear" },
            { value: "keybinding", label: game.i18n.localize("NSL.Manager.FilterControls"), icon: "fa-solid fa-keyboard" }
        ];

        for (const t of types) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.classList.add("nsl-type-filter-btn");
            if (t.value === "all") btn.classList.add("active");
            btn.dataset.typeFilter = t.value;
            btn.innerHTML = t.icon ? `<i class="${t.icon}"></i> ${t.label}` : t.label;
            btn.addEventListener("click", () => {
                typeFilter.querySelectorAll(".nsl-type-filter-btn").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                this._applyFilter(container, filterInput.value);
            });
            typeFilter.appendChild(btn);
        }

        toolbar.append(filterInput, typeFilter, showLockedCheckbox, showHiddenCheckbox);

        // --- Button bar ---
        const btnBar = document.createElement("div");
        btnBar.classList.add("nsl-manager-buttons");

        const exportBtn = document.createElement("button");
        exportBtn.type = "button";
        exportBtn.classList.add("nsl-btn");
        exportBtn.innerHTML = `<i class="fa-solid fa-file-export"></i> ${game.i18n.localize("NSL.Manager.ExportButton")}`;
        exportBtn.addEventListener("click", () => exportLocks());

        const importBtn = document.createElement("button");
        importBtn.type = "button";
        importBtn.classList.add("nsl-btn");
        importBtn.innerHTML = `<i class="fa-solid fa-file-import"></i> ${game.i18n.localize("NSL.Manager.ImportButton")}`;
        // Lock map changes refresh this window through LOCKS_CHANGED_HOOK (see initLockManager)
        importBtn.addEventListener("click", () => importLocks());

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.classList.add("nsl-btn", "nsl-btn-danger");
        clearBtn.innerHTML = `<i class="fa-solid fa-trash"></i> ${game.i18n.localize("NSL.Manager.ClearAllButton")}`;
        clearBtn.addEventListener("click", async () => {
            const confirmed = await foundry.applications.api.DialogV2.confirm({
                window: { title: game.i18n.localize("NSL.Manager.ClearAllButton") },
                content: `<p>${game.i18n.localize("NSL.Manager.ClearAllConfirm")}</p>`,
                defaultYes: false
            });
            if (!confirmed) return;
            await setLockMap({});
        });

        const reenforceBtn = document.createElement("button");
        reenforceBtn.type = "button";
        reenforceBtn.classList.add("nsl-btn");
        reenforceBtn.innerHTML = `<i class="fa-solid fa-rotate"></i> ${game.i18n.localize("NSL.Manager.ReenforceButton")}`;
        reenforceBtn.addEventListener("click", async () => {
            const count = await reenforceSoftLocks();
            if (count > 0) {
                const reenforceKey = count === 1 ? "NSL.Notifications.SoftLocksReenforcedOne" : "NSL.Notifications.SoftLocksReenforcedMany";
                ui.notifications.info(game.i18n.format(reenforceKey, { count }));
            } else {
                ui.notifications.warn(game.i18n.localize("NSL.Notifications.NoSoftLocks"));
            }
        });

        btnBar.append(exportBtn, importBtn, reenforceBtn, clearBtn);
        toolbar.append(btnBar);

        container.appendChild(toolbar);

        // Conflict Guard: show warning banner if Carolingian UI generic locks are active
        renderConflictBanner(container, () => this.render());

        // --- Items Table ---
        const table = document.createElement("table");
        table.classList.add("nsl-manager-table");

        // Header
        const thead = document.createElement("thead");
        thead.innerHTML = `<tr>
            <th class="nsl-col-lock">${game.i18n.localize("NSL.Manager.ColumnLock")}</th>
            <th class="nsl-col-type">${game.i18n.localize("NSL.Manager.ColumnType")}</th>
            <th class="nsl-col-setting">${game.i18n.localize("NSL.Manager.ColumnName")}</th>
            <th class="nsl-col-module">${game.i18n.localize("NSL.Manager.ColumnModule")}</th>
            <th class="nsl-col-value">${game.i18n.localize("NSL.Manager.ColumnValue")}</th>
        </tr>`;
        table.appendChild(thead);

        // Body
        const tbody = document.createElement("tbody");
        if (items.length === 0) {
            const emptyRow = document.createElement("tr");
            emptyRow.classList.add("nsl-empty-row");
            const emptyCell = document.createElement("td");
            emptyCell.colSpan = 5;
            emptyCell.textContent = game.i18n.localize("NSL.Manager.NoResults");
            emptyRow.appendChild(emptyCell);
            tbody.appendChild(emptyRow);
        } else {
            for (const item of items) {
                const row = this._buildRow(item);
                tbody.appendChild(row);
            }
        }
        table.appendChild(tbody);

        const tableWrapper = document.createElement("div");
        tableWrapper.classList.add("nsl-table-wrapper");
        tableWrapper.appendChild(table);
        container.appendChild(tableWrapper);

        // --- Orphaned Locks Section ---
        if (orphaned.length > 0) {
            const orphanSection = document.createElement("div");
            orphanSection.classList.add("nsl-orphaned-section");

            const orphanHeader = document.createElement("div");
            orphanHeader.classList.add("nsl-orphaned-header");

            const orphanTitle = document.createElement("h3");
            orphanTitle.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${game.i18n.localize("NSL.Manager.OrphanedTitle")}`;
            orphanHeader.appendChild(orphanTitle);

            const orphanHint = document.createElement("p");
            orphanHint.classList.add("nsl-orphaned-hint");
            orphanHint.textContent = game.i18n.localize("NSL.Manager.OrphanedHint");
            orphanHeader.appendChild(orphanHint);

            const removeAllBtn = document.createElement("button");
            removeAllBtn.type = "button";
            removeAllBtn.classList.add("nsl-btn", "nsl-btn-danger", "nsl-orphaned-remove-all");
            removeAllBtn.innerHTML = `<i class="fa-solid fa-trash"></i> ${game.i18n.localize("NSL.Manager.OrphanedRemoveAll")}`;
            removeAllBtn.addEventListener("click", async () => {
                const inactive = orphaned.filter(o => o.moduleInactive).length;
                const confirmKey = orphaned.length === 1 ? "NSL.Manager.OrphanedRemoveAllConfirmOne" : "NSL.Manager.OrphanedRemoveAllConfirmMany";
                let content = `<p>${game.i18n.format(confirmKey, { count: orphaned.length })}</p>`;
                if (inactive) content += `<p>${game.i18n.format("NSL.Manager.OrphanedRemoveAllInactive", { count: inactive })}</p>`;
                const confirmed = await foundry.applications.api.DialogV2.confirm({
                    window: { title: game.i18n.localize("NSL.Manager.OrphanedRemoveAll") },
                    content,
                    defaultYes: false
                });
                if (!confirmed) return;
                const map = getLockMap();
                for (const o of orphaned) {
                    delete map[o.lockKey];
                }
                await setLockMap(map);
            });
            orphanHeader.appendChild(removeAllBtn);

            orphanSection.appendChild(orphanHeader);

            const orphanTable = document.createElement("table");
            orphanTable.classList.add("nsl-manager-table", "nsl-orphaned-table");

            const orphanThead = document.createElement("thead");
            orphanThead.innerHTML = `<tr>
                <th class="nsl-col-type">${game.i18n.localize("NSL.Manager.ColumnType")}</th>
                <th class="nsl-col-setting">${game.i18n.localize("NSL.Manager.OrphanedColumnKey")}</th>
                <th class="nsl-col-lock">${game.i18n.localize("NSL.Manager.ColumnLock")}</th>
                <th class="nsl-col-orphan-action"></th>
            </tr>`;
            orphanTable.appendChild(orphanThead);

            const orphanTbody = document.createElement("tbody");
            for (const o of orphaned) {
                const row = document.createElement("tr");
                row.classList.add("nsl-manager-row", "nsl-orphaned-row");

                // Type
                const typeCell = document.createElement("td");
                typeCell.classList.add("nsl-col-type");
                const typeBadge = document.createElement("span");
                typeBadge.classList.add("nsl-type-badge", `nsl-type-${o.itemType}`);
                typeBadge.innerHTML = o.itemType === "keybinding"
                    ? `<i class="fa-solid fa-keyboard"></i>`
                    : `<i class="fa-solid fa-gear"></i>`;
                typeCell.appendChild(typeBadge);
                row.appendChild(typeCell);

                // Key (safe: use textContent, not innerHTML)
                const keyCell = document.createElement("td");
                keyCell.classList.add("nsl-col-setting");
                const keyName = document.createElement("span");
                keyName.classList.add("nsl-setting-name", "nsl-orphaned-key");
                const keyCode = document.createElement("code");
                keyCode.textContent = o.key;
                keyName.appendChild(keyCode);
                keyCell.appendChild(keyName);
                if (o.moduleInactive) {
                    const inactiveTag = document.createElement("span");
                    inactiveTag.classList.add("nsl-hidden-tag", "nsl-inactive-tag");
                    inactiveTag.textContent = game.i18n.localize("NSL.Manager.OrphanedInactiveTag");
                    keyName.appendChild(inactiveTag);
                }
                const keyHint = document.createElement("span");
                keyHint.classList.add("nsl-setting-hint");
                keyHint.textContent = o.moduleTitle;
                keyCell.appendChild(keyHint);
                row.appendChild(keyCell);

                // Lock type
                const lockCell = document.createElement("td");
                lockCell.classList.add("nsl-col-lock");
                const orphanState = getLockState(o.lockType);
                const lockBadge = document.createElement("span");
                lockBadge.classList.add("nsl-lock-control", orphanState.cssClass);
                lockBadge.dataset.tooltip = orphanState.label;
                const lockIcon = document.createElement("i");
                lockIcon.className = orphanState.icon;
                lockBadge.appendChild(lockIcon);
                lockCell.appendChild(lockBadge);
                row.appendChild(lockCell);

                // Delete button
                const actionCell = document.createElement("td");
                actionCell.classList.add("nsl-col-orphan-action");
                const deleteBtn = document.createElement("button");
                deleteBtn.type = "button";
                deleteBtn.classList.add("nsl-btn", "nsl-btn-danger", "nsl-orphan-delete");
                deleteBtn.innerHTML = `<i class="fa-solid fa-xmark"></i>`;
                deleteBtn.title = game.i18n.localize("NSL.Manager.OrphanedRemove");
                deleteBtn.addEventListener("click", () => removeLock(o.lockKey));
                actionCell.appendChild(deleteBtn);
                row.appendChild(actionCell);

                orphanTbody.appendChild(row);
            }
            orphanTable.appendChild(orphanTbody);
            orphanSection.appendChild(orphanTable);

            tableWrapper.appendChild(orphanSection);
        }

        return container;
    }

    /** @override */
    _replaceHTML(result, content) {
        // Preserve UI state before replacing the DOM
        const oldWrapper = content.querySelector(".nsl-table-wrapper");
        const scrollTop = oldWrapper?.scrollTop ?? 0;

        const oldFilter = content.querySelector(".nsl-filter-input");
        const filterText = oldFilter?.value ?? "";

        const oldCheckbox = content.querySelector(".nsl-show-locked-checkbox");
        const lockedOnly = oldCheckbox?.checked ?? false;

        const oldHiddenCheckbox = content.querySelector(".nsl-show-hidden-checkbox");
        const hiddenOnly = oldHiddenCheckbox?.checked ?? false;

        const oldActiveType = content.querySelector(".nsl-type-filter-btn.active");
        const activeType = oldActiveType?.dataset.typeFilter ?? "all";

        // Swap DOM
        content.replaceChildren(result);

        // Restore filter text
        const newFilter = content.querySelector(".nsl-filter-input");
        if (newFilter && filterText) newFilter.value = filterText;

        // Restore locked-only checkbox
        const newCheckbox = content.querySelector(".nsl-show-locked-checkbox");
        if (newCheckbox && lockedOnly) newCheckbox.checked = true;

        // Restore hidden-only checkbox
        const newHiddenCheckbox = content.querySelector(".nsl-show-hidden-checkbox");
        if (newHiddenCheckbox && hiddenOnly) newHiddenCheckbox.checked = true;

        // Restore active type filter button
        if (activeType !== "all") {
            const typeButtons = content.querySelectorAll(".nsl-type-filter-btn");
            for (const btn of typeButtons) {
                btn.classList.toggle("active", btn.dataset.typeFilter === activeType);
            }
        }

        // Re-apply filter if any state was active
        if (filterText || lockedOnly || hiddenOnly || activeType !== "all") {
            this._applyFilter(content, filterText, lockedOnly, hiddenOnly);
        }

        // Restore scroll position
        const newWrapper = content.querySelector(".nsl-table-wrapper");
        if (newWrapper) newWrapper.scrollTop = scrollTop;
    }

    // -----------------------------------------------------------------------
    //  Row Builder
    // -----------------------------------------------------------------------

    _buildRow(item) {
        const row = document.createElement("tr");
        row.classList.add("nsl-manager-row");
        row.dataset.lockKey = item.lockKey;
        row.dataset.lockType = item.lockType;
        row.dataset.itemType = item.itemType;
        row.dataset.isHidden = item.isHidden ? "true" : "false";

        // Search matches the internal type and the shown name (e.g. "soft", "suggested value")
        const lockStateText = `${item.lockType === "none" ? "unlocked" : `locked ${item.lockType}`} ${game.i18n.localize(getLockState(item.lockType === "none" ? null : item.lockType).label)}`;
        const searchCorpus = [
            item.name,
            item.moduleTitle,
            item.key,
            item.lockKey,
            item.namespace,
            item.hint,
            lockStateText,
            item.isHidden ? "hidden menu" : ""
        ].filter(Boolean).join(" ").toLowerCase();

        row.dataset.searchText = searchCorpus;

        // --- Lock control cell ---
        const lockCell = document.createElement("td");
        lockCell.classList.add("nsl-col-lock");
        const lockBtn = createLockIcon(item.lockKey, item.lockType === "none" ? null : { type: item.lockType }, true, "nsl-lock-control");
        lockCell.appendChild(lockBtn);
        row.appendChild(lockCell);

        // --- Type cell ---
        const typeCell = document.createElement("td");
        typeCell.classList.add("nsl-col-type");
        const typeBadge = document.createElement("span");
        typeBadge.classList.add("nsl-type-badge", `nsl-type-${item.itemType}`);
        if (item.itemType === "keybinding") {
            typeBadge.innerHTML = `<i class="fa-solid fa-keyboard"></i>`;
            typeBadge.title = game.i18n.localize("NSL.Manager.TypeControl");
        } else {
            typeBadge.innerHTML = `<i class="fa-solid fa-gear"></i>`;
            typeBadge.title = game.i18n.localize("NSL.Manager.TypeSetting");
        }
        typeCell.appendChild(typeBadge);
        row.appendChild(typeCell);

        // --- Name cell (safe: use textContent, not innerHTML) ---
        const nameCell = document.createElement("td");
        nameCell.classList.add("nsl-col-setting");
        const nameSpan = document.createElement("span");
        nameSpan.classList.add("nsl-setting-name");
        nameSpan.textContent = item.name;
        if (item.isHidden) {
            const menuTag = document.createElement("span");
            menuTag.classList.add("nsl-hidden-tag");
            menuTag.textContent = game.i18n.localize("NSL.Manager.HiddenSettingTag");
            nameSpan.appendChild(menuTag);
        }
        nameCell.appendChild(nameSpan);
        if (item.hint) {
            const hintSpan = document.createElement("span");
            hintSpan.classList.add("nsl-setting-hint");
            hintSpan.textContent = item.hint;
            nameCell.appendChild(hintSpan);
        }
        row.appendChild(nameCell);

        // --- Module cell ---
        const modCell = document.createElement("td");
        modCell.classList.add("nsl-col-module");
        modCell.textContent = item.moduleTitle;
        row.appendChild(modCell);

        // --- Value cell ---
        const valCell = document.createElement("td");
        valCell.classList.add("nsl-col-value");

        const isLocked = item.lockType !== "none";
        const inputEl = item.itemType === "keybinding"
            ? this._buildKeybindingDisplay(item, isLocked)
            : this._buildValueInput(item, isLocked);
        valCell.appendChild(inputEl);
        row.appendChild(valCell);

        return row;
    }

    // -----------------------------------------------------------------------
    //  Value Input Builder (Settings)
    // -----------------------------------------------------------------------

    _buildValueInput(item, isLocked) {
        const { meta, effectiveValue, lockKey } = item;
        const wrapper = document.createElement("div");
        wrapper.classList.add("nsl-value-control");

        let input;

        // --- Choices dropdown ---
        if (meta.choices) {
            input = document.createElement("select");
            input.classList.add("nsl-value-input");
            for (const [optValue, optLabel] of Object.entries(meta.choices)) {
                const option = document.createElement("option");
                option.value = optValue;
                option.textContent = game.i18n.localize(optLabel);
                if (String(effectiveValue) === String(optValue)) option.selected = true;
                input.appendChild(option);
            }
            // Option values are strings; store numbers as numbers so the lock matches the setting's value
            input.addEventListener("change", () => {
                this._onValueChange(lockKey, meta.type === "Number" ? Number(input.value) : input.value);
            });
        }

        // --- Boolean checkbox ---
        else if (meta.type === "Boolean") {
            input = document.createElement("input");
            input.type = "checkbox";
            input.classList.add("nsl-value-input", "nsl-value-checkbox");
            input.checked = !!effectiveValue;
            input.addEventListener("change", () => this._onValueChange(lockKey, input.checked));
        }

        // --- Number with range ---
        else if (meta.type === "Number" && meta.range) {
            const rangeWrapper = document.createElement("div");
            rangeWrapper.classList.add("nsl-range-wrapper");
            const rangeInput = document.createElement("input");
            rangeInput.type = "range";
            rangeInput.classList.add("nsl-value-input", "nsl-value-range");
            rangeInput.min = meta.range.min ?? 0;
            rangeInput.max = meta.range.max ?? 100;
            rangeInput.step = meta.range.step ?? 1;
            rangeInput.value = effectiveValue ?? 0;
            const numberDisplay = document.createElement("span");
            numberDisplay.classList.add("nsl-range-value");
            numberDisplay.textContent = effectiveValue ?? 0;
            rangeInput.addEventListener("input", () => { numberDisplay.textContent = rangeInput.value; });
            rangeInput.addEventListener("change", () => { this._onValueChange(lockKey, Number(rangeInput.value)); });
            rangeWrapper.append(rangeInput, numberDisplay);
            input = rangeWrapper;
        }

        // --- Number (plain) ---
        else if (meta.type === "Number") {
            input = document.createElement("input");
            input.type = "number";
            input.classList.add("nsl-value-input");
            input.value = effectiveValue ?? 0;
            input.addEventListener("change", () => this._onValueChange(lockKey, Number(input.value)));
        }

        // --- Color ---
        else if (meta.isColor) {
            input = document.createElement("input");
            input.type = "color";
            input.classList.add("nsl-value-input", "nsl-value-color");
            input.value = effectiveValue || "#000000";
            input.addEventListener("change", () => this._onValueChange(lockKey, input.value));
        }

        // --- Object / Array (show as JSON) ---
        else if (meta.type === "Object" || meta.type === "Array") {
            input = document.createElement("textarea");
            input.classList.add("nsl-value-input", "nsl-value-json");
            input.rows = 2;
            try {
                input.value = JSON.stringify(effectiveValue, null, 2);
            } catch {
                input.value = String(effectiveValue);
            }
            input.addEventListener("change", () => {
                try {
                    this._onValueChange(lockKey, JSON.parse(input.value));
                } catch {
                    ui.notifications.warn(game.i18n.localize("NSL.Manager.InvalidJSON"));
                }
            });
        }

        // --- String (default) ---
        else {
            input = document.createElement("input");
            input.type = "text";
            input.classList.add("nsl-value-input");
            input.value = effectiveValue ?? "";
            input.addEventListener("change", () => this._onValueChange(lockKey, input.value));
        }

        if (!isLocked) _setReadOnly(input);
        wrapper.appendChild(input);
        return wrapper;
    }

    // -----------------------------------------------------------------------
    //  Keybinding Value Display
    // -----------------------------------------------------------------------

    _buildKeybindingDisplay(item, isLocked) {
        const wrapper = document.createElement("div");
        wrapper.classList.add("nsl-value-control", "nsl-keybinding-value");

        const bindings = item.effectiveValue;
        const badgeContainer = document.createElement("div");
        badgeContainer.classList.add("nsl-keybinding-badges");

        if (Array.isArray(bindings) && bindings.length > 0) {
            for (const binding of bindings) {
                const badge = document.createElement("span");
                badge.classList.add("nsl-key-badge");
                badge.textContent = formatBinding(binding);
                badgeContainer.appendChild(badge);
            }
        } else {
            const empty = document.createElement("span");
            empty.classList.add("nsl-key-badge", "nsl-key-unbound");
            empty.textContent = "—";
            badgeContainer.appendChild(empty);
        }

        wrapper.appendChild(badgeContainer);

        // Player locks keep the GM's own bindings separate, so editing them in Configure Controls
        // doesn't change the locked value. This button copies the GM's current bindings into the lock.
        if (item.lockType === "player") {
            const syncBtn = document.createElement("button");
            syncBtn.type = "button";
            syncBtn.classList.add("nsl-btn", "nsl-btn-sync-bindings");
            syncBtn.innerHTML = `<i class="fa-solid fa-arrows-rotate"></i>`;
            syncBtn.title = game.i18n.localize("NSL.Manager.UseMyBindings");
            syncBtn.addEventListener("click", async (e) => {
                e.preventDefault();
                await this._onValueChange(item.lockKey, getEditableBindings(item.key));
            });
            wrapper.appendChild(syncBtn);
        }

        if (!isLocked) wrapper.classList.add("nsl-readonly");

        return wrapper;
    }

    // -----------------------------------------------------------------------
    //  Value Change Handler
    // -----------------------------------------------------------------------

    async _onValueChange(lockKey, newValue) {
        const lock = getLockMap()[lockKey];
        if (!lock) return;
        // Every client applies the saved lock map; only "Locked for everyone" also changes the manager's own value
        await setLock(lockKey, lock.type, newValue);
    }

    // -----------------------------------------------------------------------
    //  Filtering
    // -----------------------------------------------------------------------

    _applyFilter(container, filterText, lockedOnly, hiddenOnly) {
        const rawText = (filterText || "").toLowerCase().trim();
        const tokens = rawText.split(/\s+/).filter(Boolean);

        const checkbox = container.querySelector(".nsl-show-locked-checkbox");
        if (lockedOnly === undefined && checkbox) lockedOnly = checkbox.checked;

        const hiddenCheckbox = container.querySelector(".nsl-show-hidden-checkbox");
        if (hiddenOnly === undefined && hiddenCheckbox) hiddenOnly = hiddenCheckbox.checked;

        // Read the active type filter
        const activeTypeBtn = container.querySelector(".nsl-type-filter-btn.active");
        const typeFilter = activeTypeBtn?.dataset.typeFilter || "all";

        const rows = container.querySelectorAll(".nsl-manager-row");
        let visibleCount = 0;
        for (const row of rows) {
            // Skip orphaned rows — they are always visible
            if (row.classList.contains("nsl-orphaned-row")) continue;

            const searchText = row.dataset.searchText || "";
            const lockType = row.dataset.lockType || "none";
            const itemType = row.dataset.itemType || "";
            const isHidden = row.dataset.isHidden === "true";

            let visible = true;
            if (tokens.length > 0) {
                visible = tokens.every(token => searchText.includes(token));
            }
            if (lockedOnly && lockType === "none") visible = false;
            if (hiddenOnly && !isHidden) visible = false;
            if (typeFilter !== "all" && itemType !== typeFilter) visible = false;

            row.style.display = visible ? "" : "none";
            if (visible) visibleCount++;
        }

        // Show/hide the "no results" row
        const emptyRow = container.querySelector(".nsl-empty-row");
        if (emptyRow) {
            emptyRow.style.display = visibleCount === 0 ? "" : "none";
        } else if (visibleCount === 0) {
            // Dynamically insert an empty row if filtering hid everything
            const tbody = container.querySelector(".nsl-manager-table tbody");
            if (tbody) {
                const noResults = document.createElement("tr");
                noResults.classList.add("nsl-empty-row", "nsl-filter-empty");
                const cell = document.createElement("td");
                cell.colSpan = 5;
                cell.textContent = game.i18n.localize("NSL.Manager.NoResults");
                noResults.appendChild(cell);
                tbody.appendChild(noResults);
            }
        } else {
            // Remove any dynamic empty row
            const filterEmpty = container.querySelector(".nsl-filter-empty");
            if (filterEmpty) filterEmpty.remove();
        }
    }

    // -----------------------------------------------------------------------
    //  Lock Changes (from the lock picker)
    // -----------------------------------------------------------------------

    /**
     * Apply the lock type picked for a row.
     * @param {string} lockKey
     * @param {string|null} type
     */
    async _changeLock(lockKey, type) {
        if (this._lockChangeInProgress) return;
        this._lockChangeInProgress = true;
        try {
            // The row is refreshed once the locks are applied (see initLockManager)
            await changeLockType(lockKey, type);
        } finally {
            this._lockChangeInProgress = false;
        }
    }
}

// ---------------------------------------------------------------------------
//  Helpers
// ---------------------------------------------------------------------------

/**
 * Resolve a Foundry setting type to a simple string.
 * Handles V14 DataField types alongside classic constructor types.
 */
function _resolveType(type) {
    if (!type) return "String";

    // Classic constructor types
    if (type === Boolean || type?.name === "Boolean") return "Boolean";
    if (type === Number || type?.name === "Number") return "Number";
    if (type === String || type?.name === "String") return "String";
    if (type === Object || type?.name === "Object") return "Object";
    if (type === Array || type?.name === "Array") return "Array";

    // DataModel classes are stored as objects: edit them as JSON
    if (typeof type === "function" && type.prototype instanceof foundry.abstract.DataModel) return "Object";

    // V14 DataField types
    const fields = foundry.data.fields;
    if (type instanceof fields.BooleanField) return "Boolean";
    if (type instanceof fields.NumberField) return "Number";
    if (type instanceof fields.StringField) return "String";
    if (type instanceof fields.ObjectField || type instanceof fields.SchemaField) return "Object";
    if (type instanceof fields.ArrayField) return "Array";

    return "String";
}

/**
 * Check if a setting type or value represents a CSS color.
 */
function _isColorType(type, value) {
    try {
        if (type === foundry.data.fields.ColorField) return true;
        if (type instanceof foundry.data.fields.ColorField) return true;
    } catch { /* ignore */ }
    if (typeof type === "function" && type.name === "Color") return true;
    return _looksLikeColor(value);
}

function _looksLikeColor(value) {
    if (typeof value !== "string") return false;
    return /^#[0-9a-fA-F]{6,8}$/.test(value);
}


/**
 * Make a value editor read-only (for unlocked items).
 * @param {HTMLElement} el  An input, select or textarea, or a wrapper containing them
 */
function _setReadOnly(el) {
    const inputs = el.querySelectorAll("input, select, textarea");
    for (const target of inputs.length > 0 ? inputs : [el]) {
        target.classList.add("nsl-readonly");
        // Selects, checkboxes and ranges ignore readOnly
        if (target.tagName === "SELECT" || target.type === "checkbox" || target.type === "range") target.disabled = true;
        else target.readOnly = true;
    }
}
