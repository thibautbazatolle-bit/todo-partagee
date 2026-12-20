import { CONFIG } from "./config.js";
import { parse, norm, iso, addDays } from "./parse.js";

/* ================================================================ outils */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => iso(new Date());
const dateOf = (s) => new Date(s + "T12:00:00");
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
const PALETTE = ["#ff6b4a", "#7c5cff", "#19b394", "#f5b700", "#2f9bff", "#ff4fa3", "#8a9a1b", "#5b6b7f"];
const MIC = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`;

const store = {
  get(k, def) { try { const v = localStorage.getItem("duo:" + k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem("duo:" + k, JSON.stringify(v)); } catch {} },
};

/* ================================================================ état */
const S = {
  taches: store.get("taches", {}),      // id -> tâche
  evts: store.get("evts", {}),          // id -> événement
  cadeaux: store.get("cadeaux", {}),    // id -> idée cadeau (privée : visible seulement par son auteur)
  membres: store.get("membres", []),    // [{email, prenom, couleur, admin}]
  outbox: store.get("outbox", []),      // ["t:<id>", "e:<id>"] : lignes à envoyer
  since: { c: null, ...store.get("since", { t: null, e: null }) },
  session: store.get("session", null),
  prefs: store.get("prefs", { sons: true, filtre: "tous", acteur: null, showDone: false }),
  access: store.get("access", "?"),     // "?" inconnu, "oui", "non"
  tab: "taches",
  histo: { qui: "tous", jours: 30 },
  draft: { text: "", date: null, acteur: undefined, manualDate: false, manualActeur: false },
  cal: { month: today().slice(0, 7), sel: today() },
  sync: { state: "off", msg: "" },
};

function save() {
  store.set("taches", S.taches); store.set("evts", S.evts); store.set("cadeaux", S.cadeaux); store.set("membres", S.membres); store.set("outbox", S.outbox);
  store.set("since", S.since); store.set("session", S.session); store.set("prefs", S.prefs); store.set("access", S.access);
}

const me = () => (S.session?.email || "").toLowerCase();
const member = (email) => S.membres.find((m) => m.email === email);
const nameOf = (email) => (email === null ? "Nous deux" : member(email)?.prenom || (email || "").split("@")[0] || "?");
const colorOf = (email) => member(email)?.couleur || "#a79fb5";
const myColor = () => member(me())?.couleur || PALETTE[0];
const others = () => S.membres.filter((m) => m.email !== me());
function avatar(email, size = "") {
  if (email === null || email === undefined) {
    const [a, b] = S.membres;
    return `<span class="av duo ${size}" style="--c1:${a?.couleur || PALETTE[0]};--c2:${b?.couleur || PALETTE[1]}" title="Nous deux"></span>`;
  }
  return `<span class="av ${size}" style="--c:${colorOf(email)}" title="${esc(nameOf(email))}">${esc(nameOf(email).slice(0, 1).toUpperCase())}</span>`;
}

/* ================================================================ Supabase (API REST, sans dépendance) */
const SB = {
  async raw(path, { method = "GET", body, token, headers = {} } = {}) {
    const h = { apikey: CONFIG.SUPABASE_ANON_KEY, "Content-Type": "application/json", ...headers };
    if (token) h.Authorization = "Bearer " + token;
    const r = await fetch(CONFIG.SUPABASE_URL.replace(/\/$/, "") + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    const txt = await r.text();
    let data = null; try { data = txt ? JSON.parse(txt) : null; } catch { data = txt; }
    if (!r.ok) { const e = new Error((data && (data.msg || data.message || data.error_description || data.error)) || `Erreur ${r.status}`); e.status = r.status; throw e; }
    return data;
  },
  setSession(d) {
    S.session = { access_token: d.access_token, refresh_token: d.refresh_token,
      expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (+d.expires_in || 3600), email: (d.user?.email || S.session?.email || "").toLowerCase() };
    save();
  },
  async token() {
    if (!S.session) throw new Error("non connecté");
    if (S.session.expires_at - 60 < Date.now() / 1000) {
      const d = await SB.raw("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: S.session.refresh_token } });
      SB.setSession(d);
    }
    return S.session.access_token;
  },
  async api(path, opts = {}) { return SB.raw(path, { ...opts, token: await SB.token() }); },
  sendCode: (email) => SB.raw(`/auth/v1/otp?redirect_to=${encodeURIComponent(location.origin + location.pathname)}`, { method: "POST", body: { email, create_user: true } }),
  async verify(email, token) {
    let lastErr;
    for (const type of ["email", "signup", "magiclink"]) { // le type dépend du modèle d'e-mail reçu
      try { const d = await SB.raw("/auth/v1/verify", { method: "POST", body: { type, email, token } }); SB.setSession(d); return; } catch (e) { lastErr = e; }
    }
    throw lastErr;
  },
  async login(email, password) { const d = await SB.raw("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } }); SB.setSession(d); },
  setPassword: (password) => SB.api("/auth/v1/user", { method: "PUT", body: { password } }),
};

const TCOLS = ["id", "titre", "echeance", "acteur", "fait", "fait_le", "fait_par", "range", "supprime"];
const ECOLS = ["id", "titre", "date", "heure", "couleur", "note", "supprime"];
const CCOLS = ["id", "idee", "pour", "supprime"]; // cree_par est posé par le serveur (e-mail du compte connecté)
const pick = (o, cols) => Object.fromEntries(cols.map((c) => [c, o[c] ?? (c === "fait" || c === "supprime" || c === "range" ? false : null)]));

/* ================================================================ synchronisation */
let syncing = false, again = false;
async function sync() {
  if (!S.session) return setSync(S.outbox.length ? "pending" : "off", "Non connecté");
  if (!navigator.onLine) return setSync(S.outbox.length ? "pending" : "ok", "Hors ligne : les changements partiront au retour du réseau");
  if (syncing) { again = true; return; }
  syncing = true;
  try {
    // 1. qui a accès ?
    const membres = await SB.api("/rest/v1/todo_membres?select=email,prenom,couleur,admin&order=ajoute_le");
    const wasAccess = S.access;
    S.membres = membres;
    S.access = membres.some((m) => m.email === me()) ? "oui" : "non";
    if (S.access === "non") { save(); setSync("err", "Ce compte n'a pas encore accès"); if (wasAccess !== "non") render(); return; }

    // 2. envoi des changements faits ici
    while (S.outbox.length) {
      const batch = [...S.outbox];
      const t = [], e = [], c = [];
      for (const k of batch) {
        const [kind, id] = [k[0], k.slice(2)];
        if (kind === "t" && S.taches[id]) t.push(pick(S.taches[id], TCOLS));
        if (kind === "e" && S.evts[id]) e.push(pick(S.evts[id], ECOLS));
        if (kind === "c" && S.cadeaux[id]) c.push(pick(S.cadeaux[id], CCOLS));
      }
      const opts = { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" } };
      if (t.length) await SB.api("/rest/v1/todo_taches?on_conflict=id", { ...opts, body: t });
      if (e.length) await SB.api("/rest/v1/todo_evenements?on_conflict=id", { ...opts, body: e });
      if (c.length) await SB.api("/rest/v1/todo_cadeaux?on_conflict=id", { ...opts, body: c });
      S.outbox = S.outbox.filter((k) => !batch.includes(k));
      save();
    }

    // 3. réception des changements de l'autre (incrémental, avec 1 min de recouvrement)
    let changed = false;
    for (const [k, table, map] of [["t", "todo_taches", S.taches], ["e", "todo_evenements", S.evts], ["c", "todo_cadeaux", S.cadeaux]]) {
      let q = `/rest/v1/${table}?select=*&order=maj_le.asc&limit=2000`;
      if (S.since[k]) q += `&maj_le=gt.${encodeURIComponent(new Date(Date.parse(S.since[k]) - 60000).toISOString())}`;
      else q += "&supprime=is.false";
      const rows = await SB.api(q);
      for (const r of rows) {
        if (S.outbox.includes(`${k}:${r.id}`)) continue; // modifié ici entre-temps : on garde la version locale
        const cur = map[r.id];
        if (r.supprime) { if (cur) { delete map[r.id]; changed = true; } continue; }
        if (!cur || cur.maj_le !== r.maj_le) { map[r.id] = r; changed = true; }
      }
      if (rows.length) S.since[k] = rows.at(-1).maj_le;
    }
    save();
    setSync("ok", "Synchronisé à " + new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }));
    if (changed || wasAccess !== "oui") softRender();
  } catch (err) {
    if (err.status === 401 || /JWT|refresh token/i.test(err.message)) { S.session = null; save(); render(); }
    else if (/row-level security/i.test(err.message)) { S.access = "non"; save(); }
    setSync("err", "Synchro impossible : " + frErr(err.message));
  } finally {
    syncing = false;
    if (again) { again = false; setTimeout(sync, 300); }
  }
}
function setSync(state, msg) {
  S.sync = { state, msg };
  const dot = $("#sync-dot"); dot.className = "sync-dot " + state; dot.title = msg; dot.setAttribute("aria-label", msg);
  if (S.tab === "reglages" && !document.activeElement?.matches("input")) renderReglages();
}
let syncT;
function queue(key) {
  if (!S.outbox.includes(key)) S.outbox.push(key);
  save(); setSync("pending", "En attente d'envoi");
  clearTimeout(syncT); syncT = setTimeout(sync, 400);
}

/* ================================================================ modifications locales */
function putTache(t) { t.maj_le = new Date().toISOString(); S.taches[t.id] = t; queue("t:" + t.id); }
function putCadeau(c) { c.maj_le = new Date().toISOString(); S.cadeaux[c.id] = c; queue("c:" + c.id); }
function putEvt(e) { e.maj_le = new Date().toISOString(); S.evts[e.id] = e; queue("e:" + e.id); }

function addTache({ titre, echeance = null, acteur = null }) {
  const t = { id: uuid(), titre, echeance, acteur, fait: false, fait_le: null, supprime: false, cree_par: me(), cree_le: new Date().toISOString() };
  putTache(t);
  return t;
}
function setFait(t, fait) { putTache({ ...t, fait, fait_le: fait ? new Date().toISOString() : null, fait_par: fait ? me() || null : null, range: false }); }
function delTache(t) {
  putTache({ ...t, supprime: true });
  const saved = { ...t };
  toast(`Supprimée : ${t.titre}`, { undo: () => { putTache({ ...saved, supprime: false }); softRender(); } });
}

/* ================================================================ effets : son, vibration, confettis */
let actx;
function sound(kind = "pop") {
  if (!S.prefs.sons) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const now = actx.currentTime;
    const notes = kind === "fete" ? [523, 659, 784, 1047] : kind === "undo" ? [500, 380] : [660, 990];
    notes.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = "triangle"; o.frequency.value = f;
      const t0 = now + i * (kind === "fete" ? 0.09 : 0.06);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
      o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + 0.2);
    });
  } catch {}
}
const buzz = (ms = 12) => { try { navigator.vibrate?.(ms); } catch {} };
function confetti(x, y, n = 16, spread = 90) {
  const fx = $("#fx");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (let i = 0; i < n; i++) {
    const p = document.createElement("i");
    p.style.left = x + "px"; p.style.top = y + "px"; p.style.background = PALETTE[i % PALETTE.length];
    if (i % 3 === 0) p.style.borderRadius = "50%";
    fx.appendChild(p);
    const a = Math.random() * Math.PI * 2, d = spread * (0.4 + Math.random() * 0.8);
    p.animate([
      { transform: "translate(-50%,-50%) rotate(0)", opacity: 1 },
      { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d + 30}px)) rotate(${Math.random() * 540}deg)`, opacity: 0 },
    ], { duration: 650 + Math.random() * 400, easing: "cubic-bezier(.2,.8,.3,1)" }).onfinish = () => p.remove();
  }
}

