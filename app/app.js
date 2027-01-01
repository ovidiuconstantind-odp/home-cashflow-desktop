// Interfața. Tot textul ajunge în pagină ca text, niciodată ca HTML.
"use strict";
const C = Core;
const PLAN_KEY = "baniclari.plan.v1"; // aceleași chei și format ca originalul
const FX_KEY = "baniclari.bnr.v1";
const PREVIOUS_KEY = PLAN_KEY + ".previous";
const DAMAGED_KEY = PLAN_KEY + ".invalid";
const FEED_INTERVAL = 10 * 60 * 1000;

// ---------- stare ----------
let plan = null;
let revision = null; // textul salvat din care a fost citit planul
let damaged = null;
let book; // ultimele cursuri BNR
let feed = "loading"; // loading | ready | offline
let refreshing = false;
let lastCheck = 0;
let errorMessage = "";
const VERSION = window.APP_VERSION;
let updated = ""; // versiunea instalată între timp
// stare de ecran, uitată la schimbarea paginii
let ui = {};

// ---------- intimitate ----------
const HIDE_KEY = "baniclari.hide.v1";
let masked = localStorage.getItem(HIDE_KEY) === "1";
// Singurul loc care scrie sume pe ecran.
// Afișarea în RON schimbă doar ce se vede; planul salvat rămâne în moneda lui de bază.
const NATIVE_KEY = "baniclari.native.v1";
let native = localStorage.getItem(NATIVE_KEY) === "1";
let rateCache = { plan: null, book: null, view: null };
const money = (value, currency, ...rest) => {
  if (masked) return "••••";
  if (native && plan && currency !== "RON") {
    try {
      if (rateCache.plan !== plan || rateCache.book !== book) rateCache = { plan, book, view: { ...plan, fx: C.mergeFx(plan.fx, book) } };
      return C.money(C.convert(rateCache.view, Math.round(value), currency, "RON"), "RON", ...rest);
    } catch {
      // fără curs valutar rămâne moneda planului
    }
  }
  return C.money(value, currency, ...rest);
};
function toggleNative() {
  toast();
  native = !native;
  try {
    localStorage.setItem(NATIVE_KEY, native ? "1" : "0");
  } catch {
    // alegerea rămâne până la închidere
  }
  render({ keep: true });
}
function toggleAmounts() {
  toast();
  masked = !masked;
  try {
    localStorage.setItem(HIDE_KEY, masked ? "1" : "0");
  } catch {
    // alegerea rămâne până la închidere
  }
  render({ keep: true });
}

// Obiectivul are trei trepte: "0" afișat, "2" suma ascunsă, "1" pus deoparte (nu mai e luat în calcul).
// Datele salvate rămân întregi.
const VIEW_KEY = "baniclari.view.v1";
const GOAL_STEPS = {
  0: { next: "2", icon: "eye", action: "Ascunde suma obiectivului" },
  2: { next: "1", icon: "eye-off", action: "Nu mai lua obiectivul în calcul" },
  1: { next: "0", icon: "lock", action: "Arată obiectivul" },
};
let goalStep = localStorage.getItem(VIEW_KEY);
if (!GOAL_STEPS[goalStep]) goalStep = "0";
let discreet = goalStep === "1";
const view = (p) => {
  const now = C.asOf(p);
  return discreet ? C.withoutProtected(now) : now;
};
const goalMoney = (value, currency) => (goalStep === "0" ? money(value, currency, 0) : "••••");
function toggleView() {
  toast();
  goalStep = GOAL_STEPS[goalStep].next;
  discreet = goalStep === "1";
  try {
    localStorage.setItem(VIEW_KEY, goalStep);
  } catch {
    // alegerea rămâne până la închidere
  }
  render({ keep: true });
}

