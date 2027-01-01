// Calcule, validare și cursuri, fără DOM. Sumele sunt în bani/cenți (întregi),
// cursurile din plan sunt milionimi de unitate pentru 1 EUR, iar cele BNR sunt
// milionimi de RON pentru 1 unitate.
"use strict";
(function (root) {
  const SCALE = 1000000;
  const CURRENCIES = ["RON", "EUR", "GBP", "USD"];
  const FREQUENCIES = ["weekly", "monthly", "quarterly", "yearly"];
  const CATEGORIES = [
    "Locuință",
    "Utilități",
    "Alimente",
    "Transport",
    "Personal",
    "Sănătate",
    "Vacanțe",
    "Taxe",
    "Divertisment",
    "Business",
    "Altele",
  ];
  const DEFAULT_RATES = { EUR: SCALE, RON: 5250000, GBP: 850000, USD: 1100000 };

  // ---------- date ----------
  const iso = (date) => date.toISOString().slice(0, 10);
  const isDate = (v) =>
    typeof v === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !Number.isNaN(Date.parse(v)) &&
    iso(new Date(v)) === v;
  // Ziua după ceasul local; UTC ar da "ieri" între miezul nopții și ora 3.
  const today = (now = new Date()) =>
    iso(new Date(now.getTime() - now.getTimezoneOffset() * 60000));
  function monthAt(date, offset, day = 1) {
    const [year, month] = date.split("-").map(Number);
    const last = new Date(Date.UTC(year, month + offset, 0)).getUTCDate();
    return iso(
      new Date(Date.UTC(year, month - 1 + offset, Math.min(last, day))),
    );
  }
  const dayBefore = (date) => iso(new Date(Date.parse(date) - 86400000));
  function occurrences(item, from, through) {
    const dates = [];
    const originalDay = Number(item.startDate.slice(8, 10));
    const cadence = { weekly: 0, monthly: 1, quarterly: 3, yearly: 12 }[
      item.frequency
    ];
    for (let index = 0; ; index++) {
      const date = cadence
        ? monthAt(item.startDate, index * cadence, originalDay)
        : iso(new Date(Date.parse(item.startDate) + index * 7 * 86400000));
      if (date > through || (item.endDate && date > item.endDate)) break;
      // "skip": apariții schimbate doar pentru o lună; au rândul lor separat.
      if (date >= from && !item.skip?.includes(date)) dates.push(date);
    }
    return dates;
  }
  // Aparițiile recurențelor, cu valoarea în moneda planului. O cheltuială din tranzacții cu aceeași
  // categorie în aceeași lună scade din recurență (se plătește o dată, nu de două ori).
  // shortcut: se scade în ordinea datelor, fără legătură între o tranzacție și o recurență anume; un singur ordin pentru toate.
  // O categorie bifată ca încheiată în lună ("2027-01|Utilități") nu mai are nimic de plătit: restul e economisit.
  function recurringValues(plan, from, through) {
    const closed = new Set(plan.closed);
    const base = plan.account.currency;
    const first = from.slice(0, 7) + "-01";
    const monthEnd = dayBefore(monthAt(through.slice(0, 7) + "-01", 1));
    const rows = [];
    for (const item of plan.recurring) {
      const value = convert(plan, item.amount, item.currency, base);
      for (const date of occurrences({ ...item, skip: undefined }, first, through))
        rows.push({ item, date, value, skipped: !!item.skip?.includes(date) });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date));
    const spent = new Map();
    for (const tx of plan.transactions) {
      if (tx.type !== "expense" || tx.date < first || tx.date > monthEnd) continue;
      const key = tx.date.slice(0, 7) + "|" + tx.category;
      spent.set(key, add(spent.get(key) ?? 0, convert(plan, tx.baseAmount, tx.baseCurrency, base)));
    }
    for (const row of rows) {
      if (row.item.type !== "expense" || !row.item.category) continue;
      const key = row.date.slice(0, 7) + "|" + row.item.category;
      const take = Math.min(spent.get(key) ?? 0, row.value);
      row.value = closed.has(key) ? 0 : row.value - take;
      spent.set(key, (spent.get(key) ?? 0) - take);
    }
    return rows.filter((row) => row.date >= from && !row.skipped);
  }
  // Plan față de realizat într-o lună ("2027-01"), pentru categoriile care au o recurență.
  function categoryBalance(plan, month) {
    const from = month + "-01";
    const through = dayBefore(monthAt(from, 1));
    const base = plan.account.currency;
    const rows = new Map();
    for (const item of plan.recurring) {
      if (item.type !== "expense" || !item.category) continue;
      const value = convert(plan, item.amount, item.currency, base);
      const row = rows.get(item.category) ?? { category: item.category, planned: 0, spent: 0, items: [] };
      for (const date of occurrences({ ...item, skip: undefined }, from, through)) {
        row.planned = add(row.planned, value);
        row.items.push({ date, name: item.name, amount: value, plan: true });
      }
      rows.set(item.category, row);
    }
    for (const tx of plan.transactions) {
      const row = rows.get(tx.category);
      if (!row || tx.type !== "expense" || tx.date < from || tx.date > through) continue;
      const value = convert(plan, tx.baseAmount, tx.baseCurrency, base);
      row.spent = add(row.spent, value);
      row.items.push({ date: tx.date, name: tx.description, amount: value, plan: false });
    }
    return [...rows.values()]
      .filter((row) => row.planned > 0)
      .map((row) => ({
        ...row,
        left: row.planned - row.spent,
        closed: !!plan.closed?.includes(month + "|" + row.category),
        items: row.items.sort((a, b) => a.date.localeCompare(b.date)),
      }));
  }
  const format = (date, options) =>
    new Intl.DateTimeFormat("ro-RO", { ...options, timeZone: "UTC" }).format(
      new Date(date),
    );
  const fullDate = (date) => format(date, { dateStyle: "long" });
  const monthLabel = (date, style = "long") => format(date, { month: style });

  // ---------- bani ----------
  function money(value, currency, decimals = 2) {
    return new Intl.NumberFormat("ro-RO", {
      style: "currency",
      currencyDisplay: "narrowSymbol",
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value / 100);
  }
  const validDecimal = (value, places = 2) =>
    new RegExp("^[0-9]{1,9}([.,][0-9]{1," + places + "})?$").test(value);
  function parseDecimal(value, places = 2) {
    const [whole, fraction = ""] = value.trim().replace(",", ".").split(".");
    return Number(
      BigInt(whole) * 10n ** BigInt(places) +
        BigInt(fraction.padEnd(places, "0")),
    );
  }
  function divideRounded(numerator, denominator) {
    const magnitude = numerator < 0n ? -numerator : numerator;
    const rounded = (magnitude + denominator / 2n) / denominator;
    const value = Number(numerator < 0n ? -rounded : rounded);
    if (!Number.isSafeInteger(value))
      throw new Error("Suma depășește limita acceptată.");
    return value;
  }
  function add(a, b) {
    const total = a + b;
    if (!Number.isSafeInteger(total))
      throw new Error("Totalul depășește limita acceptată.");
    return total;
  }
  function exchangePair(plan, from, to) {
    if (from === to) return { numerator: 1n, denominator: 1n };
    const source = plan.fx?.rates[from];
    const target = plan.fx?.rates[to];
    if (source && target)
      return {
        numerator: BigInt(source.value),
        denominator: BigInt(target.value),
        date: source.date < target.date ? source.date : target.date,
      };
    if (!plan.rates[to] || !plan.rates[from])
      throw new Error("Cursul valutar nu este disponibil.");
    return {
      numerator: BigInt(plan.rates[to]),
      denominator: BigInt(plan.rates[from]),
    };
  }
  function convert(plan, amount, from, to) {
    const { numerator, denominator } = exchangePair(plan, from, to);
    return divideRounded(BigInt(amount) * numerator, denominator);
  }
  function availableCurrencies(plan) {
    const live = Object.keys(plan.fx?.rates ?? {}).filter(
      (code) => !CURRENCIES.includes(code),
    );
    return [...CURRENCIES, ...live.sort()];
  }
  // O tranzacție ține minte cursul din momentul salvării.
  function snapshot(plan, tx) {
    const baseCurrency = plan.account.currency;
    const { numerator, denominator, date } = exchangePair(
      plan,
      tx.currency,
      baseCurrency,
    );
    return {
      ...tx,
      baseCurrency,
      baseAmount: divideRounded(BigInt(tx.amount) * numerator, denominator),
      exchangeRate: divideRounded(BigInt(SCALE) * numerator, denominator),
      exchangeRateDate: date,
    };
  }

  // ---------- proiecție ----------
  function project(plan, target = plan.targetDate) {
    const opening = plan.account.currentBalance;
    const currency = plan.account.currency;
    const through = dayBefore(target);
    const movements = [];
    const push = (date, amount, section, name) =>
      movements.push({ date, amount, section, name });
    for (const tx of plan.transactions) {
      if (
        tx.status === "actual" ||
        tx.date < plan.startDate ||
        tx.date > through
      )
        continue;
      const value = convert(plan, tx.baseAmount, tx.baseCurrency, currency);
      if (tx.type === "income")
        push(tx.date, value, "income", tx.description);
      else push(tx.date, -value, "expense", tx.description);
    }
    for (const { item, date, value } of recurringValues(plan, plan.startDate, through)) {
      if (item.type === "income") push(date, value, "income", item.name);
      else if (value > 0) push(date, -value, "recurring", item.name);
    }
    for (const item of plan.specials) {
      if (item.paid || item.date < plan.startDate || item.date > through)
        continue;
      const value = convert(plan, item.amount, item.currency, currency);
      push(item.date, -value, "special", item.name);
    }
    const days = new Map();
    const monthRows = new Map();
    for (const movement of movements) {
      days.set(
        movement.date,
        add(days.get(movement.date) ?? 0, movement.amount),
      );
      const month = movement.date.slice(0, 7);
      if (!monthRows.has(month)) monthRows.set(month, []);
      monthRows.get(month).push(movement);
    }
    let balance = opening;
    let minimum = opening;
    let exhaustedOn = opening <= 0 ? plan.startDate : null;
    for (const [date, net] of [...days].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      balance = add(balance, net);
      minimum = Math.min(balance, minimum);
      if (!exhaustedOn && balance <= 0) exhaustedOn = date;
    }
    const months = [];
    let rolling = opening;
    for (
      let date = monthAt(plan.startDate, 0);
      date <= through;
      date = monthAt(date, 1)
    ) {
      const rows = monthRows.get(date.slice(0, 7)) ?? [];
      const totals = { income: 0, recurring: 0, special: 0, expense: 0 };
      for (const row of rows)
        totals[row.section] = add(totals[row.section], row.amount);
      const end = Object.values(totals).reduce(add, rolling);
      months.push({
        date,
        opening: rolling,
        end,
        ...totals,
        highlights: rows
          .filter((r) => r.section === "special")
          .map((r) => r.name),
      });
      rolling = end;
    }
    const runwayDays = Math.max(
      0,
      Math.floor(
        (Date.parse(exhaustedOn ?? target) - Date.parse(plan.startDate)) /
          86400000,
      ),
    );
    return { balance, months, exhaustedOn, minimum, runwayDays, movements };
  }
  // Mișcările dintre două zile (a doua exclusă), cu totaluri și cele mai mari cheltuieli.
  function between(movements, from, to) {
    const list = movements
      .filter((m) => m.date >= from && m.date < to)
      .sort((a, b) => a.date.localeCompare(b.date));
    let income = 0;
    let out = 0;
    const names = new Map();
    for (const m of list) {
      if (m.amount >= 0) income = add(income, m.amount);
      else {
        out = add(out, -m.amount);
        names.set(m.name, add(names.get(m.name) ?? 0, -m.amount));
      }
    }
    const top = [...names].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
    return { list, income, out, top };
  }
  // Doar pentru afișare, nu se salvează: planul fără banii protejați de obiective.
  function withoutProtected(plan) {
    const kept = assess(plan).protectedAmount;
    return { ...plan, account: { ...plan.account, currentBalance: plan.account.currentBalance - kept }, goals: [] };
  }
  // Toate cheltuielile din luna zilei date, și cele deja făcute.
  function monthExpenses(plan, day) {
    const from = day.slice(0, 7) + "-01";
    const through = dayBefore(monthAt(from, 1));
    const inMonth = (date) => date >= from && date <= through;
    const list = [];
    const push = (date, name, amount, currency, done) =>
      list.push({ date, name, amount: convert(plan, amount, currency, plan.account.currency), done });
    for (const tx of plan.transactions)
      if (tx.type === "expense" && inMonth(tx.date))
        push(tx.date, tx.description, tx.baseAmount, tx.baseCurrency, tx.status === "actual");
    for (const { item, date, value } of recurringValues(plan, from, through))
      if (item.type === "expense") list.push({ date, name: item.name, amount: value, done: false });
    for (const item of plan.specials)
      if (inMonth(item.date)) push(item.date, item.name, item.amount, item.currency, item.paid);
    let income = 0;
    const earn = (amount, currency) => (income = add(income, convert(plan, amount, currency, plan.account.currency)));
    for (const tx of plan.transactions) if (tx.type === "income" && inMonth(tx.date)) earn(tx.baseAmount, tx.baseCurrency);
    for (const item of plan.recurring)
      if (item.type === "income") for (let i = occurrences(item, from, through).length; i > 0; i--) earn(item.amount, item.currency);
    list.sort((a, b) => a.date.localeCompare(b.date));
    let total = 0;
    let ahead = 0;
    for (const row of list) {
      total = add(total, row.amount);
      if (!row.done && row.date >= day) ahead = add(ahead, row.amount);
    }
    return { from, through, list, total, ahead, income };
  }
  // Planul văzut în ziua dată: ce avea termen până atunci este deja în sold. Doar pentru afișare.
  // shortcut: ce e planificat se consideră plătit la dată; o confirmare per plată dacă nu ajunge.
  function asOf(plan, day = today()) {
    const last = dayBefore(dayBefore(plan.targetDate));
    const through = day < last ? day : last;
    if (through < plan.startDate) return plan;
    const startDate = iso(new Date(Date.parse(through) + 86400000));
    let balance = plan.account.currentBalance;
    for (const movement of project(plan, startDate).movements) balance = add(balance, movement.amount);
    // "Efectuată" din ziua soldului sau dinainte este deja în sold.
    for (const tx of plan.transactions)
      if (tx.status === "actual" && tx.date > plan.startDate && tx.date <= through)
        balance = add(balance, (tx.type === "income" ? 1 : -1) * convert(plan, tx.baseAmount, tx.baseCurrency, plan.account.currency));
    return { ...plan, startDate, account: { ...plan.account, currentBalance: balance } };
  }
  // Lunile dinaintea celei de azi, de la începutul planului sau de la cea mai veche tranzacție; cele mai noi primele.
  // shortcut: cel mult 36 de luni în listă; o filtrare pe an dacă istoricul crește.
  function pastMonths(plan, day = today()) {
    const current = day.slice(0, 7);
    const first = [plan.startDate, ...plan.transactions.map((t) => t.date)].reduce((a, b) => (b < a ? b : a)).slice(0, 7);
    const months = [];
    for (let m = first; m < current; m = monthAt(m + "-01", 1).slice(0, 7)) months.push(m);
    return months.reverse().slice(0, 36);
  }
  const addDays = (date, days) => iso(new Date(Date.parse(date) + days * 86400000));
  // Tot ce intră într-o lună ("2027-01"), cu rândul din care vine.
  function monthEntries(plan, month) {
    const from = month + "-01";
    const through = dayBefore(monthAt(from, 1));
    const rows = [];
    const push = (section, item, date, name, type, amount, currency, category) =>
      rows.push({ section, id: item.id, date, name, type, category, done: item.status === "actual" || item.paid === true, amount: convert(plan, amount, currency, plan.account.currency) });
    for (const tx of plan.transactions)
      if (tx.date >= from && tx.date <= through) push("transactions", tx, tx.date, tx.description, tx.type, tx.baseAmount, tx.baseCurrency, tx.category);
    for (const { item, date, value } of recurringValues(plan, from, through))
      rows.push({ section: "recurring", id: item.id, date, name: item.name, type: item.type, category: item.category ?? "Fără categorie", done: false, amount: value });
    for (const item of plan.specials)
      if (item.date >= from && item.date <= through) push("special-expenses", item, item.date, item.name, "expense", item.amount, item.currency, "Cheltuieli speciale");
    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }
  // Cât s-a cheltuit pe fiecare categorie în lunile date, cele mai mari primele.
  // Luna de azi numără doar ce s-a întâmplat până azi; restul e în plan, nu cheltuit.
  function spendingByCategory(plan, months, day = today()) {
    const current = day.slice(0, 7);
    const totals = new Map();
    for (const month of months)
      for (const r of monthEntries(plan, month))
        if (r.type === "expense" && (month !== current || r.done || r.date <= day)) totals.set(r.category, (totals.get(r.category) ?? 0) + r.amount);
    return [...totals].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
  }
  // O singură apariție a unei recurențe devine tranzacție proprie, editabilă separat.
  function detach(plan, id, date, newId) {
    const item = plan.recurring.find((r) => r.id === id);
    const entry = snapshot(plan, { id: newId, accountId: plan.account.id, type: item.type, amount: item.amount, currency: item.currency, date, category: item.category ?? "Altele", description: item.name, status: "planned" });
    return {
      ...plan,
      recurring: plan.recurring.map((r) => (r.id === id ? { ...r, skip: [...(r.skip ?? []), date] } : r)),
      transactions: [...plan.transactions, entry],
    };
  }
  function assess(plan, day = today()) {
    const projection = project(plan);
    // Plăți puse deoparte: până la finalul lunii și cel puțin 7 zile înainte.
    const anchor = plan.startDate <= addDays(day, 1) ? day : plan.startDate;
    const monthEnd = dayBefore(monthAt(anchor.slice(0, 7) + "-01", 1));
    const dueUntil = monthEnd > addDays(anchor, 7) ? monthEnd : addDays(anchor, 7);
    let due = 0;
    for (const movement of projection.movements)
      if (movement.amount < 0 && movement.date <= dueUntil) due = add(due, -movement.amount);
    const protectedAmount = plan.goals.reduce(
      (total, goal) =>
        add(
          total,
          convert(
            plan,
            goal.protectedAmount,
            goal.currency,
            plan.account.currency,
          ),
        ),
      0,
    );
    // Banii de acum, fără obiectiv și fără plățile apropiate. Veniturile neîncasate nu cresc suma;
    // o problemă mai târziu (cu tot cu ce urmează să vină) o poate doar micșora.
    const inHand = add(add(plan.account.currentBalance, -protectedAmount), -due);
    const later = plan.ongoing
      ? add(projection.minimum, -protectedAmount)
      : Math.min(add(projection.balance, -protectedAmount), projection.minimum);
    const margin = Math.min(inHand, later);
    const liquidityShortfall = Math.max(0, -projection.minimum);
    const status =
      margin < 0
        ? "deficit"
        : projection.exhaustedOn ||
            margin < Math.max(1, Math.ceil(protectedAmount / 10))
          ? "warning"
          : "healthy";
    return {
      ...projection,
      protectedAmount,
      margin,
      inHand,
      due,
      dueUntil,
      liquidityShortfall,
      status,
    };
  }
  function withScenario(plan, scenario) {
    if (scenario.date < plan.startDate || scenario.date >= plan.targetDate)
      throw new Error("Alege o lună din perioada planului.");
    const transactions = [
      { type: "income", amount: scenario.temporaryIncome },
      { type: "expense", amount: scenario.temporaryExpense },
    ]
      .filter((row) => row.amount > 0)
      .map((row) =>
        snapshot(plan, {
          ...row,
          id: scenario.id + "-" + row.type,
          accountId: plan.account.id,
          currency: scenario.currency,
          date: scenario.date,
          category: "Altele",
          description: scenario.name,
          status: "planned",
        }),
      );
    return {
      ...plan,
      transactions: [...plan.transactions, ...transactions],
    };
  }

  // ---------- plan fără dată de final ----------
  const HORIZON = 12; // luni
  // Ținta se mută odată cu ziua curentă.
  const roll = (plan, day = today()) =>
    plan.ongoing
      ? { ...plan, targetDate: monthAt(day, HORIZON, Number(day.slice(8))) }
      : plan;
  const makeEmpty = (day = today()) =>
    roll(
      {
        account: { id: "main", userId: "local", name: "Cont principal", currency: "RON", currentBalance: 0 },
        startDate: day,
        ongoing: true,
        transactions: [],
        recurring: [],
        specials: [],
        goals: [],
        rates: { ...DEFAULT_RATES },
        categories: [...CATEGORIES],
        demo: false,
        theme: "light",
      },
      day,
    );

  // ---------- cursuri BNR ----------
  const isCode = (v) => typeof v === "string" && /^[A-Z]{3}$/.test(v);
  function validBook(book) {
    return Boolean(
      book &&
        isDate(book.date) &&
        book.rates &&
        Object.entries(book.rates).every(
          ([code, q]) =>
            isCode(code) &&
            q &&
            isDate(q.date) &&
            Number.isInteger(q.value) &&
            q.value > 0 &&
            q.value <= 1e10,
        ) &&
        CURRENCIES.every((code) => book.rates[code]) &&
        book.rates.RON.value === SCALE,
    );
  }
  function normalizeBnr(payload) {
    if (!payload || payload.quote !== "RON" || !isDate(payload.date))
      throw new Error("Răspuns CursBnr.ro neașteptat.");
    const { date } = payload;
    const rates = {};
    for (const [key, amount] of Object.entries(payload.rates || {})) {
      const match = /^(100)?([A-Z]{3})$/.exec(key);
      if (!match || !(amount > 0 && amount <= 10000)) continue;
      const [, pack, code] = match;
      if (["RON", "XAU", "XDR"].includes(code)) continue;
      const value = divideRounded(
        BigInt(Math.round(amount * SCALE)),
        pack ? 100n : 1n,
      );
      if (value > 0 && (!rates[code] || pack)) rates[code] = { date, value };
    }
    rates.RON = { date, value: SCALE };
    const book = { date, rates };
    if (!validBook(book)) throw new Error("Răspuns CursBnr.ro incomplet.");
    return book;
  }
  // Pentru fiecare monedă rămâne cea mai nouă cotație cunoscută.
  function mergeFx(previous, received) {
    if (!previous) return received;
    if (!received) return previous;
    const rates = { ...previous.rates };
    for (const [code, quote] of Object.entries(received.rates))
      if (!rates[code] || quote.date >= rates[code].date) rates[code] = quote;
    return {
      date: previous.date > received.date ? previous.date : received.date,
      rates,
    };
  }

  // ---------- validare ----------
  const invalid = () => {
    throw new Error("Datele planului sunt invalide sau incompatibile.");
  };
  const check = (ok, value) => (ok ? value : invalid());
  const object = (v) => (v && typeof v === "object" ? v : invalid());
  const id = (v) =>
    check(typeof v === "string" && v.length >= 1 && v.length <= 128, v);
  const name = (v) =>
    check(typeof v === "string" && v.length >= 1 && v.length <= 100, v);
  const minor = (v) => check(Number.isSafeInteger(v) && v >= 0, v);
  const code = (v) => check(isCode(v), v);
  const date = (v) =>
    check(isDate(v) && v >= "1900-01-01" && v <= "2100-12-31", v);
  const oneOf = (v, values) => check(values.includes(v), v);
  const list = (v, map) =>
    Array.isArray(v) ? v.map((item) => map(object(item))) : invalid();
  const entry = (v) => ({
    id: id(v.id),
    amount: minor(v.amount),
    currency: code(v.currency),
  });

  // Întoarce o copie curată a planului sau aruncă o eroare.
  function decodePlan(value) {
    const p = object(value);
    const account = object(p.account);
    const rates = {};
    for (const [key, rate] of Object.entries(object(p.rates)))
      rates[code(key)] = check(
        Number.isInteger(rate) && rate > 0 && rate <= 1e10,
        rate,
      );
    check(CURRENCIES.every((c) => rates[c]));
    const plan = {
      account: {
        id: id(account.id),
        userId: id(account.userId),
        name: name(account.name),
        currency: code(account.currency),
        currentBalance: minor(account.currentBalance),
      },
      startDate: date(p.startDate),
      ongoing: p.ongoing === undefined ? undefined : check(typeof p.ongoing === "boolean", p.ongoing),
      targetDate: date(p.targetDate),
      transactions: list(p.transactions, (t) => ({
        ...entry(t),
        accountId: id(t.accountId),
        type: oneOf(t.type, ["income", "expense"]),
        category: name(t.category),
        description: name(t.description),
        date: date(t.date),
        status: oneOf(t.status, ["actual", "planned"]),
        exchangeRate: minor(t.exchangeRate),
        exchangeRateDate:
          t.exchangeRateDate === undefined
            ? undefined
            : date(t.exchangeRateDate),
        baseAmount: minor(t.baseAmount),
        baseCurrency: code(t.baseCurrency),
      })),
      recurring: list(p.recurring, (r) => {
        const item = {
          ...entry(r),
          name: name(r.name),
          type: oneOf(r.type, ["income", "expense"]),
          frequency: oneOf(r.frequency, FREQUENCIES),
          startDate: date(r.startDate),
          endDate: r.endDate === undefined ? undefined : date(r.endDate),
          category: r.category === undefined ? undefined : name(r.category),
          skip: r.skip === undefined ? undefined : Array.isArray(r.skip) ? r.skip.map(date) : invalid(),
        };
        check(!item.endDate || item.endDate >= item.startDate);
        return item;
      }),
      specials: list(p.specials, (s) => ({
        ...entry(s),
        name: name(s.name),
        date: date(s.date),
        category: name(s.category),
        paid: check(typeof s.paid === "boolean", s.paid),
      })),
      goals: list(p.goals, (g) => ({
        id: id(g.id),
        name: name(g.name),
        currency: code(g.currency),
        protectedAmount: minor(g.protectedAmount),
        targetDate: date(g.targetDate),
      })),
      rates,
      fx: p.fx === undefined ? undefined : check(validBook(p.fx), p.fx),
      categories: Array.isArray(p.categories)
        ? [...new Set([...p.categories.map(name), ...CATEGORIES.filter((c) => c === "Utilități")])]
        : invalid(),
      closed: p.closed === undefined ? undefined : Array.isArray(p.closed) ? p.closed.map(name) : invalid(),
      demo: check(typeof p.demo === "boolean", p.demo),
      theme: oneOf(p.theme, ["light", "dark"]),
    };
    check(plan.startDate < plan.targetDate);
    return plan;
  }
  // Schema plus dovada că toate calculele se pot face.
  function validatePlan(value) {
    const plan = decodePlan(value);
    try {
      assess(plan);
      for (const goal of plan.goals)
        if (goal.targetDate !== plan.targetDate)
          project(plan, goal.targetDate);
    } catch {
      invalid();
    }
    return plan;
  }
  // Un fișier adus din afară este verificat mai strict, înainte de a calcula.
  function readBackup(text, now = new Date()) {
    let plan;
    try {
      const data = JSON.parse(text);
      // Copiile din versiunea cu server au planul într-un înveliș.
      plan = decodePlan(data?.app === "home-cashflow" ? data.plan : data);
    } catch {
      throw new Error("Fișierul nu este o copie Home - CashFlow validă.");
    }
    const lists = [
      plan.transactions,
      plan.recurring,
      plan.specials,
      plan.goals,
    ];
    if (lists.some((l) => l.length > 5000))
      throw new Error("Fișierul are prea multe înregistrări.");
    if (lists.some((l) => new Set(l.map((i) => i.id)).size !== l.length))
      throw new Error("Fișierul are identificatori duplicați.");
    const limit = monthAt(plan.startDate, 132);
    if ([plan, ...plan.goals].some((i) => i.targetDate > limit))
      throw new Error("Perioada din fișier depășește 10 ani.");
    // Un curs „din viitor” ar bloca cursurile reale.
    if (plan.fx && plan.fx.date > today(new Date(now.getTime() + 86400000)))
      plan.fx = undefined;
    return validatePlan(plan);
  }

  const api = {
    SCALE,
    CURRENCIES,
    FREQUENCIES,
    CATEGORIES,
    DEFAULT_RATES,
    isDate,
    today,
    monthAt,
    dayBefore,
    occurrences,
    fullDate,
    monthLabel,
    money,
    validDecimal,
    parseDecimal,
    exchangePair,
    convert,
    availableCurrencies,
    snapshot,
    project,
    assess,
    between, withoutProtected, categoryBalance, monthEntries, pastMonths, spendingByCategory, detach, asOf, monthExpenses,
    withScenario,
    validBook,
    normalizeBnr,
    mergeFx,
    decodePlan,
    validatePlan,
    readBackup,
    makeEmpty,
    roll,
  };
  if (typeof module === "object") module.exports = api;
  else root.Core = api;
})(this);