/* ================================================================ toast */
let toastT;
function toast(msg, { undo, ms = 3200 } = {}) {
  const t = $("#toast");
  t.innerHTML = `<span class="msg">${esc(msg)}</span>${undo ? `<button>Annuler</button>` : ""}`;
  if (undo) t.querySelector("button").onclick = () => { undo(); sound("undo"); t.className = "toast"; };
  t.className = "toast show";
  clearTimeout(toastT); toastT = setTimeout(() => (t.className = "toast"), undo ? 4500 : ms);
}

/* ================================================================ dates lisibles */
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
function relDays(d) { return Math.round((dateOf(d) - dateOf(today())) / 86400000); }
function fmtDue(d) {
  if (!d) return "";
  const n = relDays(d);
  if (n === 0) return "Aujourd'hui";
  if (n === 1) return "Demain";
  if (n === -1) return "Hier";
  if (n > 1 && n < 7) return JOURS[dateOf(d).getDay()];
  return dateOf(d).toLocaleDateString("fr-FR", { day: "numeric", month: "short", ...(dateOf(d).getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
}
const fmtLong = (d) => dateOf(d).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });

/* ================================================================ rendu général */
const main = $("#main");
function render() {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === S.tab));
  if (S.tab === "taches") renderTaches();
  else if (S.tab === "agenda") renderAgenda();
  else if (S.tab === "historique") renderHistorique();
  else if (S.tab === "cadeaux") renderCadeaux();
  else renderReglages();
}
// re-rendu qui ne casse pas une saisie en cours
function softRender() {
  if (S.tab === "taches") { renderHello(); renderList(); renderChips(); }
  else if (S.tab === "agenda") renderAgenda();
  else if (S.tab === "historique") renderHistorique();
  else if (S.tab === "cadeaux") renderGiftList();
  else if (!document.activeElement?.matches("input")) renderReglages();
}

function accessBanner() {
  if (!S.session) return `<div class="banner">Vos tâches sont gardées sur ce téléphone. <button data-act="goto-reglages">Connectez-vous</button> pour les partager.</div>`;
  if (S.access === "non") return `<div class="banner">Ce compte (${esc(me())}) n'a pas encore accès. Demandez à la personne qui gère l'app de vous ajouter dans <b>Réglages › Membres</b>.</div>`;
  return "";
}

/* ================================================================ onglet Tâches */
function visibleTaches() {
  const f = S.prefs.filtre;
  return Object.values(S.taches).filter((t) => !t.supprime && (f === "tous" || t.acteur === f || (t.acteur === null && f !== "tous")));
}

function renderTaches() {
  main.innerHTML = `
    <div id="hello"></div>
    ${accessBanner()}
    <form class="add" id="add-form" autocomplete="off">
      <div class="add-label">Nouvelle tâche</div>
      <div class="add-row">
        <input id="add-input" class="input" placeholder="Ajouter une tâche…" enterkeyhint="done" value="${esc(S.draft.text)}" aria-label="Nouvelle tâche">
        ${SR ? `<button type="button" class="round mic" data-act="voice-task" aria-label="Dicter une tâche">${MIC}</button>` : ""}
        <button type="submit" class="round go" id="add-go" aria-label="Ajouter" ${S.draft.text.trim() ? "" : "disabled"}>↑</button>
      </div>
      <div id="listening" class="listening" hidden></div>
      <div class="opts" id="chips"></div>
    </form>
    <div class="list-head"><h2>À faire</h2><span class="n" id="todo-n"></span></div>
    <div class="seg" id="seg"></div>
    <div id="tlist"></div>`;
  renderHello(); renderChips(); renderList();
  const inp = $("#add-input");
  inp.addEventListener("input", () => { S.draft.text = inp.value; $("#add-go").disabled = !inp.value.trim(); applyParse(); });
  $("#add-form").addEventListener("submit", (e) => { e.preventDefault(); submitDraft(); });
}

function renderHello() {
  const el = $("#hello"); if (!el) return;
  const list = Object.values(S.taches).filter((t) => !t.supprime);
  const t0 = today();
  const late = list.filter((t) => !t.fait && t.echeance && t.echeance < t0).length;
  const dueToday = list.filter((t) => !t.fait && t.echeance === t0).length;
  const doneToday = list.filter((t) => t.fait && t.fait_le && iso(new Date(t.fait_le)) === t0).length;
  const total = dueToday + late + doneToday;
  const h = new Date().getHours();
  const hi = h < 6 ? "Bonne nuit" : h < 12 ? "Bonjour" : h < 18 ? "Bon après-midi" : "Bonsoir";
  const nm = member(me())?.prenom;
  let sub;
  if (!list.some((t) => !t.fait)) sub = "Tout est fait. Profitez-en ☀️";
  else if (!dueToday && !late) sub = doneToday ? `${doneToday} tâche${doneToday > 1 ? "s" : ""} faite${doneToday > 1 ? "s" : ""} aujourd'hui, rien d'urgent.` : "Rien d'urgent aujourd'hui.";
  else sub = [dueToday && `${dueToday} pour aujourd'hui`, late && `${late} en retard`].filter(Boolean).join(" · ") + (doneToday ? ` · ${doneToday} faite${doneToday > 1 ? "s" : ""} 💪` : "");
  el.innerHTML = `<div class="hello"><h1>${hi}${nm ? " " + esc(nm) : ""}</h1><p>${sub}</p>
    ${total ? `<div class="progress" aria-label="Avancement du jour"><i style="width:${Math.round((doneToday / total) * 100)}%"></i></div>` : ""}</div>`;
}