// ---------- DOM ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(3).filter((c) => c != null && c !== false && c !== ""));
  return el;
}
function svg(tag, attrs, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs || {})) el.setAttribute(key, value);
  el.append(...children);
  return el;
}
const icon = (name, size) =>
  svg(
    "svg",
    { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
    ...ICONS[name].map(([tag, attrs]) => svg(tag, attrs)),
  );
const button = (variant, props, ...children) =>
  h("button", { type: "button", ...props, class: `button button-${variant}${props.class ? " " + props.class : ""}` }, ...children);
const linkButton = (variant, href, ...children) =>
  h("a", { href, class: "button button-" + variant }, ...children);
const card = (extra, ...children) => h("div", { class: "card " + extra }, ...children);
const metricIcon = (tone, name, size) => h("span", { class: "metric-icon " + tone }, icon(name, size));

// ---------- stocare ----------
const mergedPlan = () => plan && C.roll({ ...plan, fx: C.mergeFx(plan.fx, book) });

function load() {
  const raw = localStorage.getItem(PLAN_KEY);
  damaged = null;
  revision = raw;
  if (raw === null) {
    plan = C.makeEmpty();
    return;
  }
  try {
    plan = C.validatePlan(JSON.parse(raw));
    // Planul demo din versiunea 4.0 se pune deoparte; aplicația pornește goală.
    if (plan.demo) {
      localStorage.setItem(PREVIOUS_KEY, raw);
      localStorage.removeItem(PLAN_KEY);
      revision = null;
      plan = C.makeEmpty();
    }
  } catch {
    plan = null;
    damaged = raw;
  }
}

function loadBook() {
  try {
    const saved = JSON.parse(localStorage.getItem(FX_KEY));
    if (C.validBook(saved)) book = saved;
  } catch {
    // curs salvat stricat: se ia din nou de pe internet
  }
}

// Răspunsul la o modificare. Stă în afara paginii, ca redesenarea să nu îl șteargă.
let toastTimer;
function toast(tone, text) {
  clearTimeout(toastTimer);
  document.getElementById("toast")?.remove();
  if (!text) return;
  const box = h("p", { id: "toast", class: "toast " + tone, role: "status" }, text);
  document.body.append(box);
  toastTimer = setTimeout(() => box.remove(), tone === "bad" ? 12000 : 7000);
}
const MONEY_PARTS = ["account", "startDate", "targetDate", "ongoing", "transactions", "recurring", "specials", "goals", "closed"];
function react(before, after) {
  if (!before || MONEY_PARTS.every((key) => JSON.stringify(before[key]) === JSON.stringify(after[key]))) return;
  try {
    const was = C.assess(view(before));
    const now = C.assess(view(after));
    const cash = (v) => money(v, after.account.currency, 0);
    const left = (plan) => { const m = C.monthExpenses(view(plan), C.today()); return m.income - m.total; };
    const [leftWas, leftNow] = [left(before), left(after)];
    const parts = [leftWas === leftNow ? `Salvat. Luna aceasta îți rămân tot ${cash(leftNow)}.` : `Luna aceasta îți rămân: ${cash(leftWas)} → ${cash(leftNow)}.`];
    let tone = "good";
    const overs = (plan) => [...new Set([C.today().slice(0, 7), ...plan.transactions.map((t) => t.date.slice(0, 7))])].flatMap((month) => C.categoryBalance(plan, month).filter((r) => r.left < 0).map((r) => ({ ...r, key: month + "|" + r.category })));
    const wasOver = overs(before).map((r) => r.key);
    const newlyOver = overs(after).find((r) => !wasOver.includes(r.key));
    if (newlyOver) [tone, parts[1]] = ["bad", `Atenție: ai depășit bugetul previzionat la ${newlyOver.category} cu ${cash(-newlyOver.left)}.`];
    else if (now.margin < 0) [tone, parts[1]] = ["bad", `Atenție: îți lipsesc ${cash(-now.margin)}.`];
    else if (now.exhaustedOn) [tone, parts[1]] = ["bad", `Atenție: pe ${C.fullDate(now.exhaustedOn)} rămâi fără bani.`];
    else if (now.margin < now.due) [tone, parts[1]] = ["warn", "Ai grijă, rezerva e mică."];
    else if (now.margin < was.margin / 2) [tone, parts[1]] = ["warn", "Ai grijă, ai rămas cu mai puțin de jumătate."];
    toast(tone, parts.join(" "));
  } catch {
    // un mesaj lipsă nu trebuie să strice salvarea
  }
}

// Singurul loc care scrie planul. Aruncă dacă ceva nu e în regulă.
// shortcut: un singur plan în localStorage (~5 MB); IndexedDB dacă apar istoric sau atașamente.
function save(value, { keepPrevious = false, force = false } = {}) {
  const updated = C.roll({ ...value, fx: C.mergeFx(value.fx, book) });
  let checked;
  try {
    checked = C.validatePlan(updated);
  } catch {
    throw new Error("Modificările depășesc limitele planului sau conțin date invalide.");
  }
  const current = localStorage.getItem(PLAN_KEY);
  if (!force && current !== revision) {
    load();
    render();
    throw new Error("Planul a fost actualizat într-o altă fereastră. Verifică planul și încearcă din nou.");
  }
  const text = JSON.stringify(checked);
  try {
    if (keepPrevious && current !== null) localStorage.setItem(PREVIOUS_KEY, current);
    localStorage.setItem(PLAN_KEY, text);
  } catch {
    throw new Error("Modificările nu au fost salvate. Spațiul de stocare este plin sau blocat.");
  }
  const before = plan;
  plan = checked;
  revision = text;
  damaged = null;
  errorMessage = "";
  react(before, plan);
}

// ---------- actualizare ----------
// Installerul înlocuiește fișierele; fereastra deschisă mai rulează codul vechi.
function checkVersion() {
  const script = h("script", { src: "version.js?" + Date.now() });
  script.onload = () => {
    script.remove();
    if (window.APP_VERSION !== VERSION && window.APP_VERSION !== updated) {
      updated = window.APP_VERSION;
      updateRates();
    }
  };
  script.onerror = () => script.remove(); // instalare în curs: se încearcă mai târziu
  document.head.append(script);
}

// ---------- cursuri ----------
async function refreshRates() {
  if (refreshing) return;
  refreshing = true;
  lastCheck = Date.now();
  updateRates();
  try {
    const response = await fetch("https://www.cursbnr.ro/api/v1/rates?all=1", { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error();
    book = C.mergeFx(book, C.normalizeBnr(await response.json()));
    feed = "ready";
    try {
      localStorage.setItem(FX_KEY, JSON.stringify(book));
    } catch {
      // cursul rămâne disponibil în memorie
    }
  } catch {
    feed = "offline";
  }
  refreshing = false;
  updateRates();
}
// Redesenează fără să piardă ce e scris în formulare.
function updateRates() {
  if (plan) render({ keep: true });
}

// ---------- formulare ----------
const currencyNames = new Intl.DisplayNames("ro", { type: "currency" });
const currencyOptions = () =>
  C.availableCurrencies(mergedPlan()).map((c) => [c, `${c} — ${currencyNames.of(c)}`]);
const amountField = { name: "amount", label: "Sumă", type: "decimal" };
const typeField = { name: "type", label: "Tip", options: [["expense", "Cheltuială"], ["income", "Venit"]] };
const currencyField = (label = "Monedă") => ({ name: "currency", label, options: currencyOptions() });
const dateField = (name, label, optional) => ({ name, label, type: "date", optional });
const FREQUENCY_LABELS = { weekly: "Săptămânal", monthly: "Lunar", quarterly: "Trimestrial", yearly: "Anual" };

function fieldError(field, value) {
  if (field.optional && value === "") return "";
  if (!value) return "Completează acest câmp.";
  if (value.length > 100) return "Maximum 100 de caractere.";
  if (field.options && !field.options.some(([v]) => v === value)) return "Alege o valoare din listă.";
  if (field.type === "date" && !(C.isDate(value) && value >= "1900-01-01" && value <= "2100-12-31"))
    return "Alege o dată între 1900 și 2100.";
  if (field.type === "decimal" && !(C.validDecimal(value, field.places ?? 2) && (field.allowZero || Number(value.replace(",", ".")) > 0)))
    return "Introdu o sumă validă.";
  return "";
}

// Card cu formular. submit primește valorile și poate întoarce un mesaj de eroare.
function editor({ id, title, fields, initial, label = "Salvează", cancel, submit, onValues }) {
  const read = (form) =>
    Object.fromEntries(fields.map((f) => [f.name, form.elements[f.name].value.trim()]));
  const formError = h("p", { class: "form-error", role: "alert", hidden: true });
  const form = h(
    "form",
    {
      novalidate: true,
      "data-form": id,
      oninput: (event) => {
        if (!onValues) return;
        const values = read(event.currentTarget);
        onValues(fields.some((f) => fieldError(f, values[f.name])) ? {} : values);
      },
      onsubmit: (event) => {
        event.preventDefault();
        const target = event.currentTarget;
        const values = read(target);
        formError.hidden = true;
        let first;
        for (const f of fields) {
          const control = target.elements[f.name];
          const message = fieldError(f, values[f.name]);
          const note = control.parentElement.querySelector(".field-error");
          note.textContent = message;
          note.hidden = !message;
          control.setAttribute("aria-invalid", String(!!message));
          if (message && !first) first = control;
        }
        if (first) return first.focus();
        let message;
        try {
          message = submit(values);
        } catch (error) {
          message = error.message;
        }
        // submit poate fi redesenat ecranul; mesajul merge în formularul vizibil.
        if (message) {
          const visible = document.querySelector(`[data-form="${id}"] > .form-error`) || formError;
          visible.textContent = message;
          visible.hidden = false;
        }
      },
    },
    h(
      "div",
      { class: "fields" },
      fields.map((f) => {
        const labelId = `${id}-${f.name}`;
        const value = initial[f.name] ?? "";
        const common = { name: f.name, "data-key": labelId, "aria-labelledby": labelId, "aria-describedby": labelId + "-error", "aria-required": f.optional ? "false" : "true" };
        const control = f.options
          ? h("select", common, h("option", { value: "", disabled: true }, "Alege"), f.options.map(([v, text]) => h("option", { value: v, selected: v === value }, text)))
          : h("input", { ...common, type: f.type === "date" ? "date" : "text", inputmode: f.type === "decimal" ? "decimal" : null, placeholder: f.type === "decimal" ? "0,00" : null, value, autocomplete: "off" });
        if (f.options && !f.options.some(([v]) => v === value)) control.value = "";
        return h("label", null, h("span", { id: labelId }, f.label + (f.optional ? " (opțional)" : "")), control, h("small", { class: "field-error", id: labelId + "-error", hidden: true }));
      }),
    ),
    formError,
    h(
      "div",
      { class: "editor-actions" },
      button("primary", { type: "submit" }, label),
      cancel && button("outline", { onclick: cancel }, "Renunță"),
    ),
  );
  return card("editor", title && h("h2", null, title), form);
}

const heading = (title, description, action) =>
  h("div", { class: "page-heading" }, h("div", null, h("h1", null, title), h("p", null, description)), action);

// ---------- cifre animate ----------
const shownValues = new Map();
// Suma finală este deja în pagină; animația doar numără până la ea.
const counted = (key, value, currency, text) => {
  if (text === "••••") {
    shownValues.delete(key);
    return text;
  }
  return h("span", { "data-count": key, "data-value": value, "data-currency": currency }, text);
};
function animateNumbers() {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (const el of document.querySelectorAll("[data-count]")) {
    const to = Number(el.dataset.value);
    const from = shownValues.get(el.dataset.count) ?? 0;
    shownValues.set(el.dataset.count, to);
    if (calm || from === to) continue;
    const final = el.textContent;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / 700));
      const value = Math.round((from + (to - from) * (1 - (1 - t) ** 3)) / 100) * 100;
      el.textContent = t < 1 ? money(value, el.dataset.currency, 0) : final;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// ---------- Acasă ----------
// Ochi propriu pentru un card; "Ascunde sumele" din bara de sus acoperă tot.
function ownEye(id, what) {
  const key = HIDE_KEY + "." + id;
  const hidden = masked || localStorage.getItem(key) === "1";
  const label = (hidden ? "Arată " : "Ascunde ") + what;
  const toggle = () => {
    try {
      localStorage.setItem(key, hidden ? "0" : "1");
    } catch {
      return;
    }
    render({ keep: true });
  };
  return {
    cash: (value, currency) => (hidden ? "••••" : money(value, currency, 0)),
    button: !masked && h("button", { type: "button", class: "card-eye", "data-key": "eye-" + id, "aria-label": label, title: label, "aria-pressed": String(hidden), onclick: toggle }, icon(hidden ? "eye-off" : "eye", 18)),
  };
}
// Ce trebuie să știi azi, în ordinea urgenței.
function notices(real, p, projection) {
  const cash = (v) => money(v, p.account.currency, 0);
  const today = C.today();
  const list = [];
  const tell = (tone, text, link) => list.push([tone, text, link]);
  if (projection.margin < 0) tell("bad", `Îți lipsesc ${cash(-projection.margin)}. Amână ce poți și nu face cheltuieli noi.`);
  if (projection.exhaustedOn) tell("bad", `Pe ${C.fullDate(projection.exhaustedOn)} rămâi fără bani dacă nu schimbi ceva.`);
  const soon = C.between(projection.movements, p.startDate, new Date(Date.parse(p.startDate) + 7 * 86400000).toISOString().slice(0, 10));
  if (soon.out > 0) tell("warn", `În următoarele 7 zile ai de plătit ${cash(soon.out)}: ${soon.top.map((t) => t.name).slice(0, 3).join(", ")}.`);
  if (projection.margin >= 0 && projection.margin < projection.inHand) tell("warn", `Mai târziu e mai strâns: păstrează ${cash(projection.inHand - projection.margin)} pentru lunile următoare.`);
  const month = C.monthExpenses(p, today);
  if (month.total > month.income) tell("warn", `Luna aceasta cheltuielile depășesc veniturile cu ${cash(month.total - month.income)}.`);
  if (month.income > 0) {
    const waiting = C.monthEntries(p, today.slice(0, 7)).filter((r) => r.type === "income" && r.date > today).reduce((sum, r) => sum + r.amount, 0);
    const note = waiting === 0 ? "" : waiting >= month.income ? ", încă neprimiți" : `, din care mai avem de primit ${cash(waiting)}`;
    tell("info", `Luna aceasta încasăm ${cash(month.income)}${note}.`, h("a", { href: "#/plan?" + today.slice(0, 7), class: "month-link" }, "Vezi rândurile"));
  }
  for (const r of C.categoryBalance(p, today.slice(0, 7))) if (r.left < 0) tell("bad", `Ai depășit bugetul previzionat la ${r.category} cu ${cash(-r.left)}: cheltuială peste ce ți-ai propus.`);
  const days = (date) => Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
  if (projection.margin >= 0 && projection.margin < projection.due) tell("warn", `Rezerva e mică: după plățile apropiate îți rămân doar ${cash(projection.margin)}.`);
  const big = p.specials.filter((s) => !s.paid && days(s.date) > 7 && days(s.date) <= 60).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (big) tell("warn", `Peste ${days(big.date)} zile: ${big.name}, ${money(C.convert(p, big.amount, big.currency, p.account.currency), p.account.currency, 0)}. Pregătește banii din timp.`);
  if (month.income > month.total) tell("info", `Luna aceasta îți rămân ${cash(month.income - month.total)}.`);
  if (!list.some(([tone]) => tone !== "info")) tell("good", "Totul e în regulă. N-ai plăți în următoarele 7 zile.");
  const worst = ["bad", "warn", "good"].find((tone) => list.some(([t]) => t === tone)) ?? "good";
  return card("assistant " + worst, h("h2", null, "Ce trebuie să știi"), h("ul", null, list.map(([tone, text, link]) => h("li", { class: tone }, text, link && " ", link))));
}
// Informațiile din card se schimbă singure la un minut și la apăsare. Lista stă în afara paginii, ca redesenarea să nu o ia de la capăt.
let monthNotes = [];
let noteAt = 0;
let heroNotes = [];
let heroAt = 0;
function rotate(selector, list, index) {
  const text = document.querySelector(selector);
  if (!text || !list.length) return;
  text.textContent = list[index % list.length];
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) text.animate([{ opacity: 0 }, { opacity: 1 }], 600);
}
const nextNote = () => rotate(".month-note-text", monthNotes, ++noteAt);
// Contabilul poate merge și înapoi; numărul de ordine se vede lângă săgeți.
function moveHero(by) {
  if (!heroNotes.length) return;
  heroAt = (heroAt + by + heroNotes.length) % heroNotes.length;
  rotate(".hero-note-text", heroNotes, heroAt);
  const count = document.querySelector(".hero-note-count");
  if (count) count.textContent = `${heroAt + 1} / ${heroNotes.length}`;
}
setInterval(nextNote, 60_000);
setInterval(() => moveHero(1), 60_000);
// Contabilul: informații despre luna în curs, cu previziuni și idei. Se schimbă la un minut, la apăsare și cu săgețile.
function heroBand(p, projection) {
  const today = C.today();
  const month = today.slice(0, 7);
  const cash = (v) => money(Math.abs(v), p.account.currency, 0);
  const { list, total, ahead: due, income } = C.monthExpenses(p, today);
  const monthLeft = income - total;
  const day = Number(today.slice(8));
  const daysLeft = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate() - day;
  const next = list.find((r) => !r.done && r.date >= today);
  const paid = list.filter((r) => r.done || r.date <= today).reduce((sum, r) => sum + r.amount, 0);
  const endMonth = ahead(p, projection.months)[0]?.end;
  const rows = C.categoryBalance(p, month);
  const over = rows.filter((r) => r.left < 0).sort((a, b) => a.left - b.left)[0];
  const saved = rows.filter((r) => r.closed && r.left > 0).reduce((sum, r) => sum + r.left, 0);
  const byCategory = {};
  for (const tx of p.transactions)
    if (tx.type === "expense" && tx.date.startsWith(month)) byCategory[tx.category] = (byCategory[tx.category] ?? 0) + C.convert(p, tx.baseAmount, tx.baseCurrency, p.account.currency);
  const top = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0];
  const topTotal = Object.values(byCategory).reduce((sum, v) => sum + v, 0);
  const goal = p.goals[0];
  heroNotes = [
    daysLeft === 0 ? "Astăzi e ultima zi din lună." : daysLeft === 1 ? "Mai e o zi până la sfârșitul lunii." : `Mai sunt ${daysLeft} zile până la sfârșitul lunii.`,
    paid > 0 && `Până acum luna aceasta s-au cheltuit ${cash(paid)}.`,
    due > 0 && `Mai ai de plătit luna aceasta încă ${cash(due)}.`,
    monthLeft > 0 && `Luna aceasta îți rămân ${cash(monthLeft)}, după toate plățile planificate.`,
    monthLeft > 0 && daysLeft > 0 && `Asta înseamnă cam ${cash(monthLeft / daysLeft)} pe zi, ca să rămâi pe plus.`,
    monthLeft < 0 && `Atenție: luna aceasta îți lipsesc ${cash(monthLeft)}. Amână ce nu e urgent.`,
    endMonth !== undefined && `Previziune: la sfârșitul lunii ar trebui să ai în cont ${cash(endMonth)}.`,
    next && `Următoarea plată: ${next.name}, ${cash(next.amount)}, pe ${shortDate(next.date)}.`,
    income > 0 && `Luna aceasta ai cheltuit sau ai de cheltuit ${Math.round((total * 100) / income)}% din venit.`,
    top && topTotal > 0 && `Cea mai mare categorie de cheltuieli luna aceasta: ${top[0]}, ${cash(top[1])} (${Math.round((top[1] * 100) / topTotal)}%).`,
    over && `Ai depășit bugetul la ${over.category} cu ${cash(over.left)}. Idee: lasă cumpărăturile care pot aștepta pentru luna viitoare.`,
    saved > 0 && `Ai economisit ${cash(saved)} față de plan. Idee: pune-i deoparte pentru obiectiv, nu îi cheltui.`,
    goal && monthLeft > 0 && `Idee: dacă muți ${cash(monthLeft / 2)} către obiectivul „${goal.name}”, ajungi mai repede la el.`,
    TIPS[tipAt % TIPS.length],
  ].filter(Boolean);
  heroAt %= heroNotes.length;
  const step = (by, event) => {
    event?.stopPropagation();
    moveHero(by);
  };
  return h(
    "div",
    { class: "hero-note", onclick: () => moveHero(1) },
    h(
      "div",
      { class: "hero-note-head" },
      h("span", { class: "hero-note-title" }, icon("sparkles", 15), " Contabilul tău"),
      h(
        "span",
        { class: "hero-note-nav" },
        h("button", { type: "button", "aria-label": "Informația de dinainte", onclick: (e) => step(-1, e) }, "‹"),
        h("span", { class: "hero-note-count" }, `${heroAt + 1} / ${heroNotes.length}`),
        h("button", { type: "button", "aria-label": "Altă informație", onclick: (e) => step(1, e) }, "›"),
      ),
    ),
    h("p", { class: "hero-note-text" }, heroNotes[heroAt]),
  );
}
// Plan față de realizat, pe categoriile care au o recurență. Pe pagina lunii arată și rândurile.
function monthBalance(p, month = C.today().slice(0, 7), detailed = false, real = p) {
  const rows = C.categoryBalance(p, month);
  if (!rows.length) return null;
  const cash = (v) => money(Math.abs(v), p.account.currency, 0);
  const word = (r) => (r.left < 0 ? "Peste buget cu " + cash(r.left) : r.closed ? (r.left === 0 ? "Încheiat" : "Ai economisit " + cash(r.left)) : "Mai ai " + cash(r.left));
  // Se salvează planul real, nu cel văzut la zi.
  const toggle = (r) => {
    const key = month + "|" + r.category;
    const now = real.closed ?? [];
    try {
      save({ ...real, closed: now.includes(key) ? now.filter((k) => k !== key) : [...now, key] });
      render();
    } catch (error) {
      showError(error.message);
    }
  };
  const saved = rows.filter((r) => r.closed && r.left > 0).reduce((sum, r) => sum + r.left, 0);
  const open = rows.filter((r) => !r.closed && r.left > 0).reduce((sum, r) => sum + r.left, 0);
  const over = rows.filter((r) => r.left < 0).reduce((sum, r) => sum - r.left, 0);
  // Luna în curs: doar ce s-a întâmplat până azi. Altă lună: tot ce e în plan.
  const today = C.today();
  const current = month === today.slice(0, 7);
  const entries = C.monthEntries(p, month);
  const so = entries.filter((r) => !current || r.done || r.date <= today);
  const later = entries.filter((r) => !so.includes(r) && r.type === "expense");
  const total = (list, type) => list.filter((r) => r.type === type).reduce((sum, r) => sum + r.amount, 0);
  const earned = total(so, "income");
  const spentNow = total(so, "expense");
  const biggest = so.filter((r) => r.type === "expense").sort((a, b) => b.amount - a.amount)[0];
  monthNotes = [
    biggest && `Cea mai mare cheltuială până acum: ${biggest.name}, ${cash(biggest.amount)}.`,
    later[0] && `Următoarea plată: ${later[0].name}, ${cash(later[0].amount)}, pe ${shortDate(later[0].date)}.`,
    later.length > 1 && `Mai ai de plătit în ${monthName(month)} încă ${cash(total(later, "expense"))}.`,
    current && spentNow > 0 && `Până acum ai cheltuit în medie ${cash(spentNow / Number(today.slice(8)))} pe zi.`,
    earned > 0 && `Ai cheltuit ${Math.round((spentNow * 100) / earned)}% din ce ai încasat în ${monthName(month)}.`,
    TIPS[tipAt % TIPS.length],
  ].filter(Boolean);
  const stat = (label, value) => h("div", null, h("small", null, label), h("b", null, value));
  const daysLeft = current ? new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate() - Number(today.slice(8)) : 0;
  const waiting = total(entries.filter((r) => !so.includes(r)), "income");
  const expenseRows = (list) => list.map((r) => h("li", null, h("small", null, shortDate(r.date)), h("span", null, r.name), h("b", null, cash(r.amount))));
  const topSpent = so.filter((r) => r.type === "expense").sort((a, b) => b.amount - a.amount).slice(0, 3);
  const comingUp = later.slice(0, 4);
  const projected = earned + waiting - spentNow - total(later, "expense");
  const flip = (e) => flipCard(e.currentTarget, "monthBack");
  const front = h(
    "div",
    { class: "face", hidden: ui.monthBack },
    over > 0 && h("p", { class: "over-alert", role: "alert" }, "⚠ Ai depășit bugetul previzionat: " + rows.filter((r) => r.left < 0).map((r) => r.category + " cu " + cash(r.left)).join(", ") + ". E o cheltuială peste ce ți-ai propus."),
    h("div", { class: "section-head" }, h("div", null, h("h2", null, "Balanța lunii: plan față de realizat"), h("p", null, "Ce ai planificat în recurente, față de ce ai cheltuit în aceeași categorie (" + monthName(month) + ").")), h("button", { type: "button", class: "hero-tag", "data-key": "month-flip", onclick: flip }, "Mai multe informații ", icon("refresh-cw", 13))),
    h(
      "div",
      { class: "month-stats" },
      stat(current ? "Încasat până acum" : "Venituri în plan", cash(earned)),
      stat(current ? "Cheltuit până acum" : "Cheltuieli în plan", cash(spentNow)),
      stat(earned >= spentNow ? "Rămas din încasări" : "Peste încasări", cash(earned - spentNow)),
    ),
    h(
      "ul",
      null,
      rows.map((r) =>
        h(
          "li",
          { class: r.left < 0 ? "over" : r.closed ? "saved" : null },
          h("span", null, h("b", null, r.category), h("small", null, `${cash(r.spent)} din ${cash(r.planned)}`)),
          h("progress", { max: String(r.planned), value: String(Math.min(r.spent, r.planned)), "aria-label": r.category }),
          h("div", { class: "verdict" }, h("strong", null, word(r)), h("button", { type: "button", class: "close-month", "aria-label": (r.closed ? "Redeschide " : "Încheie ") + r.category + " în " + monthName(month), onclick: () => toggle(r) }, r.closed ? "✓ Încheiat · redeschide" : "Am încheiat luna")),
          detailed && h("ol", null, r.items.map((i) => h("li", { class: i.plan ? "plan" : null }, h("small", null, shortDate(i.date)), h("span", null, (i.plan ? "Plan: " : "") + i.name), h("b", null, cash(i.amount))))),
        ),
      ),
    ),
    h("button", { type: "button", class: "month-note", title: "Apasă pentru altă informație", onclick: nextNote }, icon("sparkles", 15), h("span", { class: "month-note-text" }, monthNotes[noteAt % monthNotes.length]), icon("refresh-cw", 13)),
    h(
      "p",
      { class: "month-balance-total" },
      saved > 0 && h("span", null, h("b", null, "Economisit: "), cash(saved)),
      open > 0 && h("span", null, h("b", null, "Mai ai din plan: "), cash(open)),
      over > 0 && h("span", null, h("b", null, "Depășit: "), cash(over)),
    ),
  );
  const back = h(
    "div",
    { class: "face back", hidden: !ui.monthBack },
    h("div", { class: "section-head" }, h("h2", null, "Luna " + monthName(month) + ", în detaliu"), h("button", { type: "button", class: "hero-tag", "data-key": "month-flip-back", onclick: flip }, icon("refresh-cw", 13), " Înapoi la balanță")),
    h(
      "div",
      { class: "month-stats" },
      stat(current ? "Încasat până acum" : "Venituri în plan", cash(earned)),
      stat(current ? "Cheltuit până acum" : "Cheltuieli în plan", cash(spentNow)),
      stat(projected >= 0 ? "Estimare la final: rămâi cu" : "Estimare la final: îți lipsesc", cash(projected)),
    ),
    h(
      "ul",
      { class: "month-facts" },
      current && (daysLeft === 0 ? h("li", null, "Astăzi e ultima zi din lună") : h("li", null, h("b", null, daysLeft), daysLeft === 1 ? " zi până la sfârșitul lunii" : " zile până la sfârșitul lunii")),
      current && spentNow > 0 && h("li", null, "În medie ", h("b", null, cash(spentNow / Number(today.slice(8)))), " pe zi"),
      earned > 0 && h("li", null, h("b", null, Math.round((spentNow * 100) / earned) + "%"), " din încasări sunt cheltuite"),
      waiting > 0 && h("li", null, h("b", null, cash(waiting)), " de încasat încă"),
      later.length > 0 && h("li", null, h("b", null, cash(total(later, "expense"))), " de plătit încă"),
      saved > 0 && h("li", null, "Economisit față de plan: ", h("b", null, cash(saved))),
      over > 0 && h("li", { class: "over" }, "Peste buget: ", h("b", null, cash(over))),
    ),
    h("div", { class: "month-lists" }, topSpent.length > 0 && h("div", null, h("h3", null, "Cele mai mari cheltuieli"), h("ol", null, expenseRows(topSpent))), comingUp.length > 0 && h("div", null, h("h3", null, "Urmează de plătit"), h("ol", null, expenseRows(comingUp)))),
  );
  return card("month-balance flip", front, back);
}
// Cât s-a cheltuit pe fiecare categorie, pentru luna aceasta, luna trecută sau tot istoricul.
function categoryStats(real, p) {
  const current = C.today().slice(0, 7);
  const periods = {
    now: ["Luna aceasta", [current]],
    last: ["Luna trecută", [C.monthAt(current + "-01", -1).slice(0, 7)]],
    all: ["Tot istoricul", [...C.pastMonths(real).reverse(), current]],
  };
  const key = periods[ui.catPeriod] ? ui.catPeriod : "now";
  const rows = C.spendingByCategory(real, periods[key][1]);
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  const cash = (v) => money(v, p.account.currency, 0);
  return card(
    "category-stats",
    h("div", { class: "section-head" }, h("div", null, h("h2", null, "Cheltuieli pe categorii"), h("p", null, "Cât s-a cheltuit în fiecare categorie. Luna aceasta numără doar ce s-a întâmplat până azi."))),
    h(
      "div",
      { class: "chips", role: "group", "aria-label": "Perioada" },
      Object.entries(periods).map(([id, [label]]) =>
        button(id === key ? "primary" : "outline", { "aria-pressed": String(id === key), "data-key": "cat-" + id, onclick: () => { ui.catPeriod = id; render({ keep: true }); } }, label),
      ),
    ),
    rows.length
      ? h(
          "ul",
          null,
          rows.map((r) =>
            h(
              "li",
              null,
              h("span", null, h("b", null, r.category), h("small", null, Math.round((r.amount * 100) / total) + "% din cheltuieli")),
              h("progress", { max: String(total), value: String(r.amount), "aria-label": r.category }),
              h("b", null, cash(r.amount)),
            ),
          ),
        )
      : h("p", { class: "muted" }, "Nu ai cheltuieli în această perioadă."),
    rows.length > 0 && h("p", { class: "muted" }, "Total cheltuit: " + cash(total)),
  );
}
// Fața cardului: luna în care suntem, cu fiecare venit și cheltuială.
function thisMonth(p) {
  const today = C.today();
  const { from, total, income } = C.monthExpenses(p, today);
  const rows = C.monthEntries(p, from.slice(0, 7));
  const cash = (v) => money(v, p.account.currency, 0);
  const row = (r) => {
    const done = r.done || r.date <= today;
    return h(
      "li",
      null,
      h(
        "a",
        { href: `#/${r.section}?edit=${encodeURIComponent(r.id)}`, class: done ? "done" : null, title: "Editează " + r.name },
        h("small", null, shortDate(r.date)),
        h("span", null, (done ? "✓ " : "") + r.name),
        h("b", { class: r.type === "income" ? "in" : null }, (r.type === "income" ? "+" : "−") + cash(r.amount)),
      ),
    );
  };
  return h(
    "div",
    { class: "hero-month" },
    h("h2", null, monthName(from.slice(0, 7))),
    h(
      "dl",
      { class: "month-sums" },
      [
        ["Venituri", counted("month-in", income, p.account.currency, cash(income))],
        ["Cheltuieli", counted("month-out", total, p.account.currency, cash(total))],
        ["Rămâne", cash(income - total)],
        // project() numără până în ziua dinaintea datei țintă.
        ["Sold final", cash(C.project(p, C.monthAt(from, 1)).balance)],
      ].map(([label, value]) => h("div", null, h("dt", null, label), h("dd", null, value))),
    ),
    rows.length === 0 ? h("p", null, "Nimic în luna aceasta.") : h("ul", null, rows.map(row)),
  );
}

// Spatele cardului: ce urmează de azi până la termen, lună cu lună.
function untilTarget(p, projection) {
  const cash = (v) => money(v, p.account.currency, 0);
  const months = ahead(p, projection.months);
  const out = (m) => -(m.recurring + m.special + m.expense);
  const sum = (pick) => months.reduce((total, m) => total + pick(m), 0);
  return [
    h(
      "dl",
      { class: "month-sums" },
      [
        ["Venituri", cash(sum((m) => m.income))],
        ["Cheltuieli", cash(sum(out))],
        ["Sold la termen", cash(projection.balance)],
      ].map(([label, value]) => h("div", null, h("dt", null, label), h("dd", null, value))),
    ),
    h(
      "table",
      null,
      h("thead", null, h("tr", null, ["Lună", "Venituri", "Cheltuieli", "Sold final"].map((name) => h("th", { scope: "col" }, name)))),
      h(
        "tbody",
        null,
        months.map((m, i) => h("tr", null, h("th", { scope: "row" }, h("a", { href: "#/plan?" + m.date.slice(0, 7) }, monthName(m.date.slice(0, 7))), i === 0 && h("small", null, " (de azi)")), [m.income, out(m), m.end].map((v) => h("td", null, cash(v))))),
      ),
    ),
  ];
}

// Întoarce cardul: se rotește pe muchie, schimbă fața, revine.
function flipCard(from, key = "flipped") {
  const box = from.closest(".flip");
  const swap = () => {
    ui[key] = !ui[key];
    const [front, back] = box.querySelectorAll(".face");
    front.hidden = ui[key];
    back.hidden = !ui[key];
    box.classList.remove("turning");
    const side = ui[key] ? back : front;
    (side.matches("button") ? side : side.querySelector("button"))?.focus({ preventScroll: true });
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return swap();
  box.classList.add("turning");
  setTimeout(swap, 230);
}


// Sfaturi scurte, fără internet; ziua alege primul, apăsarea îl dă pe următorul.
const TIPS = [
  "Înainte de o cumpărătură mare, mai așteaptă o zi. Dacă tot o vrei, e mai probabil să-ți trebuiască.",
  "Fă lista înainte de cumpărături și nu merge flămând la magazin.",
  "Verifică abonamentele: pe care nu l-ai mai folosit de o lună?",
  "Pune deoparte întâi, apoi cheltuiește din ce rămâne.",
  "Notează cheltuiala pe loc. Mărunțișurile se uită cel mai ușor.",
  "O plimbare de 20 de minute nu costă nimic și limpezește mintea.",
  "Bea un pahar cu apă. Serios, acum.",
  "Gătește de două ori mai mult și pune o porție la congelator.",
  "Sună un om drag. Cinci minute ajung.",
  "Strânge pentru cadouri din timp, câte puțin în fiecare lună.",
  "Compară prețul pe kilogram, nu prețul de pe ambalaj.",
  "Fă o copie de siguranță a planului din Setări, din când în când.",
];
// Numărul stă în afara paginii, ca redesenarea să nu întoarcă sfatul la început.
let tipAt = Math.floor(Date.parse(C.today()) / 864e5);
function nextTip() {
  const text = document.querySelector(".tip-text");
  if (!text) return;
  text.textContent = TIPS[++tipAt % TIPS.length];
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) text.animate([{ opacity: 0 }, { opacity: 1 }], 600);
}
setInterval(nextTip, 60_000);
function tipCard() {
  return card(
    "metric tip",
    h("button", { type: "button", class: "face", title: "Apasă pentru alt sfat", onclick: nextTip }, h("strong", null, icon("sparkles", 16), " Sfatul zilei"), h("span", { class: "tip-text" }, TIPS[tipAt % TIPS.length]), h("span", { class: "tell-hint" }, icon("refresh-cw", 13), " Alt sfat")),
  );
}

// Câteva lucruri despre lunile care urmează.
function facts(p, projection) {
  const months = ahead(p, projection.months);
  if (!months.length) return ["Adaugă venituri și cheltuieli ca să am ce să îți povestesc."];
  const cash = (v) => money(Math.abs(v), p.account.currency, 0);
  const name = (m) => monthName(m.date.slice(0, 7)).toLowerCase();
  const out = (m) => -(m.recurring + m.special + m.expense);
  const pick = (better) => months.reduce((a, b) => (better(b, a) ? b : a));
  const dear = pick((a, b) => out(a) > out(b));
  const low = pick((a, b) => a.end < b.end);
  const spent = months.reduce((sum, m) => sum + out(m), 0);
  const change = projection.balance - p.account.currentBalance;
  return [
    change < 0 ? `Până la termen soldul scade cu ${cash(change)}.` : `Până la termen soldul crește cu ${cash(change)}.`,
    out(dear) > 0 && `Cea mai scumpă lună: ${name(dear)}, cu cheltuieli de ${cash(out(dear))}.`,
    low.end < 0 ? `În ${name(low)} îți lipsesc ${cash(low.end)}.` : `Cel mai puțin ai la final de ${name(low)}: ${cash(low.end)}.`,
    spent > 0 && `În medie cheltui ${cash(spent / months.length)} pe lună.`,
  ].filter(Boolean);
}

function dashboardPage(real) {
  const p = view(real);
  const projection = C.assess(p);
  const currency = p.account.currency;
  const cash = (v) => money(v, currency, 0);
  const empty = !real.account.currentBalance && !p.transactions.length && !p.recurring.length && !p.specials.length;
  const events = p.specials
    .filter((i) => !i.paid && i.date >= p.startDate && i.date < p.targetDate)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 3);
  const status = empty ? "Introdu datele tale" : {
    healthy: discreet ? "Totul în regulă" : "Obiectiv pe drumul cel bun",
    warning: projection.exhaustedOn ? "Sold epuizat în plan" : "Marjă redusă",
    deficit: discreet ? "Deficit" : "Deficit față de obiectiv",
  }[projection.status];
  const metric = (tone, name, label, value, note, extra) =>
    card("metric", metricIcon(tone, name, 19), h("span", { class: "muted" }, label), h("strong", null, value), h("small", null, note), extra);
  const points = [
    { name: "Start", value: ahead(p, projection.months)[0]?.opening ?? p.account.currentBalance },
    ...ahead(p, projection.months).map((m) => ({ name: C.monthLabel(m.date, "short"), value: m.end })),
  ];
  const monthRun = C.monthExpenses(p, C.today());
  const monthLeft = monthRun.income - monthRun.total;
  const balanceEye = ownEye("balance", "soldul");
  return [
    h(
      "div",
      { class: "page-heading" },
      h("div", null, h("div", { class: "eyebrow" }, h("span"), " SINTEZĂ FINANCIARĂ"), h("h1", null, "Privire de ansamblu"), h("p", null, "Vezi cât poți cheltui și cum evoluează planul tău.")),
      linkButton("primary", "#/transactions?new", icon("plus", 18), " Adaugă tranzacție"),
    ),
    empty && h("p", { class: "note" }, "Aplicația este goală. ", h("a", { href: "#/onboarding" }, "Completează datele în 5 pași"), " sau adaugă-le pe rând din meniu."),
    !empty && notices(real, p, projection),
    h(
      "section",
      { class: "hero-grid", "aria-label": "Buget și obiectiv" },
      card(
        "hero flip",
        h("div", { class: "hero-decoration" }),
        h("div", { class: "hero-deco-inner" }),
        h(
          "div",
          { class: "face", hidden: ui.flipped },
          h("div", { class: "hero-head" }, h("span", { class: "hero-icon" }, icon("wallet", 21)), h("button", { type: "button", class: "hero-tag", "data-key": "flip", onclick: (e) => flipCard(e.currentTarget) }, icon("calendar-days", 14), p.ongoing ? " Următoarele 12 luni" : " Până la " + C.fullDate(p.targetDate), " ", icon("refresh-cw", 13))),
          h(
          "div",
          { class: "hero-body" },
          h(
            "div",
            { class: "hero-main" },
            h("div", { class: "hero-label" }, monthLeft >= 0 ? "Luna aceasta îți rămân" : "Luna aceasta îți lipsesc"),
            h("div", { class: "hero-number tabular-nums" }, counted("spend", Math.abs(monthLeft), currency, cash(Math.abs(monthLeft)))),
            h("p", null, `Încasări ${cash(monthRun.income)} − cheltuieli ${cash(monthRun.total)}, cu tot ce e în plan pentru luna aceasta.`),
            h("a", { href: "#/simulator", class: "hero-link" }, icon("sparkles", 16), " Simulează o cheltuială ", icon("arrow-up-right", 16)),
          ),
          thisMonth(p),
        ),
        heroBand(p, projection),
        ),
        h(
          "div",
          { class: "face back", hidden: !ui.flipped },
          h("div", { class: "hero-head" }, h("h2", null, p.ongoing ? "De azi, 12 luni înainte" : "De azi până la " + C.fullDate(p.targetDate)), h("button", { type: "button", class: "hero-tag", "data-key": "flip-back", onclick: (e) => flipCard(e.currentTarget) }, icon("refresh-cw", 13), " Înapoi la luna aceasta")),
          untilTarget(p, projection),
        ),
      ),
      h(
        "div",
        { class: "metric-grid" },
        card(
          "metric",
          metricIcon("purple", "wallet", 19),
          h("span", { class: "muted" }, "Sold disponibil"),
          h("strong", null, counted("balance", p.account.currentBalance, currency, balanceEye.cash(p.account.currentBalance, currency))),
          h("small", null, real.startDate <= C.today() ? "Azi, " + C.fullDate(C.today()) : "La " + C.fullDate(p.startDate)),
          balanceEye.button,
        ),
        metric(
          "green",
          "target",
          "Obiectiv protejat",
          counted("goal", projection.protectedAmount, currency, goalMoney(projection.protectedAmount, currency)),
          discreet ? "Pus deoparte" : p.ongoing ? "Rezervă permanentă" : C.fullDate(p.targetDate),
          // A doua apăsare îl scoate din sold și din toate calculele.
          !masked && h("button", { type: "button", class: "card-eye", "data-key": "view", "aria-label": GOAL_STEPS[goalStep].action, title: GOAL_STEPS[goalStep].action, onclick: toggleView }, icon(GOAL_STEPS[goalStep].icon, 18)),
        ),
        card(
          "flip metric tell",
          h(
            "button",
            { type: "button", class: "face front", hidden: ui.told, "data-key": "tell", title: "Apasă și îți spun mai multe", onclick: (e) => flipCard(e.currentTarget, "told") },
            metricIcon("blue", "chart-no-axes-combined", 20),
            h("span", null, h("span", { class: "muted" }, p.ongoing ? "Proiecție peste 12 luni" : "Proiecție la termen"), h("strong", null, counted("projection", projection.balance, currency, cash(projection.balance)))),
            h("span", { class: "status " + projection.status }, icon(projection.status === "deficit" ? "arrow-down-right" : "circle-check", 15), " " + status),
            h("span", { class: "tell-hint" }, icon("refresh-cw", 13), " Apasă pentru detalii"),
          ),
          h(
            "button",
            { type: "button", class: "face told", hidden: !ui.told, "data-key": "tell-back", title: "Înapoi la proiecție", onclick: (e) => flipCard(e.currentTarget, "told") },
            h("strong", null, icon("sparkles", 16), " Știai că?"),
            facts(p, projection).map((line) => h("span", null, line)),
          ),
        ),
        tipCard(),
      ),
    ),
    !empty && projection.exhaustedOn &&
      h(
        "p",
        { class: "note liquidity-note", role: "status" },
        `Soldul ajunge la zero sau sub zero pe ${C.fullDate(projection.exhaustedOn)}.` +
          (projection.liquidityShortfall > 0 ? ` Cel mai mare deficit de lichiditate este de ${cash(projection.liquidityShortfall)}.` : ""),
      ),
    !empty && monthBalance(p, undefined, false, real),
    !empty && categoryStats(real, p),
    h(
      "section",
      { class: "details-grid" },
      card(
        "chart-card",
        h(
          "div",
          { class: "section-head" },
          h("div", null, h("h2", null, "Evoluția soldului"), h("p", null, `${C.fullDate(real.startDate <= C.today() ? C.today() : p.startDate)} – ${C.fullDate(p.targetDate)}`)),
          linkButton("outline", "#/plan", "Vezi planul ", icon("arrow-right", 15)),
        ),
        chart(points, currency, projection.protectedAmount),
        h("div", { class: "chart-footer" }, h("span", null, h("i"), " Sold proiectat"), projection.protectedAmount > 0 && h("span", null, h("i", { class: "goal-legend" }), " Obiectiv protejat")),
      ),
      card(
        "events",
        h(
          "div",
          { class: "section-head" },
          h("div", null, h("h2", null, "În plan"), h("p", null, "Cheltuieli speciale")),
          h("a", { class: "text-link", href: "#/special-expenses", "aria-label": "Toate cheltuielile speciale" }, icon("chevron-right", 21)),
        ),
        events.length === 0 && h("p", { class: "muted" }, "Nu ai cheltuieli speciale în perioada planului."),
        h(
          "div",
          { class: "event-list" },
          events.map((e) =>
            h(
              "a",
              { href: "#/special-expenses", class: "event" },
              metricIcon(e.category === "Vacanțe" ? "purple" : "amber", e.category === "Vacanțe" ? "plane" : "shopping-bag", 18),
              h("span", null, h("b", null, e.name), h("small", null, C.fullDate(e.date))),
              h("strong", null, money(e.amount, e.currency, 0)),
            ),
          ),
        ),
        h(
          "div",
          { class: "runway" },
          metricIcon("green", "calendar-days", 18),
          h("span", null, h("b", null, "Runway financiar"), h("small", null, projection.exhaustedOn ? "Sold epuizat la " + C.fullDate(projection.exhaustedOn) : "Sold pozitiv pe perioada planului")),
          h("strong", null, `${projection.exhaustedOn ? "" : "≥"}${projection.runwayDays} zile`),
        ),
      ),
    ),
    ...(empty ? [] : details(p, projection)),
  ];
}

