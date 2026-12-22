import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fields, newWorld, newBrowser, join, logIn, writeLockMap, settle, idOf, keysOf, messages, server, lastChange } from "./harness.mjs";

// Imported after the harness has set up Foundry's globals
const { getLock, getLockMap, setLock, setLockValue, removeLocks, resendSuggestedValues, changeLocks } = await import("../scripts/lock-store.js");
const { getTarget, getAllTargets } = await import("../scripts/lock-targets.js");
const { changeLockType } = await import("../scripts/lock-picker.js");

console.log = console.warn = () => {};

const KB = "kb:m.act";
const Z = [{ key: "KeyZ", modifiers: [] }];
const B = [{ key: "KeyB", modifiers: [] }];
const get = key => game.settings.get(...key.split("."));
const set = (key, value) => game.settings.set(...key.split("."), value);
const blocked = () => messages.some(m => m.level === "warn" && m.message.includes("LockBlocked"));

beforeEach(() => newWorld({
    settings: {
        "m.flag": { name: "Flag", scope: "client", type: Boolean, default: false },
        "m.text": { scope: "client", type: String, default: "d" },
        "m.user": { scope: "user", type: String, default: "d" },
        "m.world": { scope: "world", type: String, default: "d" },
        "m.count": { scope: "client", type: Number, default: 5 },
        "m.range": { scope: "client", type: Number, default: 5, range: { min: 0, max: 10, step: 1 } },
        "m.tags": { scope: "client", type: new fields.SetField(new fields.StringField()), default: ["x"] },
        "m.place": { scope: "client", type: new fields.StringField({ choices: ["top", "bottom"], initial: "top" }) },
        "m.old": { scope: "client", type: Number, choices: ["zero", "one"], default: 0 },
        "m.blank": { scope: "client", type: String, choices: { "": "None", a: "A" }, default: "" },
        "m.color": { scope: "client", type: new fields.ColorField() }
    },
    keybindings: {
        "m.act": { name: "Act", editable: [{ key: "KeyA" }] },
        "m.mixed": { uneditable: [{ key: "KeyU" }], editable: [{ key: "KeyE" }] },
        "m.gm": { editable: [{ key: "KeyG" }], restricted: true }
    }
}));

// ---------------------------------------------------------------------------
//  Enforcement
// ---------------------------------------------------------------------------

test("a player lock is applied to players and blocks their changes, but not the GM's", async () => {
    await setLock("m.text", "player", "locked");
    await set("m.text", "gm value");
    assert.equal(get("m.text"), "gm value");
    await settle();
    assert.equal(getLock("m.text").value, "locked");
    await join("p1");
    assert.equal(get("m.text"), "locked");
    await set("m.text", "hack");
    assert.equal(get("m.text"), "locked");
    assert.ok(blocked());
});

test("a lock for everyone binds the GM, and the GM's own change updates it", async () => {
    await setLock("m.text", "hard", "locked");
    await settle(20);
    assert.equal(get("m.text"), "locked");
    await set("m.text", "new");
    await settle();
    assert.equal(getLock("m.text").value, "new");
});

test("saving an unchanged value doesn't touch a suggested value", async () => {
    await setLock("m.text", "soft", "suggested");
    const { rev } = getLock("m.text");
    await set("m.text", "d");
    await settle();
    assert.deepEqual(getLock("m.text"), { type: "soft", value: "suggested", rev });
});

test("a keybinding lock blocks single changes", async () => {
    await setLock(KB, "player", Z);
    await join("p1");
    await game.keybindings.set("m", "act", B);
    assert.deepEqual(keysOf("m.act"), ["KeyZ"]);
    assert.ok(blocked());
});

test("Reset Defaults in Configure Controls keeps locked keybindings and resets the others", async () => {
    await setLock(KB, "player", Z);
    await join("p1");
    await game.keybindings.set("m", "mixed", B);
    await game.keybindings.resetDefaults();
    assert.deepEqual(keysOf("m.act"), ["KeyZ"]);
    assert.deepEqual(keysOf("m.mixed"), ["KeyU", "KeyE"]);
    assert.deepEqual(game.settings.settings.get("core.keybindings").default, {}, "Foundry's default stays untouched");
});

test("Reset Defaults keeps keybindings locked for everyone for the GM too, but not player locks", async () => {
    await setLock(KB, "hard", Z);
    await setLock("kb:m.mixed", "player", Z);
    await game.keybindings.set("m", "mixed", B);
    await game.keybindings.resetDefaults();
    await settle();
    assert.deepEqual(keysOf("m.act"), ["KeyZ"]);
    assert.deepEqual(keysOf("m.mixed"), ["KeyU", "KeyE"]);
    assert.deepEqual(getLock(KB).value, Z);
});

