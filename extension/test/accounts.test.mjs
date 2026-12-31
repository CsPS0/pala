// Accounts kept apart: two students of one school, and the profile fields a
// student typed. Runs shared/kreta_api.js and the background worker with real
// AES-GCM, so the tests see exactly what lands in chrome.storage.local.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const REDIRECT = "https://mobil.e-kreta.hu/ellenorzo-student/prod/oauthredirect";
const plain = (value) => JSON.parse(JSON.stringify(value));

/** A Kréta-like access token; `name` has accents, as real tokens do. */
const jwt = (userId, name = "Őrült Űrhajós") => {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "RS256" })}.${part({ "kreta:institute_user_id": userId, "kreta:user_name": name })}.x`;
};

/** The one object store SecureSession uses. A transaction completes after its last request. */
function fakeIndexedDb() {
  const keys = new Map();
  const db = {
    createObjectStore() {},
    transaction() {
      const tx = {
        objectStore: () => ({
          get(k) {
            const req = {};
            queueMicrotask(() => { req.result = keys.get(k); req.onsuccess?.(); });
            return req;
          },
          put(v, k) { keys.set(k, v); queueMicrotask(() => tx.oncomplete?.()); }
        })
      };
      return tx;
    }
  };
  return {
    open() {
      const req = { result: db };
      queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    }
  };
}

function loadExtension(store = {}, indexedDB = fakeIndexedDb()) {
  const on = { addListener() {} };
  const keysOf = (ks) => (typeof ks === "string" ? [ks] : ks);
  const chrome = {
    runtime: { onInstalled: on, onMessage: on, sendMessage: async () => {}, getURL: (p) => p },
    alarms: { get: async () => ({}), create() {}, onAlarm: on },
    webNavigation: { onBeforeNavigate: on },
    tabs: { onUpdated: on, create: async () => {}, remove: async () => {} },
    notifications: { create() {} },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    // Like the real one, storage hands out copies.
    storage: { local: {
      get: async (ks) => structuredClone(Object.fromEntries(keysOf(ks).filter((k) => k in store).map((k) => [k, store[k]]))),
      set: async (o) => { Object.assign(store, plain(o)); },
      remove: async (ks) => { for (const k of keysOf(ks)) delete store[k]; }
    } }
  };
  // One lock at a time per name, as Web Locks do.
  const tails = new Map();
  const locks = { request: (name, run) => {
    const next = (tails.get(name) || Promise.resolve()).then(run);
    tails.set(name, next.catch(() => {}));
    return next;
  } };
  const context = vm.createContext({
    chrome, indexedDB, navigator: { locks }, crypto: globalThis.crypto, atob, btoa, TextEncoder, TextDecoder,
    URL, URLSearchParams, AbortSignal, console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0
  });
  for (const file of ["../shared/kreta_api.js", "../background/service_worker.js"]) {
    vm.runInContext(readFileSync(new URL(file, import.meta.url), "utf8"), context, { filename: file });
  }
  const { KretaApi, SecureSession, StudentExtras } = vm.runInContext("({ KretaApi, SecureSession, StudentExtras })", context);
  KretaApi.revokeToken = async () => true;
  let count = 0;
  const names = new Map();
  KretaApi.getStudentData = async (_institute, token) => ({ student: { Nev: names.get(token) }, grades: [], timetable: [] });
  /** Logs in through the background worker, as Kréta's redirect does. */
  const login = async (institute, name, token) => {
    const state = `s${++count}`;
    names.set(token, name);
    KretaApi.exchangeCodeForToken = async () => ({
      access_token: token, refresh_token: `r-${count}`, expires_at: Date.now() + 1e6, user_id: KretaApi.userIdOf(token)
    });
    await chrome.storage.local.set({ pala_pending_login: { institute, state } });
    await context.handleOAuthRedirect(`${REDIRECT}?code=c${count}&state=${state}`, 1);
    return (await SecureSession.load()).id;
  };
  return { store, indexedDB, KretaApi, SecureSession, StudentExtras, login };
}

test("userIdOf reads the student's id from a token and gives null for anything else", () => {
  const { KretaApi } = loadExtension();
  assert.equal(KretaApi.userIdOf(jwt(12345)), "12345");
  assert.equal(KretaApi.userIdOf(jwt(undefined)), null);
  for (const bad of [undefined, null, "", "opaque-token", "a.b.c"]) assert.equal(KretaApi.userIdOf(bad), null);
});

test("tokenUserId takes the id from the access token, else from the ID token", () => {
  const { KretaApi } = loadExtension();
  assert.equal(KretaApi.tokenUserId({ access_token: jwt(1), id_token: jwt(2) }), "1");
  assert.equal(KretaApi.tokenUserId({ access_token: "opaque", id_token: jwt(2) }), "2");
  assert.equal(KretaApi.tokenUserId({ access_token: "opaque" }), null);
});

test("two students of one school stay two accounts through login, list, switch and logout", async () => {
  const x = loadExtension();
  const a = await x.login("iskola", "Diák Anna", jwt(1));
  const b = await x.login("iskola", "Diák Béla", jwt(2));
  assert.notEqual(a, b);
  assert.deepEqual(x.store.pala_profiles.map((p) => p.user), ["Diák Anna", "Diák Béla"]);

  const active = async () => plain(await x.SecureSession.listProfiles()).filter((p) => p.isActive).map((p) => p.id);
  assert.deepEqual(await active(), [b]);
  await x.SecureSession.switchProfile(a);
  assert.deepEqual(await active(), [a]);
  assert.equal((await x.SecureSession.load()).token, jwt(1));

  await x.SecureSession.logout();
  assert.deepEqual(x.store.pala_profiles.map((p) => p.id), [b]);
});

test("students who share a school and a name stay apart too, and so do logins without an id in the token", async () => {
  for (const tokens of [[jwt(1), jwt(2)], ["opaque-1", "opaque-2"]]) {
    const x = loadExtension();
    const a = await x.login("iskola", "Kiss Anna", tokens[0]);
    const b = await x.login("iskola", "Kiss Anna", tokens[1]);
    assert.notEqual(a, b);
    assert.equal(x.store.pala_profiles.length, 2);
    await x.SecureSession.logout();
    assert.deepEqual(x.store.pala_profiles.map((p) => p.id), [a]);
  }
});

test("the same student logging in again keeps one account", async () => {
  const x = loadExtension();
  const first = await x.login("iskola", "Diák Anna", jwt(1));
  await x.login("iskola", "Diák Béla", jwt(2));
  assert.equal(await x.login("iskola", "Diák Anna", jwt(1, "másik token")), first);
  assert.equal(x.store.pala_profiles.length, 2);
});

test("a login saved by an older version keeps its id, and its student is recognised at the next login", async () => {
  const x = loadExtension();
  await x.SecureSession.save({ id: "iskola_Online_Diak", institute: "iskola", user: "Diák Anna", token: jwt(1), refresh_token: "r", expires_at: Date.now() + 1e6 });
  assert.equal((await x.SecureSession.load()).id, "iskola_Online_Diak");

  const b = await x.login("iskola", "Diák Béla", jwt(2));
  assert.notEqual(b, "iskola_Online_Diak");
  assert.equal(x.store.pala_profiles.length, 2);
  assert.equal(await x.login("iskola", "Diák Anna", jwt(1)), "iskola_Online_Diak");
  assert.equal(x.store.pala_profiles.length, 2);
});

test("a saved login from before ids still works and renews its tokens", async () => {
  const x = loadExtension();
  const old = { institute: "iskola", user: "Diák Anna", token: jwt(1), refresh_token: "r-old", expires_at: 1 };
  Object.assign(x.store, { pala_session: old, pala_profiles: [old] });
  x.KretaApi.refreshAccessToken = async () => ({ access_token: jwt(1), refresh_token: "r-new", expires_at: Date.now() + 1e6 });
  const session = await x.SecureSession.load();
  assert.equal(session.id, "iskola_Diák_Anna");
  await x.KretaApi.refreshSession(session);
  assert.equal((await x.SecureSession.load()).refresh_token, "r-new");
  assert.equal(x.store.pala_profiles.length, 1);
});

test("typed profile fields belong to one student and are stored encrypted", async () => {
  const { store, StudentExtras } = loadExtension();
  await StudentExtras.save("a", { tajNumber: "TAJ-A", bankAccount: "BANK-A" });
  await StudentExtras.save("b", { tajNumber: "TAJ-B" });
  assert.deepEqual(plain(await StudentExtras.load("a")), { tajNumber: "TAJ-A", bankAccount: "BANK-A" });
  assert.deepEqual(plain(await StudentExtras.load("b")), { tajNumber: "TAJ-B" });
  assert.deepEqual(plain(await StudentExtras.load("c")), {});
  assert.doesNotMatch(JSON.stringify(store), /TAJ|BANK|tajNumber/);

  await StudentExtras.clear("a");
  assert.deepEqual(plain(await StudentExtras.load("a")), {});
  assert.deepEqual(plain(await StudentExtras.load("b")), { tajNumber: "TAJ-B" });
});

test("typed fields without a student are neither read nor saved", async () => {
  const { store, StudentExtras } = loadExtension();
  await assert.rejects(StudentExtras.save(undefined, { tajNumber: "TAJ" }));
  assert.deepEqual(plain(await StudentExtras.load(undefined)), {});
  assert.equal(await StudentExtras.unassignedFor(undefined), null);
  assert.deepEqual(store, {});
});

test("saves for two students at the same moment both stay", async () => {
  const { StudentExtras } = loadExtension();
  await Promise.all([StudentExtras.save("a", { omId: "1" }), StudentExtras.save("b", { omId: "2" })]);
  assert.deepEqual(plain([await StudentExtras.load("a"), await StudentExtras.load("b")]), [{ omId: "1" }, { omId: "2" }]);
});

test("logging out deletes that student's typed fields only", async () => {
  const x = loadExtension();
  const a = await x.login("iskola", "Diák Anna", jwt(1));
  const b = await x.login("iskola", "Diák Béla", jwt(2));
  await x.StudentExtras.save(a, { omId: "A" });
  await x.StudentExtras.save(b, { omId: "B" });
  await x.SecureSession.logout(); // Béla is active
  assert.deepEqual(plain(await x.StudentExtras.load(a)), { omId: "A" });
  assert.deepEqual(plain(await x.StudentExtras.load(b)), {});
});

test("migration: old typed data is encrypted, given to nobody, and goes to the student who claims it", async () => {
  const old = { tajNumber: "TAJ-OLD", omId: "OM-OLD" };
  const { store, StudentExtras } = loadExtension({ pala_student_extra: { ...old } });
  await StudentExtras.migrate();
  assert.ok(!("pala_student_extra" in store));
  assert.doesNotMatch(JSON.stringify(store), /TAJ|OM-OLD/);

  // Nobody sees it as their own, but both are asked.
  assert.deepEqual(plain(await StudentExtras.load("a")), {});
  assert.equal(await StudentExtras.unassignedFor("a"), 2);
  assert.equal(await StudentExtras.unassignedFor("b"), 2);

  // "Not mine" ends the question for that student and keeps the data for the others.
  await StudentExtras.decline("b");
  assert.equal(await StudentExtras.unassignedFor("b"), null);
  assert.equal(await StudentExtras.unassignedFor("a"), 2);

  // What the student typed since then wins over the old value.
  await StudentExtras.save("a", { omId: "OM-NEW" });
  await StudentExtras.claim("a");
  assert.deepEqual(plain(await StudentExtras.load("a")), { tajNumber: "TAJ-OLD", omId: "OM-NEW" });
  assert.deepEqual(plain(await StudentExtras.load("b")), {});
  assert.equal(await StudentExtras.unassignedFor("c"), null);
});

test("migration: running it again, or from two pages at once, changes nothing", async () => {
  const first = loadExtension({ pala_student_extra: { omId: "OM" } });
  await Promise.all([first.StudentExtras.migrate(), first.StudentExtras.migrate()]);
  await first.StudentExtras.migrate();
  assert.equal(await first.StudentExtras.unassignedFor("a"), 1);
  await Promise.all([first.StudentExtras.claim("a"), first.StudentExtras.claim("b")]);
  const both = plain([await first.StudentExtras.load("a"), await first.StudentExtras.load("b")]);
  assert.deepEqual(both, [{ omId: "OM" }, {}]);

  // The next browser start finds the same data.
  const next = loadExtension(first.store, first.indexedDB);
  assert.deepEqual(plain(await next.StudentExtras.load("a")), { omId: "OM" });
});

test("migration: when encrypting fails, the old data stays where it was", async () => {
  const { store, SecureSession, StudentExtras } = loadExtension();
  const seal = SecureSession.seal;
  SecureSession.seal = async () => { throw new Error("no key"); };
  store.pala_student_extra = { omId: "OM" };
  await assert.rejects(StudentExtras.migrate());
  assert.deepEqual(store.pala_student_extra, { omId: "OM" });
  SecureSession.seal = seal;
  assert.equal(await StudentExtras.unassignedFor("a"), 1);
});

async function twoAccounts() {
  const x = loadExtension({ pala_student_extra: { omId: "OM-OLD" } });
  const a = await x.login("iskola", "Diák Anna", jwt(1));
  await x.StudentExtras.save(a, { tajNumber: "TAJ-A" });
  const b = await x.login("iskola", "Diák Béla", jwt(2)); // b is the active one
  await x.StudentExtras.save(b, { tajNumber: "TAJ-B" });
  return { ...x, a, b };
}

test("a logout deletes the unclaimed old data even when another account stays", async () => {
  const x = await twoAccounts();
  await x.SecureSession.logout();
  assert.equal(await x.StudentExtras.unassignedFor(x.a), null);
  assert.equal(x.store.pala_unassigned_extra, undefined);
  assert.deepEqual(plain(await x.StudentExtras.load(x.a)), { tajNumber: "TAJ-A" });
  assert.deepEqual(plain(await x.StudentExtras.load(x.b)), {});
});

test("unclaimed old data stays when the student who logs out said it is not theirs, until no account is left", async () => {
  const x = await twoAccounts();
  await x.StudentExtras.decline(x.b);
  await x.SecureSession.logout();
  assert.equal(await x.StudentExtras.unassignedFor(x.a), 1);
  await x.StudentExtras.decline(x.a); // nobody is left to claim it either way
  await x.SecureSession.switchProfile(x.a);
  await x.SecureSession.logout();
  assert.equal(x.store.pala_unassigned_extra, undefined);
});

test("a logout cut off while Kréta is being told has already deleted the data", async () => {
  const x = await twoAccounts();
  let asked;
  const reached = new Promise((resolve) => { asked = resolve; });
  x.KretaApi.revokeToken = () => { asked(); return new Promise(() => {}); }; // the page closes here
  x.SecureSession.logout();
  await reached;
  assert.equal(x.store.pala_unassigned_extra, undefined);
  assert.deepEqual(plain(await x.StudentExtras.load(x.b)), {});
  assert.deepEqual(plain(await x.StudentExtras.load(x.a)), { tajNumber: "TAJ-A" });
});

test("a login saved before the update survives it together with the old typed data", async () => {
  const before = loadExtension();
  await before.SecureSession.save({ id: "iskola_Online_Diak", institute: "iskola", user: "Diák Anna", token: jwt(1), refresh_token: "r", expires_at: 5 });
  before.store.pala_student_extra = { tajNumber: "TAJ" };
  const x = loadExtension(before.store, before.indexedDB); // the updated extension starts
  await x.StudentExtras.migrate();
  const session = plain(await x.SecureSession.load());
  assert.deepEqual([session.id, session.token, session.refresh_token], ["iskola_Online_Diak", jwt(1), "r"]);
  await x.StudentExtras.claim(session.id);
  assert.deepEqual(plain(await x.StudentExtras.load(session.id)), { tajNumber: "TAJ" });
});