const shortDate = (date) => new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(date));

// Detaliile de sub grafic: de unde vine suma, ce urmează și lunile pe rând.
function details(p, projection) {
  const currency = p.account.currency;
  const cash = (v) => money(v, currency, 0);
  const today = C.today();
  const from = p.startDate > today ? p.startDate : today;
  const soon = new Date(Date.parse(from) + 30 * 86400000).toISOString().slice(0, 10);
  const next = C.between(projection.movements, from, soon < p.targetDate ? soon : p.targetDate);
  const period = C.between(projection.movements, p.ongoing ? from : p.startDate, p.targetDate);
  const months = ahead(p, projection.months);
  const out = (m) => -(m.recurring + m.special + m.expense);
  const sum = (pick) => months.reduce((total, m) => total + pick(m), 0);
  const title = (text, note) => h("div", { class: "section-head" }, h("div", null, h("h2", null, text), h("p", null, note)));
  const row = (label, value, extra) => h("div", { class: extra }, h("dt", null, label), h("dd", null, value));
  return [
    h(
      "section",
      { class: "detail-grid" },
      card(
        "detail",
        title("Cum se calculează", "Din banii de azi rămâne atât"),
        h(
          "dl",
          { class: "sums" },
          row("Sold disponibil", cash(p.account.currentBalance)),
          row("De plătit până la " + shortDate(projection.dueUntil), cash(-projection.due)),
          !discreet && row("Obiectiv protejat", goalMoney(-projection.protectedAmount, currency)),
          projection.margin < projection.inHand && row("Păstrat pentru lunile următoare", cash(projection.margin - projection.inHand)),
          row(projection.margin < 0 ? "Deficit" : "Poți cheltui", cash(Math.abs(projection.margin)), "total"),
        ),
      ),
      card(
        "detail",
        title("Următoarele 30 de zile", "Intră " + cash(next.income) + " · Iese " + cash(next.out)),
        next.list.length === 0 && h("p", { class: "muted" }, "Nimic planificat."),
        h(
          "dl",
          { class: "sums" },
          next.list.slice(0, 10).map((m) => row([h("small", null, shortDate(m.date)), " " + m.name], (m.amount > 0 ? "+" : "") + cash(m.amount), m.amount > 0 ? "in" : null)),
        ),
        next.list.length > 10 && h("p", { class: "muted" }, `și încă ${next.list.length - 10}`),
      ),
      card(
        "detail",
        title("Unde se duc banii", "Cele mai mari cheltuieli din perioadă"),
        period.top.length === 0 && h("p", { class: "muted" }, "Nu ai cheltuieli planificate."),
        period.top.slice(0, 6).map((item) => {
          const share = Math.round((item.total * 100) / period.out);
          return h(
            "div",
            { class: "share" },
            h("span", null, item.name),
            h("strong", null, cash(item.total)),
            h("progress", { max: 100, value: share, "aria-label": item.name }),
            h("small", null, share + "%"),
          );
        }),
      ),
    ),
    card(
      "detail month-table",
      title("Luna cu luna", "Intrări, ieșiri și soldul de la final"),
      h(
        "div",
        { class: "table-scroll" },
        h(
          "table",
          null,
          h("thead", null, h("tr", null, ["Lună", "Intrări", "Ieșiri", "Diferență", "Sold final"].map((name) => h("th", { scope: "col" }, name)))),
          h(
            "tbody",
            null,
            months.map((m) =>
              h("tr", null, h("th", { scope: "row" }, h("a", { href: "#/plan?" + m.date.slice(0, 7), class: "month-link" }, monthName(m.date.slice(0, 7)))), [m.income, out(m), m.end - m.opening, m.end].map((v) => h("td", null, cash(v)))),
            ),
          ),
          h("tfoot", null, h("tr", null, h("th", { scope: "row" }, "Total"), [sum((m) => m.income), sum(out), sum((m) => m.end - m.opening)].map((v) => h("td", null, cash(v))), h("td", null))),
        ),
      ),
    ),
  ];
}