test("the GM can still change a keybinding locked for everyone", async () => {
    await setLock(KB, "hard", Z);
    await settle(20);
    await game.keybindings.set("m", "act", B);
    await settle();
    assert.deepEqual(keysOf("m.act"), ["KeyB"]);
    assert.equal(getLock(KB).value[0].key, "KeyB");
});

test("a lock on Foundry's whole keybindings setting is ignored", async () => {
    await writeLockMap({ "core.keybindings": { type: "player", value: { "m.act": B }, rev: 1 }, [KB]: { type: "player", value: Z, rev: 1 } });
    await join("p1");
    assert.deepEqual(keysOf("m.act"), ["KeyZ"]);
    assert.ok(!getAllTargets().some(target => target.key === "core.keybindings"));
});

test("keybindings only GMs may change are left alone for players", async () => {
    await setLock("kb:m.gm", "player", Z);
    const applied = await join("p1");
    assert.equal(applied.size, 0);
});

test("resetting a locked item to its default through code stores the default in the lock", async () => {
    await setLock("m.flag", "hard", true);
    await setLock(KB, "hard", Z);
    await settle(20);
    await set("m.flag", undefined);
    await game.keybindings.set("m", "act", undefined);
    await settle();
    assert.equal(getLock("m.flag").value, false);
    assert.equal(getLock(KB).value[0].key, "KeyA");
});

test("locks without a usable value are ignored", async () => {
    await writeLockMap({ "m.flag": { type: "hard", rev: 1 }, "m.tags": { type: "player", value: {}, rev: 1 }, [KB]: { type: "player", rev: 1 } });
    const applied = await join("p1");
    assert.equal(applied.size, 0);
    await set("m.tags", ["mine"]);
    assert.deepEqual([...get("m.tags")], ["mine"]);
});

test("settings that hold a Set can be locked", async () => {
    await set("m.tags", ["a", "b"]);
    await changeLockType("m.tags", "player");
    assert.deepEqual(getLock("m.tags").value, ["a", "b"]);
    newBrowser();
    await join("p1");
    assert.deepEqual([...get("m.tags")], ["a", "b"]);
    await set("m.tags", ["hack"]);
    assert.deepEqual([...get("m.tags")], ["a", "b"]);
    assert.ok(blocked());
});

// ---------------------------------------------------------------------------
//  Suggested values
// ---------------------------------------------------------------------------

test("a suggested value reaches a player once, and again after it's re-sent", async () => {
    await setLock("m.text", "soft", "suggested");
    await join("p1");
    assert.equal(get("m.text"), "suggested");
    await set("m.text", "mine");
    await join("p1");
    assert.equal(get("m.text"), "mine");
    logIn("gm");
    assert.equal(await resendSuggestedValues(), 1);
    await join("p1");
    assert.equal(get("m.text"), "suggested");
});

test("suggested values of user settings are tracked per user, not per browser", async () => {
    await setLock("m.user", "soft", "suggested");
    await join("p1");
    assert.equal(get("m.user"), "suggested");
    await join("p2");
    assert.equal(get("m.user"), "suggested", "a second player on the same browser gets it too");
    await join("p1");
    await set("m.user", "mine");
    newBrowser();
    await join("p1");
    assert.equal(get("m.user"), "mine", "another browser doesn't apply it again");
});

test("updating keeps a player's own value of a user setting that was tracked in the browser", async () => {
    await setLock("m.user", "soft", "suggested");
    logIn("p1");
    await set("m.user", "mine");
    localStorage.setItem("niks-settings-locks.softLockRevs.test", JSON.stringify({ "m.user": getLock("m.user").rev }));
    await join("p1");
    assert.equal(get("m.user"), "mine");
    await join("p2");
    assert.equal(get("m.user"), "suggested");
});

// ---------------------------------------------------------------------------
//  Saving
// ---------------------------------------------------------------------------

test("changes made at the same moment don't overwrite each other", async () => {
    await Promise.all([setLock("m.text", "soft", "a"), setLock("m.flag", "hard", true), setLock(KB, "player", Z)]);
    assert.deepEqual(Object.keys(getLockMap()).sort(), [KB, "m.flag", "m.text"].sort());
    await Promise.all([removeLocks(["m.text"]), setLockValue("m.flag", false)]);
    assert.deepEqual(Object.keys(getLockMap()).sort(), [KB, "m.flag"].sort());
    assert.equal(getLock("m.flag").value, false);
});

