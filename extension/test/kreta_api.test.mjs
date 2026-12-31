import { test } from "node:test";
import assert from "node:assert/strict";
import { loadKretaApi } from "./load_kreta_api.mjs";

const { KretaApi, offlineReasonOf, offlineLabel, DEMO_GRADES } = loadKretaApi();

test("parseGrade reads the numeric grade and weight", () => {
  const p = KretaApi.parseGrade({ SzamErtek: 4, SulySzazalekErteke: 200, Tipus: { Leiras: "Évközi jegy/értékelés" } });
  assert.equal(p.numericGrade, 4);
  assert.equal(p.weight, 2);
  assert.equal(p.isSummary, false);
});

test("parseGrade keeps an explicit 0% weight", () => {
  assert.equal(KretaApi.parseGrade({ SzamErtek: 5, SulySzazalekErteke: 0 }).weight, 0);
  assert.equal(KretaApi.parseGrade({ SzamErtek: 5 }).weight, 1);
});

test("parseGrade marks midyear grades by code or description", () => {
  assert.equal(KretaApi.parseGrade({ SzamErtek: 3, Tipus: { Nev: "felevi_jegy_ertekeles" } }).isSummary, true);
  assert.equal(KretaApi.parseGrade({ SzamErtek: 3, Tipus: { Leiras: "Év végi jegy/értékelés" } }).isSummary, true);
});

test("institute codes that could change the host are refused", () => {
  assert.equal(KretaApi.isValidInstituteCode("klik012345678"), true);
  for (const bad of ["evil.example#", "a/b", "KLIK1", "", null]) {
    assert.equal(KretaApi.isValidInstituteCode(bad), false, String(bad));
  }
});

test("offline reasons: expired login, no internet, Kréta down", () => {
  assert.equal(offlineReasonOf({ sessionExpired: true }), "expired");
  assert.equal(offlineReasonOf({ status: 401 }), "expired");
  assert.equal(offlineReasonOf({ isMaintenance: true, isNetwork: true }), "network");
  assert.equal(offlineReasonOf({ isMaintenance: true, status: 503 }), "server");
  assert.equal(offlineLabel("expired"), "Lejárt a belépés");
});