// Graficul se desenează la lățimea reală, deci după ce ajunge în pagină.
function chart(data, currency, target) {
  if (data.length < 2) return h("p", { class: "muted" }, "Adaugă o perioadă pentru a vedea proiecția.");
  const box = h("div", { class: "chart" });
  const draw = () => {
    const width = box.clientWidth || 600;
    const height = box.clientHeight || 256;
    const low = Math.min(target, ...data.map((d) => d.value));
    const high = Math.max(target, ...data.map((d) => d.value));
    const step = Math.max(100, 10 ** Math.floor(Math.log10(Math.max(100, (high - low) / 4))));
    const min = Math.floor((low - step / 3) / step) * step;
    const max = Math.ceil((high + step / 3) / step) * step;
    const left = 51;
    const right = width - 16;
    const top = 12;
    const bottom = height - 30;
    const x = (i) => left + (i * (right - left)) / (data.length - 1);
    const y = (v) => bottom - ((v - min) / (max - min)) * (bottom - top);
    const tick = (v) => (masked ? "••" : Math.abs(v) >= 100000 ? Math.round(v / 1000) / 100 + "k" : String(Math.round(v) / 100));
    const line = data.map((d, i) => `${i ? "L" : "M"}${x(i)} ${y(d.value)}`).join("");
    const tip = h("div", { class: "tip", hidden: true });
    const root = svg("svg", { width, height, role: "img", "aria-label": "Graficul evoluției soldului. " + data.map((d) => `${d.name}: ${money(d.value, currency)}`).join("; ") });
    root.append(
      svg("defs", {}, svg("linearGradient", { id: "projection-fill", x1: 0, x2: 0, y1: 0, y2: 1 }, svg("stop", { offset: "0%", "stop-color": "#6552ec", "stop-opacity": 0.22 }), svg("stop", { offset: "100%", "stop-color": "#6552ec", "stop-opacity": 0.015 }))),
    );
    for (let i = 0; i < 5; i++) {
      const value = min + ((max - min) * i) / 4;
      root.append(svg("line", { x1: left, x2: right, y1: y(value), y2: y(value), stroke: "var(--line)", "stroke-dasharray": "4 5" }));
      const label = svg("text", { x: left - 8, y: y(value) + 4, "text-anchor": "end" });
      label.textContent = tick(value);
      root.append(label);
    }
    // La multe luni se afișează doar o parte din etichete, ca să nu se suprapună.
    const every = Math.ceil(data.length / Math.max(2, Math.floor((right - left) / 46)));
    data.forEach((d, i) => {
      if (i % every) return;
      const label = svg("text", { x: x(i), y: height - 8, "text-anchor": "middle" });
      label.textContent = d.name;
      root.append(label);
    });
    if (target > 0) root.append(svg("line", { x1: left, x2: right, y1: y(target), y2: y(target), stroke: "#2ba584", "stroke-width": 1.5, "stroke-dasharray": "5 5" }));
    root.append(
      svg("path", { d: `${line}L${right} ${bottom}L${left} ${bottom}Z`, fill: "url(#projection-fill)" }),
      svg("path", { class: "line", pathLength: 1, d: line, fill: "none", stroke: "#6754ee", "stroke-width": 3, "stroke-linejoin": "round" }),
    );
    data.forEach((d, i) => {
      const dot = svg("circle", { cx: x(i), cy: y(d.value), r: 4, fill: "#6754ee", stroke: "var(--surface)", "stroke-width": 2 });
      dot.addEventListener("pointerenter", () => {
        tip.textContent = `${d.name} · Sold: ${money(d.value, currency)}`;
        tip.hidden = false;
        tip.style.left = Math.min(Math.max(x(i), 90), width - 90) + "px";
        tip.style.top = y(d.value) + "px";
        dot.setAttribute("r", 6);
      });
      dot.addEventListener("pointerleave", () => {
        tip.hidden = true;
        dot.setAttribute("r", 4);
      });
      root.append(dot);
    });
    box.replaceChildren(root, tip);
  };
  requestAnimationFrame(draw);
  ui.redraw = draw;
  return box;
}

