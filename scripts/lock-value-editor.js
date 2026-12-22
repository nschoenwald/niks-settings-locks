/**
 * Nik's Settings Locks — Lock Value Editor
 *
 * A small window for changing the value stored in a lock without changing your own setting or controls.
 * Opened from the lock picker ("Edit locked value…") in Configure Settings, Configure Controls and the Lock Manager.
 * - Settings use the same input Configure Settings shows for them; structured values are edited as JSON.
 * - Controls use a key recorder like Configure Controls.
 * Only "Locked for everyone" also changes your own value, because that lock binds you too.
 */

import { KB_PREFIX, LOCKS_CHANGED_HOOK } from "./constants.js";
import { getLock, setLockValue } from "./lock-store.js";
import { getTarget, plainEquals } from "./lock-targets.js";
import { getLockState } from "./lock-states.js";
import { createValueInput, readValueInput } from "./lock-value-input.js";
import { formatBinding } from "./format.js";

/** Lock type → the suffix of its NSL.Editor.Desc* key. */
const TYPE_KEYS = { soft: "Soft", player: "Player", hard: "Hard" };

/**
 * Close or update open editors when the locks change. Call during "setup".
 */
export function initLockValueEditor() {
    Hooks.on(LOCKS_CHANGED_HOOK, (_changedKeys, lockKeys = new Set()) => {
        for (const app of foundry.applications.instances.values()) {
            if (app instanceof LockValueEditor && lockKeys.has(app.lockKey)) app.onLockChanged();
        }
    });
}

/**
 * Whether a lock key belongs to a registered setting or keybinding that can be locked, so its value can be edited.
 * @param {string} lockKey
 * @returns {boolean}
 */
export function canEditLockValue(lockKey) {
    return getTarget(lockKey).lockable;
}

/**
 * Open the editor for a lock, or bring its open editor to the front.
 * @param {string} lockKey  "namespace.key" or "kb:namespace.action"
 */
export function openLockValueEditor(lockKey) {
    if (!getLock(lockKey) || !canEditLockValue(lockKey)) return;
    const existing = foundry.applications.instances.get(LockValueEditor.idFor(lockKey));
    if (existing) {
        existing.bringToFront();
        return;
    }
    new LockValueEditor(lockKey).render({ force: true });
}

// ---------------------------------------------------------------------------
//  Editor Application
// ---------------------------------------------------------------------------

export class LockValueEditor extends foundry.applications.api.ApplicationV2 {

    static DEFAULT_OPTIONS = {
        classes: ["nsl-value-editor"],
        tag: "form",
        window: {
            icon: "fa-solid fa-lock",
            contentClasses: ["standard-form"]
        },
        position: { width: 440, height: "auto" },
        form: {
            handler: LockValueEditor.#onSubmit,
            submitOnChange: false,
            closeOnSubmit: false
        }
    };

    /**
     * The application id of a lock's editor.
     * @param {string} lockKey
     * @returns {string}
     */
    static idFor(lockKey) {
        return `nsl-value-editor-${lockKey.replace(/[^\w-]/g, "-")}`;
    }

    /** @type {string} */
    lockKey;

    /** The handler of the locked item. */
    #target;

    /** Whether this edits a keybinding (controls) instead of a setting. */
    #isKeybinding;

    /** The value shown in the input; starts with the locked value. */
    #draft;

    /** Keybinding rows: {key, modifiers}, or {key: null} for a row that is waiting for a key. */
    #bindings = [];