test("toCsv: BOM, semicolons, quoted values, CRLF", () => {
  const csv = KretaApi.toCsv(["Tantárgy", "Téma"], [["Matematika", 'Egyenletek; "nehéz"']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes("Tantárgy;Téma\r\n"));
  assert.ok(csv.includes('"Matematika";"Egyenletek; ""nehéz"""\r\n'));
});

test("timetableToIcs: escaped text, stable UID, cancelled status, folded CRLF lines", () => {
  const lesson = {
    Uid: "123,Orarend",
    KezdetIdopont: "2026-10-20T07:00:00Z",
    VegIdopont: "2026-10-20T07:45:00Z",
    Tantargy: { Nev: "Matematika" },
    Tema: "Egyenletek; függvények, " + "hosszú téma ".repeat(10),
    Allapot: { Nev: "Elmaradt" }
  };
  const ics = KretaApi.timetableToIcs([lesson]);
  const unfolded = ics.replace(/\r\n /g, "");
  assert.ok(unfolded.includes("UID:lesson-123,Orarend@pala"));
  // ";" and "," are escaped with a backslash in iCalendar text.
  const bs = String.fromCharCode(92);
  assert.ok(unfolded.includes(`DESCRIPTION:Egyenletek${bs}; függvények${bs}, hosszú`));
  assert.ok(unfolded.includes("STATUS:CANCELLED"));
  for (const line of ics.split("\r\n")) {
    assert.ok(new TextEncoder().encode(line).length <= 75, line);
  }
});

test("parseGrade shows a Szazalekos evaluation with a 1-5 number as a percentage", () => {
  const p = KretaApi.parseGrade({ SzamErtek: 4, SzovegesErtek: "4", ErtekFajta: { Nev: "Szazalekos" } });
  assert.equal(p.valueKind, "percent");
  assert.equal(p.displayValue, "4%");
  assert.equal(KretaApi.countsForAverage(p), false);
});

test("demo grades include a percentage and a text evaluation that do not count", () => {
  const kinds = DEMO_GRADES.map((g) => KretaApi.parseGrade(g)).filter((p) => p.valueKind !== "grade");
  assert.deepEqual([...kinds.map((p) => p.displayValue)].sort(), ["4%", "Nem írt"]);
  assert.ok(kinds.every((p) => !KretaApi.countsForAverage(p)));
});

test("classAverageOf reads OsztalyCsoportAtlag, older names and comma decimals", () => {
  assert.equal(KretaApi.classAverageOf({ OsztalyCsoportAtlag: 3.42, TanuloAtlag: 4.1 }), 3.42);
  assert.equal(KretaApi.classAverageOf({ OsztalyAtlag: 4 }), 4);
  assert.equal(KretaApi.classAverageOf({ Atlag: "3,5" }), 3.5);
  assert.equal(KretaApi.classAverageOf({}), null);
  assert.equal(KretaApi.classAverageOf({ OsztalyCsoportAtlag: 0 }), null);
});

test("isWrappedSeason runs from 14 June to 30 September", () => {
  assert.equal(KretaApi.isWrappedSeason(new Date(2027, 5, 13, 23, 59)), false);
  assert.equal(KretaApi.isWrappedSeason(new Date(2027, 5, 14)), true);
  assert.equal(KretaApi.isWrappedSeason(new Date(2027, 8, 30, 23, 59)), true);
  assert.equal(KretaApi.isWrappedSeason(new Date(2027, 9, 1)), false);
});

test("sortMessagesNewestFirst puts the newest first and undated ones last", () => {
  const list = [
    { id: 1, date: "2026-10-01T08:00:00Z" },
    { id: 2 },
    { id: 3, date: "2026-11-02T08:00:00Z" },
    { id: 4, date: "2026-10-15T08:00:00Z" },
  ];
  assert.deepEqual([...KretaApi.sortMessagesNewestFirst(list).map((m) => m.id)], [3, 4, 1, 2]);
});

test("data served during a backoff is marked stale, not live", async () => {
  const store = {
    pala_cached_data: { student: { Nev: "Teszt" }, grades: [] },
    pala_last_fetch: Date.now() - 60 * 60 * 1000,
    pala_backoff_until: Date.now() + 60 * 1000,
  };
  const chrome = { storage: { local: { get: async () => ({ ...store }), set: async () => {}, remove: async () => {} } } };
  const { KretaApi: Api } = loadKretaApi({ chrome });
  const data = await Api.getCachedOrFetchData({ institute: "x", token: "t" });
  assert.equal(data.isStale, true);
  assert.equal(data.cachedAt, store.pala_last_fetch);
});

test("mainClassGroup picks the Osztaly group over subject groups", () => {
  const groups = [{ Tipus: "Csoport", Nev: "11.B angol" }, { Tipus: "Osztaly", Nev: "11.B" }];
  assert.equal(KretaApi.mainClassGroup(groups).Nev, "11.B");
  assert.equal(KretaApi.mainClassGroup([]), null);
});

test("studentProfile reads the real TanuloAdatlap fields and invents nothing", () => {
  const p = KretaApi.studentProfile({
    Nev: "Minta Anna",
    IntezmenyNev: "Minta Iskola",
    IntezmenyAzonosito: "minta-123",
    EmailCim: "anna@example.com",
    Cimek: ["1111 Budapest, Minta utca 1."],
    Bankszamla: { BankszamlaSzam: "11111111-22222222", BankszamlaTulajdonosNeve: "Minta Béla", BankszamlaTulajdonosTipusId: 2 },
  }, "11.B");
  assert.equal(p.instituteCode, "minta-123");
  assert.equal(p.className, "11.B");
  assert.equal(p.email, "anna@example.com");
  assert.equal(p.address, "1111 Budapest, Minta utca 1.");
  assert.equal(p.bankAccount, "11111111-22222222");
  assert.equal(p.bankOwner, "Minta Béla");
  assert.equal(p.bankOwnerType, "-");
  assert.equal(p.omId, "-");
});

test("palaLinks lists the website and GitHub and hides empty URLs", () => {
  const links = [...KretaApi.palaLinks()];
  assert.ok(links.some((l) => l.url === "https://pala-app.hu"));
  assert.ok(links.some((l) => l.url === "https://github.com/CsPS0/pala"));
  assert.ok(links.every((l) => l.url));
});

test("weekRange gives Monday 00:00 to Sunday 23:59 of the week, offset by whole weeks", () => {
  const { monday, sunday } = KretaApi.weekRange(new Date(2026, 10, 4, 15, 0), 0); // Wednesday
  assert.equal(monday.getDate(), 2);
  assert.equal(monday.getHours(), 0);
  assert.equal(sunday.getDate(), 8);
  assert.equal(sunday.getHours(), 23);
  const next = KretaApi.weekRange(new Date(2026, 10, 8, 12, 0), 1); // Sunday, next week
  assert.equal(next.monday.getDate(), 9);
  const prev = KretaApi.weekRange(new Date(2026, 10, 2, 0, 0), -1);
  assert.equal(prev.monday.getDate(), 26);
  assert.equal(prev.monday.getMonth(), 9);
});

test("shiftLessons moves lesson times by whole days and keeps the rest", () => {
  const [l] = KretaApi.shiftLessons([{ Uid: "a", KezdetIdopont: "2026-11-02T08:00:00", VegIdopont: "2026-11-02T08:45:00" }], 7);
  assert.equal(new Date(l.KezdetIdopont).getDate(), 9);
  assert.equal(new Date(l.VegIdopont).getDate(), 9);
  assert.equal(l.Uid, "a");
});

test("runningAverages gives the weighted average after each grade", () => {
  const avgs = [...KretaApi.runningAverages([{ grade: 5, weight: 1 }, { grade: 2, weight: 2 }, { grade: 4, weight: 1 }])];
  assert.deepEqual(avgs.map((a) => Math.round(a * 100) / 100), [5, 3, 3.25]);
  assert.equal(KretaApi.runningAverages([]).length, 0);
});

test("examTopic reads Temaja, then the older names, then the exam mode", () => {
  assert.equal(KretaApi.examTopic({ Temaja: "Mechanika" }), "Mechanika");
  assert.equal(KretaApi.examTopic({ Tema: "Régi" }), "Régi");
  assert.equal(KretaApi.examTopic({ Modja: { Leiras: "Írásbeli dolgozat" } }), "Írásbeli dolgozat");
  assert.equal(KretaApi.examTopic({}), "Számonkérés");
});

test("isUpcoming keeps today and later, drops earlier days and missing dates", () => {
  const now = new Date(2026, 10, 4, 15, 0);
  assert.equal(KretaApi.isUpcoming("2026-11-04T08:00:00", now), true);
  assert.equal(KretaApi.isUpcoming("2026-11-10T00:00:00", now), true);
  assert.equal(KretaApi.isUpcoming("2026-11-03T23:00:00", now), false);
  assert.equal(KretaApi.isUpcoming("", now), false);
});

test("messageView filters by sender and sorts both ways; messageSenders lists each sender once", () => {
  const list = [
    { id: 1, sender: "Kovács Anna", date: "2026-10-01T08:00:00Z" },
    { id: 2, sender: "Nagy Béla", date: "2026-11-02T08:00:00Z" },
    { id: 3, sender: "Kovács Anna", date: "2026-10-20T08:00:00Z" },
  ];
  assert.deepEqual([...KretaApi.messageSenders(list)], ["Kovács Anna", "Nagy Béla"]);
  assert.deepEqual([...KretaApi.messageView(list, { sender: "Kovács Anna", order: "newest" }).map((m) => m.id)], [3, 1]);
  assert.deepEqual([...KretaApi.messageView(list, { order: "oldest" }).map((m) => m.id)], [1, 3, 2]);
});

test("absencesBySubject and absencesByMonth group lessons by the shared absence rule", () => {
  const a = (subject, date, status, late = null) => ({ Tantargy: { Nev: subject }, Datum: date, IgazolasAllapota: status, Tipus: { Nev: late ? "keses" : "hianyzas" }, KesesPercben: late });
  const list = [
    a("Matematika", "2026-09-10T00:00:00", "Igazolt"),
    a("Matematika", "2026-10-02T00:00:00", "Igazolatlan"),
    a("Fizika", "2026-10-03T00:00:00", "Igazolando"),
    a("Fizika", "2026-10-04T00:00:00", "Igazolt", 5),
  ];
  const bySubject = [...KretaApi.absencesBySubject(list)];
  assert.equal(bySubject[0].subject, "Matematika");
  assert.equal(bySubject[0].missed, 2);
  assert.equal(bySubject[0].unexcused, 1);
  assert.equal(bySubject[1].pending, 1);
  assert.equal(bySubject[1].lateCount, 1);
  assert.deepEqual([...KretaApi.absencesByMonth(list)].map((m) => `${m.month}:${m.missed}`), ["2026-09:1", "2026-10:2"]);
});

test("manualOverrides keeps only what the user changed, not Kréta's own values", () => {
  const kp = KretaApi.studentProfile({ Nev: "Minta Anna", Telefonszam: "+36 1", Bankszamla: { BankszamlaSzam: "1111-2222" } }, "11.B");
  const saved = { ...KretaApi.manualOverrides({ name: "Minta Anna", phone: "+36 30 999", classGrade: "11.B", bankAccount: "1111-2222", taxId: "123", omId: "" }, kp) };
  assert.deepEqual(saved, { phone: "+36 30 999", taxId: "123" });
});

// A KretaApi whose network calls are answered by `respond(url, options)`.
function apiWithFetch(respond) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return respond(String(url), options);
  };
  return { ...loadKretaApi({ fetch, AbortSignal }), calls };
}