// ---------- liste ----------
const SECTIONS = {
  transactions: { key: "transactions", title: "Tranzacții", description: "Înregistrează veniturile și cheltuielile planificate sau efectuate.", singular: "tranzacție" },
  recurring: { key: "recurring", title: "Recurente", description: "Gestionează sumele care se repetă în planul tău.", singular: "recurență" },
  "special-expenses": { key: "specials", title: "Cheltuieli speciale", description: "Pregătește bugetul pentru cheltuielile din afara rutinei.", singular: "cheltuială" },
  goals: { key: "goals", title: "Obiective", description: "Stabilește ce sumă vrei să protejezi și până când.", singular: "obiectiv" },
};

function itemFields(section, p) {
  const category = { name: "category", label: "Categorie", options: p.categories.map((c) => [c, c]) };
  const name = { name: "name", label: "Denumire" };
  const date = dateField("date", "Data");
  if (section === "transactions")
    return [typeField, amountField, currencyField(), category, { name: "description", label: "Descriere" }, date, { name: "status", label: "Stare", options: [["planned", "Planificată"], ["actual", "Efectuată"]] }];
  if (section === "recurring")
    return [name, typeField, amountField, currencyField(), { ...category, optional: true, options: [["", "Fără categorie"], ...category.options] }, { name: "frequency", label: "Frecvență", options: Object.entries(FREQUENCY_LABELS) }, dateField("startDate", "Data de început"), dateField("endDate", "Data de sfârșit", true)];
  if (section === "special-expenses")
    return [name, amountField, currencyField(), date, category, { name: "paid", label: "Stare", options: [["false", "De plătit"], ["true", "Plătită"]] }];
  return [name, { ...amountField, label: "Sumă protejată" }, currencyField(), ...(p.ongoing ? [] : [dateField("targetDate", "Data țintă")])];
}

function itemEditor(section, p, selected) {
  const initial = {
    type: "expense",
    currency: p.account.currency,
    category: "Altele",
    date: p.startDate > C.today() ? p.startDate : C.today(),
    status: "planned",
    frequency: "monthly",
    startDate: p.startDate,
    endDate: "",
    paid: "false",
    targetDate: p.targetDate,
  };
  if (section === "recurring") initial.category = "";
  if (!selected) Object.assign(initial, ui.preset);
  if (selected) {
    for (const [key, value] of Object.entries(selected))
      if (value !== undefined) initial[key] = String(value);
    initial.amount = String((selected.amount ?? selected.protectedAmount) / 100);
  }
  const { singular } = SECTIONS[section];
  // Planul care ar rezulta din formular; text = de ce nu se poate.
  const id = selected?.id ?? crypto.randomUUID();
  const build = (v) => {
    const amount = C.parseDecimal(v.amount);
    const next = { ...p };
    const replace = (list, item) => [...list.filter((i) => i.id !== id), item];
    if (section === "transactions") {
      const details = { id, accountId: p.account.id, type: v.type, amount, currency: v.currency, description: v.description, category: v.category, date: v.date, status: v.status };
      // Suma și moneda neschimbate păstrează cursul din ziua salvării.
      const previous = p.transactions.find((i) => i.id === id);
      const entry = previous && previous.amount === amount && previous.currency === v.currency ? { ...previous, ...details } : C.snapshot(p, details);
      next.transactions = replace(p.transactions, entry);
    }
    if (section === "recurring") {
      if (v.endDate && v.endDate < v.startDate) return "Data de sfârșit trebuie să fie după data de început.";
      next.recurring = replace(p.recurring, { id, type: v.type, amount, currency: v.currency, name: v.name, frequency: v.frequency, startDate: v.startDate, endDate: v.endDate || undefined, category: v.category || undefined, skip: p.recurring.find((i) => i.id === id)?.skip });
    }
    if (section === "special-expenses")
      next.specials = replace(p.specials, { id, name: v.name, amount, currency: v.currency, date: v.date, category: v.category, paid: v.paid === "true" });
    if (section === "goals") {
      const targetDate = p.ongoing ? p.targetDate : v.targetDate;
      if (targetDate <= p.startDate) return "Alege o dată după începutul planului.";
      next.goals = replace(p.goals, { id, name: v.name, protectedAmount: amount, currency: v.currency, targetDate });
    }
    return next;
  };
  const box = editor({
    id: "item",
    title: (selected ? "Editează " : "Adaugă ") + singular,
    fields: itemFields(section, p),
    initial,
    cancel: () => {
      ui.editing = null;
      render();
    },
    submit: (v) => {
      const next = build(v);
      if (typeof next === "string") return next;
      save(next);
      ui.editing = null;
      render();
      focusLabel("Editează " + (v.name || v.description));
    },
  });
  // Avertisment cât scrii, înainte de salvare; nu blochează nimic.
  const hint = h("p", { class: "expense-hint", role: "status", hidden: true });
  box.addEventListener("input", () => {
    const form = box.querySelector("form");
    const v = Object.fromEntries(itemFields(section, p).map((f) => [f.name, form.elements[f.name].value.trim()]));
    let message = "";
    let tone = "good";
    try {
      const next = build({ ...v, name: v.name || "-", description: v.description || "-" });
      if (typeof next !== "string" && C.validDecimal(v.amount)) {
        const cash = (n) => money(n, p.account.currency, 0);
        const before = C.assess(view(p)).margin;
        const after = C.assess(view(next)).margin;
        if (after < 0) [tone, message] = ["bad", `Atenție: cu asta îți lipsesc ${cash(-after)}. Gândește-te dacă poate fi amânată sau micșorată.`];
        else if (before - after > before / 2) [tone, message] = ["warn", `Îți ia peste jumătate din cât poți cheltui. Rămân ${cash(after)}.`];
        else if (after < before) message = `După asta mai poți cheltui ${cash(after)}.`;
      }
    } catch {
      // formular necompletat încă
    }
    // Soldul scris în Setări cuprinde deja ce a fost "Efectuată" până în ziua aceea.
    if (section === "transactions" && v.status === "actual" && v.date && v.date <= p.startDate)
      [tone, message] = ["warn", `„Efectuată” până pe ${C.fullDate(p.startDate)} se consideră deja în sold. Ca să se adune sau să se scadă, alege „Planificată”.`];
    hint.className = "expense-hint " + tone;
    hint.textContent = message;
    hint.hidden = !message;
  });
  box.append(hint);
  return box;
}

const focusLabel = (label) =>
  [...document.querySelectorAll("main [aria-label], main button")]
    .find((el) => (el.getAttribute("aria-label") || el.textContent.trim()) === label)
    ?.focus();

const KINDS = { recurring: "Se repetă", special: "Specială", expense: "Planificată", income: "Venit" };
const EMPTY_HINTS = {
  transactions: "Plăți și încasări unice, de exemplu o factură de săptămâna viitoare.",
  recurring: "Ce se repetă: salariu, chirie, abonamente, rate.",
  specials: "Vacanțe, cadouri, taxe: cheltuieli mari pe care vrei să le pregătești.",
  goals: "Suma pe care vrei să nu o atingi, de exemplu un fond de urgență.",
};

