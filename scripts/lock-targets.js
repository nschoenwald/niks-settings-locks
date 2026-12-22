/**
 * Nik's Settings Locks — Lock Targets
 *
 * One handler each for the two things that can be locked: settings and keybindings. Both offer the same interface,
 * so the enforcer, the store and the windows don't need to know which one they deal with:
 *   exists, lockable, writable, kind, namespace, key, name, hint, isHidden, requiresReload, perUser, defaultValue,
 *   read(), write(value), equals(a, b), isUsable(value), repair(value), clean(raw), format(value)
 */

import { MODULE_ID, KB_PREFIX, KEYBINDINGS_SETTING } from "./constants.js";
import { formatBinding, formatPlain } from "./format.js";

// ---------------------------------------------------------------------------
//  Public API
// ---------------------------------------------------------------------------

/**
 * The handler for a lock key.
 * @param {string} lockKey  "namespace.key" or "kb:namespace.action"
 * @returns {SettingTarget|KeybindingTarget}
 */
export function getTarget(lockKey) {
    return lockKey.startsWith(KB_PREFIX) ? new KeybindingTarget(lockKey) : new SettingTarget(lockKey);
}

/**
 * The handlers of every registered setting and keybinding that can be locked.
 * @returns {(SettingTarget|KeybindingTarget)[]}
 */
export function getAllTargets() {
    const keys = [...game.settings.settings.keys(), ...[...game.keybindings.actions.keys()].map(key => KB_PREFIX + key)];
    return keys.map(getTarget).filter(target => target.lockable);
}

/**
 * A value in the plain form it's stored in: class instances (DataModels, Colors) as their data, Sets as lists.
 * @param {*} value
 * @returns {*}
 */
export function toPlain(value) {
    if (value === undefined) return undefined;
    const json = JSON.stringify(value, (_key, v) => v instanceof Set ? Array.from(v) : v);
    return json === undefined ? undefined : JSON.parse(json);
}

/**
 * Compare two values in their stored form.
 * @returns {boolean}
 */
export function plainEquals(a, b) {
    if (a === b) return true;
    if (a === null || a === undefined || b === null || b === undefined) return false;
    try {
        return foundry.utils.equals(toPlain(a), toPlain(b));
    } catch {
        return false;
    }
}

// ---------------------------------------------------------------------------
//  Shared Base
// ---------------------------------------------------------------------------

class LockTarget {

    /**
     * @param {string} lockKey
     * @param {string} key  The key without the lock key prefix
     */
    constructor(lockKey, key) {
        this.lockKey = lockKey;
        this.key = key;
        const [namespace, ...parts] = key.split(".");
        this.namespace = namespace;
        /** The key within the namespace */
        this.id = parts.join(".");
    }

    /** The registration of the setting or keybinding, or undefined. */
    get config() { return undefined; }

    /** Whether it's registered in this world right now. */
    get exists() { return !!this.config; }

    /** Display name; falls back to the lock key. */
    get name() { return this.config?.name ? game.i18n.localize(this.config.name) : this.lockKey; }

    get hint() { return this.config?.hint ? game.i18n.localize(this.config.hint) : ""; }

    /** This client's current value in its stored form, or undefined if it can't be read. */
    readPlain() {
        try {
            return toPlain(this.read());
        } catch {
            return undefined;
        }
    }

    /** Compare two values the way they'd be stored. */
    equals(a, b) { return plainEquals(a, b); }

    /** Fix the known defects of a stored lock value. */
    repair(value) { return value; }
}

// ---------------------------------------------------------------------------
//  Settings
// ---------------------------------------------------------------------------

export class SettingTarget extends LockTarget {

    kind = "setting";

    constructor(lockKey) {
        super(lockKey, lockKey);
    }

    get config() { return game.settings.settings.get(this.key); }

    /**
     * Only client and user settings can be locked: enforcing world settings from players' clients would fail.
     * Foundry's stored keybindings are left out, because a lock on all of them would fight the locks on single ones.
     */
    get lockable() {
        const scope = this.config?.scope;
        return (scope === "client" || scope === "user") && this.namespace !== MODULE_ID && this.key !== KEYBINDINGS_SETTING;
    }

    /** Whether this user may write it. */
    get writable() { return this.lockable; }

    /** Saved per user in the world instead of per browser. */
    get perUser() { return this.config?.scope === "user"; }