test("getMessage reads the full text and attachments from the detail endpoint", async () => {
  const { KretaApi, calls } = apiWithFetch(async () => ({
    ok: true,
    json: async () => ({
      azonosito: 42,
      uzenet: {
        szoveg: "<p>Kedves Szülők!</p><p>Indulás 7:30-kor az iskola elől.</p>",
        csatolmanyok: [{ azonosito: 7, fajlNev: "program.pdf" }]
      }
    })
  }));
  const full = await KretaApi.getMessage("token-1", 42);
  assert.equal(calls[0].url, "https://eugyintezes.e-kreta.hu/api/v1/kommunikacio/postaladaelemek/42");
  assert.match(full.content, /Indulás 7:30-kor/);
  assert.equal(full.attachments[0].azonosito, 7);
  assert.equal(full.attachments[0].fajlNev, "program.pdf");
});

test("getMessage is null when the message cannot be loaded", async () => {
  const { KretaApi } = apiWithFetch(async () => ({ ok: false, status: 404 }));
  assert.equal(await KretaApi.getMessage("token-1", 43), null);
});

test("downloadAttachment asks e-Ügyintézés with the bearer token", async () => {
  const blob = { size: 3 };
  const { KretaApi, calls } = apiWithFetch(async () => ({ ok: true, blob: async () => blob }));
  assert.equal(await KretaApi.downloadAttachment("token-1", 7), blob);
  assert.equal(calls[0].url, "https://eugyintezes.e-kreta.hu/api/v1/dokumentumok/uzenetek/7");
  assert.equal(calls[0].options.headers.Authorization, "Bearer token-1");
});