// Tot ce urmează: tranzacții planificate, recurențe și cheltuieli speciale.
function upcoming(p) {
  const currency = p.account.currency;
  const cash = (v) => money(v, currency, 0);
  const days = ui.horizon ?? 90;
  const from = p.startDate > C.today() ? p.startDate : C.today();
  const soon = days ? new Date(Date.parse(from) + days * 86400000).toISOString().slice(0, 10) : p.targetDate;
  const { list, income, out } = C.between(C.project(p).movements, from, soon < p.targetDate ? soon : p.targetDate);
  const months = new Map();
  for (const m of list) months.set(m.date.slice(0, 7), [...(months.get(m.date.slice(0, 7)) ?? []), m]);
  return card(
    "detail upcoming",
    h("div", { class: "section-head" }, h("div", null, h("h2", null, "Ce urmează"), h("p", null, "Intră " + cash(income) + " · Iese " + cash(out)))),
    h(
      "div",
      { class: "chips", role: "group", "aria-label": "Perioada afișată" },
      [[30, "30 de zile"], [90, "3 luni"], [0, "Tot planul"]].map(([value, label]) =>
        button(days === value ? "primary" : "outline", { "data-key": "horizon-" + value, "aria-pressed": String(days === value), onclick: () => { ui.horizon = value; render({ keep: true }); } }, label),
      ),
    ),
    list.length === 0 && h("p", { class: "muted" }, "Nimic planificat în perioada aleasă."),
    [...months].map(([month, rows]) => [
      h("h3", null, C.monthLabel(month + "-01") + " " + month.slice(0, 4)),
      h(
        "dl",
        { class: "sums" },
        rows.map((m) =>
          h(
            "div",
            { class: m.amount > 0 ? "in" : null },
            h("dt", null, h("small", null, shortDate(m.date)), " " + m.name + " ", h("span", { class: "kind" }, KINDS[m.section])),
            h("dd", null, (m.amount > 0 ? "+" : "") + cash(m.amount)),
          ),
        ),
      ),
    ]),
  );
}

function itemsPage(p, section) {
  const { key, title, description, singular } = SECTIONS[section];
  const list = p[key];
  const selected = list.find((i) => i.id === ui.editing);
  const row = (item) => {
    const label = item.description ?? item.name;
    const caption =
      "status" in item
        ? `${item.category} · ${C.fullDate(item.date)} · ${item.status === "actual" ? "Efectuată" : "Planificată"}`
        : "paid" in item
          ? `${C.fullDate(item.date)} · ${item.paid ? "Plătită" : "De plătit"}`
          : "frequency" in item
            ? `${item.category ? item.category + " · " : ""}${FREQUENCY_LABELS[item.frequency]} · din ${C.fullDate(item.startDate)}`
            : p.ongoing
              ? "Rezervă permanentă"
              : `${C.fullDate(item.targetDate)} · sold estimat ${money(C.project(p, item.targetDate).balance, p.account.currency)}`;
    const remove = () => {
      try {
        save({ ...p, [key]: list.filter((i) => i.id !== item.id) });
        ui.deleting = null;
        if (ui.editing === item.id) ui.editing = null;
        render();
        document.getElementById("main").focus();
      } catch (error) {
        showError(error.message);
      }
    };
    return h(
      "div",
      { class: "item" },
      metricIcon("purple", section === "goals" ? "target" : section === "recurring" ? "repeat-2" : "receipt-text", 18),
      h(
        "div",
        { class: "item-content" },
        h("strong", null, label),
        h("small", null, caption),
        "exchangeRate" in item &&
          item.currency !== item.baseCurrency &&
          h(
            "small",
            null,
            `${money(item.baseAmount, item.baseCurrency)} · 1 ${item.currency} = ${String(item.exchangeRate / C.SCALE).replace(".", ",")} ${item.baseCurrency}` +
              (item.exchangeRateDate ? " · BNR " + C.fullDate(item.exchangeRateDate) : ""),
          ),
      ),
      h("strong", { class: "item-amount" }, money(item.amount ?? item.protectedAmount, item.currency)),
      h(
        "div",
        { class: "item-actions" },
        ui.deleting === item.id
          ? [
              button("outline", { onclick: remove, "aria-label": "Confirmă ștergerea: " + label }, "Șterge"),
              button("ghost", { onclick: () => { ui.deleting = null; render(); focusLabel("Șterge " + label); } }, "Renunță"),
            ]
          : [
              button("ghost", { class: "icon-button", "aria-label": "Editează " + label, onclick: () => { ui.editing = item.id; ui.deleting = null; render(); document.querySelector("main form [name]")?.focus(); } }, icon("pencil", 16)),
              button("ghost", { class: "icon-button", "aria-label": "Șterge " + label, onclick: () => { ui.deleting = item.id; render(); focusLabel("Confirmă ștergerea: " + label); } }, icon("trash-2", 16)),
            ],
      ),
    );
  };
  const add = (preset) => () => {
    ui.editing = "new";
    ui.preset = preset;
    render();
    document.querySelector("main form [name]")?.focus();
  };
  return [
    heading(title, description, button("primary", { onclick: add() }, icon("plus", 17), " Adaugă " + singular)),
    section === "transactions" &&
      h(
        "div",
        { class: "quick-add" },
        button("outline", { onclick: add({ type: "expense" }) }, icon("arrow-down-right", 17), " Cheltuială viitoare"),
        button("outline", { onclick: add({ type: "income" }) }, icon("arrow-up-right", 17), " Venit viitor"),
        linkButton("outline", "#/recurring?new", icon("repeat-2", 17), " Se repetă (chirie, salariu)"),
        linkButton("outline", "#/special-expenses?new", icon("plane", 17), " Vacanță sau cumpărătură mare"),
      ),
    section === "transactions" &&
      h("p", { class: "note" }, "Soldul disponibil include deja tranzacțiile efectuate. Poți actualiza soldul în ", h("a", { href: "#/settings" }, "Setări"), ". Sumele în alte monede se convertesc automat la salvare. ", h("a", { href: "#/settings?fx" }, "Vezi cursurile"), "."),
    section === "special-expenses" && h("p", { class: "note" }, "Cheltuielile marcate ca plătite sunt considerate incluse în soldul disponibil."),
    section === "goals" && h("p", { class: "note" }, "Proiecția principală rezervă suma tuturor obiectivelor. Fiecare obiectiv afișează și soldul estimat la termenul propriu."),
    (ui.editing === "new" || selected) && itemEditor(section, p, selected),
    section === "transactions" && upcoming(p),
    section === "transactions" && h("h2", { class: "list-title" }, "Tranzacțiile adăugate de tine"),
    card(
      "items",
      list.length === 0
        ? h("div", { class: "empty" }, icon("receipt-text", 25), h("h2", null, "Lista este goală"), h("p", null, EMPTY_HINTS[key]), button("primary", { onclick: add() }, icon("plus", 17), " Adaugă acum"))
        : list.map(row),
    ),
  ];
}

// Fără dată de final, lunile trecute nu se mai arată.
const ahead = (p, months) =>
  p.ongoing ? months.filter((m) => m.date.slice(0, 7) >= C.today().slice(0, 7)) : months;

// ---------- Plan lunar ----------
const monthName = (month) => `${C.monthLabel(month + "-01")} ${month.slice(0, 4)}`;
const SECTION_NAMES = { transactions: "Tranzacție", recurring: "Lunar / repetat", "special-expenses": "Specială" };
function monthPanel(p, month) {
  const rows = C.monthEntries(p, month);
  const only = (row) => {
    try {
      const id = crypto.randomUUID();
      save(C.detach(p, row.id, row.date, id));
      location.hash = "#/transactions?edit=" + id;
    } catch (error) {
      showError(error.message);
    }
  };
  return card(
    "month-panel",
    h("div", { class: "section-head" }, h("div", null, h("h2", null, "Tot ce e în " + monthName(month)), h("p", null, "„Editează” schimbă rândul peste tot; „Doar luna aceasta” schimbă numai apariția de aici.")), linkButton("outline", "#/plan", "Închide")),
    rows.length === 0 && h("p", { class: "muted" }, "Nimic în luna aceasta."),
    h(
      "ul",
      null,
      rows.map((row) =>
        h(
          "li",
          null,
          h("small", null, shortDate(row.date)),
          h("span", null, h("b", null, row.name), h("small", null, SECTION_NAMES[row.section])),
          h("strong", null, (row.type === "income" ? "+" : "−") + money(row.amount, p.account.currency, 0)),
          h(
            "div",
            { class: "row-actions" },
            linkButton("outline", `#/${row.section}?edit=${encodeURIComponent(row.id)}`, "Editează"),
            row.section === "recurring" && button("outline", { "aria-label": `Schimbă doar ${row.name} din ${shortDate(row.date)}`, onclick: () => only(row) }, "Doar luna aceasta"),
          ),
        ),
      ),
    ),
  );
}
function planPage(real) {
  const p = view(real);
  const { months } = C.assess(p);
  const cash = (v) => money(v, p.account.currency);
  const line = (label, value, extra) => h("div", { class: extra }, h("dt", null, label), h("dd", null, cash(value)));
  return [
    heading("Plan lunar", p.ongoing ? "Următoarele 12 luni." : `De la ${C.fullDate(real.startDate <= C.today() ? C.today() : p.startDate)} până la ${C.fullDate(p.targetDate)}.`),
    ui.month && monthPanel(real, ui.month),
    ui.month && monthBalance(real, ui.month, true),
    h("div", { class: "quick-links" }, linkButton("outline", "#/settings", "Editează planul (sold, perioadă)", icon("chevron-right", 16)), [["recurring", "Recurente"], ["special-expenses", "Cheltuieli speciale"], ["goals", "Obiective"]].filter(([page]) => !(discreet && page === "goals")).map(([page, label]) => linkButton("outline", "#/" + page, label, icon("chevron-right", 16)))),
    h(
      "section",
      { class: "month-grid" },
      ahead(p, months).map((m) =>
        card(
          "month-card",
          h("div", { class: "month-heading" }, metricIcon("purple", "calendar-days", 19), h("h2", null, `${C.monthLabel(m.date)} ${m.date.slice(0, 4)}`)),
          h(
            "dl",
            null,
            line("Sold inițial", m.opening),
            line("Venituri", m.income),
            line("Recurente", m.recurring),
            line("Speciale", m.special),
            m.expense !== 0 && line("Alte cheltuieli planificate", m.expense),
            line("Sold final", m.end, "month-total"),
          ),
          m.highlights.map((name) => h("div", { class: "highlight" }, name)),
          linkButton("outline", "#/plan?" + m.date.slice(0, 7), "Vezi și editează"),
        ),
      ),
    ),
    pastMonthsSection(real, p),
  ];
}
// Luni care au trecut: ce ai încasat și ce ai cheltuit, cu legătură spre detaliu.
function pastMonthsSection(real, p) {
  const months = C.pastMonths(real).filter((m) => C.monthEntries(real, m).length);
  if (!months.length) return null;
  const cash = (v) => money(Math.abs(v), p.account.currency, 0);
  return h(
    "section",
    { class: "past-months" },
    h("h2", null, "Luni trecute"),
    h(
      "div",
      { class: "month-grid" },
      months.map((month) => {
        const rows = C.monthEntries(real, month);
        const sum = (type) => rows.filter((r) => r.type === type).reduce((total, r) => total + r.amount, 0);
        const earned = sum("income");
        const spent = sum("expense");
        const balance = C.categoryBalance(real, month);
        const saved = balance.filter((r) => r.left > 0 && r.closed).reduce((total, r) => total + r.left, 0);
        const over = balance.filter((r) => r.left < 0).reduce((total, r) => total - r.left, 0);
        const line = (label, value, extra) => h("div", { class: extra }, h("dt", null, label), h("dd", null, money(value, p.account.currency, 0)));
        return card(
          "month-card",
          h("div", { class: "month-heading" }, metricIcon("purple", "calendar-days", 19), h("h2", null, monthName(month))),
          h("dl", null, line("Venituri", earned), line("Cheltuieli", spent), line(earned >= spent ? "Rămas" : "Peste venituri", Math.abs(earned - spent), "month-total")),
          saved > 0 && h("div", { class: "highlight" }, "Ai economisit " + cash(saved) + " față de plan"),
          over > 0 && h("div", { class: "highlight" }, "Ai depășit planul cu " + cash(over)),
          linkButton("outline", "#/plan?" + month, "Vezi și editează"),
        );
      }),
    ),
  );
}

// ---------- Simulator ----------
function simulatorPage(p) {
  const projection = C.assess(view(p));
  const cash = (n) => money(n, p.account.currency, 0);
  const first = C.today() > p.startDate ? C.today() : p.startDate;
  const dates = ahead(p, projection.months).map((m) => [m.date < first ? first : m.date, `${C.monthLabel(m.date)} ${m.date.slice(0, 4)}`]);
  const scenario = (v, id = "preview") => {
    const amount = C.parseDecimal(v.amount);
    return {
      id,
      name: v.type === "income" ? "Venit din simulator" : "Cheltuială din simulator",
      temporaryExpense: v.type === "expense" ? amount : 0,
      temporaryIncome: v.type === "income" ? amount : 0,
      currency: v.currency,
      date: v.date,
    };
  };
  const result = h("div", { class: "card result", "aria-live": "polite" });
  const show = (values) => {
    let after = null;
    let error = "";
    if (values.amount) {
      try {
        after = C.assess(view(C.withScenario(p, scenario(values))));
      } catch {
        error = "Scenariul depășește limitele planului sau folosește o dată indisponibilă.";
      }
    }
    const row = (label, value, extra) => h("div", { class: extra }, h("dt", null, label), h("dd", null, value));
    result.replaceChildren(
      ...[
        metricIcon("purple", "flask-conical", 21),
        h("h2", null, "Impactul asupra planului"),
        error && h("p", { class: "form-error", role: "alert" }, error),
        after?.exhaustedOn && h("p", { class: "note liquidity-note" }, `Soldul ajunge la zero sau sub zero pe ${C.fullDate(after.exhaustedOn)}.`),
        h(
          "dl",
          null,
          row("Sold proiectat înainte", cash(projection.balance)),
          row("Sold proiectat după", after ? cash(after.balance) : "—"),
          !discreet && row("Obiectiv", cash(projection.protectedAmount)),
          row((after?.margin ?? 0) < 0 ? "Deficit" : "Marjă", after ? cash(Math.abs(after.margin)) : "—", "month-total"),
        ),
        ui.applied && h("p", { role: "status", class: "status healthy" }, "Scenariul a fost adăugat în plan."),
      ].filter(Boolean),
    );
  };
  show({});
  return [
    heading("Ce se întâmplă dacă…?", "Simulează un venit sau o cheltuială și vezi imediat impactul."),
    h(
      "div",
      { class: "split" },
      editor({
        id: "scenario",
        title: "Scenariu",
        fields: [typeField, amountField, currencyField(), { name: "date", label: "Luna", options: dates }],
        initial: { type: "expense", currency: p.account.currency, date: dates[Math.min(2, dates.length - 1)]?.[0] ?? "", amount: "" },
        label: "Aplică în plan",
        onValues: (v) => {
          ui.applied = false;
          show(v);
        },
        submit: (v) => {
          save(C.withScenario(p, scenario(v, crypto.randomUUID())));
          ui.applied = true;
          render();
        },
      }),
      result,
    ),
  ];
}

