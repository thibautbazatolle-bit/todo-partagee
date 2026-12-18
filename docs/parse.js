// Lecture d'une phrase en français (tapée ou dictée) :
// « Appeler le plombier demain à 14h pour Thibaut » → titre, date, heure et personne.

export const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const pad = (n) => String(n).padStart(2, "0");
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15, vingt: 20 };
const num = (s) => (/^\d+$/.test(s) ? +s : NOMBRES[norm(s)] ?? (/^(1er|premier)$/i.test(s) ? 1 : NaN));

// Variantes avec ou sans accents, apostrophes droites ou courbes
const A = (s) => s.replace(/e/g, "[eéèê]").replace(/a/g, "[aàâ]").replace(/u/g, "[uûù]").replace(/'/g, "['’]").replace(/-/g, "[- ]?");
const B = "(^|[\\s,;:(])";          // début de mot
const E = "(?=$|[\\s,.;:!?)])";     // fin de mot

/**
 * @param {string} text
 * @param {{ members?: {email:string, prenom:string}[], me?: string, now?: Date, withTime?: boolean }} ctx
 * @returns {{ titre: string, date: string|null, heure: string|null, acteur: string|null|undefined }}
 *   acteur : undefined = rien trouvé, null = « nous deux », sinon e-mail du membre
 */
export function parse(text, { members = [], me = "", now = new Date(), withTime = true } = {}) {
  let t = " " + String(text || "").replace(/\s+/g, " ").trim() + " ";
  let date = null, heure = null, acteur;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const take = (re, fn) => {
    const m = t.match(re);
    if (!m) return false;
    const r = fn(m);
    if (r === false) return false;
    t = t.slice(0, m.index) + " " + t.slice(m.index + m[0].length);
    return true;
  };

  // ---------- personne
  const names = members.filter((m) => m.prenom).map((m) => ({ ...m, n: norm(m.prenom) }));
  if (names.length) {
    const alt = names.map((m) => m.prenom.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    take(new RegExp(`${B}(?:pour|par|a faire par|à faire par|@)\\s?(${alt})${E}`, "iu"), (m) => {
      const f = names.find((x) => x.n === norm(m[2])); if (!f) return false; acteur = f.email;
    }) || take(new RegExp(`${B}@(${alt})${E}`, "iu"), (m) => { acteur = names.find((x) => x.n === norm(m[2]))?.email; });
  }
  if (acteur === undefined) {
    take(new RegExp(`${B}(?:pour|par) moi(?:-m[eê]me)?${E}`, "iu"), () => { acteur = me || undefined; })
      || take(new RegExp(`${B}(?:pour |par )?(?:nous deux|tous les deux|toutes les deux|les deux|ensemble)${E}`, "iu"), () => { acteur = null; });
  }

  // ---------- heure (agenda seulement) : « à 14h », « vers 9h30 », « 18h », « midi »
  if (withTime) {
    take(new RegExp(`${B}(a |à |vers |pour )?(\\d{1,2}) ?(h|heures?|:) ?(\\d{2})?${E}`, "iu"), (m) => {
      const h = +m[3], mn = m[5] ? +m[5] : 0;
      if (h > 23 || mn > 59) return false;
      const attached = !/\s/.test(m[0].trim().replace(/^(a|à|vers|pour) /i, ""));
      if (!m[2] && !(attached && (m[5] || h >= 7))) return false; // « lire 2 h par jour » n'est pas une heure
      heure = `${pad(h)}:${pad(mn)}`;
    }) || take(new RegExp(`${B}(?:a |à |vers )?(midi|minuit)${E}`, "iu"), (m) => { heure = norm(m[2]) === "midi" ? "12:00" : "00:00"; });
  }

  // ---------- date
  const P = "(?:pour |avant |d'ici |d’ici |des |dès |le |ce |cette )?";
  const rules = [
    [`${P}(?:${A("aujourd'hui")}|ce soir|ce matin|cet ${A("apres-midi")}|ce midi|tout ${A("a")} l'heure|tout ${A("a")} l’heure)`, () => today],
    [`${P}${A("apres-demain")}`, () => addDays(today, 2)],
    [`${P}demain(?: matin| soir| midi| ${A("apres-midi")})?`, () => addDays(today, 1)],
    [`${P}(?:week-?end|weekend|samedi et dimanche)(?: prochain)?`, () => { const d = today.getDay(); return d === 6 || d === 0 ? today : addDays(today, 6 - d); }],
    [`${P}(?:la )?semaine prochaine`, () => addDays(today, ((8 - today.getDay()) % 7) || 7)],
    [`${P}(?:fin de (?:la )?semaine)`, () => addDays(today, (5 - today.getDay() + 7) % 7)],
    [`(?:dans|d'ici|d’ici) (\\d+|un|une|deux|trois|quatre|cinq|six|sept|huit|dix|quinze) (jours?|semaines?|mois)`, (m) => {
      const n = num(m[2]); if (!n) return null;
      if (/^j/.test(m[3])) return addDays(today, n);
      if (/^s/.test(m[3])) return addDays(today, 7 * n);
      return new Date(today.getFullYear(), today.getMonth() + n, today.getDate());
    }],
    [`${P}(\\d{1,2}|1er|premier) (${MOIS.map(A).join("|")})(?: (\\d{4}))?`, (m) => {
      const j = num(m[2]); const mo = MOIS.indexOf(norm(m[3]));
      if (!(j >= 1 && j <= 31) || mo < 0) return null;
      let y = m[4] ? +m[4] : today.getFullYear();
      let d = new Date(y, mo, j);
      if (!m[4] && d < addDays(today, -30)) d = new Date(y + 1, mo, j); // « le 3 janvier » en décembre = l'an prochain
      return d;
    }],
    [`${P}(${JOURS.join("|")})( prochain)?(?: matin| soir| midi| ${A("apres-midi")})?`, (m) => {
      const target = JOURS.indexOf(norm(m[2]));
      let diff = (target - today.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      return addDays(today, diff);
    }],
    [`(\\d{1,2})[/.](\\d{1,2})(?:[/.](\\d{2,4}))?`, (m) => {
      const j = +m[2], mo = +m[3] - 1;
      if (j < 1 || j > 31 || mo < 0 || mo > 11) return null;
      let y = m[4] ? (+m[4] < 100 ? 2000 + +m[4] : +m[4]) : today.getFullYear();
      let d = new Date(y, mo, j);
      if (!m[4] && d < addDays(today, -30)) d = new Date(y + 1, mo, j);
      return d;
    }],
    [`(?:le|pour le|avant le|d'ici le|d’ici le) (\\d{1,2}|1er|premier)`, (m) => {
      const j = num(m[2]); if (!(j >= 1 && j <= 31)) return null;
      let d = new Date(today.getFullYear(), today.getMonth(), j);
      if (d < today) d = new Date(today.getFullYear(), today.getMonth() + 1, j);
      return d;
    }],
  ];
  for (const [src, fn] of rules) {
    if (take(new RegExp(`${B}${src}${E}`, "iu"), (m) => { const d = fn(m); if (!d || isNaN(d)) return false; date = iso(d); })) break;
  }

  let titre = t.replace(/\s+/g, " ").replace(/\s+([,.;:!?])/g, "$1").replace(/^[\s,;:.-]+|[\s,;:-]+$/g, "").trim();
  if (titre) titre = titre[0].toLocaleUpperCase("fr-FR") + titre.slice(1);
  return { titre, date, heure, acteur };
}
