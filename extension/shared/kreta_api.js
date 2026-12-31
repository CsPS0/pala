// Pala Extension - Kréta API Client & Demo Engine

/**
 * Escapes text pulled from the Kréta API (or typed by the user) before it is
 * interpolated into an innerHTML template string. Kréta content — teacher
 * comments, message bodies, attachment names — is not fully trusted: a
 * compromised teacher account or a crafted attachment name could otherwise
 * inject markup/script into the dashboard page, which holds the (encrypted
 * at rest, but decrypted in memory) session token.
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const KRETA_HTML_ALLOWED = new Set(["P", "BR", "B", "STRONG", "I", "EM", "U", "S", "UL", "OL", "LI", "DIV", "SPAN", "BLOCKQUOTE", "A"]);
const KRETA_HTML_DROPPED = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH", "TITLE"]);

/**
 * Turns Kréta message/notice HTML into a DocumentFragment that keeps only
 * basic formatting. The markup is parsed in an inert DOMParser document (no
 * scripts run, nothing loads); only allowlisted tags are recreated, with no
 * attributes except an http(s) href on links. Everything else is unwrapped
 * to its text, or dropped entirely for script-like elements.
 */
function sanitizeKretaHtml(html) {
  const frag = document.createDocumentFragment();
  const copy = (from, to) => {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        to.append(node.data);
        continue;
      }
      // A form's named controls shadow its own properties (childNodes, tagName).
      if (node.nodeType !== Node.ELEMENT_NODE || node instanceof HTMLFormElement) continue;
      const tag = node.tagName.toUpperCase();
      if (KRETA_HTML_DROPPED.has(tag)) continue;
      if (!KRETA_HTML_ALLOWED.has(tag)) {
        copy(node, to);
        continue;
      }
      const el = document.createElement(tag.toLowerCase());
      const href = tag === "A" ? (node.getAttribute("href") || "").trim() : "";
      if (/^https?:\/\//i.test(href)) {
        el.href = href;
        el.target = "_blank";
        el.rel = "noopener noreferrer";
      }
      copy(node, el);
      to.append(el);
    }
  };
  copy(new DOMParser().parseFromString(String(html ?? ""), "text/html").body, frag);
  return frag;
}

function looksLikeHtml(value) {
  return /<[a-z!/][^>]*>/i.test(String(value ?? ""));
}

/** Plain-text version of Kréta message HTML for previews and search. */
function kretaHtmlToText(html) {
  const s = String(html ?? "");
  if (!looksLikeHtml(s)) return s;
  return sanitizeKretaHtml(s.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "$&\n")).textContent.trim();
}

/** Renders message content into `el`: plain text as text, HTML through the allowlist sanitizer. */
function renderKretaContent(el, content) {
  if (looksLikeHtml(content)) {
    el.replaceChildren(sanitizeKretaHtml(content));
  } else {
    el.innerText = String(content ?? "");
  }
}

/**
 * Why live data could not be loaded, shared by the popup, side panel and
 * dashboard: "expired" (Kréta rejected the login), "network" (no internet),
 * "maintenance" (simulated) or "server" (Kréta itself is down).
 */
function offlineReasonOf(err) {
  if (err?.sessionExpired || err?.status === 401) return "expired";
  if ((typeof navigator !== "undefined" && navigator.onLine === false) || err?.isNetwork) return "network";
  return "server";
}

const OFFLINE_LABELS = {
  login: "Nincs belépve",
  expired: "Lejárt a belépés",
  network: "Nincs internet",
  maintenance: "Karbantartás",
  server: "A Kréta nem elérhető"
};

/** Short status label for the reason in data.offlineReason (or a reason string). */
function offlineLabel(dataOrReason) {
  const reason = typeof dataOrReason === "string" ? dataOrReason : dataOrReason?.offlineReason;
  return OFFLINE_LABELS[reason] || OFFLINE_LABELS.server;
}

/**
 * Makes a search input and its result list usable from the keyboard and by
 * screen readers (combobox pattern): ArrowDown/ArrowUp move through the
 * options, Enter picks one (by clicking it), Escape closes the list. Options
 * are the list's [role=option] children.
 */