function chipDate(val, label) {
  return `<button type="button" class="chip ${S.draft.date === val ? "on" : ""}" data-act="draft-date" data-v="${val ?? ""}">${label}</button>`;
}
function renderChips() {
  const el = $("#chips"); if (!el) return;
  const d = S.draft, t0 = today(), t1 = iso(addDays(new Date(), 1));
  const custom = d.date && d.date !== t0 && d.date !== t1;
  const actors = [null, ...S.membres.map((m) => m.email)];
  const who = actors.map((a) => {
    const on = (d.acteur === undefined ? S.prefs.acteur : d.acteur) === a;
    return `<button type="button" class="chip ${on ? "on" : ""}" style="--c:${a === null ? "var(--ink)" : colorOf(a)}${a === null ? ";--fg:var(--bg)" : ""}" data-act="draft-acteur" data-v="${a ?? ""}">${avatar(a)}${esc(a === me() ? "Moi" : a === null ? "Nous deux" : nameOf(a))}</button>`;
  }).join("");
  el.innerHTML = `<div class="opt"><span class="opt-l">Pour</span><div class="opt-c">${who}</div></div>
    <div class="opt"><span class="opt-l">Quand</span><div class="opt-c">
      ${chipDate(null, "Aucune")}${chipDate(t0, "Aujourd'hui")}${chipDate(t1, "Demain")}
      <span class="chip ${custom ? "on" : ""}">📅 ${custom ? esc(fmtDue(d.date)) : "Date"}<input type="date" id="draft-pick" value="${custom ? d.date : ""}" aria-label="Choisir une date"></span>
    </div></div>`;
  $("#draft-pick").addEventListener("change", (e) => { S.draft.date = e.target.value || null; S.draft.manualDate = true; renderChips(); });

  const seg = $("#seg");
  if (seg) {
    const opts = [["tous", "Tout"], ...S.membres.map((m) => [m.email, m.email === me() ? "Pour moi" : `Pour ${m.prenom || nameOf(m.email)}`])];
    seg.innerHTML = S.membres.length > 1 ? opts.map(([v, l]) => `<button class="${S.prefs.filtre === v ? "on" : ""}" data-act="filtre" data-v="${esc(v)}">${esc(l)}</button>`).join("") : "";
  }
}

function applyParse() {
  const p = parse(S.draft.text, { members: S.membres, me: me(), withTime: false });
  if (!S.draft.manualDate) S.draft.date = p.date;
  if (!S.draft.manualActeur) S.draft.acteur = p.acteur;
  renderChips();
  return p;
}

function submitDraft() {
  const p = parse(S.draft.text, { members: S.membres, me: me(), withTime: false });
  const titre = (p.titre || S.draft.text).trim();
  if (!titre) return;
  const acteur = S.draft.acteur === undefined ? S.prefs.acteur : S.draft.acteur;
  const t = addTache({ titre, echeance: S.draft.date, acteur });
  justAdded = t.id;
  S.draft = { text: "", date: null, acteur: undefined, manualDate: false, manualActeur: false };
  const inp = $("#add-input"); inp.value = ""; $("#add-go").disabled = true;
  sound(); buzz(8);
  renderHello(); renderChips(); renderList();
  return t;
}

let justAdded = null;
function taskHTML(t) {
  const c = t.acteur ? colorOf(t.acteur) : "var(--accent)";
  const n = t.echeance ? relDays(t.echeance) : null;
  const dueCls = t.fait ? "" : n < 0 ? "late" : n === 0 ? "today" : "";
  const meta = [
    t.echeance ? `<span class="due ${dueCls}">${esc(fmtDue(t.echeance))}</span>` : "",
    S.membres.length > 1 ? `<span>${avatar(t.acteur)}</span>` : "",
    t.fait && t.fait_le ? `<span>fait ${esc(fmtDue(iso(new Date(t.fait_le))).toLowerCase())}</span>` : "",
  ].join("");
  return `<div class="task-wrap"><div class="under l">✓ Fait</div>
    <div class="task ${t.fait ? "done" : ""} ${justAdded === t.id ? "enter" : ""}" data-id="${t.id}" style="--c:${c}">
      <button class="check" data-act="check" aria-label="${t.fait ? "Décocher" : "Cocher"} ${esc(t.titre)}"></button>
      <div class="t-body"><span class="t-title">${esc(t.titre)}</span>${meta.trim() ? `<div class="t-meta">${meta}</div>` : ""}</div>
    </div></div>`;
}

function renderList() {
  const el = $("#tlist"); if (!el) return;
  const all = visibleTaches();
  const todo = all.filter((t) => !t.fait).sort((a, b) => (a.echeance || "9999").localeCompare(b.echeance || "9999") || (a.cree_le || "").localeCompare(b.cree_le || ""));
  const nEl = $("#todo-n"); if (nEl) nEl.textContent = todo.length || "";
  const done = all.filter((t) => t.fait && !t.range).sort((a, b) => (b.fait_le || "").localeCompare(a.fait_le || ""));
  const t0 = today(), t1 = iso(addDays(new Date(), 1)), t6 = iso(addDays(new Date(), 6));
  const groups = [
    ["En retard", (t) => t.echeance && t.echeance < t0, "late"],
    ["Aujourd'hui", (t) => t.echeance === t0],
    ["Demain", (t) => t.echeance === t1],
    ["Cette semaine", (t) => t.echeance > t1 && t.echeance <= t6],
    ["Plus tard", (t) => t.echeance > t6],
    ["Quand on peut", (t) => !t.echeance],
  ];
  let h = "";
  if (!todo.length) {
    h += `<div class="empty"><span class="big">${done.length ? "🎉" : "🌱"}</span>${done.length ? "Plus rien à faire !" : "Aucune tâche pour l'instant.<br>Écrivez ou dictez la première."}</div>`;
  }
  for (const [label, fn, cls] of groups) {
    const items = todo.filter(fn);
    if (!items.length) continue;
    h += `<div class="group"><h2 class="${cls || ""}">${label}</h2><span class="n">${items.length}</span></div><div class="list">${items.map(taskHTML).join("")}</div>`;
  }
  if (done.length) {
    h += `<div class="done-head"><button class="tog" data-act="toggle-done">${S.prefs.showDone ? "▾" : "▸"} Fait (${done.length})</button>
      ${S.prefs.showDone ? `<button class="clear" data-act="clear-done">Ranger les tâches faites</button>` : ""}</div>`;
    if (S.prefs.showDone) h += `<div class="list">${done.slice(0, 50).map(taskHTML).join("")}</div>`;
  }
  el.innerHTML = h;
  justAdded = null;
}

function onCheck(btn) {
  const row = btn.closest(".task"); const t = S.taches[row.dataset.id]; if (!t) return;
  const fait = !t.fait;
  setFait(t, fait);
  row.classList.toggle("done", fait);
  btn.classList.remove("boing"); void btn.offsetWidth; btn.classList.add("boing");
  if (fait) {
    const r = btn.getBoundingClientRect();
    confetti(r.left + r.width / 2, r.top + r.height / 2);
    sound(); buzz(15);
    const left = Object.values(S.taches).filter((x) => !x.supprime && !x.fait && x.echeance && x.echeance <= today()).length;
    const wasUrgent = t.echeance && t.echeance <= today();
    if (wasUrgent && left === 0) {
      setTimeout(() => { confetti(innerWidth / 2, innerHeight / 3, 60, 220); sound("fete"); toast("Tout ce qui était prévu aujourd'hui est fait 🎉"); }, 350);
    } else toast(cheer(), { undo: () => { setFait(S.taches[t.id], false); softRender(); } });
  } else { sound("undo"); buzz(8); }
  setTimeout(softRender, fait ? 750 : 250);
}
const CHEERS = ["Bien joué ✨", "Et une de moins !", "Hop, c'est fait 💪", "Bravo 👏", "Rayé de la liste !", "Ça avance 🚀", "Parfait 👌"];
const cheer = () => CHEERS[Math.floor(Math.random() * CHEERS.length)];