test("downloadAttachment is null on an error status or a network failure", async () => {
  const refused = apiWithFetch(async () => ({ ok: false, status: 404 }));
  assert.equal(await refused.KretaApi.downloadAttachment("token-1", 7), null);
  const offline = apiWithFetch(async () => { throw new TypeError("Failed to fetch"); });
  assert.equal(await offline.KretaApi.downloadAttachment("token-1", 7), null);
});

test("toCsv: a cell a spreadsheet would run as a formula stays text", () => {
  const csv = KretaApi.toCsv(["Téma"], [['=HYPERLINK("http://x")'], ["-5 pont"], ["+1"], ["@x"], ["5"]]);
  assert.ok(csv.includes('"\'=HYPERLINK(""http://x"")"\r\n'));
  assert.ok(csv.includes('"\'-5 pont"\r\n"\'+1"\r\n"\'@x"\r\n"5"\r\n'));
});

test("a round where every endpoint is refused keeps the saved data", async () => {
  const cached = { student: { Nev: "Teszt" }, grades: [{ Uid: "g1" }] };
  const store = { pala_cached_data: cached, pala_last_fetch: 1 };
  const writes = [];
  const chrome = { storage: { local: { get: async () => ({ ...store }), set: async (o) => { writes.push(o); }, remove: async () => {} } } };
  const { KretaApi: Api } = loadKretaApi({ chrome, AbortSignal, navigator: {}, fetch: async () => ({ ok: false, status: 403 }) });
  const data = await Api.getCachedOrFetchData({ institute: "teszt", token: "t" }, true);
  assert.equal(data.grades[0].Uid, "g1");
  assert.equal(data.isMaintenance, true);
  assert.ok(!writes.some((o) => "pala_cached_data" in o));
});

