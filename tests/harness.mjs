/**
 * Runs the module's scripts in Node against Foundry's own data fields, Setting document, ClientSettings and
 * ClientKeybindings, read from a local Foundry source folder. Only the server, the browser and the windows are faked.
 * The folder is $FOUNDRY_PATH, or the newest FoundryVTT-Node-* folder next to this repository.
 */

import process from "node:process";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const FOUNDRY = process.env.FOUNDRY_PATH ?? path.join(root, fs.readdirSync(root)
    .filter(name => /^FoundryVTT-Node-[\d.]+$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1) ?? "FoundryVTT-Node");

const hooks = `
import { pathToFileURL } from "node:url";
export async function resolve(specifier, context, next) {
    const match = specifier.match(/^@(common|client)\\/(.*)$/);
    return next(match ? pathToFileURL(${JSON.stringify(FOUNDRY)} + "/" + match[1] + "/" + match[2]).href : specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const load = file => import(pathToFileURL(path.join(FOUNDRY, file)).href);

globalThis.CONFIG = { queries: {}, debug: {} };
globalThis.logger = console;
await load("common/primitives/_module.mjs");
globalThis.CONST = await load("common/constants.mjs");
const utils = await load("common/utils/_module.mjs");
const fields = await load("common/data/fields.mjs");
const abstract = await load("common/abstract/_module.mjs");
const { default: BaseSetting } = await load("common/documents/setting.mjs");
const { default: BaseUser } = await load("common/documents/user.mjs");

export { fields };

/** Evaluate a client class without its imports, which would pull in the whole client. */
function loadClass(file, scope) {
    const source = fs.readFileSync(path.join(FOUNDRY, file), "utf8")
        .replace(/^import .*;$/gm, "")
        .replace("export default class", "return class");
    return new Function(...Object.keys(scope), source)(...Object.values(scope));
}

// ---------------------------------------------------------------------------
//  Browser
// ---------------------------------------------------------------------------

class FakeStorage {
    getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; }
    setItem(key, value) { this[key] = String(value); }
    removeItem(key) { delete this[key]; }
}

export const messages = [];
export const reloads = [];
const notify = level => message => messages.push({ level, message });
globalThis.ui = { notifications: { info: notify("info"), warn: notify("warn"), error: notify("error") } };
globalThis.window = { location: { reload: () => reloads.push(Date.now()) } };

const hookCalls = [];
globalThis.Hooks = { callAll: (name, ...args) => hookCalls.push([name, ...args]) };

// ---------------------------------------------------------------------------
//  Server and Foundry
// ---------------------------------------------------------------------------

/** World and user settings in the fake database. */
let database = [];
/** Whether database writes fail. */
export const server = { offline: false };
const roundTrip = async () => {
    await new Promise(resolve => setTimeout(resolve, 2));
    if (server.offline) throw new Error("No connection");
};

class TestSetting extends loadClass("client/documents/setting.mjs", { ClientDocumentMixin: Base => Base, BaseSetting }) {
    static get implementation() { return TestSetting; }

    static async create(data, options = {}) {
        await roundTrip();
        const doc = new TestSetting({ ...data, _id: utils.randomID() });
        database.push(doc);
        doc.config?.onChange?.(doc.value, options, game.userId);
        return doc;
    }

    async update(data, options = {}) {
        await roundTrip();
        if (utils.isEmpty(this.updateSource(data))) return this;
        this.config?.onChange?.(this.value, options, game.userId);
        return this;
    }
}

const ClientSettings = loadClass("client/helpers/client-settings.mjs", { Setting: TestSetting, Hooks, SettingsConfig: class {} });
const ClientKeybindings = loadClass("client/helpers/interaction/client-keybindings.mjs", { KeyboardManager: { PROTECTED_KEYS: ["F5"], MODIFIER_KEYS: {}, MODIFIER_CODES: {} } });

class FakeSettingsConfig { static async reloadConfirm() {} }

globalThis.foundry = {
    utils, abstract,
    data: { fields },
    documents: {
        BaseUser,
        Setting: TestSetting,
        collections: {
            WorldSettings: class {
                getSetting(key, user = null) { return database.find(doc => doc.key === key && (doc._source.user ?? null) === user); }
            }
        }
    },
    helpers: { ClientSettings, interaction: { ClientKeybindings, KeyboardManager: { PROTECTED_KEYS: ["F5"] } } },
    applications: {
        api: { ApplicationV2: class {} },
        instances: new Map(),
        settings: { SettingsConfig: FakeSettingsConfig },
        sidebar: { apps: { ControlsConfig: class { static humanizeBinding(binding) { return [...binding.modifiers, binding.key].join(" + "); } } } }
    }
};

globalThis.libWrapper = {
    register(_id, target, wrapper) {
        const parts = target.split(".").slice(1);
        const name = parts.pop();
        const owner = parts.reduce((object, part) => object[part], foundry);
        const original = owner[name];
        owner[name] = function (...args) { return wrapper.call(this, original.bind(this), ...args); };
    }
};

// ---------------------------------------------------------------------------
//  World
// ---------------------------------------------------------------------------

/** Foundry's ids have 16 characters. */
export const idOf = name => name.padEnd(16, "0");

function makeUser(name, role) {
    const id = idOf(name);
    return {
        id, role, name, active: true,
        get isSelf() { return id === game.userId; },
        get isGM() { return role >= CONST.USER_ROLES.ASSISTANT; },
        can(permission) { return permission === "SETTINGS_MODIFY" ? role >= CONST.USER_ROLES.ASSISTANT : true; },
        hasPermission(permission) { return this.can(permission); },
        /** The server hands the query to the other client, which knows who asked. */
        async query(queryName, data) {
            const sender = game.user;
            const received = JSON.parse(JSON.stringify(data));
            logIn(name);
            try {
                return await CONFIG.queries[queryName](received, { user: sender });
            } finally {
                logIn(sender.name);
            }
        }
    };
}

/** Continue as another user, on the same browser. */
export function logIn(name) {
    game.userId = idOf(name);
    game.user = game.users.get(game.userId);
}

/** Use a browser without any stored data. */
export function newBrowser() {
    globalThis.localStorage = window.localStorage = new FakeStorage();
    globalThis.sessionStorage = new FakeStorage();
    globalThis.game?.settings?.storage.set("client", localStorage);
}
newBrowser();

class Users extends Map {
    getDesignatedUser(condition) { return [...this.values()].filter(condition).sort((a, b) => b.role - a.role)[0] ?? null; }
}

globalThis.game = {};
const constants = await import("../scripts/constants.js");
const { initEnforcer, applyLocks, onLockMapChanged } = await import("../scripts/enforcer.js");
const { registerLockQuery, getChangeAuthor } = await import("../scripts/lock-store.js");
const { MODULE_ID } = constants;
initEnforcer();
registerLockQuery();

/** The author reported by the last lock map change. */
export const lastChange = { author: null };

/**
 * Start a new world with the users "gm", "gm2", "trusted", "p1" and "p2", and log in as the GM.
 * @param {{settings?: object, keybindings?: object}} [registrations]  By key ("m.key")
 */
export async function newWorld({ settings = {}, keybindings = {} } = {}) {
    database = [];
    server.offline = false;
    messages.length = hookCalls.length = 0;
    newBrowser();
    const { ASSISTANT, GAMEMASTER, TRUSTED, PLAYER } = CONST.USER_ROLES;
    Object.assign(globalThis.game, {
        ready: true,
        version: "14.371",
        release: { version: "14.371" },
        system: { id: "test", version: "1.0.0" },
        world: { id: "test" },
        i18n: { localize: key => key, format: (key, data) => `${key} ${JSON.stringify(data)}` },
        users: new Users(),
        settings: undefined
    });
    for (const [name, role] of [["gm", GAMEMASTER], ["gm2", ASSISTANT], ["trusted", TRUSTED], ["p1", PLAYER], ["p2", PLAYER]]) {
        game.users.set(idOf(name), makeUser(name, role));
    }
    logIn("gm");
    game.settings = new ClientSettings([]);
    game.keybindings = new ClientKeybindings();

    const register = (key, config) => game.settings.register(...key.split("."), config);
    register(`${MODULE_ID}.${constants.SETTING_LOCK_MAP}`, {
        scope: "world", type: Object, default: {},
        onChange: (_value, options, userId) => onLockMapChanged(lastChange.author = getChangeAuthor(options, userId))
    });
    register(`${MODULE_ID}.${constants.SETTING_MIN_ROLE}`, { scope: "world", type: Number, default: GAMEMASTER });
    register(`${MODULE_ID}.${constants.SETTING_ALLOW_SETTINGS_MODIFY}`, { scope: "world", type: Boolean, default: true });
    register(`${MODULE_ID}.${constants.SETTING_SUGGESTED_REVS}`, { scope: "user", type: Object, default: {} });
    register(constants.KEYBINDINGS_SETTING, { scope: "client", type: Object, default: {}, onChange: () => game.keybindings.initialize() });
    for (const [key, config] of Object.entries(settings)) register(key, config);
    for (const [key, config] of Object.entries(keybindings)) game.keybindings.register(...key.split("."), config);
    game.keybindings.initialize();
    await applyLocks({ onLoad: true });
}

/** Save a lock map as it is, like an older version or another module could have. */
export async function writeLockMap(map) {
    const user = game.user.name;
    logIn("gm");
    await game.settings.set(MODULE_ID, constants.SETTING_LOCK_MAP, map);
    logIn(user);
}

/** Load the world as the given user. */
export async function join(name) {
    logIn(name);
    return applyLocks({ onLoad: true });
}

/** Wait until queued lock updates and applications are done. */
export const settle = (ms = 250) => new Promise(resolve => setTimeout(resolve, ms));

/** The keys currently bound to an action. */
export const keysOf = key => game.keybindings.get(...key.split(".")).map(binding => binding.key);