/* ---------------- glisser une tâche : à droite = fait, à gauche = supprimer */
let drag = null;
main.addEventListener("pointerdown", (e) => {
  const row = e.target.closest(".task");
  if (!row || e.target.closest(".check")) return;
  drag = { row, id: row.dataset.id, x: e.clientX, y: e.clientY, dx: 0, on: false, pid: e.pointerId };
});
main.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.pid) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
    if (Math.abs(dx) < 10) return;
    drag.on = true; drag.row.classList.add("dragging"); drag.row.setPointerCapture?.(e.pointerId);
  }
  const gift = drag.row.classList.contains("gift");
  if (gift && dx > 0) { drag.dx = 0; drag.row.style.transform = ""; return; }
  drag.dx = dx;
  const under = drag.row.previousElementSibling;
  under.className = "under " + (dx > 0 ? "l" : "r");
  under.textContent = gift ? "Supprimer 🗑" : dx > 0 ? (S.taches[drag.id]?.fait ? "↺ À refaire" : "✓ Fait") : "Supprimer 🗑";
  drag.row.style.transform = `translateX(${dx}px) rotate(${dx / 60}deg)`;
});
const endDrag = (e) => {
  if (!drag) return;
  const { row, id, dx, on } = drag; drag = null;
  if (!on) return;
  row.classList.remove("dragging");
  suppressClick = true; setTimeout(() => (suppressClick = false), 50);
  if (row.classList.contains("gift")) {
    const c = S.cadeaux[id];
    if (dx < -90 && c) {
      row.style.transform = `translateX(-110%)`; row.style.opacity = "0"; buzz(20);
      setTimeout(() => delCadeau(c), 220);
    } else row.style.transform = "";
    return;
  }
  const t = S.taches[id];
  if (dx > 90 && t) { row.style.transform = ""; onCheck(row.querySelector(".check")); }
  else if (dx < -90 && t) {
    row.style.transform = `translateX(-110%)`; row.style.opacity = "0"; buzz(20);
    setTimeout(() => { delTache(t); renderHello(); renderList(); }, 220);
  } else row.style.transform = "";
};
main.addEventListener("pointerup", endDrag);
main.addEventListener("pointercancel", endDrag);
let suppressClick = false;

/* ================================================================ onglet Historique */
function renderHistorique() {
  const H = S.histo;
  const done = Object.values(S.taches).filter((t) => !t.supprime && t.fait && t.fait_le)
    .sort((a, b) => b.fait_le.localeCompare(a.fait_le));
  const debutSemaine = iso(addDays(new Date(), -((new Date().getDay() + 6) % 7)));
  const semaine = done.filter((t) => iso(new Date(t.fait_le)) >= debutSemaine);
  const parPers = S.membres.map((m) => [m, semaine.filter((t) => t.fait_par === m.email).length]);
  const list = done.filter((t) => H.qui === "tous" || t.fait_par === H.qui);
  const limite = iso(addDays(new Date(), -H.jours));
  const shown = list.filter((t) => iso(new Date(t.fait_le)) >= limite);

  // jours consécutifs avec au moins une tâche faite
  const jours = new Set(done.map((t) => iso(new Date(t.fait_le))));
  let serie = 0;
  for (let d = new Date(); ; d = addDays(d, -1)) {
    if (jours.has(iso(d))) serie++;
    else if (iso(d) !== today()) break; // aujourd'hui peut encore venir
  }

  const byDay = new Map();
  for (const t of shown) { const d = iso(new Date(t.fait_le)); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t); }
  const dayLabel = (d) => { const n = relDays(d); return n === 0 ? "Aujourd'hui" : n === -1 ? "Hier" : fmtLong(d).replace(/^./, (c) => c.toUpperCase()); };
  const item = (t) => `<div class="task-wrap"><div class="under l"></div><div class="task done histo" data-id="${t.id}" style="--c:${t.fait_par ? colorOf(t.fait_par) : "var(--accent)"}">
      <button class="check" data-act="check" aria-label="Remettre à faire ${esc(t.titre)}"></button>
      <div class="t-body"><span class="t-title">${esc(t.titre)}</span>
        <div class="t-meta">${t.fait_par ? `${avatar(t.fait_par)}<span>${esc(t.fait_par === me() ? "Moi" : nameOf(t.fait_par))}</span>` : ""}
        <span>${new Date(t.fait_le).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span>
        ${t.echeance && t.echeance < iso(new Date(t.fait_le)) ? `<span class="due late">prévue ${esc(fmtDue(t.echeance).toLowerCase())}</span>` : ""}</div></div>
    </div></div>`;

  main.innerHTML = `${accessBanner()}
    <div class="hello"><h1>Historique</h1><p>${done.length ? `${done.length} tâche${done.length > 1 ? "s" : ""} faite${done.length > 1 ? "s" : ""} en tout` : "Les tâches cochées apparaîtront ici."}</p></div>
    ${done.length ? `<div class="stats">
      <div class="stat card"><b>${semaine.length}</b><span>cette semaine</span></div>
      <div class="stat card"><b>${serie}</b><span>jour${serie > 1 ? "s" : ""} d'affilée ${serie >= 3 ? "🔥" : ""}</span></div>
      ${parPers.length > 1 ? `<div class="stat card wide"><div class="duo-bar">${parPers.map(([m, n]) => `<i style="flex:${n || 0.001};background:${m.couleur}"></i>`).join("")}</div>
        <div class="duo-leg">${parPers.map(([m, n]) => `<span>${avatar(m.email)} ${esc(m.email === me() ? "Moi" : m.prenom || nameOf(m.email))} <b>${n}</b></span>`).join("")}</div></div>` : ""}
    </div>` : ""}
    ${S.membres.length > 1 && done.length ? `<div class="seg">${[["tous", "Tout le monde"], ...S.membres.map((m) => [m.email, m.email === me() ? "Moi" : m.prenom || nameOf(m.email)])]
      .map(([v, l]) => `<button class="${H.qui === v ? "on" : ""}" data-act="histo-qui" data-v="${esc(v)}">${esc(l)}</button>`).join("")}</div>` : ""}
    ${[...byDay].map(([d, ts]) => `<div class="group"><h2>${esc(dayLabel(d))}</h2><span class="n">${ts.length}</span></div><div class="list">${ts.map(item).join("")}</div>`).join("")}
    ${!done.length ? `<div class="empty"><span class="big">📜</span>Rien pour l'instant.<br>Cochez une tâche pour commencer l'histoire.</div>` : ""}
    ${done.length && !shown.length ? `<div class="empty">Rien sur les ${H.jours} derniers jours.</div>` : ""}
    ${list.length > shown.length ? `<div style="text-align:center;margin-top:16px"><button class="btn sec small" data-act="histo-plus">Voir plus ancien</button></div>` : ""}`;
}

/* ================================================================ onglet Agenda */
function itemsOn(d) {
  const ev = Object.values(S.evts).filter((e) => !e.supprime && e.date === d).sort((a, b) => (a.heure || "").localeCompare(b.heure || ""));
  const ts = Object.values(S.taches).filter((t) => !t.supprime && t.echeance === d);
  return { ev, ts };
}