    /** Not shown in Configure Settings (set in a sub-menu or by the interface). */
    get isHidden() { return this.config?.config === false; }

    get requiresReload() { return !!this.config?.requiresReload; }

    get defaultValue() { return this.config?.default ?? null; }

    read() { return game.settings.get(this.namespace, this.id); }

    write(value) { return game.settings.set(this.namespace, this.id, value); }

    /**
     * Both values are read back through the setting's type, as game.settings.get() does: a locked value saved as "1"
     * for a Number setting equals the 1 that game.settings.get() returns.
     * @override
     */
    equals(a, b) { return plainEquals(this.#cast(a), this.#cast(b)); }

    #cast(value) {
        if (value === undefined) return value;
        try {
            return new foundry.documents.Setting({ key: this.key, value: JSON.stringify(toPlain(value)) }).value;
        } catch {
            return value;
        }
    }

    /**
     * Whether a stored lock value can be enforced. Before 14.9.0 a lock could be saved without a value, and a list of
     * unique entries (Set) as an empty object.
     */
    isUsable(value) {
        if (value === undefined) return false;
        if (this.config?.type instanceof foundry.data.fields.ArrayField) return value === null || Array.isArray(value);
        return true;
    }

    /**
     * How to edit this setting: the DataField Configure Settings would use (see SettingsConfig#_prepareCategoryData),
     * or JSON for structured values.
     * @returns {{field: foundry.data.fields.DataField|null, folder: boolean, json: boolean}}
     */
    get editor() {
        const fields = foundry.data.fields;
        const config = this.config;
        const type = config.type;
        const use = field => ({ field, folder: false, json: false });
        if (type instanceof fields.DataField) return use(type);
        const choices = this.choices ?? undefined;
        if (type === Boolean) return use(new fields.BooleanField({ initial: config.default ?? false }));
        if (type === Number) {
            const { min, max, step } = config.range ?? {};
            return use(new fields.NumberField({ required: true, nullable: false, choices, initial: config.default ?? undefined, min, max, step }));
        }
        // Objects, arrays and data models are stored as structured data
        if (type && type !== String) return { field: null, folder: false, json: true };
        if (config.filePicker) {
            const categories = {
                audio: ["AUDIO"], folder: [], font: ["FONT"], graphics: ["GRAPHICS"], image: ["IMAGE"],
                imagevideo: ["IMAGE", "VIDEO"], text: ["TEXT"], texture: ["TEXTURE"], video: ["VIDEO"]
            }[config.filePicker] ?? Object.keys(CONST.FILE_CATEGORIES).filter(c => c !== "HTML");
            if (categories.length) return use(new fields.FilePathField({ required: true, blank: true, categories }));
            return { field: new fields.StringField({ required: true }), folder: true, json: false };
        }
        return use(new fields.StringField({ required: true, choices, blank: !choices || ("" in choices) }));
    }

    /**
     * The allowed values with their labels, or null.
     * A DataField's list of choices holds the values themselves. For settings registered with a plain type, Foundry
     * uses the position in the list as the value.
     * @returns {Record<string, *>|null}
     */
    get choices() {
        const choices = this.#rawChoices;
        const isField = this.config?.type instanceof foundry.data.fields.DataField;
        if (!choices || typeof choices !== "object") return null;
        if (!Array.isArray(choices)) return choices;
        return Object.fromEntries(choices.map((choice, index) => [isField ? choice : index, choice]));
    }

    get #rawChoices() {
        const type = this.config?.type;
        const isField = type instanceof foundry.data.fields.DataField;
        const choices = isField ? (type.choices ?? type.element?.choices) : this.config?.choices;
        return typeof choices === "function" ? choices() : choices;
    }