test("pkceChallenge is base64url(SHA-256(verifier)), as Kréta's own app pair shows", async () => {
  const { KretaApi: Api } = loadKretaApi({ crypto: globalThis.crypto, btoa });
  assert.equal(await Api.pkceChallenge("DSpuqj_HhDX4wzQIbtn8lr8NLE5wEi1iVLMtMK0jY6c"), "HByZRRnPGb-Ko_wTI7ibIba1HQ6lor0ws4bcgReuYSQ");
});

test("markMessagesRead posts the inbox item ids and reports Kréta's answer", async () => {
  const { KretaApi, calls } = apiWithFetch(async () => ({ ok: true }));
  assert.equal(await KretaApi.markMessagesRead("token-1", [7]), true);
  assert.equal(calls[0].url, "https://eugyintezes.e-kreta.hu/api/v1/kommunikacio/postaladaelemek/olvasott");
  assert.equal(calls[0].options.body, '{"isOlvasott":true,"postaladaElemAzonositoLista":[7]}');
  const refused = apiWithFetch(async () => ({ ok: false, status: 400 }));
  assert.equal(await refused.KretaApi.markMessagesRead("token-1", [7]), false);
});

// Minimal IndexedDB + chrome.storage stub so SecureSession.encrypt runs real AES-GCM.
function refreshHarness(store, onTokenRequest) {
  const keys = new Map();
  const db = {
    createObjectStore() {},
    transaction() {
      const tx = {
        objectStore() {
          return {
            get(k) {
              const req = {};
              queueMicrotask(() => { req.result = keys.get(k); req.onsuccess?.(); });
              return req;
            },
            put(v, k) {
              keys.set(k, v);
              queueMicrotask(() => { tx.oncomplete?.(); });
            }
          };
        }
      };
      return tx;
    }
  };
  const indexedDB = {
    open() {
      const req = { result: db };
      queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    }
  };
  const keysOf = (ks) => (typeof ks === "string" ? [ks] : ks);
  const writes = [];
  const revoked = [];
  const chrome = {
    storage: {
      local: {
        get: async (ks) => Object.fromEntries(keysOf(ks).filter((k) => k in store).map((k) => [k, store[k]])),
        set: async (o) => { writes.push(o); Object.assign(store, o); },
        remove: async (ks) => { for (const k of keysOf(ks)) delete store[k]; }
      }
    }
  };
  const fetch = async (url, options = {}) => {
    if (String(url).endsWith("/connect/revocation")) {
      revoked.push(new URLSearchParams(String(options.body)).get("token"));
      return { ok: true };
    }
    onTokenRequest?.();
    return {
      ok: true,
      status: 200,
      json: async () => ({ access_token: "new-a", refresh_token: "new-r", expires_in: 1200 })
    };
  };
  const { KretaApi: Api } = loadKretaApi({ chrome, indexedDB, crypto: globalThis.crypto, navigator: {}, AbortSignal, fetch });
  const decrypt = async (entry) => {
    assert.ok(entry?._secure);
    assert.equal("token" in entry, false);
    assert.equal("refresh_token" in entry, false);
    const buf = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(entry._secure.iv) },
      keys.get("session_key"),
      new Uint8Array(entry._secure.data)
    );
    return JSON.parse(new TextDecoder().decode(buf));
  };
  return { Api, writes, revoked, decrypt };
}