function renderAgenda() {
  const [y, m] = S.cal.month.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  const last = new Date(y, m, 0);
  const end = addDays(last, (7 - last.getDay()) % 7);
  const t0 = today();
  let cells = "";
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const di = iso(d);
    const { ev, ts } = itemsOn(di);
    const dots = [...ev.map((e) => `<i style="--c:${e.couleur}"></i>`), ...ts.filter((t) => !t.fait).map((t) => `<i class="t" style="--c:${t.acteur ? colorOf(t.acteur) : "var(--accent)"}"></i>`)].slice(0, 6).join("");
    cells += `<button class="day ${d.getMonth() !== m - 1 ? "out" : ""} ${di === t0 ? "today" : ""} ${di === S.cal.sel ? "sel" : ""}" data-act="cal-day" data-d="${di}" aria-label="${esc(fmtLong(di))}">
      <span class="num">${d.getDate()}</span><span class="dots">${dots}</span></button>`;
  }
  const sel = S.cal.sel;
  const { ev, ts } = itemsOn(sel);
  const evHTML = (e, showDate = false) => `<button class="ev" data-act="edit-evt" data-id="${e.id}" style="--c:${e.couleur}">
      <span class="bar"></span><span class="h">${e.heure ? esc(e.heure.replace(":", "h")) : "Jour"}</span>
      <span style="flex:1;min-width:0"><div class="tt">${esc(e.titre)}</div><div class="who">${[showDate && fmtDue(e.date), (e.cree_par || me()) && nameOf(e.cree_par || me()), e.note].filter(Boolean).map(esc).join(" · ")}</div></span></button>`;
  const soon = Object.values(S.evts).filter((e) => !e.supprime && e.date > sel && e.date <= iso(addDays(dateOf(sel), 14)))
    .sort((a, b) => (a.date + (a.heure || "")).localeCompare(b.date + (b.heure || ""))).slice(0, 6);

  main.innerHTML = `${accessBanner()}
    <div class="card cal">
      <div class="cal-head"><h2>${first.toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}</h2>
        <div class="nav"><button class="today-b" data-act="cal-today">Aujourd'hui</button><button data-act="cal-prev" aria-label="Mois précédent">‹</button><button data-act="cal-next" aria-label="Mois suivant">›</button></div></div>
      <div class="grid">${["L", "M", "M", "J", "V", "S", "D"].map((x) => `<div class="dow">${x}</div>`).join("")}${cells}</div>
    </div>
    <div class="day-title"><h3>${esc(fmtLong(sel)).replace(/^./, (c) => c.toUpperCase())}</h3><span class="note">${relDays(sel) === 0 ? "aujourd'hui" : ""}</span></div>
    <div class="list">
      ${ev.map((e) => evHTML(e)).join("")}
      ${ts.map(taskHTML).join("")}
      ${!ev.length && !ts.length ? `<div class="empty" style="padding:18px">Rien de prévu. <button class="btn sec small" data-act="new-evt" style="margin-top:10px">＋ Ajouter</button></div>` : ""}
    </div>
    ${soon.length ? `<div class="group"><h2>Ensuite</h2></div><div class="upcoming">${soon.map((e) => evHTML(e, true)).join("")}</div>` : ""}
    <button class="fab" data-act="new-evt" aria-label="Ajouter au calendrier">＋</button>`;
}


/* ================================================================ onglet Cadeaux (privé) */
// Chaque idée n'est lisible que par la personne qui l'a écrite : la règle de sécurité
// de la table todo_cadeaux (Supabase) refuse de la montrer à l'autre membre.
let giftDraft = { idee: "", pour: "" };
const giftList = () => Object.values(S.cadeaux).filter((c) => !c.supprime);
const recipients = () => [...new Set(giftList().map((c) => (c.pour || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));

function renderCadeaux() {
  main.innerHTML = `${accessBanner()}
    <div class="hello"><h1>Idées cadeaux</h1><p>🔒 Rien que pour vous : l'autre ne voit pas cette liste.</p></div>
    <form class="add gift-add" id="gift-form" autocomplete="off">
      <div class="add-label">Nouvelle idée</div>
      <div class="add-row">
        <input id="g-idee" class="input" placeholder="Une idée de cadeau…" enterkeyhint="next" value="${esc(giftDraft.idee)}" aria-label="Idée cadeau">
        ${SR ? `<button type="button" class="round mic" data-act="voice-gift" aria-label="Dicter une idée">${MIC}</button>` : ""}
        <button type="submit" class="round go" id="g-go" aria-label="Ajouter" ${giftDraft.idee.trim() ? "" : "disabled"}>↑</button>
      </div>
      <div class="opt" style="margin-top:12px"><span class="opt-l">Pour</span><div class="opt-c" style="flex-direction:column;gap:8px">
        <input id="g-pour" class="input gift-pour" placeholder="Pour qui ? (facultatif)" enterkeyhint="done" value="${esc(giftDraft.pour)}" aria-label="Pour qui">
        <div class="opt-c" id="g-chips"></div>
      </div></div>
    </form>
    <div id="glist"></div>`;
  renderGiftChips(); renderGiftList();
  const ii = $("#g-idee"), pi = $("#g-pour");
  ii.addEventListener("input", () => { giftDraft.idee = ii.value; $("#g-go").disabled = !ii.value.trim(); });
  pi.addEventListener("input", () => { giftDraft.pour = pi.value; renderGiftChips(); });
  ii.addEventListener("keydown", (e) => { if (e.key === "Enter" && !pi.value.trim()) { e.preventDefault(); pi.focus(); } });
  $("#gift-form").addEventListener("submit", (e) => { e.preventDefault(); addCadeau(); });
}

function renderGiftChips() {
  const el = $("#g-chips"); if (!el) return;
  const cur = giftDraft.pour.trim().toLowerCase();
  el.innerHTML = recipients().slice(0, 12).map((p) => `<button type="button" class="chip ${p.toLowerCase() === cur ? "on" : ""}" data-act="gift-pour" data-v="${esc(p)}">${esc(p)}</button>`).join("");
}

let giftAdded = null;
function addCadeau() {
  const idee = giftDraft.idee.trim(); if (!idee) return;
  const c = { id: uuid(), idee, pour: giftDraft.pour.trim() || null, supprime: false, cree_par: me(), cree_le: new Date().toISOString() };
  putCadeau(c); giftAdded = c.id;
  giftDraft.idee = ""; // on garde le destinataire pour enchaîner plusieurs idées
  const ii = $("#g-idee"); ii.value = ""; $("#g-go").disabled = true; ii.focus();
  sound(); buzz(8);
  renderGiftChips(); renderGiftList();
}

function delCadeau(c) {
  const saved = { ...c };
  putCadeau({ ...c, supprime: true }); renderGiftChips(); renderGiftList();
  toast(`Supprimée : ${c.idee}`, { undo: () => { putCadeau({ ...saved, supprime: false }); renderGiftChips(); renderGiftList(); } });
}

function giftHTML(c) {
  return `<div class="task-wrap"><div class="under r">Supprimer 🗑</div>
    <div class="task gift ${giftAdded === c.id ? "enter" : ""}" data-id="${c.id}">
      <span class="g-ico" aria-hidden="true">🎁</span>
      <div class="t-body"><span class="t-title">${esc(c.idee)}</span></div>
    </div></div>`;
}

function renderGiftList() {
  const el = $("#glist"); if (!el) return;
  const all = giftList().sort((a, b) => (b.cree_le || "").localeCompare(a.cree_le || ""));
  if (!all.length) { el.innerHTML = `<div class="empty"><span class="big">🎁</span>Aucune idée pour l'instant.<br>Notez-les dès qu'elles vous viennent.</div>`; return; }
  const groups = new Map();
  for (const c of all) { const k = (c.pour || "").trim(); const key = k.toLowerCase(); if (!groups.has(key)) groups.set(key, { label: k, items: [] }); groups.get(key).items.push(c); }
  const order = [...groups.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "fr")));
  el.innerHTML = order.map(([, g]) => `<div class="group"><h2>${g.label ? "Pour " + esc(g.label) : "Pour quelqu'un"}</h2><span class="n">${g.items.length}</span></div>
    <div class="list">${g.items.map(giftHTML).join("")}</div>`).join("")
    + `<p class="note" style="text-align:center;margin-top:14px">Glissez une idée vers la gauche pour la supprimer.</p>`;
  giftAdded = null;
}

function giftSheet(c) {
  openSheet(`<form id="g-form" autocomplete="off">
    <h2>Modifier l'idée</h2>
    <div class="field"><label for="ge-idee">Idée</label><input id="ge-idee" class="input" value="${esc(c.idee)}" required></div>
    <div class="field"><label for="ge-pour">Pour qui ?</label><input id="ge-pour" class="input" value="${esc(c.pour || "")}" list="ge-dl" placeholder="facultatif">
      <datalist id="ge-dl">${recipients().map((p) => `<option value="${esc(p)}">`).join("")}</datalist></div>
    <p class="note">🔒 Visible uniquement par vous.</p>
    <div class="actions"><button type="button" class="btn danger" id="ge-del">Supprimer</button><button class="btn" type="submit">Enregistrer</button></div>
  </form>`, () => {
    $("#ge-del").onclick = () => { closeSheet(); delCadeau(S.cadeaux[c.id]); };
    $("#g-form").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const idee = $("#ge-idee").value.trim(); if (!idee) return;
      putCadeau({ ...S.cadeaux[c.id], idee, pour: $("#ge-pour").value.trim() || null });
      closeSheet(); toast("Enregistré"); renderGiftChips(); renderGiftList();
    });
  });
}