    /**
     * Whether Configure Settings shows this setting's value correctly. For a DataField with a list of choices, Foundry's
     * input uses the position in the list as the value, which the field itself refuses (seen in 14.371).
     */
    get hasWorkingInput() {
        return !(this.config?.type instanceof foundry.data.fields.DataField && Array.isArray(this.#rawChoices));
    }

    /**
     * Turn a value from an input into the value to store.
     * @param {*} raw
     * @returns {{value?: *, error?: string}}
     */
    clean(raw) {
        const invalid = error => ({ error: game.i18n.format("NSL.Editor.InvalidValue", { error }) });
        const type = this.config.type;
        try {
            if (foundry.utils.isSubclass(type, foundry.abstract.DataModel)) {
                return { value: toPlain(type.fromSource(raw ?? {}, { strict: true })) };
            }
            const { field } = this.editor;
            if (!field) {
                if (type === Array && !Array.isArray(raw)) return { error: game.i18n.localize("NSL.Manager.InvalidJSON") };
                return { value: raw };
            }
            // clean() would silently replace an empty input with the default where the setting doesn't allow empty values
            if (raw === "" && field instanceof foundry.data.fields.NumberField) raw = null;
            const failure = ((raw === null || raw === "") && field.validate(raw)) || undefined;
            if (failure) return invalid(failure.message);
            const value = field.clean(raw);
            const problem = field.validate(value);
            return problem ? invalid(problem.message) : { value: toPlain(value) };
        } catch (err) {
            return invalid(err.message);
        }
    }

    /** Short plain text for a value; the label for a value from a list of choices. */
    format(value) {
        const choice = (typeof value === "string" || typeof value === "number") ? this.choices?.[value] : undefined;
        if (choice !== undefined) return game.i18n.localize(String(choice?.label ?? choice));
        return formatPlain(toPlain(value));
    }
}

// ---------------------------------------------------------------------------
//  Keybindings
// ---------------------------------------------------------------------------

export class KeybindingTarget extends LockTarget {

    kind = "keybinding";
    perUser = false;
    isHidden = false;
    requiresReload = false;

    constructor(lockKey) {
        super(lockKey, lockKey.slice(KB_PREFIX.length));
    }

    get config() { return game.keybindings?.actions?.get(this.key); }

    /** Actions that only have uneditable bindings can't be locked. */
    get lockable() {
        const config = this.config;
        return !!config && !(config.editable?.length === 0 && config.uneditable?.length > 0);
    }

    /** Whether this user may write it: Foundry refuses changes to GM-only actions from players. */
    get writable() { return this.lockable && (!this.config.restricted || game.user.isGM); }

    get defaultValue() { return this.config?.editable ?? []; }

    /**
     * The editable part of the action's current bindings, which is what a lock holds.
     * game.keybindings.get() returns the action's uneditable bindings followed by its editable ones,
     * while game.keybindings.set() stores whatever it is given as the editable bindings.
     * @returns {object[]}
     */
    read() {
        return game.keybindings.get(this.namespace, this.id).slice(this.config?.uneditable?.length ?? 0);
    }

    write(value) { return game.keybindings.set(this.namespace, this.id, value); }

    isUsable(value) { return Array.isArray(value); }

    /**
     * Remove the action's uneditable bindings from the front of a locked bindings list.
     * Locks made before 14.3.2 included them, so the locked value never matched the client's value: it was applied
     * again on every load and each time stored another copy of the uneditable bindings. Repeated copies are removed too.
     * @override
     */
    repair(bindings) {
        const uneditable = this.config?.uneditable ?? [];
        if (!uneditable.length || !Array.isArray(bindings)) return bindings;
        const same = (a, b) => a?.key === b?.key && foundry.utils.equals(a?.modifiers ?? [], b?.modifiers ?? []);
        let start = 0;
        while (uneditable.every((binding, i) => same(binding, bindings[start + i]))) start += uneditable.length;
        return start ? bindings.slice(start) : bindings;
    }

    /**
     * Check recorded bindings; empty rows and duplicates are dropped.
     * @param {{key: string|null, modifiers?: string[]}[]} raw
     * @returns {{value?: object[], error?: string}}
     */
    clean(raw) {
        const protectedKeys = foundry.helpers.interaction.KeyboardManager.PROTECTED_KEYS;
        const reserved = this.config?.reservedModifiers ?? [];
        const bindings = [];
        for (const { key, modifiers = [] } of raw) {
            if (!key) continue;
            if (protectedKeys.includes(key) || reserved.includes(key)) {
                return { error: game.i18n.format("NSL.Editor.KeyNotAllowed", { key: formatBinding({ key, modifiers }) }) };
            }
            if (bindings.some(b => b.key === key && foundry.utils.equals([...b.modifiers].sort(), [...modifiers].sort()))) continue;
            bindings.push({ key, modifiers: [...modifiers] });
        }
        return { value: bindings };
    }

    format(value) {
        return Array.isArray(value) && value.length ? value.map(formatBinding).join(", ") : "—";
    }
}