// ---------- cursuri și convertor ----------
function fxPanel(p) {
  const status = p.fx
    ? (feed === "offline" ? "Ultimele cursuri salvate · " : "Ultima publicare BNR · ") + C.fullDate(p.fx.date)
    : feed === "offline"
      ? "CursBnr.ro indisponibil · cursuri de rezervă"
      : "Se verifică ultimele cursuri BNR…";
  ui.fx ??= { amount: "100", from: "EUR", to: p.account.currency === "EUR" ? "RON" : p.account.currency };
  const result = h("div", { class: "fx-result", "aria-live": "polite" });
  const number = new Intl.NumberFormat("ro-RO", { maximumFractionDigits: 8 });
  const show = () => {
    const { amount, from, to } = ui.fx;
    let content = h("small", null, "Verifică suma sau alege două monede cu un curs disponibil.");
    if (C.validDecimal(amount.trim())) {
      try {
        const pair = C.exchangePair(p, from, to);
        content = [
          h("strong", null, money(C.convert(p, C.parseDecimal(amount), from, to), to)),
          h("small", null, `1 ${from} = ${number.format(Number(pair.numerator) / Number(pair.denominator))} ${to}` + (pair.date ? " · BNR " + C.fullDate(pair.date) : from === to ? "" : " · curs de rezervă")),
        ];
      } catch {
        // combinație fără curs: rămâne mesajul de mai sus
      }
    }
    result.replaceChildren(...[content].flat());
  };
  const options = currencyOptions();
  const amount = h("input", { "data-key": "fx-amount", value: ui.fx.amount, inputmode: "decimal", autocomplete: "off", oninput: (e) => { ui.fx.amount = e.target.value; show(); } });
  const pick = (key, label) => {
    const select = h("select", { "data-key": "fx-" + key, "aria-label": label, onchange: (e) => { ui.fx[key] = e.target.value; show(); } }, options.map(([v, text]) => h("option", { value: v }, text)));
    select.value = ui.fx[key];
    return select;
  };
  const from = pick("from", "Monedă sursă");
  const to = pick("to", "Monedă destinație");
  show();
  return h(
    "div",
    { class: "card editor fx-panel", id: "curs-valutar" },
    h(
      "div",
      { class: "section-head" },
      h("div", null, h("h2", null, "Curs valutar și convertor"), h("p", null, h("a", { href: "https://www.cursbnr.ro/api", target: "_blank", rel: "noreferrer" }, "CursBnr.ro"), " · ", h("span", { role: "status" }, status))),
      button("outline", { "data-key": "fx-refresh", onclick: () => refreshRates(), "aria-busy": String(refreshing) }, icon("refresh-cw", 16), refreshing ? " Se verifică…" : " Actualizează"),
    ),
    h(
      "div",
      { class: "fx-inputs fields" },
      h("label", null, h("span", null, "Sumă de convertit"), amount),
      h("label", null, h("span", null, "Din"), from),
      button("outline", { class: "icon-button fx-swap", "aria-label": "Inversează monedele", onclick: () => { [ui.fx.from, ui.fx.to] = [ui.fx.to, ui.fx.from]; from.value = ui.fx.from; to.value = ui.fx.to; show(); } }, icon("arrow-left-right", 16)),
      h("label", null, h("span", null, "În"), to),
    ),
    result,
  );
}

