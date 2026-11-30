/**
 * Nik's Settings Locks — Lock Value Editor
 *
 * A small window for changing the value stored in a lock without changing your own setting or controls.
 * Opened from the lock picker ("Edit locked value…") in Configure Settings, Configure Controls and the Lock Manager.
 * - Settings use the same input Configure Settings shows for them; structured values are edited as JSON.
 * - Controls use a key recorder like Configure Controls.
 * Only "Locked for everyone" also changes your own value, because that lock binds you too.
 */

import { MODULE_ID, KB_PREFIX, LOCKS_CHANGED_HOOK, getLock, setLock, getEditableBindings } from "./lock-store.js";
import { formatBinding, formatValue, lockDisplayName } from "./format.js";

/** Lock type → the icon of its lock state (same as the lock picker). */
const TYPE_ICONS = { soft: "fa-solid fa-thumbtack", player: "fa-solid fa-user-lock", hard: "fa-solid fa-lock" };

/** Lock type → the suffix of its NSL.LockType.* / NSL.Editor.Desc* keys. */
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
 * Whether a lock key belongs to a registered setting or keybinding, so its value can be edited.
 * @param {string} lockKey
 * @returns {boolean}
 */
export function canEditLockValue(lockKey) {
    if (lockKey.startsWith(KB_PREFIX)) return game.keybindings.actions.has(lockKey.slice(KB_PREFIX.length));
    return game.settings.settings.has(lockKey);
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
        this.#isKeybinding = lockKey.startsWith(KB_PREFIX);
        const value = foundry.utils.deepClone(getLock(lockKey)?.value);
        if (this.#isKeybinding) this.#bindings = _toBindingRows(value);
        else this.#draft = value;
    }

    /** @override */
    get title() {
        return game.i18n.format("NSL.Editor.Title", { name: lockDisplayName(this.lockKey) });
    }

    /** The action key of a keybinding lock ("namespace.action"). */
    get #actionKey() {
        return this.lockKey.slice(KB_PREFIX.length);
    }

    // -----------------------------------------------------------------------
    //  Rendering
    // -----------------------------------------------------------------------

    /** @override */
    async _renderHTML() {
        const lock = getLock(this.lockKey);
        const type = lock?.type ?? "player";
        const root = document.createElement("div");
        root.classList.add("nsl-value-editor-body");

        // What the lock does with this value
        const desc = document.createElement("p");
        desc.classList.add("nsl-value-editor-desc", `nsl-${type}`);
        desc.innerHTML = `<i class="${TYPE_ICONS[type]}" inert></i> <strong></strong> <span></span>`;
        desc.querySelector("strong").textContent = game.i18n.localize(`NSL.LockType.${TYPE_KEYS[type]}`);
        desc.querySelector("span").textContent = game.i18n.localize(`NSL.Editor.Desc${TYPE_KEYS[type]}`);
        root.append(desc);

        if (this.#isKeybinding) root.append(this.#buildKeybindingEditor());
        else root.append(this.#buildSettingInput());

        // The lock manager's own value, for the types that keep it separate
        if (type !== "hard") {
            const own = document.createElement("p");
            own.classList.add("hint", "nsl-value-editor-own");
            own.textContent = game.i18n.format("NSL.Editor.YourValue", { value: formatValue(this.#ownValue(), this.#isKeybinding) });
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
        const icon = TYPE_ICONS[getLock(this.lockKey)?.type];
        if (icon && this.hasFrame) {
            options.window ??= {};
            options.window.icon = icon;
        }
    }

    /** @override */
    _replaceHTML(result, content) {
        content.replaceChildren(result);
    }

    /**
     * The input for a setting's value: the same field Configure Settings renders, or JSON for structured values.
     * @returns {HTMLElement}
     */
    #buildSettingInput() {
        const config = game.settings.settings.get(this.lockKey);
        const { field, folder, json } = _settingField(config);
        const label = config.name ? game.i18n.localize(config.name) : this.lockKey;
        const hint = config.hint ? game.i18n.localize(config.hint) : "";

        if (!json) {
            try {
                const inputConfig = { name: "value", value: this.#draft, localize: true };
                if (config.type instanceof foundry.data.fields.DataField && config.input) inputConfig.input = config.input;
                let input;
                if (folder) {
                    input = foundry.applications.elements.HTMLFilePickerElement.create({ name: "value", type: "folder", value: this.#draft ?? "" });
                } else {
                    input = field.toInput(inputConfig);
                }
                return foundry.applications.fields.createFormGroup({ label, hint, input, stacked: _isStacked(input), rootId: this.id });
            } catch (err) {
                // Fields without their own input fall back to JSON
                console.debug(`${MODULE_ID} | No input for ${this.lockKey}, editing it as JSON:`, err);
            }
        }

        const textarea = document.createElement("textarea");
        textarea.name = "value";
        textarea.classList.add("nsl-value-editor-json");
        textarea.rows = 6;
        textarea.id = `${this.id}-value`;
        textarea.dataset.nslJson = "true";
        try {
            textarea.value = JSON.stringify(this.#draft, null, 2) ?? "";
        } catch {
            textarea.value = String(this.#draft ?? "");
        }
        return foundry.applications.fields.createFormGroup({ label, hint, input: textarea, stacked: true });
    }

    /**
     * The key recorder for a keybinding's bindings.
     * @returns {HTMLElement}
     */
    #buildKeybindingEditor() {
        const actionConfig = game.keybindings.actions.get(this.#actionKey);
        const group = document.createElement("div");
        group.classList.add("form-group", "stacked", "nsl-kb-editor");

        const label = document.createElement("label");
        label.textContent = lockDisplayName(this.lockKey);
        group.append(label);

        const fields = document.createElement("div");
        fields.classList.add("form-fields", "nsl-kb-fields");

        // Bindings the action always has; a lock can't change them
        const uneditable = actionConfig?.uneditable ?? [];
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
     * This client's own value of the item.
     * @returns {*}
     */
    #ownValue() {
        try {
            if (this.#isKeybinding) return getEditableBindings(this.#actionKey);
            const config = game.settings.settings.get(this.lockKey);
            return game.settings.get(config.namespace, config.key);
        } catch {
            return undefined;
        }
    }

    /**
     * Put the lock manager's own value into the editor.
     */
    #useOwnValue() {
        const value = foundry.utils.deepClone(this.#ownValue());
        if (this.#isKeybinding) {
            this.#bindings = _toBindingRows(value);
            const list = this.element.querySelector(".nsl-kb-list");
            if (list) this.#renderBindingRows(list);
            return;
        }
        this.#draft = value instanceof foundry.abstract.DataModel ? value.toObject() : value;
        this.render();
    }

    /**
     * Read the value from the form.
     * @returns {{value?: *, error?: string}}
     */
    #readValue() {
        if (this.#isKeybinding) return this.#readBindings();

        const element = this.form.elements.namedItem("value");
        if (element?.dataset?.nslJson) {
            try {
                return { value: JSON.parse(element.value) };
            } catch {
                return { error: game.i18n.localize("NSL.Manager.InvalidJSON") };
            }
        }

        const raw = new foundry.applications.ux.FormDataExtended(this.form).object.value;
        const config = game.settings.settings.get(this.lockKey);
        const { field } = _settingField(config);
        if (!field) return { value: raw };
        try {
            const value = field.clean(raw);
            const failure = field.validate(value);
            if (failure) return { error: game.i18n.format("NSL.Editor.InvalidValue", { error: failure.asError?.().message ?? String(failure) }) };
            return { value };
        } catch (err) {
            return { error: game.i18n.format("NSL.Editor.InvalidValue", { error: err.message }) };
        }
    }

    /**
     * The recorded bindings, without empty rows and duplicates.
     * @returns {{value?: object[], error?: string}}
     */
    #readBindings() {
        const { KeyboardManager } = foundry.helpers.interaction;
        const reserved = game.keybindings.actions.get(this.#actionKey)?.reservedModifiers ?? [];
        const bindings = [];
        for (const { key, modifiers = [] } of this.#bindings) {
            if (!key) continue;
            if (KeyboardManager.PROTECTED_KEYS.includes(key) || reserved.includes(key)) {
                return { error: game.i18n.format("NSL.Editor.KeyNotAllowed", { key: formatBinding({ key, modifiers }) }) };
            }
            if (bindings.some(b => b.key === key && foundry.utils.equals([...b.modifiers].sort(), [...modifiers].sort()))) continue;
            bindings.push({ key, modifiers: [...modifiers] });
        }
        return { value: bindings };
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
        if (!_sameValue(value, lock.value)) {
            await setLock(this.lockKey, lock.type, value);
            const notifKey = lock.type === "soft" ? "NSL.Notifications.SoftLockValueUpdated"
                : lock.type === "hard" ? "NSL.Notifications.HardLockValueUpdated" : "NSL.Notifications.PlayerLockValueUpdated";
            ui.notifications.info(game.i18n.format(notifKey, { names: lockDisplayName(this.lockKey) }));
        }
        return this.close();
    }
}

// ---------------------------------------------------------------------------
//  Helpers
// ---------------------------------------------------------------------------

/**
 * The DataField Configure Settings uses to render a setting (see SettingsConfig#_prepareCategoryData).
 * @param {object} config  The setting's registration
 * @returns {{field: foundry.data.fields.DataField|null, folder: boolean, json: boolean}}
 */
function _settingField(config) {
    const fields = foundry.data.fields;
    const type = config.type;
    if (type instanceof fields.DataField) return { field: type, folder: false, json: false };
    if (type === Boolean) return { field: new fields.BooleanField({ initial: config.default ?? false }), folder: false, json: false };
    if (type === Number) {
        const { min, max, step } = config.range ?? {};
        return {
            field: new fields.NumberField({ required: true, choices: config.choices, initial: config.default, min, max, step }),
            folder: false,
            json: false
        };
    }
    // Objects, arrays and data models are stored as structured data
    if (type && type !== String) return { field: null, folder: false, json: true };
    if (config.filePicker) {
        const categories = {
            audio: ["AUDIO"], folder: [], font: ["FONT"], graphics: ["GRAPHICS"], image: ["IMAGE"],
            imagevideo: ["IMAGE", "VIDEO"], text: ["TEXT"], texture: ["TEXTURE"], video: ["VIDEO"]
        }[config.filePicker] ?? Object.keys(CONST.FILE_CATEGORIES).filter(c => c !== "HTML");
        if (categories.length) return { field: new fields.FilePathField({ required: true, blank: true, categories }), folder: false, json: false };
        return { field: new fields.StringField({ required: true }), folder: true, json: false };
    }
    return { field: new fields.StringField({ required: true, choices: config.choices }), folder: false, json: false };
}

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

/**
 * Compare two values in their stored (JSON) form.
 */
function _sameValue(a, b) {
    try {
        return foundry.utils.equals(JSON.parse(JSON.stringify(a ?? null)), JSON.parse(JSON.stringify(b ?? null)));
    } catch {
        return false;
    }
}