/* ================================================================ feuilles d'édition */
const sheetWrap = $("#sheet-wrap"), sheet = $("#sheet");
function openSheet(html, after) { sheet.innerHTML = html; sheetWrap.hidden = false; after?.(); }
function closeSheet() { sheetWrap.hidden = true; sheet.innerHTML = ""; stopVoice(); }

function colorsHTML(sel) {
  const mine = S.membres.map((m) => m.couleur);
  const all = [...new Set([...mine, ...PALETTE])];
  return `<div class="colors">${all.map((c) => `<button type="button" style="--c:${c}" class="${c === sel ? "on" : ""}" data-act="pick-color" data-c="${c}" aria-label="Couleur ${c}">${mine.includes(c) ? `<span style="color:#fff;font-weight:800;font-size:12px">${esc((S.membres.find((m) => m.couleur === c)?.prenom || "").slice(0, 1))}</span>` : ""}</button>`).join("")}</div>`;
}

function evtSheet(e) {
  const isNew = !e;
  e = e || { id: uuid(), titre: "", date: S.cal.sel, heure: null, couleur: myColor(), note: "", supprime: false, cree_par: me() };
  openSheet(`<form id="evt-form" autocomplete="off">
    <h2>${isNew ? "Nouveau dans l'agenda" : "Modifier"}</h2>
    <div class="field"><label for="e-titre">Quoi ?</label><div class="title-row">
      <input id="e-titre" class="input" value="${esc(e.titre)}" placeholder="Dîner chez Paul vendredi à 20h" required>
      ${SR ? `<button type="button" class="round mic" data-act="voice-evt" aria-label="Dicter">${MIC}</button>` : ""}</div></div>
    <div class="row2">
      <div class="field"><label for="e-date">Quand ?</label><input id="e-date" type="date" class="input" value="${e.date}" required></div>
      <div class="field"><label for="e-heure">Heure (facultatif)</label><input id="e-heure" type="time" class="input" value="${e.heure || ""}"></div>
    </div>
    <div class="field"><label>Couleur</label>${colorsHTML(e.couleur)}</div>
    <div class="field"><label for="e-note">Note</label><input id="e-note" class="input" value="${esc(e.note || "")}" placeholder="Lieu, détails…"></div>
    <div class="actions">${isNew ? "" : `<button type="button" class="btn danger" data-act="del-evt">Supprimer</button>`}<button class="btn" type="submit">${isNew ? "Ajouter" : "Enregistrer"}</button></div>
  </form>`, () => {
    sheet.dataset.color = e.couleur;
    const ti = $("#e-titre");
    if (isNew) setTimeout(() => ti.focus(), 300);
    ti.addEventListener("change", () => { // « Dentiste mardi à 9h » remplit la date et l'heure
      const p = parse(ti.value, { members: S.membres, me: me() });
      if (p.date || p.heure) { ti.value = p.titre; if (p.date) $("#e-date").value = p.date; if (p.heure) $("#e-heure").value = p.heure; }
    });
    $("#evt-form").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const titre = ti.value.trim(); if (!titre) return;
      const out = { ...e, titre, date: $("#e-date").value, heure: $("#e-heure").value || null, couleur: sheet.dataset.color, note: $("#e-note").value.trim() || null };
      putEvt(out);
      S.cal.sel = out.date; S.cal.month = out.date.slice(0, 7);
      closeSheet(); sound(); buzz(8);
      toast(isNew ? `Ajouté : ${out.titre}` : "Enregistré");
      renderAgenda();
    });
    sheet.querySelector("[data-act=del-evt]")?.addEventListener("click", () => {
      const saved = { ...e };
      putEvt({ ...e, supprime: true }); closeSheet(); renderAgenda();
      toast(`Supprimé : ${e.titre}`, { undo: () => { putEvt({ ...saved, supprime: false }); renderAgenda(); } });
    });
  });
}

