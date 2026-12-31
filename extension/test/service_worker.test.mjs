// The background worker's login and grade sync, run in a Node vm context with a
// small chrome stub: which account's data is stored, and what gets announced.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const REDIRECT = "https://mobil.e-kreta.hu/ellenorzo-student/prod/oauthredirect";
const account = (id) => ({ id, institute: "teszt", user: id, token: `t-${id}` });
const dataset = (id, ...grades) => ({
  student: { Nev: id }, timetable: [],
  grades: grades.map((g) => ({ Uid: g, Tantargy: { Nev: "Matematika" }, SzamErtek: 5 }))
});

function loadWorker(store, { fetchData, exchange } = {}) {
  const notes = [];
  const closed = [];
  const on = { addListener() {} };
  const keysOf = (keys) => (typeof keys === "string" ? [keys] : keys);
  const chrome = {
    runtime: { onInstalled: on, onMessage: on, sendMessage: async () => {}, getURL: (p) => p },
    alarms: { get: async () => ({}), create() {}, onAlarm: on },
    webNavigation: { onBeforeNavigate: on },
    tabs: { onUpdated: on, create: async () => {}, remove: async (id) => { closed.push(id); } },
    notifications: { create: (_id, o) => { notes.push(o.title); } },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    storage: { local: {
      get: async (keys) => Object.fromEntries(keysOf(keys).filter((k) => k in store).map((k) => [k, store[k]])),
      set: async (o) => { Object.assign(store, o); },
      remove: async (keys) => { for (const k of keysOf(keys)) delete store[k]; }
    } }
  };
  const quiet = { log() {}, warn() {}, error() {} };
  const context = vm.createContext({ chrome, console: quiet, URL, URLSearchParams, crypto: globalThis.crypto, setTimeout: () => 0 });
  for (const file of ["../shared/kreta_api.js", "../background/service_worker.js"]) {
    vm.runInContext(readFileSync(new URL(file, import.meta.url), "utf8"), context, { filename: file });
  }
  const { KretaApi, SecureSession } = vm.runInContext("({ KretaApi, SecureSession })", context);
  SecureSession.encrypt = async (s) => s;
  SecureSession.decrypt = async (s) => s ?? null;
  KretaApi.ensureValidToken = async (s) => s.token;
  KretaApi.revokeToken = async () => {};
  KretaApi.getStudentData = async (_institute, token) => fetchData(token);
  KretaApi.exchangeCodeForToken = exchange;
  return { notes, closed, SecureSession, sync: () => context.checkForNewGrades(true), redirect: context.handleOAuthRedirect };
}

test("the year's first grade is announced; a first sync is not", async () => {
  const store = { pala_session: account("a") };
  let grades = [];
  const w = loadWorker(store, { fetchData: () => dataset("a", ...grades) });
  await w.sync();
  assert.deepEqual([...store.pala_known_grade_ids], []);
  grades = ["g1"];
  await w.sync();
  assert.equal(w.notes.length, 1);

  const fresh = loadWorker({ pala_session: account("a") }, { fetchData: () => dataset("a", "g1", "g2") });
  await fresh.sync();
  assert.equal(fresh.notes.length, 0);
});

test("a round without the grades does not make every grade new afterwards", async () => {
  const store = { pala_session: account("a"), pala_known_grade_ids: ["g1", "g2"] };
  let grades = [];
  const w = loadWorker(store, { fetchData: () => dataset("a", ...grades) });
  await w.sync();
  assert.deepEqual([...store.pala_known_grade_ids], ["g1", "g2"]);
  grades = ["g1", "g2"];
  await w.sync();
  assert.equal(w.notes.length, 0);
});

test("an account switched or logged out during a sync keeps nothing of the old one", async () => {
  for (const next of [account("b"), null]) {
    const store = { pala_session: account("a"), pala_known_grade_ids: ["b1"] };
    const w = loadWorker(store, { fetchData: () => { store.pala_session = next; return dataset("a", "a1"); } });
    await w.sync();
    assert.equal(w.notes.length, 0);
    assert.deepEqual([...store.pala_known_grade_ids], ["b1"]);
    assert.equal(store.pala_cached_data, undefined);
    assert.equal(store.pala_session?.id, next?.id);
  }
});

test("switching account and logging out forget what was announced", async () => {
  const announced = () => ({ pala_known_grade_ids: ["a1"], pala_notified_schedule_change_ids: ["l1"] });
  for (const leave of [(s) => s.switchProfile("b"), (s) => s.logout()]) {
    const store = { pala_session: account("a"), pala_profiles: [account("a"), account("b")], ...announced() };
    await leave(loadWorker(store).SecureSession);
    assert.ok(!("pala_known_grade_ids" in store) && !("pala_notified_schedule_change_ids" in store));
  }
});

test("a login drops the previous account's saved data", async () => {
  const store = {
    pala_session: account("a"), pala_cached_data: dataset("a", "a1"), pala_last_fetch: Date.now(), pala_known_grade_ids: ["a1"],
    pala_pending_login: { institute: "masik", state: "s" }
  };
  let seenDuringFetch;
  const w = loadWorker(store, {
    exchange: async () => ({ access_token: "t-b", refresh_token: "r", expires_at: 0 }),
    fetchData: () => { seenDuringFetch = store.pala_cached_data; return dataset("b", "b1"); }
  });
  await w.redirect(`${REDIRECT}?code=c&state=s`, 1);
  assert.equal(seenDuringFetch, undefined);
  assert.equal(store.pala_cached_data.student.Nev, "b");
  assert.deepEqual([...store.pala_known_grade_ids], ["b1"]);
  assert.deepEqual(w.closed, [1]);
  assert.equal(w.notes.length, 1); // the login notice, no grade notice
});

test("a foreign or stale redirect neither closes a tab nor cancels a login", async () => {
  const pending = { institute: "teszt", state: "real" };
  const store = { pala_pending_login: pending };
  const w = loadWorker(store, { exchange: async () => { throw new Error("must not be called"); } });
  await w.redirect("https://mobil.e-kreta.hu.evil.tld/ellenorzo-student/prod/oauthredirect?code=x&state=y", 7);
  await w.redirect("https://evil.tld/?u=mobil.e-kreta.hu/ellenorzo-student/prod/oauthredirect&code=x2&state=y", 8);
  assert.deepEqual(w.closed, []);
  await w.redirect(`${REDIRECT}?code=x3&state=old`, 9);
  assert.deepEqual(store.pala_pending_login, pending);
  assert.equal(w.notes.length, 0);
});

test("a login Kréta refuses is reported", async () => {
  const store = { pala_pending_login: { institute: "teszt", state: "s" } };
  const w = loadWorker(store, { exchange: async () => { throw new Error("400"); } });
  await w.redirect(`${REDIRECT}?code=c&state=s`, 1);
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0], /Sikertelen/);
});

test("a refused first sync leaves known grades unset so the next good sync announces nothing", async () => {
  const store = { pala_session: account("a") };
  let reply = { ...dataset("a"), gradesLoaded: false };
  const w = loadWorker(store, { fetchData: () => reply });
  await w.sync();
  assert.equal("pala_known_grade_ids" in store, false);
  assert.equal(w.notes.length, 0);

  reply = { ...dataset("a", "g1", "g2"), gradesLoaded: true };
  await w.sync();
  assert.equal(w.notes.length, 0);
  assert.deepEqual([...store.pala_known_grade_ids], ["g1", "g2"]);

  reply = { ...dataset("a", "g1", "g2", "g3"), gradesLoaded: true };
  await w.sync();
  assert.equal(w.notes.length, 1);
});