// ---------- copie de siguranță ----------
function download(name, text) {
  // În aplicația instalată fișierul se salvează prin fereastra "Salvează ca" a Windows.
  const invoke = window.__TAURI__?.core?.invoke;
  if (invoke) return invoke("save_backup", { name, text }).then((saved) => saved && toast("good", "Copia a fost salvată."), (error) => showError(String(error)));
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function replacePlan(next) {
  if (damaged !== null) localStorage.setItem(DAMAGED_KEY, damaged);
  save({ ...next, demo: false }, { keepPrevious: true, force: true });
  ui = {};
  render();
}
function backupCard() {
  const pending = h("div", null);
  const message = h("p", { class: "form-error", role: "alert", hidden: true });
  const fail = (error) => {
    message.textContent = error.message;
    message.hidden = false;
  };
  const file = h("input", {
    type: "file",
    accept: ".json,application/json",
    onchange: async () => {
      const chosen = file.files[0];
      if (!chosen) return;
      file.value = "";
      pending.replaceChildren();
      message.hidden = true;
      let next;
      try {
        if (chosen.size > 5000000) throw new Error("Fișierul este prea mare.");
        next = C.readBackup(await chosen.text());
      } catch (error) {
        return fail(error);
      }
      pending.replaceChildren(
        h("p", { class: "note" }, `Fișierul conține: ${money(next.account.currentBalance, next.account.currency)} disponibil, ținta ${C.fullDate(next.targetDate)}, tranzacții: ${next.transactions.length}, recurențe: ${next.recurring.length}, cheltuieli speciale: ${next.specials.length}, obiective: ${next.goals.length}. Restaurarea înlocuiește planul deschis.`),
        h(
          "div",
          { class: "editor-actions" },
          button("primary", { onclick: () => { try { replacePlan(next); } catch (error) { fail(error); } } }, "Înlocuiește planul"),
          button("outline", { onclick: () => pending.replaceChildren() }, "Renunță"),
        ),
      );
    },
  });
  const previous = localStorage.getItem(PREVIOUS_KEY);
  return card(
    "editor",
    h("h2", null, "Copie de siguranță"),
    h("p", { class: "muted" }, "Datele există doar pe acest calculator."),
    h(
      "div",
      { class: "editor-actions" },
      plan && button("primary", { onclick: () => download(`home-cashflow-${C.today()}.json`, JSON.stringify(mergedPlan(), null, 2)) }, "Descarcă o copie"),
      previous && button("outline", { onclick: () => { try { replacePlan(C.validatePlan(JSON.parse(previous))); } catch (error) { fail(error); } } }, "Revino la planul dinaintea înlocuirii"),
    ),
    h("label", { class: "file-field" }, h("span", null, "Restaurează dintr-un fișier"), file),
    message,
    pending,
  );
}

// ---------- Setări ----------
function settingsPage(p) {
  return [
    heading("Setări", "Actualizează soldul, perioada planului și cursurile valutare.", linkButton("primary", "#/onboarding", "Configurează un plan ", icon("arrow-right", 16))),
    fxPanel(p),
    h(
      "div",
      { class: "split" },
      editor({
        id: "account",
        title: "Cont și perioadă",
        fields: [
          { ...amountField, label: "Sold disponibil · " + p.account.currency, allowZero: true },
          currencyField("Moneda de bază"),
          { name: "mode", label: "Perioada planului", options: [["ongoing", "Mereu (următoarele 12 luni)"], ["fixed", "Până la o dată"]] },
          dateField("startDate", "Soldul este valabil din"),
          dateField("targetDate", "Data țintă (doar „Până la o dată”)", true),
          { name: "theme", label: "Temă", options: [["light", "Luminoasă"], ["dark", "Întunecată"]] },
        ],
        initial: { amount: String(p.account.currentBalance / 100), currency: p.account.currency, mode: p.ongoing ? "ongoing" : "fixed", startDate: p.startDate, targetDate: p.ongoing ? "" : p.targetDate, theme: p.theme },
        submit: (v) => {
          const ongoing = v.mode === "ongoing";
          const amount = C.parseDecimal(v.amount);
          // Un sold nou este valabil de azi, nu de la data veche.
          const startDate = amount !== p.account.currentBalance && v.startDate === p.startDate && v.startDate < C.today() ? C.today() : v.startDate;
          const targetDate = ongoing ? C.roll({ ongoing }).targetDate : v.targetDate;
          if (!targetDate || startDate >= targetDate) return "Data țintă trebuie să fie după începutul planului.";
          if (!ongoing && targetDate.slice(0, 4) > String(Number(startDate.slice(0, 4)) + 10)) return "Perioada planului poate acoperi cel mult aproximativ 10 ani.";
          save({
            ...p,
            ongoing,
            startDate,
            targetDate,
            theme: v.theme,
            account: { ...p.account, currency: v.currency, currentBalance: C.convert(p, amount, p.account.currency, v.currency) },
          });
          render();
          notify("Salvat.");
        },
      }),
      editor({
        id: "rates",
        title: "Cursuri de rezervă · 1 EUR",
        fields: C.CURRENCIES.filter((c) => c !== "EUR").map((c) => ({ name: c, label: c, type: "decimal", places: 6 })),
        initial: Object.fromEntries(C.CURRENCIES.map((c) => [c, String(p.rates[c] / C.SCALE)])),
        submit: (v) => {
          if ([v.RON, v.GBP, v.USD].some((value) => Number(value.replace(",", ".")) > 10000))
            return "Cursul trebuie să fie de maximum 10.000 de unități pentru 1 EUR.";
          save({ ...p, rates: { ...p.rates, EUR: C.SCALE, RON: C.parseDecimal(v.RON, 6), GBP: C.parseDecimal(v.GBP, 6), USD: C.parseDecimal(v.USD, 6) } });
          render();
          notify("Salvat.");
        },
      }),
      backupCard(),
    ),
    h("p", { class: "muted" }, "Home - CashFlow · versiunea " + VERSION),
  ];
}

// ---------- configurare în 5 pași ----------
const STEPS = [
  ["Câți bani ai acum?", () => [{ ...amountField, label: "Sold disponibil", allowZero: true }]],
  ["În ce monedă?", () => [currencyField()]],
  ["Cât vrei să păstrezi mereu?", () => [{ ...amountField, name: "protected", label: "Sumă protejată", allowZero: true }]],
  ["Cât încasezi lunar?", () => [{ ...amountField, name: "income", label: "Venit lunar", allowZero: true }, dateField("incomeDate", "Următoarea încasare")]],
  ["Care sunt cheltuielile tale lunare?", () => [{ ...amountField, name: "monthly", label: "Total lunar în moneda de bază", allowZero: true }, dateField("monthlyDate", "Următoarea plată")]],
];
function buildPlan(p, v) {
  const currency = v.currency;
  const startDate = C.today();
  const protectedAmount = C.parseDecimal(v.protected);
  const monthly = C.parseDecimal(v.monthly);
  const income = C.parseDecimal(v.income);
  const repeat = (name, amount, type, from) =>
    amount ? [{ id: crypto.randomUUID(), name, amount, currency, type, frequency: "monthly", startDate: from }] : [];
  return C.roll({
    account: { ...p.account, currency, currentBalance: C.parseDecimal(v.amount) },
    startDate,
    ongoing: true,
    transactions: [],
    specials: [],
    goals: protectedAmount ? [{ id: crypto.randomUUID(), name: "Rezervă de economii", protectedAmount, currency, targetDate: C.roll({ ongoing: true }).targetDate }] : [],
    recurring: [...repeat("Venit lunar", income, "income", v.incomeDate), ...repeat("Cheltuieli lunare", monthly, "expense", v.monthlyDate)],
    rates: { ...C.DEFAULT_RATES, ...p.rates },
    fx: p.fx,
    categories: [...C.CATEGORIES],
    demo: false,
    theme: p.theme,
  });
}
function onboardingPage(p) {
  ui.step ??= 0;
  const nextMonth = C.monthAt(C.today(), 1);
  ui.values ??= { currency: p.account.currency, incomeDate: nextMonth, monthlyDate: nextMonth };
  const wrap = (subtitle, ...content) => h("div", { class: "onboarding" }, heading("Planul tău financiar", subtitle), ...content);
  if (ui.candidate) {
    const result = C.assess(ui.candidate);
    return [
      wrap(
        "Rezultatul inițial",
        card(
          "editor",
          metricIcon("green", "target", 21),
          h("h2", null, `Cu aceste date, peste 12 luni vei avea aproximativ ${money(result.balance, ui.candidate.account.currency, 0)}.`),
          h("p", { class: "muted" }, "Salvarea înlocuiește planul deschis."),
          h(
            "div",
            { class: "editor-actions" },
            button("primary", { onclick: () => { try { save(ui.candidate, { keepPrevious: true }); ui = {}; location.hash = "#/dashboard"; } catch (error) { showError(error.message); } } }, "Salvează planul"),
            button("outline", { onclick: () => { ui.candidate = null; render(); } }, "Înapoi"),
          ),
        ),
      ),
    ];
  }
  const [title, field] = STEPS[ui.step];
  return [
    wrap(
      `Pasul ${ui.step + 1} din 5`,
      h("progress", { "aria-label": "Progres configurare", value: ui.step + 1, max: 5 }),
      editor({
        id: "step" + ui.step,
        title,
        fields: field(),
        initial: ui.values,
        label: ui.step === 4 ? "Vezi rezultatul" : "Continuă",
        cancel: ui.step > 0 ? () => { ui.step--; render(); } : null,
        submit: (v) => {
          const day = v.incomeDate || v.monthlyDate;
          if (day && (day < C.today() || day > C.roll({ ongoing: true }).targetDate))
            return "Alege o dată de azi până peste 12 luni.";
          Object.assign(ui.values, v);
          if (ui.step === 4) ui.candidate = buildPlan(p, ui.values);
          else ui.step++;
          render();
          document.querySelector("main form [name]")?.focus();
        },
      }),
    ),
  ];
}

// ---------- ajutor ----------
const HELP = [
  ["Cum începi", "Completează cei 5 pași: soldul de acum, moneda, suma pe care vrei să o păstrezi, venitul lunar și cheltuielile lunare. Apoi detaliază fiecare sumă în meniu."],
  ["Poți cheltui", "Cât poți cheltui acum fără să cobori sub suma păstrată în următoarele 12 luni. Banii pe care încă nu i-ai încasat nu intră aici. Dacă apare „Deficit”, atât îți lipsește."],
  ["Recurente", "Tot ce se repetă: salariu, chirie, facturi, rate. Alege cât de des și de la ce dată."],
  ["Tranzacții", "Încasări și plăți unice. „Planificată” intră în calcul; „Efectuată” este deja inclusă în sold."],
  ["Cheltuieli speciale", "Vacanțe, taxe, cumpărături mari. După ce le plătești, marchează-le „Plătită”."],
  ["Obiective", "Sumele pe care vrei să le păstrezi. Se adună și se scad din suma pe care o poți cheltui."],
  ["Simulator", "Vezi ce efect are o cheltuială sau un venit, fără să salvezi nimic până nu apeși „Aplică în plan”."],
  ["Soldul", "Actualizează-l din când în când în Setări. Devine valabil din ziua în care îl schimbi."],
  ["Intimitate", "Butonul cu ochi de sus ascunde toate sumele; apasă din nou ca să le vezi. Alegerea se ține minte."],
  ["Datele tale", "Stau doar în acest browser. Descarcă din când în când o copie din Setări; dacă ștergi datele site-ului, se pierd."],
];
const helpPage = () => [
  heading("Ajutor", "Cum funcționează Home - CashFlow."),
  h("div", { class: "split" }, HELP.map(([title, body]) => card("editor", h("h2", null, title), h("p", { class: "muted" }, body)))),
];

// ---------- cadru ----------
const NAV = [
  ["dashboard", "Acasă", "house"],
  ["transactions", "Tranzacții", "arrow-left-right"],
  ["plan", "Plan lunar", "calendar-days", "Plan"],
  ["recurring", "Recurente", "repeat-2"],
  ["special-expenses", "Cheltuieli speciale", "receipt-text"],
  ["goals", "Obiective", "target"],
  ["simulator", "Simulator", "activity", "Analiză"],
  ["settings", "Setări", "settings"],
];
// Pagini fără loc în meniu.
const TITLES = { onboarding: "Configurare", help: "Ajutor" };
const MOBILE = [0, 1, 2, 6, 7].map((i) => NAV[i]);
const route = () => {
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  const known = (NAV.some(([key]) => key === path) || path in TITLES) && !(discreet && path === "goals");
  return { path: known ? path : "dashboard", query: query || "" };
};
const brand = (extra, size) =>
  h("a", { href: "#/dashboard", class: "brand " + extra }, h("span", { class: "brand-mark" }, icon("chart-no-axes-combined", size)), h("span", null, "Home - ", h("span", { class: "brand-accent" }, "CashFlow")));

function frame() {
  const links = (items, path, mobile) =>
    items.filter(([key]) => !(discreet && key === "goals")).map(([key, label, glyph, short]) =>
      h("a", { href: "#/" + key, class: path === key ? "nav-link current" : "nav-link", "aria-current": path === key ? "page" : null }, icon(glyph, 19), h("span", null, mobile ? (short ?? label) : label)),
    );
  const { path } = route();
  return [
    h("a", { class: "skip", href: "#main", onclick: (e) => { e.preventDefault(); document.getElementById("main").focus(); } }, "Sari la conținut"),
    h(
      "aside",
      { class: "sidebar" },
      brand("", 22),
      h("nav", { "aria-label": "Principală" }, h("div", { class: "nav-caption" }, "SPAȚIUL TĂU"), links(NAV.slice(0, 7), path), h("div", { class: "nav-caption preferences" }, "PREFERINȚE"), h("a", { class: "profile", href: "#/plan" }, h("span", { class: "avatar" }, icon("wallet", 16)), h("span", null, h("b", null, "Planul meu"), h("small", null, `${plan?.account.currency ?? "EUR"} · Monedă de bază`)), icon("chevron-right", 14)), links(NAV.slice(7), path)),
      h(
        "div",
        { class: "side-bottom" },
        revision === null && h("a", { class: "side-setup", href: "#/onboarding" }, icon("sparkles", 17), h("span", null, "Creează planul tău")),
      ),
    ),
    h(
      "div",
      { class: "main-shell" },
      h(
        "header",
        { class: "topbar" },
        brand("mobile-brand", 18),
        h("span", { class: "breadcrumb" }, icon("layers-3", 17), " Spațiul meu ", h("span", null, "/"), " " + (NAV.find(([key]) => key === path)?.[1] ?? TITLES[path])),
        h(
          "div",
          { class: "top-actions" },
          button("outline", {
            class: "amounts-button",
            "data-key": "amounts",
            "aria-label": masked ? "Arată sumele" : "Ascunde sumele",
            title: masked ? "Arată sumele" : "Ascunde sumele",
            "aria-pressed": String(masked),
            onclick: toggleAmounts,
          }, icon(masked ? "eye-off" : "eye", 17), h("span", null, masked ? "Arată sumele" : "Ascunde sumele")),
          plan && plan.account.currency !== "RON" && button("outline", {
            class: "amounts-button",
            "data-key": "native",
            "aria-label": native ? "Revino la " + plan.account.currency : "Arată sumele în RON",
            title: native ? "Revino la " + plan.account.currency : "Arată sumele în RON",
            "aria-pressed": String(native),
            onclick: toggleNative,
          }, icon("refresh-cw", 17), h("span", null, native ? "Revino la " + plan.account.currency : "Arată în RON")),
          button("outline", {
            class: "icon-button",
            "data-key": "theme",
            "aria-label": "Schimbă tema",
            disabled: !plan,
            onclick: () => {
              try {
                save({ ...plan, theme: plan.theme === "dark" ? "light" : "dark" });
                render({ keep: true });
              } catch (error) {
                showError(error.message);
              }
            },
          }, icon(plan?.theme === "dark" ? "sun" : "moon", 17)),
          h("a", { class: "help", href: "#/help", "aria-label": "Ajutor" }, icon("circle-question-mark", 20)),
        ),
      ),
      h("main", { id: "main", class: "main-content", tabindex: "-1" }),
    ),
    h("nav", { class: "bottom-nav", "aria-label": "Navigație mobilă" }, links(MOBILE, path, true)),
  ];
}

function damagedPage() {
  return [
    heading("Planul salvat nu poate fi citit", "Nu am șters nimic. Descarcă datele, apoi restaurează o copie bună sau începe din nou."),
    h(
      "div",
      { class: "quick-links" },
      button("outline", { onclick: () => download("home-cashflow-date-stricate.txt", damaged) }, "Descarcă datele"),
      button("outline", { onclick: () => { localStorage.setItem(DAMAGED_KEY, damaged); localStorage.removeItem(PLAN_KEY); load(); render(); } }, "Începe din nou (păstrează o copie internă)"),
    ),
    backupCard(),
  ];
}

const PAGES = {
  dashboard: dashboardPage,
  plan: planPage,
  simulator: simulatorPage,
  settings: settingsPage,
  onboarding: onboardingPage,
  help: helpPage,
};

let shownPath = "";
function render({ keep = false } = {}) {
  const app = document.getElementById("app");
  const { path } = route();
  // Ce e scris în formulare și elementul focalizat supraviețuiesc redesenării.
  const typed = keep ? [...app.querySelectorAll("input[data-key], select[data-key]")].map((el) => [el.dataset.key, el.value]) : [];
  const focused = document.activeElement?.dataset?.key;
  const scroll = window.scrollY;
  document.documentElement.dataset.theme = plan?.theme ?? "light";
  document.documentElement.classList.toggle("private", masked);
  document.documentElement.classList.toggle("discreet", discreet);
  ui.redraw = null;
  app.replaceChildren(...frame().filter(Boolean));
  let content;
  try {
    content = damaged !== null ? damagedPage() : SECTIONS[path] ? itemsPage(mergedPlan(), path) : PAGES[path](mergedPlan());
  } catch (error) {
    content = [heading("Ceva nu a mers", error.message)];
  }
  const update =
    updated &&
    h("p", { class: "note", role: "status" }, `Versiunea ${updated} a fost instalată. `, button("primary", { onclick: () => location.reload() }, "Reîncarcă"));
  document.getElementById("main").append(
    ...[update, errorMessage && h("div", { role: "alert", class: "form-error" }, errorMessage), ...content].filter(Boolean),
  );
  for (const [key, value] of typed) {
    const el = app.querySelector(`[data-key="${key}"]`);
    if (el && el.value !== value) {
      el.value = value;
      el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    }
  }
  document.getElementById("main").classList.toggle("enter", !keep && path !== shownPath);
  if (!keep && path !== shownPath) shownValues.clear();
  shownPath = path;
  animateNumbers();
  if (focused) app.querySelector(`[data-key="${focused}"]`)?.focus({ preventScroll: true });
  if (keep) window.scrollTo(0, scroll);
  document.title = (NAV.find(([key]) => key === path)?.[1] ?? TITLES[path]) + " · Home - CashFlow";
}

function showError(message) {
  errorMessage = message;
  render();
  window.scrollTo(0, 0);
}
let noticeTimer;
function notify(message) {
  document.querySelector(".notice-bar")?.remove();
  clearTimeout(noticeTimer);
  const bar = h("p", { class: "notice-bar", role: "status" }, message);
  document.getElementById("main").prepend(bar);
  window.scrollTo(0, 0);
  noticeTimer = setTimeout(() => bar.remove(), 6000);
}

function navigate() {
  const { path, query } = route();
  ui = {};
  errorMessage = "";
  if (query === "new" && SECTIONS[path]) {
    ui.editing = "new";
    history.replaceState(null, "", "#/" + path);
  }
  if (path === "plan" && /^\d{4}-\d{2}$/.test(query)) ui.month = query;
  if (query.startsWith("edit=") && SECTIONS[path]) {
    ui.editing = decodeURIComponent(query.slice(5));
    history.replaceState(null, "", "#/" + path);
  }
  render();
  if (query === "fx") document.getElementById("curs-valutar")?.scrollIntoView();
  else window.scrollTo(0, 0);
}

addEventListener("hashchange", () => {
  navigate();
  (ui.editing ? document.querySelector("main form [name]") : document.getElementById("main"))?.focus({ preventScroll: true });
});
addEventListener("storage", (event) => {
  if (event.key !== PLAN_KEY && event.key !== null) return;
  load();
  ui.editing = ui.deleting = ui.candidate = null;
  render();
  notify("Planul a fost actualizat din altă fereastră.");
});
// Fundal viu: cercuri concentrice ca în cardul mare, în spatele tuturor ecranelor; doar decor.
document.body.prepend(h("div", { class: "wallpaper", "aria-hidden": "true" }, [1, 2, 3, 4, 5].map(() => h("span"))));
let renderedDay = C.today();
const newDay = () => {
  if (C.today() === renderedDay || !plan) return;
  renderedDay = C.today();
  plan = mergedPlan();
  render({ keep: true });
};
setInterval(newDay, 60000);
addEventListener("focus", newDay);
let resizeTimer;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => ui.redraw?.(), 100);
});
const checkRates = () => {
  if (document.visibilityState === "visible") checkVersion();
  if (document.visibilityState === "visible" && Date.now() - lastCheck >= FEED_INTERVAL) refreshRates();
};
document.addEventListener("visibilitychange", checkRates);
addEventListener("focus", checkVersion);
addEventListener("online", () => refreshRates());
setInterval(checkRates, FEED_INTERVAL);

// Versiunea web (https) se instalează din Edge și se actualizează singură.
if ("serviceWorker" in navigator && location.protocol !== "file:" && location.hostname !== "tauri.localhost") {
  document.head.append(h("link", { rel: "manifest", href: "manifest.webmanifest" }));
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.storage?.persist?.();
}

load();
loadBook();
// La prima pornire începe direct cu configurarea.
if (revision === null && !location.hash) history.replaceState(null, "", "#/onboarding");
navigate();
refreshRates();