test("another GM's change is saved by the first GM and still counts as theirs", async () => {
    logIn("gm2");
    await setLock("m.text", "player", "x");
    assert.equal(getLock("m.text").value, "x");
    assert.equal(lastChange.author, idOf("gm2"));
});

test("only lock managers can change locks through the GM", async () => {
    logIn("p1");
    await assert.rejects(setLock("m.text", "hard", "x"), /not allowed/);
    logIn("gm");
    await set("niks-settings-locks.minimumRole", CONST.USER_ROLES.TRUSTED);
    logIn("trusted");
    assert.ok(await setLock("m.text", "hard", "x"));
    await assert.rejects(changeLocks({ set: { [KB]: { type: "hard", value: "x" } } }), /Invalid lock entry/);
});

test("a manager who may save settings does it themselves when the writer doesn't answer", async () => {
    game.users.get(idOf("gm")).query = async () => { throw new Error("operation has timed out"); };
    logIn("gm2");
    assert.ok(await setLock("m.text", "soft", "x"));
    assert.equal(getLock("m.text").value, "x");
});

test("a failed save tells the user, and the next one works", async () => {
    server.offline = true;
    await assert.rejects(setLock("m.text", "soft", "x"));
    assert.ok(messages.some(m => m.level === "error" && m.message.includes("SaveFailed")));
    server.offline = false;
    assert.ok(await setLock("m.text", "soft", "x"));
});

test("a value can't be set on a lock that is gone", async () => {
    assert.equal(await setLockValue("m.text", "x"), false);
    assert.equal(getLock("m.text"), null);
});

test("switching the lock type keeps the locked value", async () => {
    await setLock("m.text", "soft", "locked");
    await changeLockType("m.text", "player", "ignored");
    assert.deepEqual([getLock("m.text").type, getLock("m.text").value], ["player", "locked"]);
});

test("a new lock takes the value shown in the form", async () => {
    await changeLockType("m.text", "player", "unsaved");
    assert.equal(getLock("m.text").value, "unsaved");
    assert.equal(get("m.text"), "d");
});

// ---------------------------------------------------------------------------
//  Targets
// ---------------------------------------------------------------------------

test("only client and user settings and editable keybindings can be locked", () => {
    const keys = getAllTargets().map(target => target.lockKey);
    assert.ok(keys.includes("m.user") && keys.includes(KB));
    assert.ok(!keys.includes("m.world") && !keys.some(key => key.startsWith("niks-settings-locks")));
});

test("lists of choices use the values the setting accepts", () => {
    assert.deepEqual(getTarget("m.place").choices, { top: "top", bottom: "bottom" });
    assert.ok(getTarget("m.place").clean("1").error);
    assert.deepEqual(getTarget("m.place").clean("bottom"), { value: "bottom" });
    assert.equal(getTarget("m.place").hasWorkingInput, false);
    // Registered with a plain type, Foundry stores the position in the list
    assert.deepEqual(getTarget("m.old").choices, { 0: "zero", 1: "one" });
    assert.deepEqual(getTarget("m.old").clean("1"), { value: 1 });
    assert.equal(getTarget("m.old").format(1), "one");
    assert.deepEqual(getTarget("m.blank").clean(""), { value: "" });
});

test("invalid values are refused instead of replaced", () => {
    for (const empty of ["", null]) assert.ok(getTarget("m.count").clean(empty).error, `cleared number (${empty})`);
    assert.deepEqual(getTarget("m.count").clean("7"), { value: 7 });
    assert.deepEqual(getTarget("m.range").clean(99), { value: 10 });
    assert.deepEqual(getTarget("m.color").clean("#ff0000"), { value: "#ff0000" });
    assert.deepEqual(getTarget("m.color").clean(null), { value: null });
    assert.ok(getTarget(KB).clean([{ key: "F5", modifiers: [] }]).error);
    assert.deepEqual(getTarget(KB).clean([...Z, { key: null }, ...Z]), { value: Z });
});

test("uneditable bindings saved in old locks are dropped", async () => {
    await writeLockMap({ "kb:m.mixed": { type: "player", value: [{ key: "KeyU", modifiers: [] }, ...Z], rev: 1 } });
    assert.deepEqual(getLock("kb:m.mixed").value, Z);
});