function enableComboboxKeys(input, listbox) {
  if (!input || !listbox) return;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", listbox.id);
  input.setAttribute("aria-expanded", "false");
  listbox.setAttribute("role", "listbox");
  let active = -1;
  const options = () => [...listbox.querySelectorAll("[role=option]")];
  const highlight = (index) => {
    const list = options();
    list.forEach((el, i) => el.setAttribute("aria-selected", String(i === index)));
    active = index;
    if (list[index]) {
      input.setAttribute("aria-activedescendant", list[index].id);
      list[index].scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  };
  // New results or a hidden list reset the highlighted option.
  new MutationObserver(() => {
    active = -1;
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", String(listbox.style.display !== "none" && options().length > 0));
  }).observe(listbox, { childList: true, attributes: true, attributeFilter: ["style"] });
  input.addEventListener("keydown", (e) => {
    const list = options();
    if (e.key === "ArrowDown" && list.length) {
      e.preventDefault();
      listbox.style.display = "block";
      highlight(Math.min(list.length - 1, active + 1));
    } else if (e.key === "ArrowUp" && list.length) {
      e.preventDefault();
      highlight(Math.max(0, active - 1));
    } else if (e.key === "Enter" && list[active]) {
      e.preventDefault();
      list[active].click();
    } else if (e.key === "Escape" && listbox.style.display !== "none") {
      e.preventDefault();
      listbox.style.display = "none";
    }
  });
}

/**
 * Dark or light: the user's stored choice (pala_dark_mode), or the system
 * setting while they have not picked one.
 */
function prefersDarkMode(stored) {
  if (typeof stored === "boolean") return stored;
  return !(typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches);
}

/** Hungarian notice shown above cached data when live data is not available. */
function offlineNotice(data) {
  const at = data?.cachedAt || data?.lastUpdated;
  const when = at ? new Date(at).toLocaleString("hu-HU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  const saved = when ? `Mentett adatok (${when}).` : "Mentett adatokat látsz.";
  switch (data?.offlineReason) {
    case "expired": return `Lejárt a Kréta-bejelentkezés, lépj be újra. ${saved}`;
    case "network": return `Nincs internetkapcsolat. ${saved}`;
    case "maintenance": return `A Kréta karbantartás alatt áll. ${saved}`;
    default: return `A Kréta szerverei most nem érhetők el. ${saved}`;
  }
}

/**
 * Error for Kréta 5xx answers, timeouts and network failures. Callers treat
 * isMaintenance as "serve the cache", so an outage never wipes cached data
 * or reads as an expired session.
 */
function outageError(status, cause) {
  const err = new Error(status
    ? `A Kréta szervere hibát adott (${status}).`
    : "A Kréta szerverei nem válaszolnak (időtúllépés vagy hálózati hiba).");
  err.status = status || 503;
  err.isMaintenance = true;
  // A connection that could not be made at all (not a timeout) is our side.
  err.isNetwork = !status && cause instanceof TypeError;
  err.cause = cause;
  return err;
}

/** True for fetch failures that mean "unreachable" rather than "bad answer". */
function isNetworkFailure(e) {
  return e?.name === "TimeoutError" || e?.name === "AbortError" || e instanceof TypeError;
}

/** "HH:MM" in local time. Kréta timestamps are UTC, so never slice the ISO string. */
function formatLocalTime(value) {
  const d = new Date(value);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Local calendar date as YYYY-MM-DD (toISOString() would give the UTC date). */
function localDateKey(value) {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const DEMO_STUDENT = {
  // Same field names as Kréta's TanuloAdatlap (fictional values).
  Nev: "Teszt Elek",
  SzuletesiNev: "Teszt Elek",
  SzuletesiDatum: "2008-03-15",
  SzuletesiHely: "Budapest",
  AnyjaNeve: "Minta Mária",
  EmailCim: "elek.teszt@pala.edu.hu",
  Telefonszam: "+36 30 123 4567",
  Cimek: ["1111 Budapest, Példa utca 12. II/4"],
  IntezmenyNev: "Pala Minta Gimnázium és Technikum",
  IntezmenyAzonosito: "pala-minta",
  Bankszamla: { BankszamlaSzam: "11773425-06294344-00000000", BankszamlaTulajdonosNeve: "Teszt Elek", BankszamlaTulajdonosTipusId: 1, IsReadOnly: false },
  Gondviselok: [
    { Nev: "Teszt Gábor", EmailCim: "szulo@teszt.hu", Telefonszam: "+36 20 987 6543" },
    { Nev: "Minta Mária", EmailCim: "anya@teszt.hu", Telefonszam: "+36 30 555 4444" }
  ],
  Intezmeny: { TeljesNev: "Pala Minta Gimnázium és Technikum", RovidNev: "Pala Minta" }
};

// The demo data below mirrors lib/api/demo_data.dart (the reference copy, also
// what the website previews show). Change both together: the Dart test
// test/demo_sync_test.dart and extension/test/demo_sync.test.mjs check both
// copies against fixtures/demo/demo_summary.json.

const DEMO_HOUR = 3600000;

/** A date `hours` from now (negative: in the past), like now.add/subtract(Duration) in DemoData. */
function demoFromNow(hours) {
  return new Date(Date.now() + hours * DEMO_HOUR).toISOString();
}

/** Same school year rule as DemoData.getGrades: September to December is y1, January to August y2. */
function demoGradeDate(month, day) {
  const now = new Date();
  const y1 = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  return new Date(month >= 9 ? y1 : y1 + 1, month - 1, day, 10, 0).toISOString();
}

const DEMO_SUBJECTS = {
  "Matematika": { category: "Matematika", teacher: "Dr. Számoló Szilárd" },
  "Magyar nyelv és irodalom": { category: "Humán", teacher: "Arany Jánosné" },
  "Történelem": { category: "Társadalomtudomány", teacher: "Kossuth Lajos" },
  "Angol nyelv": { category: "Idegen nyelv", teacher: "Smith John" },
  "Digitális kultúra": { category: "Informatika", teacher: "Neumann János" },
  "Fizika": { category: "Természettudomány", teacher: "Eötvös Loránd" },
  "Kémia": { category: "Természettudomány", teacher: "Irinyi János" },
  "Biológia": { category: "Természettudomány", teacher: "Szent-Györgyi Albert" },
  "Testnevelés és egészségfejlesztés": { category: "Testnevelés", teacher: "Hajós Alfréd" },
  "Földrajz": { category: "Természettudomány", teacher: "Teleki Pál" }
};

const DEMO_GRADE_LABELS = { 1: "Elégtelen (1)", 2: "Elégséges (2)", 3: "Közepes (3)", 4: "Jó (4)", 5: "Jeles (5)" };

/** One 1-5 grade in Kréta's Ertekelesek shape. */
function demoGrade(id, subject, value, weight, month, day, type, theme) {
  const meta = DEMO_SUBJECTS[subject];
  const date = demoGradeDate(month, day);
  return {
    Id: id,
    Tantargy: { Nev: subject, Kategoria: { Leiras: meta.category } },
    SzovegesErtek: DEMO_GRADE_LABELS[value],
    SzamErtek: value,
    SulySzazalek: weight,
    Tema: theme,
    KeszitesDatuma: date,
    RogzitesDatuma: date,
    Tipus: { Leiras: type },
    ErtekeloTanarNeve: meta.teacher,
    ErtekFajta: { Uid: "1,Osztalyzat", Nev: "Osztalyzat" }
  };
}

const DEMO_GRADES = [
  // A percentage evaluation with a 1-5 number and a text evaluation: neither
  // counts toward averages (ErtekFajta Szazalekos / Szoveges).
  { Id: 1, Tantargy: { Nev: "Matematika", Kategoria: { Leiras: "Matematika" } }, SzovegesErtek: "4%", SzamErtek: 4, SulySzazalek: null, Tema: "Bemeneti felmérő", KeszitesDatuma: demoGradeDate(9, 10), RogzitesDatuma: demoGradeDate(9, 10), Tipus: { Leiras: "Évközi jegy/értékelés" }, ErtekeloTanarNeve: "Dr. Számoló Szilárd", ErtekFajta: { Uid: "3,Szazalekos", Nev: "Szazalekos" } },
  { Id: 2, Tantargy: { Nev: "Matematika", Kategoria: { Leiras: "Matematika" } }, SzovegesErtek: "Nem írt", SzamErtek: null, SulySzazalek: null, Tema: "Pótló röpdolgozat", KeszitesDatuma: demoGradeDate(9, 12), RogzitesDatuma: demoGradeDate(9, 12), Tipus: { Leiras: "Évközi jegy/értékelés" }, ErtekeloTanarNeve: "Dr. Számoló Szilárd", ErtekFajta: { Uid: "2,Szoveges", Nev: "Szoveges" } },

  // Matematika (Dr. Számoló Szilárd)
  demoGrade(3, "Matematika", 5, 100, 9, 8, "Írásbeli röpdolgozat", "Halmazelmélet alapjai"),
  demoGrade(4, "Matematika", 4, 100, 9, 22, "Órai feladat", "Algebrai átalakítások"),
  demoGrade(5, "Matematika", 5, 200, 10, 15, "Írásbeli témazáró dolgozat", "Halmazok és másodfokú egyenletek"),
  demoGrade(6, "Matematika", 3, 100, 11, 12, "Szóbeli felelet", "Trigonometrikus függvények"),
  demoGrade(7, "Matematika", 5, 50, 12, 5, "Házi feladat", "Szögfüggvények alkalmazása"),
  demoGrade(8, "Matematika", 4, 200, 12, 18, "Írásbeli témazáró dolgozat", "Geometria és szögfüggvények összefoglalás"),
  demoGrade(9, "Matematika", 5, 100, 1, 14, "Írásbeli röpdolgozat", "Vektorok a síkban"),
  demoGrade(10, "Matematika", 5, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(11, "Matematika", 5, 100, 2, 16, "Órai munka", "Sorozatok: számtani sorozat"),
  demoGrade(12, "Matematika", 4, 200, 3, 19, "Írásbeli témazáró dolgozat", "Számtani és mértani sorozatok"),
  demoGrade(13, "Matematika", 5, 100, 4, 25, "Szóbeli felelet", "Kombinatorika és valószínűségszámítás"),
  demoGrade(14, "Matematika", 5, 200, 5, 20, "Írásbeli témazáró dolgozat", "Kombinatorika és statisztika"),
  demoGrade(15, "Matematika", 5, 100, 6, 15, "Év végi értékelés", "Év végi lezárás"),

  // Magyar nyelv és irodalom (Arany Jánosné)
  demoGrade(16, "Magyar nyelv és irodalom", 5, 100, 9, 14, "Szóbeli felelet", "A felvilágosodás eszméi és műfajai"),
  demoGrade(17, "Magyar nyelv és irodalom", 4, 100, 10, 8, "Fogalmazás", "Csokonai Vitéz Mihály költészete"),
  demoGrade(18, "Magyar nyelv és irodalom", 5, 200, 11, 20, "Írásbeli témazáró dolgozat", "A magyar reformkor irodalma"),
  demoGrade(19, "Magyar nyelv és irodalom", 5, 100, 12, 14, "Szavalat", "Vörösmarty Mihály: Szózat"),
  demoGrade(20, "Magyar nyelv és irodalom", 5, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(21, "Magyar nyelv és irodalom", 4, 100, 2, 20, "Írásbeli röpdolgozat", "Petőfi Sándor tájköltészete"),
  demoGrade(22, "Magyar nyelv és irodalom", 5, 200, 4, 10, "Írásbeli témazáró dolgozat", "Arany János balladái"),
  demoGrade(23, "Magyar nyelv és irodalom", 5, 100, 5, 28, "Kiselőadás", "Ady Endre Új versek kötete"),
  demoGrade(24, "Magyar nyelv és irodalom", 5, 100, 6, 16, "Év végi értékelés", "Év végi lezárás"),

  // Történelem (Kossuth Lajos)
  demoGrade(25, "Történelem", 5, 100, 9, 18, "Szóbeli felelet", "Az ipari forradalom kezdetei"),
  demoGrade(26, "Történelem", 4, 200, 10, 24, "Írásbeli témazáró dolgozat", "A polgári átalakulás kora Európában"),
  demoGrade(27, "Történelem", 5, 100, 11, 30, "Írásbeli röpdolgozat", "Széchenyi és Kossuth programja"),
  demoGrade(28, "Történelem", 5, 200, 12, 19, "Írásbeli témazáró dolgozat", "Az 1848-49-es forradalom és szabadságharc"),
  demoGrade(29, "Történelem", 5, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(30, "Történelem", 4, 100, 3, 10, "Szóbeli felelet", "A dualizmus kora Magyarországon"),
  demoGrade(31, "Történelem", 5, 200, 4, 28, "Írásbeli témazáró dolgozat", "Az első világháború okai és következményei"),
  demoGrade(32, "Történelem", 5, 100, 6, 16, "Év végi értékelés", "Év végi lezárás"),

  // Angol nyelv (Smith John)
  demoGrade(33, "Angol nyelv", 5, 100, 9, 25, "Szókincs teszt", "Vocabulary: Technology & Science"),
  demoGrade(34, "Angol nyelv", 5, 100, 10, 18, "Gyakorlati feladat", "Listening Comprehension B2"),
  demoGrade(35, "Angol nyelv", 4, 200, 11, 25, "Írásbeli témazáró dolgozat", "Conditionals & Passive Voice"),
  demoGrade(36, "Angol nyelv", 5, 100, 12, 10, "Szóbeli felelet", "Speaking: Environmental issues"),
  demoGrade(37, "Angol nyelv", 5, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(38, "Angol nyelv", 5, 100, 2, 28, "Írásbeli röpdolgozat", "Reported Speech"),
  demoGrade(39, "Angol nyelv", 5, 200, 4, 18, "Írásbeli témazáró dolgozat", "B2 Mock Exam: Reading & Writing"),
  demoGrade(40, "Angol nyelv", 5, 100, 6, 17, "Év végi értékelés", "Év végi lezárás"),

  // Digitális kultúra (Neumann János)
  demoGrade(41, "Digitális kultúra", 5, 100, 9, 29, "Gyakorlati feladat", "Adatbázisok tervezése és SQL alapok"),
  demoGrade(42, "Digitális kultúra", 5, 200, 11, 10, "Projektmunka", "Webes TUI kliens fejlesztése Dart nyelven"),
  demoGrade(43, "Digitális kultúra", 5, 100, 12, 12, "Gyakorlati feladat", "Algoritmusok és adatszerkezetek"),
  demoGrade(44, "Digitális kultúra", 5, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(45, "Digitális kultúra", 5, 100, 3, 14, "Gyakorlati feladat", "Hálózatbiztonság és titkosítás (AES-GCM)"),
  demoGrade(46, "Digitális kultúra", 5, 200, 5, 12, "Gyakorlati témazáró dolgozat", "Komplex szoftverfejlesztési projekt"),
  demoGrade(47, "Digitális kultúra", 5, 100, 6, 16, "Év végi értékelés", "Év végi lezárás"),

  // Fizika (Eötvös Loránd) - bukásra áll
  demoGrade(48, "Fizika", 2, 100, 10, 2, "Szóbeli felelet", "Kinematika: egyenesvonalú egyenletes mozgás"),
  demoGrade(49, "Fizika", 1, 100, 10, 25, "Írásbeli röpdolgozat", "Vektoriális sebesség és pillanatnyi gyorsulás"),
  demoGrade(50, "Fizika", 1, 200, 11, 15, "Írásbeli témazáró dolgozat", "Newton törvényei és dinamikai alapegyenlet"),
  demoGrade(51, "Fizika", 2, 100, 12, 17, "Laboratóriumi mérési jegyzőkönyv", "Súrlódási együttható vizsgálata lejtőn"),
  demoGrade(52, "Fizika", 2, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(53, "Fizika", 1, 100, 3, 5, "Írásbeli röpdolgozat", "Munka, mechanikai energia és teljesítmény"),
  demoGrade(54, "Fizika", 3, 100, 4, 18, "Házi feladat", "Energiamegmaradás törvényének alkalmazása"),
  demoGrade(55, "Fizika", 2, 200, 5, 8, "Írásbeli témazáró dolgozat", "Elektrosztatika és egyenáramú áramkörök"),
  demoGrade(56, "Fizika", 2, 100, 6, 17, "Év végi értékelés", "Év végi lezárás"),

  // Kémia (Irinyi János) - bukásra áll
  demoGrade(57, "Kémia", 1, 100, 10, 12, "Írásbeli röpdolgozat", "Atomszerkezet és periódusos rendszer felépítése"),
  demoGrade(58, "Kémia", 2, 100, 11, 5, "Órai munka", "Elektronkonfiguráció gyakorló feladatok"),
  demoGrade(59, "Kémia", 1, 200, 12, 3, "Írásbeli témazáró dolgozat", "Kémiai kötések és anyagi halmazok"),
  demoGrade(60, "Kémia", 1, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(61, "Kémia", 1, 100, 3, 14, "Szóbeli felelet", "Termokémia, reakciósebesség és dinamikus egyensúly"),
  demoGrade(62, "Kémia", 2, 100, 4, 10, "Laboratóriumi jegyzőkönyv", "Sav-bázis indikátorok vizsgálata és pH mérés"),
  demoGrade(63, "Kémia", 1, 200, 5, 15, "Írásbeli témazáró dolgozat", "Sav-bázis titrálás és redoxireakciók"),
  demoGrade(64, "Kémia", 2, 100, 6, 10, "Írásbeli röpdolgozat", "Szervetlen kémiai reakcióegyenletek rendezése"),
  demoGrade(65, "Kémia", 1, 100, 6, 18, "Év végi értékelés", "Év végi lezárás (javítóvizsgára utalva)"),

  // Biológia (Szent-Györgyi Albert)
  demoGrade(66, "Biológia", 5, 100, 10, 5, "Kiselőadás", "A C-vitamin felfedezése és hatásai"),
  demoGrade(67, "Biológia", 5, 200, 11, 28, "Írásbeli témazáró dolgozat", "Sejttan és biokémiai folyamatok"),
  demoGrade(68, "Biológia", 5, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(69, "Biológia", 5, 100, 4, 12, "Gyakorlati órai munka", "Mikroszkópos metszetkészítés"),
  demoGrade(70, "Biológia", 5, 200, 5, 25, "Írásbeli témazáró dolgozat", "Az emberi szervezet: idegrendszer és hormonok"),
  demoGrade(71, "Biológia", 5, 100, 6, 18, "Év végi értékelés", "Év végi lezárás"),

  // Testnevelés és egészségfejlesztés (Hajós Alfréd)
  demoGrade(72, "Testnevelés és egészségfejlesztés", 5, 100, 9, 30, "Gyakorlati feladat", "2000 m síkfutás állóképességi felmérés"),
  demoGrade(73, "Testnevelés és egészségfejlesztés", 5, 100, 11, 18, "Gyakorlati feladat", "Kötélmászás és szekrényugrás"),
  demoGrade(74, "Testnevelés és egészségfejlesztés", 5, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(75, "Testnevelés és egészségfejlesztés", 5, 100, 3, 27, "Gyakorlati feladat", "Kosárlabda büntetődobás és ziccer"),
  demoGrade(76, "Testnevelés és egészségfejlesztés", 5, 100, 6, 19, "Év végi értékelés", "Év végi lezárás"),

  // Földrajz (Teleki Pál)
  demoGrade(77, "Földrajz", 2, 100, 10, 16, "Térképismereti dolgozat", "Európa domborzata és vaktérkép"),
  demoGrade(78, "Földrajz", 1, 100, 11, 20, "Írásbeli röpdolgozat", "Földrajzi fokhálózat és időzónák számítása"),
  demoGrade(79, "Földrajz", 2, 200, 12, 8, "Írásbeli témazáró dolgozat", "A Föld belső szerkezete és lemeztektonika"),
  demoGrade(80, "Földrajz", 2, 100, 1, 23, "Félévi értékelés", "I. félévi lezárás"),
  demoGrade(81, "Földrajz", 3, 100, 4, 5, "Szóbeli felelet", "A Kárpát-medence természeti és gazdasági földrajza"),
  demoGrade(82, "Földrajz", 2, 200, 5, 30, "Írásbeli témazáró dolgozat", "Globális környezeti kihívások és éghajlatváltozás"),
  demoGrade(83, "Földrajz", 2, 100, 6, 19, "Év végi értékelés", "Év végi lezárás")
];

function currentMonday() {
  const now = new Date();
  const currentDay = now.getDay(); // 0 is Sunday, 1 is Monday...
  const mondayOffset = currentDay === 0 ? -6 : 1 - currentDay;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + mondayOffset);
}

/** The demo school rotates an A/B week, alternating by week of the year (same rule as DemoData.isDemoAWeek). */
function isDemoAWeek(monday, overrideAWeek = null) {
  if (overrideAWeek !== null) return overrideAWeek;
  const dayOfYear = Math.round((monday - new Date(monday.getFullYear(), 0, 1)) / 86400000);
  return (Math.floor(dayOfYear / 7) + 1) % 2 !== 0;
}

function demoWeekType(overrideAWeek = null) {
  return isDemoAWeek(currentMonday(), overrideAWeek) ? "A hét" : "B hét";
}

function generateDemoTimetable(overrideAWeek = null) {
  const monday = currentMonday();
  const isAWeek = isDemoAWeek(monday, overrideAWeek);

  const weeklySchedule = [
    // Hétfő - 8 óra
    [
      { name: "Matematika", room: "204-es terem", teacher: "Dr. Számoló Szilárd", theme: "Másodfokú egyenletek és függvények" },
      { name: "Magyar nyelv és irodalom", room: "108-as terem", teacher: "Arany Jánosné", theme: "A magyar felvilágosodás korszaka" },
      { name: "Történelem", room: "215-ös terem", teacher: "Kossuth Lajos", theme: "A reformkor gazdasági törekvései" },
      { name: "Digitális kultúra", room: "Infó labor 1", teacher: "Neumann János", theme: "Dart CLI és objektumorientált programozás" },
      { name: "Fizika", room: "Fizika előadó", teacher: "Eötvös Loránd", theme: "Newton törvényei és gravitáció", isSubst: true },
      { name: "Angol nyelv", room: "Nyelvi terem 3", teacher: "Smith John", theme: "Conditional sentences practice B2" },
      { name: "Kémia", room: "Kémia labor", teacher: "Irinyi János", theme: "Sav-bázis titrálási kísérletek" },
      { name: "Testnevelés és egészségfejlesztés", room: "Tornaterem", teacher: "Hajós Alfréd", theme: "Kosárlabda technikai gyakorlatok" }
    ],
    // Kedd - 7 óra (a 3. óra A/B hetente váltakozik)
    [
      { name: "Angol nyelv", room: "Nyelvi terem 3", teacher: "Smith John", theme: "Vocabulary expansion: Ecology & Environment" },
      { name: "Matematika", room: "204-es terem", teacher: "Dr. Számoló Szilárd", theme: "Geometria: Síkvektorok és koordinátageometria" },
      isAWeek
        ? { name: "Biológia", room: "Bio labor", teacher: "Szent-Györgyi Albert", theme: "A sejt felépítése és biokémiai folyamatai" }
        : { name: "Földrajz", room: "105-ös terem", teacher: "Teleki Pál", theme: "A Föld belső szerkezete és lemeztektonika" },
      { name: "Kémia", room: "Kémia előadó", teacher: "Irinyi János", theme: "Redoxireakciók és égési folyamatok", isSubst: true },
      { name: "Testnevelés és egészségfejlesztés", room: "Tornaterem", teacher: "Hajós Alfréd", theme: "Erőnléti állapotfelmérés" },
      { name: "Földrajz", room: "105-ös terem", teacher: "Teleki Pál", theme: "A Kárpát-medence természeti kincsei" },
      { name: "Fizika", room: "Fizika előadó", teacher: "Eötvös Loránd", theme: "Elektrosztatika: Coulomb-törvény feladatok", isCanc: true }
    ],
    // Szerda - tanítás nélküli nap
    [],
    // Csütörtök - 8 óra (a 7. óra A/B hetente váltakozik)
    [
      { name: "Kémia", room: "Kémia előadó", teacher: "Irinyi János", theme: "Szerves kémia alapjai és szénhidrogének" },
      { name: "Biológia", room: "Bio labor", teacher: "Szent-Györgyi Albert", theme: "Fotoszintézis, sejtlégzés és anyagcsere" },
      { name: "Angol nyelv", room: "Nyelvi terem 3", teacher: "Smith John", theme: "Reading comprehension B2 mock test", isSubst: true },
      { name: "Magyar nyelv és irodalom", room: "108-as terem", teacher: "Arany Jánosné", theme: "Kölcsey Ferenc: Himnusz elemzés" },
      { name: "Történelem", room: "215-ös terem", teacher: "Kossuth Lajos", theme: "Az 1848-as márciusi forradalom eseményei" },
      { name: "Földrajz", room: "105-ös terem", teacher: "Teleki Pál", theme: "Európa gazdasági körzetei és integráció" },
      isAWeek
        ? { name: "Matematika", room: "204-es terem", teacher: "Dr. Számoló Szilárd", theme: "Trigonometrikus azonosságok feladatmegoldás" }
        : { name: "Fizika", room: "Fizika előadó", teacher: "Eötvös Loránd", theme: "Laboratóriumi mérési gyakorlat" },
      { name: "Digitális kultúra", room: "Infó labor 1", teacher: "Neumann János", theme: "Adatbázisok: Relációs adatmodellek és SQL" }
    ],
    // Péntek - 7 óra
    [
      { name: "Matematika", room: "204-es terem", teacher: "Dr. Számoló Szilárd", theme: "Valószínűségszámítás alapjai és kombinatorika" },
      { name: "Digitális kultúra", room: "Infó labor 1", teacher: "Neumann János", theme: "Szoftverfejlesztési projektmunkák bemutatója", isSubst: true },
      { name: "Fizika", room: "Fizika előadó", teacher: "Eötvös Loránd", theme: "Optika: Fénytörés és lencsék képalkotása" },
      { name: "Angol nyelv", room: "Nyelvi terem 3", teacher: "Smith John", theme: "Academic writing & Essay structure" },
      { name: "Testnevelés és egészségfejlesztés", room: "Sportpálya", teacher: "Hajós Alfréd", theme: "Foci és atlétika bajnokság" },
      { name: "Osztályfőnöki", room: "215-ös terem", teacher: "Kossuth Lajos", theme: "DÖK választás és osztálykirándulás megbeszélése" },
      { name: "Magyar nyelv és irodalom", room: "108-as terem", teacher: "Arany Jánosné", theme: "Vörösmarty Mihály: Szózat és gondolati lírája" }
    ]
  ];

  const timetable = [];
  const periodHours = [
    ["07:55", "08:40"],
    ["08:50", "09:35"],
    ["09:45", "10:30"],
    ["10:45", "11:30"],
    ["11:40", "12:25"],
    ["12:45", "13:30"],
    ["13:40", "14:25"],
    ["14:35", "15:20"]
  ];

  weeklySchedule.forEach((dayLessons, dayIdx) => {
    const dayDate = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + dayIdx);

    dayLessons.forEach((lesson, lessonIdx) => {
      const [startStr, endStr] = periodHours[lessonIdx] || ["08:00", "08:45"];
      const [sH, sM] = startStr.split(":").map(Number);
      const [eH, eM] = endStr.split(":").map(Number);

      const start = new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate(), sH, sM);
      const end = new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate(), eH, eM);

      let state = { Nev: "Megtartott" };
      let subTeacher = null;
      if (lesson.isSubst) {
        state = { Nev: "Helyettesített" };
        subTeacher = "Jedlik Ányos";
      } else if (lesson.isCanc) {
        state = { Nev: "Elmaradt" };
      }

      timetable.push({
        Id: (dayIdx + 1) * 1000 + lessonIdx + 1,
        Oraszam: lessonIdx + 1,
        KezdetIdopont: start.toISOString(),
        VegIdopont: end.toISOString(),
        Tantargy: { Nev: lesson.name },
        TeremNeve: lesson.room,
        TanarNeve: lesson.teacher,
        HelyettesTanarNeve: subTeacher,
        Tema: lesson.theme,
        Allapot: state
      });
    });
  });

  return timetable;
}

const DEMO_HOMEWORK = [
  { Id: "DEMO-HW-1", Tantargy: "Matematika", FeladasDatuma: demoFromNow(-48), Hatarido: demoFromNow(48), Szoveg: "Tankönyv 142. oldal 12-es, 15-ös és 18/b feladatok kidolgozása a füzetbe." },
  { Id: "DEMO-HW-2", Tantargy: "Magyar nyelv és irodalom", FeladasDatuma: demoFromNow(-24), Hatarido: demoFromNow(72), Szoveg: "Kölcsey Ferenc: Parainesis részlet elolvasása és vázlatkészítés a főbb erényekről." },
  { Id: "DEMO-HW-3", Tantargy: "Digitális kultúra", FeladasDatuma: demoFromNow(-72), Hatarido: demoFromNow(96), Szoveg: "A Pala TUI új Demó módjának tesztelése és a visszajelzések leadása." },
  { Id: "DEMO-HW-4", Tantargy: "Történelem", FeladasDatuma: demoFromNow(-96), Hatarido: demoFromNow(24), Szoveg: "Forráselemzés a Munkafüzet 88. oldalán: Széchenyi és Kossuth vitája." },
  { Id: "DEMO-HW-5", Tantargy: "Angol nyelv", FeladasDatuma: demoFromNow(-48), Hatarido: demoFromNow(120), Szoveg: "Write a 150-word essay about the impact of artificial intelligence on high school education." }
];

const DEMO_EXAMS = [
  { Id: "DEMO-EXAM-1", Tantargy: "Matematika", Datum: demoFromNow(3 * 24 + 2), Tema: "Másodfokú egyenletek és trigonometria", Modja: { Leiras: "Írásbeli témazáró dolgozat" } },
  { Id: "DEMO-EXAM-2", Tantargy: "Történelem", Datum: demoFromNow(6 * 24 + 3), Tema: "A reformkor Magyarországon és az áprilisi törvények", Modja: { Leiras: "Írásbeli témazáró dolgozat" } },
  { Id: "DEMO-EXAM-3", Tantargy: "Angol nyelv", Datum: demoFromNow(9 * 24 + 1), Tema: "Global Environmental Issues & Technology", Modja: { Leiras: "B2 Szóbeli modulvizsga" } },
  { Id: "DEMO-EXAM-4", Tantargy: "Fizika", Datum: demoFromNow(12 * 24 + 4), Tema: "Munka, energia és teljesítmény", Modja: { Leiras: "Írásbeli röpdolgozat" } },
  { Id: "DEMO-EXAM-5", Tantargy: "Kémia", Datum: demoFromNow(15 * 24 + 2), Tema: "Sav-bázis indikátorok és pH mérés", Modja: { Leiras: "Laboratóriumi gyakorlati felmérés" } }
];

const DEMO_ABSENCES = [
  // Szülői igazolással igazolt nap (2 óra)
  { Id: 401, Datum: demoFromNow(-22 * 24), Tantargy: "Biológia", IgazolasAllapota: "Igazolt", Tipus: "Szülői igazolás", KesesPercben: 0 },
  { Id: 402, Datum: demoFromNow(-22 * 24), Tantargy: "Földrajz", IgazolasAllapota: "Igazolt", Tipus: "Szülői igazolás", KesesPercben: 0 },
  // Orvosi igazolással igazolt nap (3 óra)
  { Id: 403, Datum: demoFromNow(-8 * 24), Tantargy: "Matematika", IgazolasAllapota: "Igazolt", Tipus: "Orvosi igazolás", KesesPercben: 0 },
  { Id: 404, Datum: demoFromNow(-8 * 24), Tantargy: "Magyar nyelv és irodalom", IgazolasAllapota: "Igazolt", Tipus: "Orvosi igazolás", KesesPercben: 0 },
  { Id: 405, Datum: demoFromNow(-8 * 24), Tantargy: "Történelem", IgazolasAllapota: "Igazolt", Tipus: "Orvosi igazolás", KesesPercben: 0 },
  // Késések
  { Id: 406, Datum: demoFromNow(-3 * 24), Tantargy: "Testnevelés és egészségfejlesztés", IgazolasAllapota: "Igazolt", Tipus: "Késés", KesesPercben: 10 },
  { Id: 407, Datum: demoFromNow(-15 * 24), Tantargy: "Angol nyelv", IgazolasAllapota: "Igazolt", Tipus: "Késés", KesesPercben: 5 },
  // Igazolásra váró nap (ehhez készíthető igazolás)
  { Id: 408, Datum: demoFromNow(-24), Tantargy: "Fizika", IgazolasAllapota: "Igazolandó", Tipus: "Hiányzás", KesesPercben: 0 },
  { Id: 409, Datum: demoFromNow(-24), Tantargy: "Kémia", IgazolasAllapota: "Igazolandó", Tipus: "Hiányzás", KesesPercben: 0 },
  { Id: 410, Datum: demoFromNow(-24), Tantargy: "Matematika", IgazolasAllapota: "Igazolandó", Tipus: "Hiányzás", KesesPercben: 0 },
  // Igazolatlan mulasztások és késések: ezek miatt jár a két megrovás.
  { Id: 411, Datum: demoFromNow(-19 * 24), Tantargy: "Történelem", IgazolasAllapota: "Igazolatlan", Tipus: "Hiányzás", KesesPercben: 0 },
  { Id: 412, Datum: demoFromNow(-19 * 24), Tantargy: "Kémia", IgazolasAllapota: "Igazolatlan", Tipus: "Hiányzás", KesesPercben: 0 },
  { Id: 413, Datum: demoFromNow(-11 * 24), Tantargy: "Matematika", IgazolasAllapota: "Igazolatlan", Tipus: "Késés", KesesPercben: 20 },
  { Id: 414, Datum: demoFromNow(-6 * 24), Tantargy: "Angol nyelv", IgazolasAllapota: "Igazolatlan", Tipus: "Késés", KesesPercben: 12 }
];

const DEMO_GROUP_AVERAGES = [
  { Tantargy: { Nev: "Matematika" }, OsztalyCsoportAtlag: 3.82 },
  { Tantargy: { Nev: "Magyar nyelv és irodalom" }, OsztalyCsoportAtlag: 4.15 },
  { Tantargy: { Nev: "Történelem" }, OsztalyCsoportAtlag: 3.95 },
  { Tantargy: { Nev: "Angol nyelv" }, OsztalyCsoportAtlag: 4.30 },
  { Tantargy: { Nev: "Digitális kultúra" }, OsztalyCsoportAtlag: 4.60 },
  { Tantargy: { Nev: "Fizika" }, OsztalyCsoportAtlag: 3.45 },
  { Tantargy: { Nev: "Kémia" }, OsztalyCsoportAtlag: 3.70 },
  { Tantargy: { Nev: "Biológia" }, OsztalyCsoportAtlag: 4.25 },
  { Tantargy: { Nev: "Testnevelés és egészségfejlesztés" }, OsztalyCsoportAtlag: 4.85 },
  { Tantargy: { Nev: "Földrajz" }, OsztalyCsoportAtlag: 4.10 }
];

/** DemoData.getMessages (source "eugyintezes") and DemoData.getNotes (source "ellenorzo"). */
function demoMessages() {
  const message = (id, sender, subject, hoursAgo, isRead, content, attachments = []) => ({
    id, type: "Beérkezett üzenet", sender, title: subject, subject, content,
    date: demoFromNow(-hoursAgo), isRead, attachments, source: "eugyintezes"
  });
  const note = (id, type, sender, title, hoursAgo, content) => ({
    id, type, sender, title, content, date: demoFromNow(-hoursAgo), isRead: true, source: "ellenorzo"
  });
  return KretaApi.sortMessagesNewestFirst([
    message(101, "Kossuth Lajos (Osztályfőnök)", "Osztálykirándulás részletei és tudnivalók", 2 * 24 + 3, false,
      "Kedves Diákok és Szülők!\n\nA tavaszi osztálykirándulásunk időpontja május 22-24. Úti cél: Dunakanyar és Visegrád. A részletes programot és a felszereléslistát a csatolt dokumentumban találjátok.\n\nÜdvözlettel:\nKossuth Lajos",
      [{ azonosito: 1, fajlNev: "Visegrad_programterv.pdf" }, { azonosito: 2, fajlNev: "Szuloi_nyilatkozat.docx" }]),
    message(102, "Dr. Igazgató István (Intézményvezető)", "Tájékoztatás a tavaszi szünetről és a fogadóóráról", 5 * 24 + 8, true,
      "Tisztelt Szülők, Kedves Diákok!\n\nÉrtesítem Önöket, hogy a tavaszi szülői értekezlet és fogadóóra április 16-án, szerdán 17:00 órai kezdettel kerül megrendezésre a szaktantermi épületben."),
    message(103, "Neumann János (Digitális kultúra)", "Országos Programozási Verseny felhívás", 8 * 24 + 2, true,
      "Sziasztok!\n\nLehetőség van jelentkezni az idei Nemes Tihamér és OKTV programozási versenyekre. A felkészítő szakkör minden csütörtökön 15:00-kor lesz az 1-es infó laborban.",
      [{ azonosito: 3, fajlNev: "Versenykiiras_2026.pdf" }]),
    message(104, "Pala Rendszerértesítő", "Üdvözöl a Pala Demó Üzemmódja!", 12 * 24, true,
      "Sikeresen elindítottad a Pala TUI demó profilját (Teszt Elek). Minden funkció – a grafikonoktól a Pala Wrappedig – teljes mértékben elérhető és tesztelhető offline módban."),
    message(108, "Teleki Pál (Földrajz)", "Helyettesítés csütörtökön", 4 * 24 + 6, true,
      "Kedves Diákok!\n\nCsütörtöki földrajz óráimat betegség miatt Irinyi János tanár úr helyettesíti. Kérlek, hozzátok magatokkal a munkafüzeteteket, önálló feladatlapot fogtok megoldani."),
    message(109, "Pala Rendszerértesítő", "Emlékeztető: közösségi szolgálat óraszám", 20 * 24, true,
      "Az érettségi bizonyítvány feltétele az 50 óra igazolt közösségi szolgálat teljesítése. Jelenlegi állásod a Statisztikák menüpontban tekinthető meg."),
    note("105", "Osztályfőnöki megrovás", "Kossuth Lajos (Osztályfőnök)", "Osztályfőnöki megrovás", 6 * 24 + 1,
      "Tájékoztatlak, hogy a 2026. szeptemberi hónapban tanúsított ismétlődő igazolatlan hiányzásaid és késéseid (Történelem, Kémia, Matematika, Angol nyelv) miatt osztályfőnöki megrovásban részesítelek. Kérlek, a jövőben minden hiányzást és késést haladéktalanul igazolj az ellenőrzőben, illetve a Beállítások menüben beállított szülői keret felhasználásával. Ismétlődés esetén a fegyelmi eljárás következő fokozata az igazgatói figyelmeztetés.\n\nÜdvözlettel:\nKossuth Lajos\nOsztályfőnök"),
    note("106", "Igazgatói megrovás", "Dr. Igazgató István (Intézményvezető)", "Igazgatói megrovás", 5 * 24 + 4,
      "Az osztályfőnöki jelzés és a több alkalommal ismétlődő igazolatlan mulasztás, valamint a tanórai késések alapján az intézmény vezetőjeként igazgatói megrovás fegyelmező intézkedést alkalmazok veled szemben. Kérlek, a Házirendben foglaltaknak megfelelően pótold a hiányzó igazolásokat, és a jövőben kerüld az iskolai hiányzást és késést. További szabálysértés esetén a fegyelmi bizottság összehívására kerülhet sor.\n\nDr. Igazgató István\nIntézményvezető"),
    note("107", "Szaktanári dicséret", "Dr. Számoló Szilárd (Matematika)", "Szaktanári dicséret – Zrínyi Ilona Matematikaverseny", 14 * 24 + 2,
      "Kedves Elek!\n\nGratulálok a Zrínyi Ilona Matematikaverseny megyei fordulóján elért kiváló, dobogós helyezésedhez! Kimagasló felkészültségedért és eredményedért szaktárgyi dicséretben részesítelek, mely bekerül a törzslapodba is.\n\nÜdvözlettel:\nDr. Számoló Szilárd")
  ]);
}

/** DemoData.getTeachers, in the shape KretaApi.getTeachers returns. */
const DEMO_TEACHERS = [
  { id: 1, name: "Dr. Számoló Szilárd", subjects: ["Matematika"] },
  { id: 2, name: "Arany Jánosné", subjects: ["Magyar nyelv és irodalom"] },
  { id: 3, name: "Kossuth Lajos (Osztályfőnök)", subjects: ["Történelem", "Osztályfőnöki"] },
  { id: 4, name: "Smith John", subjects: ["Angol nyelv"] },
  { id: 5, name: "Neumann János", subjects: ["Digitális kultúra", "Informatika"] },
  { id: 6, name: "Eötvös Loránd", subjects: ["Fizika"] },
  { id: 7, name: "Irinyi János", subjects: ["Kémia"] },
  { id: 8, name: "Szent-Györgyi Albert", subjects: ["Biológia"] },
  { id: 9, name: "Hajós Alfréd", subjects: ["Testnevelés és egészségfejlesztés"] },
  { id: 10, name: "Teleki Pál", subjects: ["Földrajz"] },
  { id: 11, name: "Dr. Igazgató István", subjects: ["Intézményvezető"] }
];

const KRETA_IDP = "https://idp.e-kreta.hu";
const KRETA_ADMIN = "https://eugyintezes.e-kreta.hu";
const KRETA_API_KEY = "21ff6c25-d1da-4a68-a811-c881a6057463";
const CLIENT_ID = "kreta-ellenorzo-student-mobile-ios";
const REDIRECT_URI = "https://mobil.e-kreta.hu/ellenorzo-student/prod/oauthredirect";
// What the background worker already announced; it belongs to one account.
const NOTIFIED_KEYS = ["pala_known_grade_ids", "pala_notified_schedule_change_ids"];
const OAUTH_NONCE = "wylCrqT4oN6PPgQn2yQB0euKei9nJeZ6_ffJ-VpSKZU";
const OAUTH_SCOPE = "openid email offline_access kreta-ellenorzo-webapi.public kreta-eugyintezes-webapi.public kreta-fileservice-webapi.public kreta-mobile-global-webapi.public kreta-dkt-webapi.public kreta-ier-webapi.public";
const USER_AGENT = "eKretaStudent/264745 CFNetwork/1494.0.7 Darwin/23.4.0";
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes safe cache TTL
const AUTH_TIMEOUT_MS = 15000;

/**
 * Encrypts the OAuth session (access/refresh tokens) at rest using a
 * non-extractable AES-GCM key kept in IndexedDB. The key material never
 * leaves the crypto subsystem as plain bytes, so the chrome.storage data on
 * its own does not reveal a token. The key lives in the same browser
 * profile, though: whoever copies the whole profile folder gets both.
 * Non-sensitive fields (institute, user, expires_at) stay in plaintext for
 * cheap synchronous reads across the UI.
 */
class SecureSession {
  static _dbPromise = null;

  static _openDb() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open("pala_secure", 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("keys");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._dbPromise;
  }

  static async _getKey() {
    const db = await this._openDb();
    const existing = await new Promise((resolve, reject) => {
      const tx = db.transaction("keys", "readonly");
      const req = tx.objectStore("keys").get("session_key");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (existing) return existing;

    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false, // non-extractable: cannot be exported back to raw bytes
      ["encrypt", "decrypt"]
    );
    // Another page may have made one meanwhile: replacing it would make its data unreadable.
    return new Promise((resolve, reject) => {
      const tx = db.transaction("keys", "readwrite");
      const keys = tx.objectStore("keys");
      const req = keys.get("session_key");
      req.onsuccess = () => {
        if (req.result) return resolve(req.result);
        tx.oncomplete = () => resolve(key);
        keys.put(key, "session_key");
      };
      tx.onerror = () => reject(tx.error);
    });
  }

  /** Encrypts any JSON value with the extension's key. */
  static async seal(value) {
    const key = await this._getKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)));
    return { iv: Array.from(iv), data: Array.from(new Uint8Array(data)) };
  }

  /** The value that seal() encrypted; throws when it cannot be read. */
  static async unseal(sealed) {
    const key = await this._getKey();
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(sealed.iv) }, key, new Uint8Array(sealed.data));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  /** An account's id; logins saved before ids existed get theirs from school and name. */
  static idOf(session) {
    return session.id || `${session.institute || "klik"}_${(session.user || "diak").replace(/\s+/g, "_")}`;
  }

  /** Whether two saved or loaded sessions are the same account. Names are not compared: students can share one. */
  static isSame(a, b) {
    return !!a && !!b && this.idOf(a) === this.idOf(b);
  }

  /**
   * The id for a new login. `userId` is the student's id at the school from
   * Kréta's token. A student who is saved already keeps that id, whatever it
   * looks like, so their tokens and typed data stay with them. Without a user
   * id nobody can be recognised, and a random id at least overwrites nobody.
   */
  static async idForLogin(institute, userId) {
    if (!userId) return `${institute}_${crypto.randomUUID()}`;
    const { pala_profiles: saved } = await chrome.storage.local.get("pala_profiles");
    for (const profile of Array.isArray(saved) ? saved : []) {
      if (profile.institute !== institute) continue;
      const session = await this.decrypt(profile);
      if (session && KretaApi.userIdOf(session.token) === userId) return this.idOf(profile);
    }
    return `${institute}_${userId}`;
  }

  /** Splits a session object into plaintext metadata + an encrypted secrets blob. */
  static async encrypt(session) {
    if (!session) return null;
    const { token, refresh_token, ...rest } = session;
    return { ...rest, _secure: await this.seal({ token, refresh_token }) };
  }

  /** Reconstructs the full session object (with plaintext token fields) for API use. */
  static async decrypt(stored) {
    if (!stored) return null;
    if (!stored._secure) return stored; // legacy plaintext session; caller should re-save via encrypt()
    try {
      const { token, refresh_token } = await this.unseal(stored._secure);
      const { _secure, ...rest } = stored;
      return { ...rest, token, refresh_token };
    } catch (e) {
      console.error("Pala: nem sikerult a munkamenet visszafejtese:", e);
      return null;
    }
  }

  /** Encrypts and writes the session to chrome.storage.local under pala_session and registers it in pala_profiles. */
  static async save(session) {
    if (session === null || session === undefined) {
      await chrome.storage.local.set({ pala_session: null });
      return;
    }
    const enriched = { ...session, id: this.idOf(session) };
    const encrypted = await this.encrypt(enriched);

    const store = await chrome.storage.local.get("pala_profiles");
    const profiles = Array.isArray(store.pala_profiles) ? store.pala_profiles : [];
    const idx = profiles.findIndex(p => this.isSame(p, enriched));
    if (idx >= 0) {
      profiles[idx] = encrypted;
    } else {
      profiles.push(encrypted);
    }

    await chrome.storage.local.set({
      pala_session: encrypted,
      pala_profiles: profiles
    });
  }

  /**
   * Signs out the active profile: revokes its refresh token at Kréta (best
   * effort) and removes it from pala_profiles, so the profile switcher cannot
   * bring it back.
   */
  static async logout() {
    const store = await chrome.storage.local.get(["pala_session", "pala_profiles"]);
    const active = store.pala_session;
    if (active) {
      const profiles = Array.isArray(store.pala_profiles) ? store.pala_profiles : [];
      const remaining = profiles.filter(p => !this.isSame(p, active));
      // Before anything slow: a page closed halfway must not leave typed data behind.
      await StudentExtras.forget(this.idOf(active), remaining.length === 0);
      const session = await this.decrypt(active).catch(() => null);
      if (session?.refresh_token) await KretaApi.revokeToken(session.refresh_token);
      await chrome.storage.local.set({ pala_profiles: remaining });
      await chrome.storage.local.set({ pala_session: null });
    }
    await chrome.storage.local.set({ pala_session: null });
    await chrome.storage.local.remove(NOTIFIED_KEYS);
  }

  /** Reads and decrypts pala_session from chrome.storage.local. */
  static async load() {
    const store = await chrome.storage.local.get("pala_session");
    const session = await this.decrypt(store.pala_session);
    return session && { ...session, id: this.idOf(session) };
  }

  /** Returns all available profiles (saved encrypted profiles + Demo profile). */
  static async listProfiles() {
    const store = await chrome.storage.local.get(["pala_profiles", "pala_session", "pala_use_demo"]);
    // Demo data only when the user chose it; a fresh install asks for a login.
    const useDemo = store.pala_use_demo === true;
    const activeSession = store.pala_session;
    const rawProfiles = Array.isArray(store.pala_profiles) ? [...store.pala_profiles] : [];

    if (activeSession && !rawProfiles.some(p => this.isSame(p, activeSession))) {
      rawProfiles.unshift(activeSession);
    }

    const items = rawProfiles.map(p => ({
      id: this.idOf(p),
      user: p.user || "Kréta Diák",
      institute: p.institute || "",
      isDemo: false,
      isActive: !useDemo && this.isSame(p, activeSession)
    }));

    items.push({
      id: "demo",
      user: "Teszt Elek (Demó)",
      institute: "Pala Minta Gimnázium",
      isDemo: true,
      isActive: useDemo
    });

    return items;
  }

  /** Switches active profile by id ("demo" or a saved profile id). */
  static async switchProfile(profileId) {
    if (profileId === "demo") {
      await chrome.storage.local.set({ pala_use_demo: true, pala_simulate_maintenance: false });
      return;
    }
    const store = await chrome.storage.local.get("pala_profiles");
    const profiles = Array.isArray(store.pala_profiles) ? store.pala_profiles : [];
    const target = profiles.find(p => this.idOf(p) === profileId);
    if (target) {
      await chrome.storage.local.remove(["pala_cached_data", "pala_last_fetch", ...NOTIFIED_KEYS]);
      await chrome.storage.local.set({
        pala_session: target,
        pala_use_demo: false,
        pala_simulate_maintenance: false
      });
    }
  }
}

/**
 * The profile fields a student typed on the dashboard (tax id, TAJ number, bank
 * account and so on), encrypted and kept apart by account id:
 * pala_student_extras = { [accountId]: { iv, data } }.
 *
 * Older versions kept one plaintext set for the whole browser
 * (pala_student_extra). Whose it is cannot be told: even an only login may have
 * overwritten another student of the same school. So migrate() encrypts it as
 * pala_unassigned_extra, and it belongs to nobody until a student claims it.
 */
class StudentExtras {
  /** Changes run one at a time across all pages, so none overwrites another. */
  static _inTurn(run) {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request("pala_student_extras", run) : run();
  }

  static async _all() {
    const { pala_student_extras: all } = await chrome.storage.local.get("pala_student_extras");
    return all || {};
  }

  static async _read(sealed) {
    if (!sealed) return {};
    try {
      return await SecureSession.unseal(sealed);
    } catch (e) {
      // The key is gone (cleared browser data), so nobody can read this again.
      // Any other error may pass, and must not look like "nothing saved".
      if (e?.name === "OperationError") return {};
      throw e;
    }
  }

  static async load(accountId) {
    return accountId ? this._read((await this._all())[accountId]) : {};
  }

  static async save(accountId, values) {
    if (!accountId) throw new Error("Nincs bejelentkezett felhasználói munkamenet.");
    const sealed = await SecureSession.seal(values);
    await this._inTurn(async () => {
      await chrome.storage.local.set({ pala_student_extras: { ...await this._all(), [accountId]: sealed } });
    });
  }

  static clear(accountId) {
    return this._inTurn(async () => {
      const { [accountId]: _gone, ...rest } = await this._all();
      await chrome.storage.local.set({ pala_student_extras: rest });
    });
  }

  /**
   * Logout: the unclaimed fields go, as they may be this student's, unless the
   * student said they are not and another login is left to claim them. Then the
   * student's own fields go.
   */
  static async forget(accountId, isLast) {
    await this._inTurn(async () => {
      const { pala_unassigned_extra: waiting } = await chrome.storage.local.get("pala_unassigned_extra");
      if (!isLast && waiting?.declinedBy.includes(accountId)) return;
      await chrome.storage.local.remove(["pala_unassigned_extra", "pala_student_extra"]);
    });
    await this.clear(accountId);
  }

  /** Encrypts the plaintext fields of an older version. Safe to run again at any time. */
  static migrate() {
    return this._inTurn(async () => {
      const { pala_student_extra: old, pala_unassigned_extra: waiting } =
        await chrome.storage.local.get(["pala_student_extra", "pala_unassigned_extra"]);
      if (!old || waiting) return;
      const fields = Object.keys(old).length;
      // One write for both keys: the data is never missing and never there twice.
      if (fields) {
        const sealed = await SecureSession.seal(old);
        await chrome.storage.local.set({ pala_unassigned_extra: { ...sealed, fields, declinedBy: [] }, pala_student_extra: null });
      }
      await chrome.storage.local.remove("pala_student_extra");
    });
  }

  /** How many unclaimed fields to ask this student about, or null when there is nothing to ask. */
  static async unassignedFor(accountId) {
    if (!accountId) return null;
    await this.migrate();
    const { pala_unassigned_extra: waiting } = await chrome.storage.local.get("pala_unassigned_extra");
    return waiting && !waiting.declinedBy.includes(accountId) ? waiting.fields : null;
  }

  /** "These are mine": the unclaimed fields move to this student. What they typed since wins. */
  static claim(accountId) {
    return this._inTurn(async () => {
      const { pala_unassigned_extra: waiting } = await chrome.storage.local.get("pala_unassigned_extra");
      if (!accountId || !waiting) return;
      const all = await this._all();
      const values = { ...await SecureSession.unseal(waiting), ...await this._read(all[accountId]) };
      const sealed = await SecureSession.seal(values);
      await chrome.storage.local.set({ pala_student_extras: { ...all, [accountId]: sealed }, pala_unassigned_extra: null });
    });
  }

  /** "Not mine": this student is not asked again; the fields stay for the others. */
  static decline(accountId) {
    return this._inTurn(async () => {
      const { pala_unassigned_extra: waiting } = await chrome.storage.local.get("pala_unassigned_extra");
      if (!accountId || !waiting) return;
      await chrome.storage.local.set({ pala_unassigned_extra: { ...waiting, declinedBy: [...waiting.declinedBy, accountId] } });
    });
  }
}

class KretaApi {
  /**
   * Kréta institute codes are lowercase letters, digits and dashes. Anything
   * else could move the Bearer token to another host, so it is refused.
   */
  static isValidInstituteCode(code) {
    return /^[a-z0-9-]{2,40}$/.test(String(code ?? ""));
  }

  /** Lowercase, accent-free form for accent-insensitive Hungarian search. */
  static normalizeHu(value) {
    return String(value ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  }

  /**
   * Searches schools by name or code using Kréta's official institute selector.
   */
  static async searchSchools(query) {
    if (!query || query.trim().length < 2) return [];
    try {
      const url = `https://intezmenykereso.e-kreta.hu/instituteSelector/${encodeURIComponent(query.trim())}?showOnlyLive=true`;
      const res = await fetch(url, { signal: AbortSignal.timeout(AUTH_TIMEOUT_MS) });
      if (!res.ok) return [];
      const html = await res.text();

      const regex = /<a[^>]*class=["'][^"']*dropdown-item[^"']*["'][^>]*data-val=["']([^"']+)["'][^>]*>(.*?)<\/a>/gis;
      const results = [];
      let match;
      while ((match = regex.exec(html)) !== null) {
        const code = match[1]?.trim();
        let text = (match[2] || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
        text = text.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
                   .replace(/&#([0-9]+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
        if (code && text) {
          results.push({ code, name: text });
        }
      }
      return results;
    } catch (e) {
      console.warn("School search failed:", e);
      return [];
    }
  }

  /**
   * Generates the official Kréta OAuth2 authorization URL.
   */
  static getAuthorizeUrl(instituteCode, state, challenge) {
    const scopeEncoded = encodeURIComponent(OAUTH_SCOPE);
    const redirectEncoded = encodeURIComponent(REDIRECT_URI);
    const stateEncoded = encodeURIComponent(state || "pala_student_mobile");
    let base = `${KRETA_IDP}/connect/authorize` +
      `?prompt=login` +
      `&nonce=${OAUTH_NONCE}` +
      `&response_type=code` +
      `&code_challenge_method=S256` +
      `&scope=${scopeEncoded}` +
      `&code_challenge=${challenge}` +
      `&redirect_uri=${redirectEncoded}` +
      `&client_id=${CLIENT_ID}` +
      `&state=${stateEncoded}`;
    if (instituteCode) {
      const code = encodeURIComponent(instituteCode.trim().toLowerCase());
      base += `&institute_code=${code}&acr_values=institute_code:${code}`;
    }
    return base;
  }

  /**
   * Starts a browser-tab OAuth login: generates a fresh random state value,
   * stores it (with the institute code) as the pending login, and returns
   * the authorize URL to open. handleOAuthRedirect() in the background
   * service worker verifies the returned state matches before accepting
   * the authorization code, which prevents a crafted/replayed redirect
   * from being accepted as a legitimate login completion (CSRF on login).
   */
  static async startWebLogin(instituteCode) {
    if (!this.isValidInstituteCode(instituteCode)) throw new Error("Érvénytelen intézménykód.");
    const state = crypto.randomUUID();
    // PKCE: a secret of this login only, so a code seen by another extension is useless to it.
    const verifier = crypto.randomUUID() + crypto.randomUUID();
    await chrome.storage.local.set({
      pala_pending_login: { institute: instituteCode, state, verifier }
    });
    return this.getAuthorizeUrl(instituteCode, state, await this.pkceChallenge(verifier));
  }

  /** The S256 PKCE challenge of a verifier: base64url(SHA-256), no padding. */
  static async pkceChallenge(verifier) {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  /**
   * Exchanges an OAuth2 authorization code for access and refresh tokens.
   */
  static async exchangeCodeForToken(code) {
    const tokenUrl = `${KRETA_IDP}/connect/token`;
    const { pala_pending_login: pending } = await chrome.storage.local.get("pala_pending_login");
    const body = new URLSearchParams({
      code: code,
      code_verifier: pending?.verifier || "",
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT_ID,
      grant_type: "authorization_code"
    });

    const response = await fetch(tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT
      },
      body: body.toString(),
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS)
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Token lekérési hiba (${response.status}): ${errText}`);
    }

    const data = await response.json();
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + (data.expires_in || 1200) * 1000,
      user_id: this.tokenUserId(data)
    };
  }

  /**
   * The student's id at their school from one of Kréta's tokens (a JWT), as
   * text, or null when it holds none: a login must not fail over it. The
   * signature is not checked, because the token comes from Kréta over HTTPS.
   */
  static userIdOf(token) {
    try {
      const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const bytes = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
      const id = JSON.parse(new TextDecoder().decode(bytes))["kreta:institute_user_id"];
      return String(id ?? "") || null;
    } catch (_) {
      return null;
    }
  }

  /** The access token comes first: it is the one a saved login still has to compare with. */
  static tokenUserId({ access_token, id_token }) {
    return this.userIdOf(access_token) ?? this.userIdOf(id_token);
  }

  /** Revokes a refresh token at Kréta. Best effort: returns false on any failure. */
  static async revokeToken(refreshToken) {
    try {
      const response = await fetch(`${KRETA_IDP}/connect/revocation`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT
        },
        body: new URLSearchParams({
          client_id: CLIENT_ID,
          token: refreshToken,
          token_type_hint: "refresh_token"
        }),
        signal: AbortSignal.timeout(AUTH_TIMEOUT_MS)
      });
      return response.ok;
    } catch (e) {
      console.warn("Nem sikerült visszavonni a tokent:", e);
      return false;
    }
  }

  /**
   * Refreshes an expired access token using the stored refresh_token.
   */
  static async refreshAccessToken(refreshToken) {
    const tokenUrl = `${KRETA_IDP}/connect/token`;
    const body = new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: "refresh_token",
      refresh_token: refreshToken
    });

    let response;
    try {
      response = await fetch(tokenUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT
        },
        body: body.toString(),
        signal: AbortSignal.timeout(AUTH_TIMEOUT_MS)
      });
    } catch (e) {
      throw isNetworkFailure(e) ? outageError(0, e) : e;
    }

    if (response.status >= 500) throw outageError(response.status);
    if (!response.ok) {
      const err = new Error("A munkamenet lejárt. Kérlek jelentkezz be újra.");
      err.sessionExpired = true;
      throw err;
    }

    const data = await response.json();
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token || refreshToken,
      expires_at: Date.now() + (data.expires_in || 1200) * 1000
    };
  }

  /**
   * Ensures the session has a valid, non-expired access token before calling APIs.
   */
  static async ensureValidToken(session) {
    if (!session || !session.token) {
      throw new Error("Nincs bejelentkezett felhasználói munkamenet.");
    }

    try {
      await this.refreshSession(session);
    } catch (e) {
      if (e.isMaintenance || e.sessionExpired) throw e;
      console.warn("Token frissítési hiba:", e);
    }
    return session.token;
  }

  /**
   * Refreshes `session` in place when its access token is within 2 minutes of
   * expiry, or unconditionally with `force` (after a 401). Kréta refresh tokens
   * are single-use, and the popup, side panel, dashboard and service worker can
   * all refresh at once, so this runs under a Web Lock shared by every context
   * of the extension origin. The stored session is the source of truth: if
   * another context already rotated the tokens, they are adopted instead of
   * redeeming the old (now burned) refresh token. Nothing is kept in module
   * globals, so a service worker that slept just re-reads storage.
   */
  static async refreshSession(session, force = false) {
    const run = async () => {
      const stored = await SecureSession.load();
      // Logged out or switched meanwhile: saving this session would make it active again.
      if (!stored || stored.id !== session.id) return;
      const rotated = !!stored.refresh_token && stored.refresh_token !== session.refresh_token;
      if (rotated) {
        session.token = stored.token;
        session.refresh_token = stored.refresh_token;
        session.expires_at = stored.expires_at;
      }
      const expiring = session.expires_at && Date.now() > session.expires_at - 120000;
      if (!session.refresh_token || !(expiring || (force && !rotated))) return;

      const refreshed = await this.refreshAccessToken(session.refresh_token);
      session.token = refreshed.access_token;
      session.refresh_token = refreshed.refresh_token;
      session.expires_at = refreshed.expires_at;

      const enriched = { ...session, id: SecureSession.idOf(session) };
      // Encrypt before reading storage so no slow await sits between read and write.
      const encrypted = await SecureSession.encrypt(enriched);

      const store = await chrome.storage.local.get(["pala_session", "pala_profiles"]);
      const isActive = SecureSession.isSame(store.pala_session, enriched);
      const profiles = Array.isArray(store.pala_profiles) ? [...store.pala_profiles] : [];
      const idx = profiles.findIndex(p => SecureSession.isSame(p, enriched));

      if (isActive) {
        if (idx >= 0) {
          profiles[idx] = encrypted;
        } else {
          profiles.push(encrypted);
        }
        await chrome.storage.local.set({ pala_session: encrypted, pala_profiles: profiles });
      } else if (idx >= 0) {
        profiles[idx] = encrypted;
        await chrome.storage.local.set({ pala_profiles: profiles });
      } else if (refreshed.refresh_token) {
        try {
          await this.revokeToken(refreshed.refresh_token);
        } catch (_) {}
      }
    };
    return navigator.locks ? navigator.locks.request("pala_token_refresh", run) : run();
  }

  /**
   * Fetches full student data with rate-limit protections and error handling.
   */
  static async getStudentData(instituteCode, accessToken) {
    const code = String(instituteCode ?? "").trim().toLowerCase();
    if (!this.isValidInstituteCode(code)) throw new Error("Érvénytelen intézménykód.");
    const base = `https://${code}.e-kreta.hu/ellenorzo/V3/Sajat`;
    const headers = {
      "Authorization": `Bearer ${accessToken}`,
      "apiKey": KRETA_API_KEY,
      "User-Agent": USER_AGENT,
      "Accept": "application/json"
    };

    const fetchEndpoint = async (endpoint) => {
      try {
        const res = await fetch(`${base}/${endpoint}`, {
          headers,
          signal: AbortSignal.timeout(8000)
        });
        if (res.status === 429) {
          await chrome.storage.local.set({ pala_backoff_until: Date.now() + 2 * 60 * 1000 });
          // Throw instead of returning null: an empty list would replace the cached data.
          const err = new Error("A Kréta túl sok kérést kapott. Próbáld újra pár perc múlva.");
          err.status = 429;
          throw err;
        }
        if (res.status === 401) {
          const err = new Error("401 Unauthorized - A munkamenet lejárt.");
          err.status = 401;
          throw err;
        }
        // Fail the whole load instead of returning null, so getCachedOrFetchData
        // keeps the last good cache rather than overwriting it with gaps.
        if (res.status >= 500) throw outageError(res.status);
        if (!res.ok) {
          return null;
        }
        return await res.json();
      } catch (e) {
        if (e.status === 401 || e.status === 429 || e.isMaintenance) throw e;
        if (isNetworkFailure(e)) throw outageError(0, e);
        console.warn(`Hiba a(z) ${endpoint} lekérésekor:`, e);
        return null;
      }
    };

    // Calculate current week range for timetable (Monday to Sunday)
    const now = new Date();
    const dayOfWeek = (now.getDay() + 6) % 7; // 0 = Mon, 6 = Sun
    const monday = new Date(now);
    monday.setDate(now.getDate() - dayOfWeek);
    monday.setHours(0, 0, 0, 0);

    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);

    const datumTol = monday.toISOString();
    const datumIg = sunday.toISOString();
    const localStamp = d => `${localDateKey(d)}T${formatLocalTime(d)}:00`;

    // 30 days back for homework
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);
    const hwDatumTol = thirtyDaysAgo.toISOString().split("T")[0];

    // Class/group averages need the group's task UID first, then the averages
    // endpoint itself — two sequential calls, run alongside everything else.
    let className = null;
    const groupAveragesPromise = (async () => {
      try {
        const groups = await fetchEndpoint("OsztalyCsoportok");
        const group = KretaApi.mainClassGroup(groups);
        if (!group) return [];
        className = group.Nev || null;
        const taskUid = group?.OktatasNevelesiFeladat?.Uid;
        if (!taskUid) return [];
        const avgs = await fetchEndpoint(`Ertekelesek/Atlagok/OsztalyAtlagok?oktatasiNevelesiFeladatUid=${encodeURIComponent(taskUid)}`);
        return Array.isArray(avgs) ? avgs : [];
      } catch (e) {
        console.warn("Hiba az osztályátlagok lekérésekor:", e);
        return [];
      }
    })();

    // Fetch core Ellenőrző data (Fast, reliable, never blocked by e-Ügyintézés)
    const [student, grades, timetable, homework, exams, absences, notes, circulars, groupAverages, weekOrder] = await Promise.all([
      fetchEndpoint("TanuloAdatlap"),
      fetchEndpoint("Ertekelesek"),
      fetchEndpoint(`OrarendElemek?datumTol=${encodeURIComponent(datumTol)}&datumIg=${encodeURIComponent(datumIg)}`),
      fetchEndpoint(`HaziFeladatok?datumTol=${encodeURIComponent(hwDatumTol)}`),
      fetchEndpoint("BejelentettSzamonkeresek"),
      fetchEndpoint("Mulasztasok"),
      fetchEndpoint("Feljegyzesek"),
      fetchEndpoint("FaliujsagElemek"),
      groupAveragesPromise,
      fetchEndpoint(`Intezmenyek/Hetirendek/Orarendi?orarendElemKezdoNapDatuma=${encodeURIComponent(localStamp(monday))}&orarendElemVegNapDatuma=${encodeURIComponent(localStamp(sunday))}`)
    ]);

    // Normalize student institution name
    if (student) {
      if (!student.IntezmenyNev && student.Intezmeny) {
        student.IntezmenyNev = student.Intezmeny.TeljesNev || student.Intezmeny.Nev || student.Intezmeny.Kod || instituteCode;
      }
    }

    const sortedGrades = Array.isArray(grades) ? grades : [];
    sortedGrades.sort((a, b) => {
      const da = new Date(a.KeszitesDatuma || a.RogzitesDatuma || a.Datum || 0).getTime();
      const db = new Date(b.KeszitesDatuma || b.RogzitesDatuma || b.Datum || 0).getTime();
      return db - da;
    });

    const sortedTimetable = Array.isArray(timetable) ? timetable : [];
    sortedTimetable.sort((a, b) => {
      const ta = new Date(a.KezdetIdopont || 0).getTime();
      const tb = new Date(b.KezdetIdopont || 0).getTime();
      return ta - tb;
    });

    const parsedMessages = [];
    // Notes and circulars come from the ellenorzo API; messages from e-Ugyintezas
    // are fetched separately (getAdminMessages) and merged by the UI layer.
    if (Array.isArray(notes)) {
      notes.forEach(n => {
        parsedMessages.push({
          id: n.Uid || n.Id || Math.random(),
          type: n.Tipus?.Leiras || n.Tipus?.Nev || "Feljegyzés",
          sender: n.KeszitoTanarNeve || n.Tanar || "Tanár",
          title: n.Cim || n.Tartalom || n.Tipus?.Leiras || "Feljegyzés",
          content: n.Tartalom || n.Szoveg || "",
          date: n.KeszitesDatuma || n.Datum || n.RogzitesDatuma,
          source: "ellenorzo"
        });
      });
    }
    if (Array.isArray(circulars)) {
      circulars.forEach(c => {
        parsedMessages.push({
          id: c.Uid || c.Id || Math.random(),
          type: "Hirdetmény",
          sender: c.KeszitoNeve || c.IntezmenyNev || "Iskola",
          title: c.Cim || "Faliújság hirdetmény",
          content: c.Tartalom || c.Szoveg || "",
          date: c.KeszitesDatuma || c.Datum || c.PublikalasDatuma,
          source: "circular"
        });
      });
    }
    const sortedMessages = KretaApi.sortMessagesNewestFirst(parsedMessages);

    return {
      student: student || null,
      grades: sortedGrades,
      gradesLoaded: Array.isArray(grades),
      timetable: sortedTimetable,
      weekType: KretaApi.weekTypeLabel(weekOrder, monday),
      homework: Array.isArray(homework) ? homework : [],
      exams: Array.isArray(exams) ? exams : [],
      absences: Array.isArray(absences) ? absences : [],
      groupAverages: Array.isArray(groupAverages) ? groupAverages : [],
      className,
      messages: sortedMessages,
      // teachers and questionnaires come from e-Ugyintezas (fetched separately).
      teachers: [],
      questionnaires: [],
      lastUpdated: new Date().toISOString()
    };
  }

  /**
   * Helper to fetch from e-Ügyintézés API.
   */
  static async fetchAdmin(token, endpoint, method = "GET", body = null) {
    const url = `${KRETA_ADMIN}/api/v1/${endpoint}`;
    const headers = {
      "Accept": "application/json, text/plain, */*",
      "apiKey": KRETA_API_KEY
    };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    if (body) {
      headers["Content-Type"] = "application/json";
    }

    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        credentials: "include",
        signal: AbortSignal.timeout(3500)
      });
      if (!res.ok) {
        console.warn(`Admin API válasz nem OK (${res.status}) a(z) ${endpoint} végponton.`);
        return null;
      }
      return await res.json();
    } catch (e) {
      console.warn(`Hiba az e-Ügyintézés (${endpoint}) elérésekor:`, e);
      return null;
    }
  }

  /**
   * Fetches postal mailbox messages from e-Ügyintézés.
   */
  static async getAdminMessages(token) {
    try {
      // 1. Fetch exactly like the Dart TUI / desktop app
      let data = await this.fetchAdmin(token, "kommunikacio/postaladaelemek/sajat");
      if (!Array.isArray(data) || data.length === 0) {
        data = await this.fetchAdmin(token, "kommunikacio/postaladaelemek/beerkezett");
      }

      // 2. Return empty array if not available
      if (!Array.isArray(data) || data.length === 0) {
        return [];
      }

      return KretaApi.sortMessagesNewestFirst(data.map(item => {
        const msg = item.uzenet || {};
        const sender = item.uzenetFeladoNev || msg.feladoNev || item.feladoNev || "Ismeretlen feladó";
        const senderTitle = item.uzenetFeladoTitulus || msg.feladoTitulus || "";
        const fullSender = senderTitle ? `${sender} (${senderTitle})` : sender;
        const subject = item.uzenetTargy || msg.targy || item.targy || "Nincs tárgy";
        const date = item.uzenetKuldesDatum || msg.kuldesDatum || item.kuldesDatum || null;
        const content = item.uzenetSzoveg || item.szoveg || msg.szoveg || "";

        return {
          id: item.azonosito || item.uzenetAzonosito || msg.azonosito || Math.random(),
          sender: fullSender,
          subject: subject,
          title: subject,
          content: content,
          date: date,
          isRead: item.isElolvasva === true,
          attachments: Array.isArray(item.csatolmanyok) ? item.csatolmanyok : (Array.isArray(msg.csatolmanyok) ? msg.csatolmanyok : []),
          type: "Beérkezett üzenet",
          source: "eugyintezes"
        };
      }));
    } catch (e) {
      console.warn("getAdminMessages error:", e);
      return [];
    }
  }

  /**
   * Fetches one e-Ügyintézés message with its full text and attachments, or
   * null when it cannot be loaded. The inbox list only carries the first 100
   * characters of the body, so a reader always needs this. Mirrors
   * KretaClient.getMessage in lib/api/client.dart.
   */
  static async getMessage(token, messageId) {
    const data = await this.fetchAdmin(token, `kommunikacio/postaladaelemek/${encodeURIComponent(messageId)}`);
    const msg = data?.uzenet;
    if (!msg || typeof msg !== "object") return null;
    return {
      content: msg.szoveg || "",
      attachments: Array.isArray(msg.csatolmanyok) ? msg.csatolmanyok : []
    };
  }

  /** Marks inbox items (postaladaelem ids) read at e-Ügyintézés; true when Kréta accepted it. */
  static async markMessagesRead(token, ids) {
    try {
      const res = await fetch(`${KRETA_ADMIN}/api/v1/kommunikacio/postaladaelemek/olvasott`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${token}`, "apiKey": KRETA_API_KEY, "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isOlvasott: true, postaladaElemAzonositoLista: ids }),
        signal: AbortSignal.timeout(3500)
      });
      return res.ok;
    } catch (e) {
      console.warn("markMessagesRead error:", e);
      return false;
    }
  }

  /**
   * Downloads a message attachment as a Blob, or null on failure. The bytes
   * are served by e-Ügyintézés itself (the files host only takes uploads).
   * Mirrors KretaClient.fetchAttachment in lib/api/client.dart.
   */
  static async downloadAttachment(token, attachmentId) {
    const url = `${KRETA_ADMIN}/api/v1/dokumentumok/uzenetek/${encodeURIComponent(attachmentId)}`;
    try {
      const res = await fetch(url, {
        headers: { "Authorization": `Bearer ${token}`, "apiKey": KRETA_API_KEY },
        credentials: "include",
        signal: AbortSignal.timeout(30000)
      });
      if (!res.ok) {
        console.warn(`A csatolmány letöltése nem sikerült (${res.status}).`);
        return null;
      }
      return await res.blob();
    } catch (e) {
      console.warn("downloadAttachment error:", e);
      return null;
    }
  }

  /**
   * Fetches list of teachers available as message recipients.
   */
  static async getTeachers(token) {
    try {
      let data = null;

      if (!Array.isArray(data) || data.length === 0) {
        data = await this.fetchAdmin(token, "kreta/alkalmazottak/tanar");
      }

      if (!Array.isArray(data) || data.length === 0) {
        return [];
      }

      return data.map(t => ({
        id: t.azonosito || t.tanarAzonosito || t.id,
        name: t.nev || t.tanarNev || "Tanár",
        subjects: Array.isArray(t.tantargyak) ? t.tantargyak : []
      })).filter(t => t.id && t.name);
    } catch (e) {
      console.warn("getTeachers error:", e);
      return [];
    }
  }

  /**
   * Sends an e-Ügyintézés message to a teacher.
   */
  static async sendMessage(token, subject, text, recipientIds = []) {
    const body = {
      targy: subject,
      szoveg: text,
      cimzettLista: recipientIds.map(id => ({
        azonosito: id,
        tipus: { kod: "TANAR" }
      })),
      csatolmanyok: []
    };

    const url = `${KRETA_ADMIN}/api/v1/kommunikacio/uzenetek`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "apiKey": KRETA_API_KEY,
        "Content-Type": "application/json",
        "Accept": "application/json, text/plain, */*"
      },
      credentials: "include",
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Üzenetküldési hiba (${res.status}): ${errText || "Nem sikerült elküldeni az üzenetet."}`);
    }

    return true;
  }

  /**
   * Fetches questionnaires (Adatbekérések / kérdőívek) from e-Ügyintézés.
   */
  static async getQuestionnaires(token) {
    try {
      let data = null;

      if (!Array.isArray(data) || data.length === 0) {
        data = await this.fetchAdmin(token, "kommunikacio/adatbekerok/kitolto?isLezartakIs=true");
      }
      if (!Array.isArray(data) || data.length === 0) {
        data = await this.fetchAdmin(token, "kommunikacio/adatbekerok/kitolto");
      }

      if (!Array.isArray(data) || data.length === 0) {
        return [];
      }

      return data.map(q => ({
        id: q.azonosito || q.id || Math.random(),
        title: q.megnevezes || q.nev || "Kérdőív / Adatbekérés",
        status: q.statusz?.nev || q.statusz || "Kiküldve",
        statusCode: q.statusz?.kod || "",
        sender: q.felelos?.nev || "Iskola vezetése",
        deadline: q.kitoltesiHataridoDatum ? q.kitoltesiHataridoDatum.split("T")[0] : "",
        feedback: q.visszajelzesIdopontjaDatum || (Array.isArray(q.visszajelzesLista) && q.visszajelzesLista.length > 0 ? "Kitöltve" : null),
        description: q.leiras || "Hivatalos intézményi adatbekérés."
      }));
    } catch (e) {
      console.warn("getQuestionnaires error:", e);
      return [];
    }
  }

  /**
   * Safe Cache-First data retriever (10-minute TTL, Rate-limit backoff).
   */
  static async getCachedOrFetchData(session, forceRefresh = false) {
    const store = await chrome.storage.local.get([
      "pala_cached_data",
      "pala_last_fetch",
      "pala_backoff_until",
      "pala_maintenance_mode",
      "pala_simulate_maintenance"
    ]);

    // Check for simulated maintenance mode
    if (store.pala_simulate_maintenance) {
      if (store.pala_cached_data) {
        return {
          ...store.pala_cached_data,
          isMaintenance: true,
          offlineReason: "maintenance",
          cachedAt: store.pala_last_fetch || Date.now()
        };
      }
      const err = new Error("Karbantartás (503): A Kréta rendszer jelenleg szimulált karbantartás alatt áll.");
      err.isMaintenance = true;
      err.status = 503;
      throw err;
    }

    // 1. Backoff guard
    // Old data shown while waiting is marked stale, so the UI does not call it live.
    if (!forceRefresh && store.pala_backoff_until && Date.now() < store.pala_backoff_until) {
      if (store.pala_cached_data) {
        return { ...store.pala_cached_data, isStale: true, cachedAt: store.pala_last_fetch || Date.now() };
      }
    }
    if (forceRefresh) {
      await chrome.storage.local.remove(["pala_backoff_until"]);
    }

    // 2. Cache-First TTL Guard (10 mins)
    const isFresh = store.pala_last_fetch && (Date.now() - store.pala_last_fetch < CACHE_TTL_MS);
    if (!forceRefresh && isFresh && store.pala_cached_data) {
      return store.pala_cached_data;
    }

    // 3. Network Fetch
    try {
      let token = await this.ensureValidToken(session);
      let data;
      try {
        data = await this.getStudentData(session.institute, token);
      } catch (innerErr) {
        if (innerErr.status === 401 && session.refresh_token) {
          console.log("Token expired on server, refreshing...");
          await this.refreshSession(session, true);
          data = await this.getStudentData(session.institute, session.token);
        } else {
          throw innerErr;
        }
      }

      // Every endpoint refused (a 403 block page, not JSON): an outage, not an empty account.
      if (!data?.student && !data?.grades?.length) throw outageError(0);

      // 4. Save to local cache, unless another account became active meanwhile
      if ((await SecureSession.load())?.id === session.id) {
        await chrome.storage.local.set({
          pala_cached_data: data,
          pala_last_fetch: Date.now(),
          pala_maintenance_mode: false
        });

        // Update student name in session if available
        if (data.student?.Nev && session.user !== data.student.Nev) {
          session.user = data.student.Nev;
          await SecureSession.save(session);
        }
      }

      return data;
    } catch (err) {
      // Rate limited: keep showing the last good data, as the backoff guard does.
      if (err.status === 429 && store.pala_cached_data) {
        return { ...store.pala_cached_data, isStale: true, cachedAt: store.pala_last_fetch || Date.now() };
      }
      // Kréta rejected the login: show the saved data, marked as such, and ask for a new login.
      if (offlineReasonOf(err) === "expired" && store.pala_cached_data) {
        return {
          ...store.pala_cached_data,
          isMaintenance: true,
          offlineReason: "expired",
          cachedAt: store.pala_last_fetch || Date.now()
        };
      }
      if (err.isMaintenance || err.status === 502 || err.status === 503 || err.status === 504) {
        await chrome.storage.local.set({
          pala_maintenance_mode: true
        });
        if (store.pala_cached_data) {
          return {
            ...store.pala_cached_data,
            isMaintenance: true,
            offlineReason: offlineReasonOf(err),
            cachedAt: store.pala_last_fetch || Date.now()
          };
        }
      }
      throw err;
    }
  }

  /**
   * Parser for Kréta evaluation objects.
   * Differentiates standard 1..5 grades, percentages (>5%), text evaluations, "Nem írt", and summary grades.
   */
  /** True when the date is today or later (local time); false for earlier days and missing dates. */
  static isUpcoming(date, now = new Date()) {
    if (!date) return false;
    const t = new Date(date).getTime();
    if (!Number.isFinite(t)) return false;
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    return t >= today.getTime();
  }

  /** An announced exam's topic: Kréta sends it as Temaja (Tema in older data), else the exam mode. */
  static examTopic(e) {
    return e?.Temaja || e?.Tema || e?.Modja?.Leiras || e?.Tipus?.Leiras || "Számonkérés";
  }

  /** The weighted average after each item ({ grade, weight }), in the given order. */
  static runningAverages(items) {
    let sum = 0, weight = 0;
    const out = [];
    for (const it of items || []) {
      sum += it.grade * it.weight;
      weight += it.weight;
      out.push(weight > 0 ? sum / weight : it.grade);
    }
    return out;
  }

  /** Monday 00:00 and Sunday 23:59:59.999 (local time) of the week of `date`, moved by `offsetWeeks`. */
  static weekRange(date = new Date(), offsetWeeks = 0) {
    const monday = new Date(date);
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + offsetWeeks * 7);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);
    return { monday, sunday };
  }

  /** Copies of the lessons with their start and end moved by `days` (demo mode's other weeks). */
  static shiftLessons(lessons, days) {
    const move = (iso) => {
      if (!iso) return iso;
      const d = new Date(iso);
      d.setDate(d.getDate() + days);
      return `${localDateKey(d)}T${formatLocalTime(d)}:00`;
    };
    return (lessons || []).map(l => ({ ...l, KezdetIdopont: move(l.KezdetIdopont), VegIdopont: move(l.VegIdopont) }));
  }

  /**
   * One week's timetable (OrarendElemek) for the week navigation, sorted by
   * start time. Throws on any HTTP error so the UI can say what went wrong.
   */
  static async getTimetableWeek(instituteCode, accessToken, monday) {
    const code = String(instituteCode ?? "").trim().toLowerCase();
    if (!this.isValidInstituteCode(code)) throw new Error("Érvénytelen intézménykód.");
    const { monday: from, sunday: to } = KretaApi.weekRange(monday, 0);
    const url = `https://${code}.e-kreta.hu/ellenorzo/V3/Sajat/OrarendElemek?datumTol=${encodeURIComponent(from.toISOString())}&datumIg=${encodeURIComponent(to.toISOString())}`;
    const res = await fetch(url, {
      headers: { "Authorization": `Bearer ${accessToken}`, "apiKey": KRETA_API_KEY, "User-Agent": USER_AGENT, "Accept": "application/json" },
      signal: AbortSignal.timeout(8000)
    });
    if (res.status >= 500) throw outageError(res.status);
    if (!res.ok) {
      const err = new Error(`Az órarend nem tölthető be (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    return (Array.isArray(data) ? data : []).sort((a, b) => new Date(a.KezdetIdopont) - new Date(b.KezdetIdopont));
  }

  /** Pala's public links for the settings footer; an empty URL hides its entry. Mirrors lib/links.dart. */
  static palaLinks() {
    return [
      { label: "Weboldal", url: "https://pala-app.hu" },
      { label: "GitHub", url: "https://github.com/CsPS0/pala" },
      { label: "Instagram", url: "" },
    ].filter(l => l.url);
  }

  /** The student's class among OsztalyCsoportok (Tipus "Osztaly"), else the first group, else null. */
  static mainClassGroup(groups) {
    if (!Array.isArray(groups) || groups.length === 0) return null;
    return groups.find(g => String(g?.Tipus || "").toLowerCase() === "osztaly") || groups[0];
  }

  /**
   * Profile fields from Kréta's TanuloAdatlap, by the names Kréta really uses.
   * Anything Kréta does not send (OM id, TAJ, tax id, ID cards) is "-" here and
   * can only come from the user's own manual entries. className comes from
   * OsztalyCsoportok, not from TanuloAdatlap.
   */
  static studentProfile(student, className = null) {
    const s = student || {};
    const bank = s.Bankszamla || {};
    const text = (v) => (v === undefined || v === null || v === "" ? "-" : String(v));
    const birthDate = s.SzuletesiDatum
      ? (String(s.SzuletesiDatum).includes("T") ? new Date(s.SzuletesiDatum).toLocaleDateString("hu-HU") : s.SzuletesiDatum)
      : null;
    const address = Array.isArray(s.Cimek) ? s.Cimek.filter(Boolean).join("; ") : s.Cim;
    return {
      name: text(s.Nev),
      birthName: text(s.SzuletesiNev || s.Nev),
      birthPlace: text(s.SzuletesiHely),
      birthDate: text(birthDate),
      motherName: text(s.AnyjaNeve),
      address: text(address),
      instituteName: text(s.IntezmenyNev || s.Intezmeny?.TeljesNev),
      instituteCode: text(s.IntezmenyAzonosito),
      className: text(className),
      email: text(s.EmailCim),
      phone: text(s.Telefonszam),
      bankAccount: text(bank.BankszamlaSzam),
      bankOwner: text(bank.BankszamlaTulajdonosNeve),
      // Kréta sends the owner type only as a numeric id with no published names.
      bankOwnerType: "-",
      omId: "-",
    };
  }

  /** Each sender once, in Hungarian alphabetical order, for the sender filter. */
  static messageSenders(list) {
    const names = new Set((list || []).map(m => m?.sender).filter(Boolean));
    return [...names].sort((a, b) => a.localeCompare(b, "hu"));
  }

  /** The message list on screen: only one sender's messages if `sender` is set, newest or oldest first. */
  static messageView(list, { sender = "", order = "newest" } = {}) {
    const picked = sender ? (list || []).filter(m => m?.sender === sender) : (list || []);
    const sorted = KretaApi.sortMessagesNewestFirst(picked);
    if (order !== "oldest") return sorted;
    // Oldest first, undated messages still last.
    const dated = sorted.filter(m => m?.date), undated = sorted.filter(m => !m?.date);
    return [...dated.reverse(), ...undated];
  }

  /**
   * The profile editor's values worth saving: only what the user typed and
   * Kréta does not already send the same way. Kréta's own values stay live
   * (a new class in September, a changed account) instead of being pinned.
   */
  static manualOverrides(entered, kretaProfile) {
    const kretaKey = { classGrade: "className" };
    const out = {};
    for (const [key, raw] of Object.entries(entered || {})) {
      const value = typeof raw === "string" ? raw.trim() : raw;
      if (!value) continue;
      const fromKreta = kretaProfile?.[kretaKey[key] || key];
      if (fromKreta && fromKreta !== "-" && fromKreta === value) continue;
      out[key] = value;
    }
    return out;
  }

  /** A copy of the list with the newest message first; messages without a date go last. Mirrors lib/models/message.dart. */
  static sortMessagesNewestFirst(list) {
    const time = (m) => {
      const t = m?.date ? new Date(m.date).getTime() : NaN;
      return Number.isFinite(t) ? t : null;
    };
    return [...(list || [])].sort((a, b) => {
      const ta = time(a), tb = time(b);
      if (ta === null && tb === null) return 0;
      if (ta === null) return 1;
      if (tb === null) return -1;
      return tb - ta;
    });
  }

  /** Pala Wrapped opens from 14 June to 30 September. Mirrors lib/rules/wrapped_season.dart. */
  static isWrappedSeason(date = new Date()) {
    const m = date.getMonth() + 1, d = date.getDate();
    return (m === 6 && d >= 14) || m === 7 || m === 8 || m === 9;
  }

  /**
   * The class average from one OsztalyAtlagok item. Kréta sends it as
   * OsztalyCsoportAtlag; older names are kept for cached and demo data.
   * Null when missing or not above 0. Mirrors lib/models/class_average.dart.
   */
  static classAverageOf(item) {
    const raw = item?.OsztalyCsoportAtlag ?? item?.OsztalyAtlag ?? item?.Atlag ?? item?.Ertek;
    if (raw === null || raw === undefined) return null;
    const value = typeof raw === "number" ? raw : parseFloat(String(raw).replace(",", "."));
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  /** Maps Kréta's ErtekFajta to "grade" | "percent" | "text", or null when it is missing. */
  static valueKindFromKreta(ertekFajta) {
    const name = ertekFajta?.Nev;
    if (!name) return null;
    if (name === "Osztalyzat") return "grade";
    if (name === "Szazalekos") return "percent";
    return "text";
  }

  static parseGrade(g) {
    if (!g) return { displayValue: "-", badgeClass: "grade-unknown", numericGrade: null, weight: 1, isSummary: false };

    const rawNum = typeof g.SzamErtek === "number" ? g.SzamErtek : parseInt(g.SzamErtek, 10);
    const text = (g.SzovegesErtek || "").trim();
    const typeStr = (g.Tipus?.Leiras || g.Tipus?.Nev || "").toLowerCase();
    // Kréta's value type (ErtekFajta.Nev): Osztalyzat, Szazalekos or Szoveges.
    // A percentage can carry a 1-5 SzamErtek ("4%"), so the number alone does
    // not make a grade. Without ErtekFajta the old heuristics below decide.
    const kretaKind = KretaApi.valueKindFromKreta(g.ErtekFajta);

    // Check if summary grade (félévi, év végi, osztályozó)
    const isSummary = typeStr.includes("év végi") ||
                      typeStr.includes("félévi") ||
                      typeStr.includes("negyedévi") ||
                      typeStr.includes("háromnegyedévi") ||
                      typeStr.includes("vegi") ||
                      typeStr.includes("felevi") ||
                      typeStr.includes("negyedevi") ||
                      typeStr.includes("osztályozó") ||
                      typeStr.includes("osztalyozo");

    // Check if "Nem írt" or absent
    const isNemIrt = text.toLowerCase() === "nem írt" || 
                     text.toLowerCase() === "nem jelent meg" || 
                     text.toLowerCase() === "nem irt";

    // Check if percentage evaluation
    const isPercentage = kretaKind ? kretaKind === "percent" :
                         ((!isNaN(rawNum) && rawNum > 5) ||
                          text.endsWith("%") ||
                          typeStr.includes("százalék") ||
                          typeStr.includes("szazalek"));
    const isText = kretaKind === "text";

    let displayValue = "";
    let badgeClass = "";
    let numericGrade = null;

    if (isNemIrt) {
      displayValue = "Nem írt";
      badgeClass = "grade-nem-irt";
    } else if (isPercentage) {
      const pct = (!isNaN(rawNum) && rawNum > 5) ? rawNum : (parseInt(text, 10) || rawNum || 0);
      displayValue = `${pct}%`;
      badgeClass = "grade-percent";
    } else if (isText) {
      displayValue = text || "-";
      badgeClass = text ? "grade-text" : "grade-unknown";
    } else if (!isNaN(rawNum) && rawNum >= 1 && rawNum <= 5) {
      numericGrade = rawNum;
      displayValue = `${rawNum}`;
      badgeClass = `grade-${rawNum}`;
    } else {
      // Check if text contains number in parentheses, e.g. "Jeles (5)"
      const match = text.match(/\(([1-5])\)/);
      if (match) {
        numericGrade = parseInt(match[1], 10);
        displayValue = `${numericGrade}`;
        badgeClass = `grade-${numericGrade}`;
      } else if (text) {
        displayValue = text;
        badgeClass = "grade-text";
      } else {
        displayValue = "-";
        badgeClass = "grade-unknown";
      }
    }

    // Only a missing weight means 100%; an explicit 0% grade does not count
    // toward averages (docs/DEV.md, "Számítási szabályok").
    const weightRaw = g.SulySzazalekErteke ?? g.SulySzazalek ?? 100;
    const weightParsed = typeof weightRaw === "number" ? weightRaw : parseFloat(weightRaw);
    // Always a number: UIs interpolate it into markup and attributes.
    const weightPercent = Number.isFinite(weightParsed) ? weightParsed : 100;
    const weight = weightPercent / 100;

    return {
      raw: g,
      numericGrade,
      displayValue,
      badgeClass,
      isSummary,
      isPercentage,
      valueKind: numericGrade !== null ? "grade" : (isPercentage ? "percent" : "text"),
      isNemIrt,
      weight,
      weightPercent
    };
  }

  // Calculation rules shared by every Pala client. The Dart side is
  // lib/rules/; both are tested against fixtures/rules/*.json, and the rules
  // are written down in docs/DEV.md ("Számítási szabályok").

  /** True when a parsed grade counts toward averages: a 1-5 grade, not a summary grade, weight above 0. */
  static countsForAverage(p) {
    return p.valueKind === "grade" && p.numericGrade !== null && p.numericGrade >= 1 && p.numericGrade <= 5 && !p.isSummary && p.weight > 0;
  }

  /** Weighted average per subject name, from raw Kréta grades. Subjects without a counted grade are left out. */
  static subjectAverages(grades, subjectOf = g => g.Tantargy?.Nev || g.TantargyNev || g.Tantargy || "Egyéb tantárgy") {
    const totals = {};
    for (const g of grades || []) {
      const p = this.parseGrade(g);
      if (!this.countsForAverage(p)) continue;
      const sub = subjectOf(g);
      const t = totals[sub] || (totals[sub] = { sum: 0, weight: 0 });
      t.sum += p.numericGrade * p.weight;
      t.weight += p.weight;
    }
    const averages = {};
    for (const [sub, t] of Object.entries(totals)) averages[sub] = t.sum / t.weight;
    return averages;
  }

  /** Overall average: the mean of the subject averages, as on a certificate. Null without counted grades. */
  static overallAverage(grades) {
    const values = Object.values(this.subjectAverages(grades));
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  }

  /** True for a lateness entry: it has late minutes, or its type says "késés". */
  static isLateness(a) {
    const type = this.normalizeHu(a?.Tipus?.Nev || a?.Tipus?.Leiras || a?.Tipus || "");
    return Number(a?.KesesPercben || 0) > 0 || type.includes("keses");
  }

  /** "excused", "pending" or "unexcused" from IgazolasAllapota. Anything unknown is still open: "pending". */
  static absenceStatus(a) {
    const status = this.normalizeHu(a?.IgazolasAllapota || "");
    if (status.includes("igazolatlan")) return "unexcused";
    if (status.includes("igazolt")) return "excused";
    return "pending";
  }

  /**
   * One absence summary for every view. Each absence entry is one missed
   * lesson; lateness is counted apart and does not go toward the 250 hours.
   */
  /** summarizeAbsences per subject, most missed lessons first. */
  static absencesBySubject(absences) {
    const groups = new Map();
    for (const a of absences || []) {
      // Kréta sends Tantargy as an object; the demo data as a plain name.
      const subject = a?.Tantargy?.Nev || (typeof a?.Tantargy === "string" ? a.Tantargy : "") || "Egyéb";
      if (!groups.has(subject)) groups.set(subject, []);
      groups.get(subject).push(a);
    }
    return [...groups.entries()]
      .map(([subject, list]) => ({ subject, ...this.summarizeAbsences(list) }))
      .sort((x, y) => y.missed - x.missed || y.lateCount - x.lateCount || x.subject.localeCompare(y.subject, "hu"));
  }

  /** Missed lessons (lateness apart) per calendar month ("YYYY-MM"), oldest month first. */
  static absencesByMonth(absences) {
    const months = new Map();
    for (const a of absences || []) {
      if (!a?.Datum || this.isLateness(a)) continue;
      const month = localDateKey(new Date(a.Datum)).slice(0, 7);
      months.set(month, (months.get(month) || 0) + 1);
    }
    return [...months.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([month, missed]) => ({ month, missed }));
  }

  static summarizeAbsences(absences) {
    const s = { missed: 0, excused: 0, pending: 0, unexcused: 0, lateCount: 0, lateMinutes: 0 };
    for (const a of absences || []) {
      if (this.isLateness(a)) {
        s.lateCount++;
        s.lateMinutes += Number(a.KesesPercben || 0);
        continue;
      }
      s.missed++;
      s[this.absenceStatus(a)]++;
    }
    return s;
  }

  // Exports. One CSV and one iCalendar writer for the whole extension, in the
  // same formats as the Dart side (lib/utils/csv.dart, lib/utils/ics_exporter.dart).

  /** CSV: UTF-8 BOM (Excel accents), ';' (Hungarian Excel), every value quoted, formulas defused, CRLF. */
  static toCsv(header, rows) {
    // A leading = + - @ makes Excel run the cell as a formula; an apostrophe keeps it text.
    const field = v => `"${String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const bom = String.fromCharCode(0xFEFF);
    return bom + [header.join(";"), ...rows.map(r => r.map(field).join(";"))].join("\r\n") + "\r\n";
  }

  /** Grades as CSV, with the local date. */
  static gradesCsv(grades, subjectOf = g => g.Tantargy?.Nev || g.TantargyNev || g.Tantargy || "Egyéb") {
    return this.toCsv(
      ["Tantárgy", "Típus", "Érték", "Súly (%)", "Dátum", "Téma"],
      (grades || []).map(g => {
        const p = this.parseGrade(g);
        const date = g.KeszitesDatuma || g.RogzitesDatuma || g.Datum;
        return [subjectOf(g), g.Tipus?.Leiras || g.Tipus?.Nev || "", p.displayValue, p.weightPercent, date ? localDateKey(date) : "", g.Tema || ""];
      })
    );
  }

  /** Absences as CSV, with the local date. */
  static absencesCsv(absences) {
    return this.toCsv(
      ["Tantárgy", "Dátum", "Típus", "Állapot", "Késés (perc)"],
      (absences || []).map(a => {
        const date = a.Datum || a.OraKezdete;
        return [a.Tantargy?.Nev || a.Tantargy || "", date ? localDateKey(date) : "", a.Tipus?.Leiras || a.Tipus?.Nev || a.Tipus || "", a.IgazolasAllapota || "", Number(a.KesesPercben || 0)];
      })
    );
  }

  /**
   * Timetable lessons as iCalendar (RFC 5545): escaped text, CRLF line ends,
   * lines folded at 75 octets, a stable UID from the lesson's Uid, DTSTAMP,
   * and STATUS:CANCELLED for cancelled lessons.
   */
  static timetableToIcs(lessons, subjectOf = l => l.Tantargy?.Nev || l.Tantargy || l.Nev || "Tanóra") {
    const text = v => String(v ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
    const utc = v => new Date(v).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const encoder = new TextEncoder();
    const fold = line => {
      let out = "";
      let bytes = 0;
      for (const ch of line) {
        const size = encoder.encode(ch).length;
        if (bytes + size > 75) {
          out += "\r\n ";
          bytes = 1;
        }
        out += ch;
        bytes += size;
      }
      return out;
    };
    const stamp = utc(new Date());
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Pala//Pala Extension//HU", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Pala Órarend"];
    for (const l of lessons || []) {
      if (!l.KezdetIdopont || !l.VegIdopont) continue;
      const cancelled = String(l.Allapot?.Nev || l.Allapot || "").toLowerCase().includes("elmarad");
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:lesson-${l.Uid || l.Id || utc(l.KezdetIdopont)}@pala`);
      lines.push(`DTSTAMP:${stamp}`);
      lines.push(`DTSTART:${utc(l.KezdetIdopont)}`);
      lines.push(`DTEND:${utc(l.VegIdopont)}`);
      lines.push(`SUMMARY:${text(subjectOf(l))}`);
      if (l.TeremNeve) lines.push(`LOCATION:${text(l.TeremNeve)}`);
      if (l.Tema) lines.push(`DESCRIPTION:${text(l.Tema)}`);
      lines.push(`STATUS:${cancelled ? "CANCELLED" : "CONFIRMED"}`);
      lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return lines.map(fold).join("\r\n") + "\r\n";
  }

  /** Saves text as a file through a temporary download link (UI pages only). */
  static downloadText(filename, content, mimeType) {
    const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  static generateDemoTimetable(overrideAWeek = null) {
    return generateDemoTimetable(overrideAWeek);
  }

  static demoWeekType(overrideAWeek = null) {
    return demoWeekType(overrideAWeek);
  }

  /**
   * Picks the week covering `day` from a Hetirendek/Orarendi response and
   * returns the school's name for it ("A hét", "C hét", ...). "Minden héten"
   * is Kréta's built-in default for no rotation, so it (and any unexpected
   * shape) gives null and the UI hides the badge. Mirrors KretaClient.weekTypeLabel.
   */
  static weekTypeLabel(weeks, day) {
    if (!Array.isArray(weeks)) return null;
    const target = localDateKey(day);
    for (const week of weeks) {
      if (!week?.KezdoNapDatuma || !week?.VegNapDatuma) continue;
      if (target < localDateKey(week.KezdoNapDatuma) || target > localDateKey(week.VegNapDatuma)) continue;
      const label = String(week.Tipus?.Leiras || week.Tipus?.Nev || "").trim();
      if (!label || label.toLowerCase().startsWith("minden")) return null;
      return label;
    }
    return null;
  }

  static getDemoDataset(overrideAWeek = null) {
    return {
      student: DEMO_STUDENT,
      className: "11.I",
      grades: DEMO_GRADES,
      timetable: generateDemoTimetable(overrideAWeek),
      weekType: demoWeekType(overrideAWeek),
      homework: DEMO_HOMEWORK,
      exams: DEMO_EXAMS,
      absences: DEMO_ABSENCES,
      groupAverages: DEMO_GROUP_AVERAGES,
      messages: demoMessages(),
      teachers: DEMO_TEACHERS,
      questionnaires: [
        {
          id: "q-1",
          title: "Jelentkezési lap - közösségi szolgálat - tanulói 2024/2025",
          status: "Kiküldve",
          sender: "Dr. Igazgató István",
          deadline: "2025. 06. 30.",
          feedback: "2025. 01. 29. 13:46"
        },
        {
          id: "q-2",
          title: "Pályakövetési felmérés 2025 - BC kérdőív",
          status: "Kiküldve",
          sender: "Pályakövetési Felmérés",
          deadline: "2025. 06. 30.",
          feedback: null
        },
        {
          id: "q-3",
          title: "Pénzügyi tudatosság",
          status: "Kiküldve",
          sender: "Pályakövetési Felmérés",
          deadline: "2025. 06. 30.",
          feedback: null
        },
        {
          id: "q-4",
          title: "Jelentkezési lap - közösségi szolgálat - tanulói 2025/2026",
          status: "Kiküldve",
          sender: "Dr. Igazgató István",
          deadline: "2026. 06. 15.",
          feedback: "2025. 11. 28. 10:31"
        },
        {
          id: "q-5",
          title: "Pályakövetési felmérés 2026 - BC kérdőív",
          status: "Kiküldve",
          sender: "Pályakövetési Felmérés",
          deadline: "2026. 06. 30.",
          feedback: null
        }
      ],
      isDemo: true,
      lastUpdated: new Date().toISOString()
    };
  }
}

// Export for extension contexts
if (typeof window !== "undefined") {
  window.KretaApi = KretaApi;
}