function tacheSheet(t) {
  let acteur = t.acteur;
  const actorChips = () => [null, ...S.membres.map((m) => m.email)].map((a) =>
    `<button type="button" class="chip ${acteur === a ? "on" : ""}" style="--c:${a === null ? "var(--ink)" : colorOf(a)}${a === null ? ";--fg:var(--bg)" : ""}" data-a="${a ?? ""}">${avatar(a)}${esc(a === me() ? "Moi" : nameOf(a))}</button>`).join("");
  openSheet(`<form id="t-form" autocomplete="off">
    <h2>Modifier la tâche</h2>
    <div class="field"><label for="t-titre">Tâche</label><input id="t-titre" class="input" value="${esc(t.titre)}" required></div>
    <div class="field"><label for="t-date">Échéance (facultatif)</label><div class="title-row"><input id="t-date" type="date" class="input" value="${t.echeance || ""}">
      <button type="button" class="btn sec small" id="t-nodate">Aucune</button></div></div>
    ${S.membres.length ? `<div class="field"><label>Qui s'en occupe ?</label><div class="chips" id="t-actors" style="flex-wrap:wrap">${actorChips()}</div></div>` : ""}
    <p class="note">${t.cree_par || me() ? `Ajoutée par ${esc(nameOf(t.cree_par || me()))}` : "Ajoutée"}${t.cree_le ? " le " + esc(new Date(t.cree_le).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })) : ""}.</p>
    <div class="actions"><button type="button" class="btn danger" id="t-del">Supprimer</button><button class="btn" type="submit">Enregistrer</button></div>
  </form>`, () => {
    $("#t-nodate").onclick = () => ($("#t-date").value = "");
    $("#t-actors")?.addEventListener("click", (ev) => { const b = ev.target.closest("[data-a]"); if (!b) return; acteur = b.dataset.a || null; $("#t-actors").innerHTML = actorChips(); });
    $("#t-del").onclick = () => { closeSheet(); delTache(S.taches[t.id]); softRender(); };
    $("#t-form").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const titre = $("#t-titre").value.trim(); if (!titre) return;
      putTache({ ...S.taches[t.id], titre, echeance: $("#t-date").value || null, acteur });
      closeSheet(); toast("Enregistré"); softRender();
    });
  });
}

/* ================================================================ dictée vocale */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function stopVoice() { try { rec?.abort(); } catch {} rec = null; document.querySelectorAll(".mic.on").forEach((b) => b.classList.remove("on")); const l = $("#listening"); if (l) l.hidden = true; }
function listen(btn, { onInterim, onFinal }) {
  if (rec) { const r = rec; stopVoice(); try { r.stop(); } catch {} return; }
  rec = new SR();
  rec.lang = "fr-FR"; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
  let finalText = "";
  btn.classList.add("on"); buzz(10);
  rec.onresult = (e) => {
    let txt = "";
    for (let i = 0; i < e.results.length; i++) txt += e.results[i][0].transcript;
    if (e.results[e.results.length - 1].isFinal) finalText = txt;
    onInterim?.(txt);
  };
  rec.onerror = (e) => {
    const m = { "not-allowed": "Autorisez le micro pour dicter", "no-speech": "Je n'ai rien entendu", network: "La dictée a besoin du réseau", "service-not-allowed": "Dictée indisponible ici : utilisez le micro du clavier" }[e.error];
    if (m) toast(m);
  };
  rec.onend = () => { btn.classList.remove("on"); rec = null; const l = $("#listening"); if (l) l.hidden = true; if (finalText.trim()) onFinal(finalText.trim()); };
  try { rec.start(); } catch { stopVoice(); toast("Dictée indisponible"); }
}

function voiceTask(btn) {
  const inp = $("#add-input"), lab = $("#listening");
  lab.hidden = false; lab.textContent = "Je vous écoute… (ex. « appeler le garage demain pour moi »)";
  listen(btn, {
    onInterim: (txt) => { inp.value = txt; S.draft.text = txt; lab.textContent = "🎙 " + txt; },
    onFinal: (txt) => {
      inp.value = txt; S.draft.text = txt; applyParse();
      const t = submitDraft();
      if (t) toast(`Ajoutée : ${t.titre}${t.echeance ? " · " + fmtDue(t.echeance).toLowerCase() : ""}`, { undo: () => { putTache({ ...S.taches[t.id], supprime: true }); softRender(); } });
    },
  });
}

/* ================================================================ onglet Réglages */
let login = { email: store.get("email", ""), sent: false, busy: false, err: "", info: "", fromLink: false };
const frErr = (m) => {
  if (/Invalid login credentials/i.test(m)) return "E-mail ou mot de passe incorrect";
  if (/expired|invalid/i.test(m) && /token|otp/i.test(m)) return "Code incorrect ou expiré";
  if (/only request this after/i.test(m)) return "Patientez une minute avant de redemander un code";
  if (/rate limit/i.test(m)) return "Trop d'e-mails envoyés : réessayez dans une heure";
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "pas de réseau";
  if (/should be different/i.test(m)) return "C'est déjà votre mot de passe actuel";
  if (/duplicate key/i.test(m)) return "Cette personne est déjà membre";
  return m;
};

function renderReglages() {
  const isAdmin = member(me())?.admin;
  const mine = member(me());
  let acc;
  if (S.session) {
    acc = `<div class="pane card">
      ${login.fromLink ? `<p class="note" style="color:var(--ok);font-size:15px"><b>Connecté·e ✔</b> Choisissez maintenant un mot de passe. Ensuite, ouvrez l'app installée (icône sur l'écran d'accueil) et connectez-vous avec votre e-mail et ce mot de passe.</p>` : ""}
      <p style="margin:0 0 10px">Connecté·e avec <b>${esc(me())}</b></p>
      <input id="newpw" class="input" type="password" placeholder="nouveau mot de passe (6 caractères min.)" autocomplete="new-password">
      <button class="btn sec small block" data-act="setpw" ${login.busy ? "disabled" : ""}>Enregistrer le mot de passe</button>
      ${login.info ? `<p class="note" style="color:var(--ok)">${esc(login.info)}</p>` : ""}${login.err ? `<p class="note" style="color:var(--warn)">${esc(login.err)}</p>` : ""}
      <button class="btn sec small block" data-act="logout" style="margin-top:10px">Se déconnecter</button></div>`;
  } else {
    acc = `<div class="pane card">
      <p class="note" style="margin-top:0">Première connexion : cliquez sur « Recevoir un lien par e-mail », ouvrez le lien reçu, choisissez un mot de passe, puis connectez-vous ici avec.</p>
      <input id="email" class="input" type="email" placeholder="adresse e-mail" value="${esc(login.email)}" autocomplete="username">
      <input id="pw" class="input" type="password" placeholder="mot de passe" autocomplete="current-password">
      <button class="btn block" data-act="login" ${login.busy ? "disabled" : ""}>Se connecter</button>
      <button class="btn sec small block" data-act="sendcode" ${login.busy ? "disabled" : ""}>Recevoir un lien par e-mail</button>
      ${login.sent ? `<input id="code" class="input" style="letter-spacing:4px;text-align:center;font-size:20px" inputmode="numeric" autocomplete="one-time-code" placeholder="code (si l'e-mail en contient un)">
        <button class="btn small block" data-act="verify" ${login.busy ? "disabled" : ""}>Valider le code</button>` : ""}
      ${login.err ? `<p class="note" style="color:var(--warn)">${esc(login.err)}</p>` : ""}${login.info ? `<p class="note" style="color:var(--ok)">${esc(login.info)}</p>` : ""}
    </div>`;
  }

  main.innerHTML = `
    ${S.session && S.access === "non" ? accessBanner() : ""}
    ${mine ? `<h2 class="sec-t">Mon profil</h2><div class="pane card">
      <div class="field"><label for="p-prenom">Prénom</label><input id="p-prenom" class="input" value="${esc(mine.prenom)}" maxlength="40"></div>
      <div class="field" style="margin-bottom:6px"><label>Ma couleur</label><div class="colors" id="p-colors">${PALETTE.map((c) => `<button type="button" style="--c:${c}" class="${c === mine.couleur ? "on" : ""}" data-c="${c}" aria-label="Couleur ${c}"></button>`).join("")}</div></div>
      <button class="btn small block" data-act="save-profil" style="margin-top:12px">Enregistrer</button></div>` : ""}

    ${S.membres.length && S.access === "oui" ? `<h2 class="sec-t">Membres</h2><div class="pane card">
      ${S.membres.map((m) => `<div class="member">${avatar(m.email)}<div class="m-b"><div class="m-n">${esc(m.prenom || m.email)} ${m.admin ? `<span class="tag">admin</span>` : ""}</div><div class="m-e">${esc(m.email)}</div></div>
        ${isAdmin && m.email !== me() ? `<button class="btn danger small" data-act="del-member" data-e="${esc(m.email)}">Retirer</button>` : ""}</div>`).join("")}
      ${isAdmin ? `<div style="margin-top:14px"><p class="note" style="margin-top:0">Ajoutez l'e-mail de la personne : elle pourra se connecter avec un code reçu par e-mail.</p>
        <input id="m-email" class="input" type="email" placeholder="e-mail" autocomplete="off">
        <input id="m-prenom" class="input" placeholder="prénom" autocomplete="off">
        <div class="colors" id="m-colors" style="margin-top:10px">${PALETTE.map((c, i) => `<button type="button" style="--c:${c}" class="${i === 1 ? "on" : ""}" data-c="${c}" aria-label="Couleur ${c}"></button>`).join("")}</div>
        <button class="btn small block" data-act="add-member" style="margin-top:12px">Ajouter</button></div>` : ""}
    </div>` : ""}

    <h2 class="sec-t">Compte</h2>${acc}

    <h2 class="sec-t">Préférences</h2><div class="pane card">
      <label class="switch">Sons et petites vibrations <input type="checkbox" id="sons" ${S.prefs.sons ? "checked" : ""}></label>
    </div>

    <h2 class="sec-t">Synchronisation</h2><div class="pane card">
      <p style="margin:0 0 8px">${esc(S.sync.msg || "—")}</p>
      ${S.outbox.length ? `<p class="note">${S.outbox.length} changement${S.outbox.length > 1 ? "s" : ""} en attente d'envoi.</p>` : ""}
      <button class="btn sec small block" data-act="sync">Synchroniser maintenant</button>
      <p class="note">Tout ce que vous faites est d'abord enregistré sur le téléphone : l'app marche sans réseau et envoie les changements dès qu'il revient.</p>
    </div>

    <h2 class="sec-t">Installer</h2><div class="pane card"><p class="note" style="margin:0">
      <b>iPhone</b> : dans Safari, bouton Partager › « Sur l'écran d'accueil ».<br>
      <b>Android</b> : dans Chrome, menu ⋮ › « Ajouter à l'écran d'accueil ».</p></div>
    <p class="note" style="text-align:center;margin-top:18px">À deux · to-do partagée</p>`;

  for (const id of ["p-colors", "m-colors"]) {
    $("#" + id)?.addEventListener("click", (e) => { const b = e.target.closest("[data-c]"); if (!b) return; $("#" + id).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); });
  }
  $("#sons").onchange = (e) => { S.prefs.sons = e.target.checked; save(); if (S.prefs.sons) sound(); };
}

/* ================================================================ actions (délégation des clics) */
document.addEventListener("click", async (e) => {
  const tabBtn = e.target.closest(".tabs button");
  if (tabBtn) { S.tab = tabBtn.dataset.tab; stopVoice(); render(); scrollTo(0, 0); return; }
  if (e.target.closest("#sync-dot")) { toast(S.sync.msg || "—"); sync(); return; }
  if (suppressClick) return;
  const el = e.target.closest("[data-act]");
  const row = e.target.closest(".task");
  if (!el && row && main.contains(row) && row.classList.contains("gift")) { const c = S.cadeaux[row.dataset.id]; if (c) giftSheet(c); return; }
  if (!el && row && main.contains(row)) { const t = S.taches[row.dataset.id]; if (t) tacheSheet(t); return; }
  if (!el) return;
  const act = el.dataset.act;
  switch (act) {
    case "check": onCheck(el); break;
    case "goto-reglages": S.tab = "reglages"; render(); break;
    case "draft-acteur": {
      const v = el.dataset.v || null;
      S.draft.acteur = v; S.draft.manualActeur = true; S.prefs.acteur = v; save(); renderChips(); buzz(5); break;
    }
    case "draft-date": S.draft.date = el.dataset.v || null; S.draft.manualDate = true; renderChips(); buzz(5); break;
    case "filtre": S.prefs.filtre = el.dataset.v; save(); renderChips(); renderList(); break;
    case "histo-qui": S.histo.qui = el.dataset.v; renderHistorique(); break;
    case "histo-plus": S.histo.jours *= 3; renderHistorique(); break;
    case "toggle-done": S.prefs.showDone = !S.prefs.showDone; save(); renderList(); break;
    case "clear-done": {
      const done = Object.values(S.taches).filter((t) => t.fait && !t.supprime && !t.range);
      done.forEach((t) => putTache({ ...t, range: true }));
      renderList();
      toast(`${done.length} tâche${done.length > 1 ? "s" : ""} rangée${done.length > 1 ? "s" : ""} dans l'historique`, { undo: () => { done.forEach((t) => putTache({ ...S.taches[t.id], range: false })); softRender(); } });
      break;
    }
    case "voice-task": voiceTask(el); break;
    case "gift-pour": giftDraft.pour = el.dataset.v; $("#g-pour").value = el.dataset.v; renderGiftChips(); buzz(5); break;
    case "voice-gift": {
      const ii = $("#g-idee");
      listen(el, { onInterim: (txt) => { ii.value = txt; giftDraft.idee = txt; }, onFinal: (txt) => { ii.value = txt; giftDraft.idee = txt; $("#g-go").disabled = !txt.trim(); } });
      break;
    }
    case "voice-evt": {
      const ti = $("#e-titre");
      listen(el, { onInterim: (txt) => (ti.value = txt), onFinal: (txt) => {
        const p = parse(txt, { members: S.membres, me: me() });
        ti.value = p.titre || txt; if (p.date) $("#e-date").value = p.date; if (p.heure) $("#e-heure").value = p.heure;
      } });
      break;
    }
    case "cal-day": S.cal.sel = el.dataset.d; if (el.dataset.d.slice(0, 7) !== S.cal.month) S.cal.month = el.dataset.d.slice(0, 7); renderAgenda(); buzz(5); break;
    case "cal-prev": case "cal-next": {
      const [y, m] = S.cal.month.split("-").map(Number);
      const d = new Date(y, m - 1 + (act === "cal-next" ? 1 : -1), 1);
      S.cal.month = iso(d).slice(0, 7); renderAgenda(); break;
    }
    case "cal-today": S.cal.month = today().slice(0, 7); S.cal.sel = today(); renderAgenda(); break;
    case "new-evt": evtSheet(null); break;
    case "edit-evt": evtSheet(S.evts[el.dataset.id]); break;
    case "pick-color": sheet.dataset.color = el.dataset.c; sheet.querySelectorAll(".colors button").forEach((b) => b.classList.toggle("on", b === el)); buzz(5); break;
    case "close-sheet": closeSheet(); break;
    case "sync": sync(); toast("Synchronisation…"); break;

    case "login": {
      login.email = $("#email").value.trim().toLowerCase(); store.set("email", login.email);
      const pw = $("#pw").value;
      if (!login.email || !pw) { login.err = "Indiquez votre e-mail et votre mot de passe"; return renderReglages(); }
      login.busy = true; login.err = login.info = ""; renderReglages();
      try { await SB.login(login.email, pw); toast("Connecté·e ✔"); S.since = { t: null, e: null, c: null }; S.cadeaux = {}; await sync(); } catch (err) { login.err = frErr(err.message); }
      login.busy = false; renderReglages(); break;
    }
    case "sendcode": {
      login.email = $("#email").value.trim().toLowerCase(); store.set("email", login.email);
      if (!login.email) { login.err = "Indiquez votre adresse e-mail"; return renderReglages(); }
      login.busy = true; login.err = login.info = ""; renderReglages();
      try { await SB.sendCode(login.email); login.sent = true; login.info = "E-mail envoyé ✔ Ouvrez le lien qu'il contient sur ce téléphone, puis choisissez un mot de passe."; } catch (err) { login.err = frErr(err.message); }
      login.busy = false; renderReglages(); break;
    }
    case "verify": {
      const code = $("#code").value.replace(/\s/g, "");
      if (!code) return;
      login.busy = true; login.err = login.info = ""; renderReglages();
      try { await SB.verify(login.email, code); login.sent = false; login.fromLink = true; S.since = { t: null, e: null, c: null }; S.cadeaux = {}; toast("Connecté·e ✔"); await sync(); } catch (err) { login.err = frErr(err.message); }
      login.busy = false; renderReglages(); break;
    }
    case "setpw": {
      const pw = $("#newpw").value;
      if (pw.length < 6) { login.err = "6 caractères minimum"; return renderReglages(); }
      login.busy = true; login.err = login.info = ""; renderReglages();
      try { await SB.setPassword(pw); login.fromLink = false; login.info = "Mot de passe enregistré ✔"; } catch (err) { login.err = frErr(err.message); }
      login.busy = false; renderReglages(); break;
    }
    case "logout":
      if (S.outbox.length && !confirm(`${S.outbox.length} changement(s) ne sont pas encore envoyés et seront perdus. Se déconnecter quand même ?`)) return;
      S.session = null; S.taches = {}; S.evts = {}; S.cadeaux = {}; S.membres = []; S.outbox = []; S.since = { t: null, e: null, c: null }; S.access = "?"; save();
      setSync("off", "Non connecté"); renderReglages(); break;

    case "save-profil": {
      const prenom = $("#p-prenom").value.trim(); const couleur = $("#p-colors .on")?.dataset.c || myColor();
      try { await SB.api("/rest/v1/rpc/todo_mon_profil", { method: "POST", body: { p_prenom: prenom, p_couleur: couleur } }); toast("Profil enregistré ✔"); await sync(); renderReglages(); }
      catch (err) { toast("Impossible : " + frErr(err.message)); }
      break;
    }
    case "add-member": {
      const email = $("#m-email").value.trim().toLowerCase(), prenom = $("#m-prenom").value.trim();
      const couleur = $("#m-colors .on")?.dataset.c || PALETTE[1];
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast("Adresse e-mail invalide");
      try { await SB.api("/rest/v1/todo_membres", { method: "POST", headers: { Prefer: "return=minimal" }, body: { email, prenom, couleur } }); toast(`${prenom || email} peut maintenant se connecter 🎉`); sound("fete"); await sync(); renderReglages(); }
      catch (err) { toast("Impossible : " + frErr(err.message)); }
      break;
    }
    case "del-member": {
      const em = el.dataset.e;
      if (!confirm(`Retirer l'accès de ${em} ? Ses tâches restent dans la liste.`)) return;
      try { await SB.api(`/rest/v1/todo_membres?email=eq.${encodeURIComponent(em)}`, { method: "DELETE" }); await sync(); renderReglages(); }
      catch (err) { toast("Impossible : " + frErr(err.message)); }
      break;
    }
  }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !sheetWrap.hidden) closeSheet(); });

/* ================================================================ démarrage */
// retour d'un lien de connexion reçu par e-mail (#access_token=…)
if (location.hash.includes("access_token")) {
  const p = new URLSearchParams(location.hash.slice(1));
  SB.setSession({ access_token: p.get("access_token"), refresh_token: p.get("refresh_token"), expires_in: p.get("expires_in"), expires_at: +p.get("expires_at") || undefined });
  try { S.session.email = JSON.parse(atob(p.get("access_token").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email.toLowerCase(); } catch {}
  save(); history.replaceState(null, "", location.pathname);
  login.fromLink = true; S.tab = "reglages";
}

render();
setSync(S.outbox.length ? "pending" : S.session ? "ok" : "off", S.session ? "Ouverture…" : "Non connecté");
sync();
window.addEventListener("online", sync);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { sync(); softRender(); } });
setInterval(() => { if (document.visibilityState === "visible" && sheetWrap.hidden) sync(); }, 15000);
// changement de jour pendant que l'app est ouverte
let day = today(); setInterval(() => { if (today() !== day) { day = today(); softRender(); } }, 60000);

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