    /**
     * @param {string} lockKey
     * @param {object} [options]
     */
    constructor(lockKey, options = {}) {
        super(foundry.utils.mergeObject({ id: LockValueEditor.idFor(lockKey) }, options));
        this.lockKey = lockKey;
        this.#target = getTarget(lockKey);
        this.#isKeybinding = lockKey.startsWith(KB_PREFIX);
        const value = foundry.utils.deepClone(getLock(lockKey)?.value);
        if (this.#isKeybinding) this.#bindings = _toBindingRows(value);
        else this.#draft = value;
    }

    /** @override */
    get title() {
        return game.i18n.format("NSL.Editor.Title", { name: this.#target.name });
    }

    // -----------------------------------------------------------------------
    //  Rendering
    // -----------------------------------------------------------------------

    /** @override */
    async _renderHTML() {
        const lock = getLock(this.lockKey);
        const type = lock?.type ?? "player";
        const state = getLockState(type);
        const root = document.createElement("div");
        root.classList.add("nsl-value-editor-body");

        // What the lock does with this value
        const desc = document.createElement("p");
        desc.classList.add("nsl-value-editor-desc", state.cssClass);
        desc.innerHTML = `<i class="${state.icon}" inert></i> <strong></strong> <span></span>`;
        desc.querySelector("strong").textContent = game.i18n.localize(state.label);
        desc.querySelector("span").textContent = game.i18n.localize(`NSL.Editor.Desc${TYPE_KEYS[type]}`);
        root.append(desc);

        if (this.#isKeybinding) root.append(this.#buildKeybindingEditor());
        else root.append(this.#buildSettingInput());

        // The lock manager's own value, for the types that keep it separate
        if (type !== "hard") {
            const own = document.createElement("p");
            own.classList.add("hint", "nsl-value-editor-own");
            own.textContent = game.i18n.format("NSL.Editor.YourValue", { value: this.#target.format(this.#target.readPlain()) });
            root.append(own);
        }

        // Buttons
        const footer = document.createElement("footer");
        footer.classList.add("form-footer");
        if (type !== "hard") {
            const useMine = document.createElement("button");
            useMine.type = "button";
            useMine.classList.add("nsl-value-editor-use-mine");
            useMine.innerHTML = `<i class="fa-solid fa-user" inert></i> <span></span>`;
            useMine.querySelector("span").textContent = game.i18n.localize("NSL.Editor.UseMine");
            useMine.addEventListener("click", () => this.#useOwnValue());
            footer.append(useMine);
        }
        const save = document.createElement("button");
        save.type = "submit";
        save.innerHTML = `<i class="fa-solid fa-floppy-disk" inert></i> <span></span>`;
        save.querySelector("span").textContent = game.i18n.localize("NSL.Editor.Save");
        footer.append(save);
        root.append(footer);

        return root;
    }

    /** @override */
    _configureRenderOptions(options) {
        super._configureRenderOptions(options);
        // The window icon follows the lock type
        const type = getLock(this.lockKey)?.type;
        if (type && this.hasFrame) {
            options.window ??= {};
            options.window.icon = getLockState(type).icon;
        }
    }

    /** @override */
    _replaceHTML(result, content) {
        content.replaceChildren(result);
    }

    /**
     * The input for a setting's value.
     * @returns {HTMLElement}
     */
    #buildSettingInput() {
        const { name, hint } = this.#target;
        const input = createValueInput(this.#target, this.#draft);
        if (input.dataset.nslJson) input.rows = 6;
        return foundry.applications.fields.createFormGroup({ label: name, hint, input, stacked: _isStacked(input), rootId: this.id });
    }

    /**
     * The key recorder for a keybinding's bindings.
     * @returns {HTMLElement}
     */
    #buildKeybindingEditor() {
                const group = document.createElement("div");
        group.classList.add("form-group", "stacked", "nsl-kb-editor");

        const label = document.createElement("label");
        label.textContent = this.#target.name;
        group.append(label);

        const fields = document.createElement("div");
        fields.classList.add("form-fields", "nsl-kb-fields");

        // Bindings the action always has; a lock can't change them
        const uneditable = this.#target.config?.uneditable ?? [];
        if (uneditable.length) {
            const fixed = document.createElement("div");
            fixed.classList.add("nsl-kb-fixed");
            for (const binding of uneditable) {
                const kbd = document.createElement("kbd");
                kbd.textContent = formatBinding(binding);
                fixed.append(kbd);
            }
            const note = document.createElement("span");
            note.classList.add("hint");
            note.textContent = game.i18n.localize("NSL.Editor.Uneditable");
            fixed.append(note);
            fields.append(fixed);
        }

        const list = document.createElement("ol");
        list.classList.add("nsl-kb-list");
        fields.append(list);

        const add = document.createElement("button");
        add.type = "button";
        add.classList.add("nsl-kb-add");
        add.innerHTML = `<i class="fa-solid fa-plus" inert></i> <span></span>`;
        add.querySelector("span").textContent = game.i18n.localize("NSL.Editor.AddBinding");
        add.addEventListener("click", () => {
            this.#bindings.push({ key: null, modifiers: [] });
            this.#renderBindingRows(list);
            list.querySelector("li:last-child input")?.focus();
        });
        fields.append(add);
        group.append(fields);

        const hint = document.createElement("p");
        hint.classList.add("hint");
        hint.textContent = game.i18n.localize("NSL.Editor.KeybindingHint");
        group.append(hint);

        this.#renderBindingRows(list);
        return group;
    }

    /**
     * Fill the keybinding list from the current rows, keeping the rest of the window as it is.
     * @param {HTMLOListElement} list
     */
    #renderBindingRows(list) {
        list.replaceChildren();
        if (!this.#bindings.length) {
            const empty = document.createElement("li");
            empty.classList.add("nsl-kb-empty", "hint");
            empty.textContent = game.i18n.localize("NSL.Editor.NoBindings");
            list.append(empty);
            return;
        }
        this.#bindings.forEach((binding, index) => {
            const row = document.createElement("li");
            row.classList.add("nsl-kb-row");

            const input = document.createElement("input");
            input.type = "text";
            input.readOnly = true;
            input.classList.add("nsl-kb-input");
            input.value = binding.key ? formatBinding(binding) : "";
            input.placeholder = game.i18n.localize("NSL.Editor.PressKey");
            input.setAttribute("aria-label", game.i18n.format("NSL.Editor.BindingLabel", { index: index + 1 }));
            input.addEventListener("keydown", event => this.#onBindingKeydown(event, index, input));

            const remove = document.createElement("button");
            remove.type = "button";
            remove.classList.add("icon", "fa-solid", "fa-trash", "nsl-kb-remove");
            remove.dataset.tooltip = "";
            remove.setAttribute("aria-label", game.i18n.localize("NSL.Editor.RemoveBinding"));
            remove.addEventListener("click", () => {
                this.#bindings.splice(index, 1);
                this.#renderBindingRows(list);
                list.querySelector(".nsl-kb-input")?.focus() ?? list.closest(".nsl-kb-editor")?.querySelector(".nsl-kb-add")?.focus();
            });

            row.append(input, remove);
            list.append(row);
        });
    }

    /**
     * Record a key combination into a binding row, the way Configure Controls does.
     * Tab and Shift + Tab still move the focus, so the window stays usable with the keyboard.
     * @param {KeyboardEvent} event
     * @param {number} index
     * @param {HTMLInputElement} input
     */
    #onBindingKeydown(event, index, input) {
        if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) return;
        event.preventDefault();
        event.stopImmediatePropagation();

        const { KeyboardManager } = foundry.helpers.interaction;
        const context = KeyboardManager.getKeyboardEventContext(event);
        const { MODIFIER_KEYS, MODIFIER_CODES } = KeyboardManager;
        const modifiers = [];
        if (context.isAlt && !MODIFIER_CODES[MODIFIER_KEYS.ALT].includes(context.key)) modifiers.push(MODIFIER_KEYS.ALT);
        if (context.isShift && !MODIFIER_CODES[MODIFIER_KEYS.SHIFT].includes(context.key)) modifiers.push(MODIFIER_KEYS.SHIFT);
        if (context.isControl && !MODIFIER_CODES[MODIFIER_KEYS.CONTROL].includes(context.key)) modifiers.push(MODIFIER_KEYS.CONTROL);

        const binding = { key: event.code, modifiers };
        this.#bindings[index] = binding;
        input.value = formatBinding({ ...binding, logicalKey: KeyboardManager.translateKey(event) });
    }

    // -----------------------------------------------------------------------
    //  Values
    // -----------------------------------------------------------------------

    /**
     * Put the lock manager's own value into the editor.
     */
    #useOwnValue() {
        const value = this.#target.readPlain();
        if (this.#isKeybinding) {
            this.#bindings = _toBindingRows(value);
            const list = this.element.querySelector(".nsl-kb-list");
            if (list) this.#renderBindingRows(list);
            return;
        }
        this.#draft = value;
        this.render();
    }

    /**
     * Read the value from the form.
     * @returns {{value?: *, error?: string}}
     */
    #readValue() {
        return this.#isKeybinding ? this.#target.clean(this.#bindings) : readValueInput(this.#target, this.form);
    }

    /**
     * The lock changed while the editor was open: close it if the lock was removed, otherwise show the new lock type.
     * Unsaved edits are kept.
     */
    onLockChanged() {
        if (!getLock(this.lockKey)) {
            this.close();
            return;
        }
        if (!this.#isKeybinding && this.rendered) {
            const { value, error } = this.#readValue();
            if (!error) this.#draft = value;
        }
        this.render();
    }

    /**
     * Save the value to the lock. Every client applies the saved lock map; only "Locked for everyone" also changes
     * the lock manager's own value.
     * @this {LockValueEditor}
     */
    static async #onSubmit() {
        const lock = getLock(this.lockKey);
        if (!lock) {
            ui.notifications.warn(game.i18n.localize("NSL.Editor.LockRemoved"));
            return this.close();
        }
        const { value, error } = this.#readValue();
        if (error) {
            ui.notifications.warn(error);
            return;
        }
        if (!plainEquals(value, lock.value)) {
            if (!await setLockValue(this.lockKey, value)) {
                ui.notifications.warn(game.i18n.localize("NSL.Editor.LockRemoved"));
                return this.close();
            }
            const notifKey = lock.type === "soft" ? "NSL.Notifications.SoftLockValueUpdated"
                : lock.type === "hard" ? "NSL.Notifications.HardLockValueUpdated" : "NSL.Notifications.PlayerLockValueUpdated";
            ui.notifications.info(game.i18n.format(notifKey, { names: this.#target.name }));
        }
        return this.close();
    }
}

// ---------------------------------------------------------------------------
//  Helpers
// ---------------------------------------------------------------------------

/**
 * Whether an input needs the full width (text areas and multi-line custom inputs).
 * @param {HTMLElement} input
 */
function _isStacked(input) {
    return input instanceof HTMLTextAreaElement || input?.tagName === "PROSE-MIRROR" || input?.tagName === "CODE-MIRROR";
}

/**
 * Editable rows from a locked bindings value.
 * @param {*} value
 * @returns {{key: string, modifiers: string[]}[]}
 */
function _toBindingRows(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(b => b?.key).map(b => ({ key: b.key, modifiers: [...(b.modifiers ?? [])] }));
}