test("refreshSession: same active account updates pala_session and pala_profiles encrypted", async () => {
  const a = { id: "a", institute: "teszt", user: "A", token: "old-a", refresh_token: "old-r", expires_at: 0 };
  const b = { id: "b", institute: "masik", user: "B", token: "tb", refresh_token: "rb", expires_at: 0 };
  const store = { pala_session: a, pala_profiles: [a, b] };
  const { Api, revoked, decrypt } = refreshHarness(store);
  await Api.refreshSession({ ...a }, true);
  assert.equal(store.pala_session.id, "a");
  assert.deepEqual(await decrypt(store.pala_session), { token: "new-a", refresh_token: "new-r" });
  assert.deepEqual(await decrypt(store.pala_profiles[0]), { token: "new-a", refresh_token: "new-r" });
  assert.equal(store.pala_profiles[1], b);
  assert.deepEqual(revoked, []);
});

test("refreshSession: switching account mid-refresh keeps the new active account and updates only the old profile", async () => {
  const a = { id: "a", institute: "teszt", user: "A", token: "old-a", refresh_token: "old-r", expires_at: 0 };
  const b = { id: "b", institute: "masik", user: "B", token: "tb", refresh_token: "rb", expires_at: 0 };
  const store = { pala_session: a, pala_profiles: [a, b] };
  const { Api, writes, revoked, decrypt } = refreshHarness(store, () => {
    store.pala_session = b;
  });
  await Api.refreshSession({ ...a }, true);
  assert.equal(store.pala_session, b);
  assert.ok(!writes.some((w) => "pala_session" in w));
  assert.deepEqual(await decrypt(store.pala_profiles[0]), { token: "new-a", refresh_token: "new-r" });
  assert.equal(store.pala_profiles[1], b);
  assert.deepEqual(revoked, []);
});

test("refreshSession: logging out mid-refresh saves nothing and revokes the new refresh token", async () => {
  const a = { id: "a", institute: "teszt", user: "A", token: "old-a", refresh_token: "old-r", expires_at: 0 };
  const b = { id: "b", institute: "masik", user: "B", token: "tb", refresh_token: "rb", expires_at: 0 };
  const store = { pala_session: a, pala_profiles: [a, b] };
  const { Api, writes, revoked } = refreshHarness(store, () => {
    store.pala_session = null;
    store.pala_profiles = [b];
  });
  await Api.refreshSession({ ...a }, true);
  assert.deepEqual(writes, []);
  assert.equal(store.pala_session, null);
  assert.deepEqual(store.pala_profiles, [b]);
  assert.deepEqual(revoked, ["new-r"]);
});

test("getStudentData reports whether Ertekelesek answered with a list", async () => {
  const run = async (gradesRes) => {
    const { KretaApi: Api } = apiWithFetch(async (url) => {
      if (url.endsWith("/TanuloAdatlap")) return { ok: true, status: 200, json: async () => ({ Nev: "Teszt" }) };
      if (url.endsWith("/Ertekelesek")) return gradesRes;
      return { ok: true, status: 200, json: async () => [] };
    });
    return Api.getStudentData("teszt", "token-1");
  };
  const refused = await run({ ok: false, status: 403 });
  assert.equal(refused.gradesLoaded, false);
  assert.deepEqual([...refused.grades], []);

  const empty = await run({ ok: true, status: 200, json: async () => [] });
  assert.equal(empty.gradesLoaded, true);
  assert.deepEqual([...empty.grades], []);

  const loaded = await run({ ok: true, status: 200, json: async () => [{ Uid: "g1" }] });
  assert.equal(loaded.gradesLoaded, true);
  assert.equal(loaded.grades.length, 1);
});
