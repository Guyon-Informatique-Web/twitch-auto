// Jeux suivis : fonctions pures partagees par le service worker et le popup (testables en Node).
// Une campagne : { id, name, game, start, end, mins, ids } ; mins = minutes de visionnage de chaque
// recompense, ids = leurs identifiants, dans le meme ordre ; chans = les seules chaines ou elle se
// gagne ([] : toutes celles du jeu ; absent : pas encore lu). Un jeu est reconnu par son nom normalise (key), jamais par le texte exact : la page
// Campagnes ecrit "Tom Clancy's The Division", le lien du stream "tom-clancys-the-division".
(function (root) {
  const U = (typeof module !== 'undefined' && module.exports) ? require('./util.js') : root.TAUtil;
  const MAX_SEEN = 600;
  const UNDO_MS = 24 * 3600 * 1000;            // un ajout groupe ou automatique s'annule pendant ce temps
  const MAX_CHANS = 300;
  const OFFLINE_RETRY_MS = 15 * 60 * 1000;     // aucune chaine en direct : nouvel essai
  const OFFLINE_EACH_MS = 3.5 * 60 * 1000;     // par jeu hors ligne : une recherche sans personne prend 70 a 90 s, 2 min au pire
  const OFFLINE_PRESS_MS = 5 * 60 * 1000;      // idem entre les jeux qui n'attendent pas (etoile, fin proche)
  // Campagne reservee qui passe devant une campagne ouverte a toutes les chaines du meme jeu.
  const SIDE_MS = 15 * 60 * 1000;              // au plus un essai par quart d'heure, toutes confondues
  const SIDE_EACH_MS = 30 * 60 * 1000;         // et un par demi-heure pour chacune
  const SIDE_SPARE_MS = 45 * 60 * 1000;        // marge laissee a l'autre : chargements, releves, coupures
  const PART_SPARE_MS = 5 * 60 * 1000;         // marge pour gagner une derniere recompense : trouver une chaine, releve en retard
  const TRY_MIN = 30;                          // minutes que prend au moins l'essai d'un jeu ou rien n'avance
  const CLOSING_MS = 4 * 60 * 60 * 1000;       // une campagne commencee qui ferme dans ce delai n'est plus interrompue si elle y perdait
  const SOON_MS = 24 * 60 * 60 * 1000;         // une campagne qui ferme dans ce delai passe devant si attendre lui faisait perdre une recompense
  const SWAP_MIN = 5;                          // minutes perdues a changer de jeu
  const MAX_AHEAD = 30;                        // jeux qui passent avant celui en cours : au-dela, le calcul serait long pour rien
  const STAY_MIN = 15;                         // marge de plus pour lui reprendre la place : sans elle, deux jeux alterneraient
  const HALT_MS = 60 * 60 * 1000;              // image qui s'arrete, aucune autre chaine : nouvel essai au-dela
  const HALT_MIN_MS = 5 * 60 * 1000;
  const ASIDE_MS = 12 * 60 * 60 * 1000;        // jeu ou rien n'avance : nouvel essai au-dela
  const ASIDE_SOON = [60 * 60 * 1000, 3 * 60 * 60 * 1000];   // un drop commence serait perdu : 1 h, puis 3 h, puis 12 h
  const LIST_TTL_MS = 3 * 60 * 60 * 1000;      // la liste des campagnes est relue au-dela
  const LIST_FIRST_TTL_MS = 60 * 60 * 1000;    // idem avec un jeu prioritaire : sa campagne peut ne durer qu'une nuit

  // Les memes noms reviennent des milliers de fois par passe avec plus de cent jeux suivis : gardes en memoire.
  const keys = new Map();
  function key(name) {
    if (typeof name !== 'string') return U.gameKey(name);
    let k = keys.get(name);
    if (k === undefined) {
      if (keys.size >= 5000) keys.clear();
      keys.set(name, k = U.gameKey(name));
    }
    return k;
  }

  // Liste de jeux saisie ou importee : textes courts, sans doublon, autant qu'on veut.
  function sanitizeGames(list) {
    const out = [];
    const seen = new Set();
    (Array.isArray(list) ? list : []).forEach((x) => {
      const name = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      const k = key(name);
      if (!k || seen.has(k)) return;
      seen.add(k);
      out.push(name);
    });
    return out;
  }

  // Recherche d'un jeu par ce qu'on tape. rank 0 : c'est son nom ; 1 : il commence ainsi ; 2 : un de ses
  // mots, ou chaque mot tape ("call duty") ; 3 : ses initiales ("gta", "cs2") ; 4 : au milieu d'un mot.
  // Ordre alphabetique dans chaque rang.
  function searchGames(query, names, lang) {
    const words = (s) => String(s).replace(/['\u2019]/g, '').split(/[^\p{L}\p{N}\p{M}]+/u).map(key).filter(Boolean);
    const q = key(query);
    const typed = words(query);
    const rank = (name) => {
      const k = key(name);
      if (!q) return 1;
      if (k === q) return 0;
      if (k.startsWith(q)) return 1;
      const w = words(name);
      if (w.some((x, i) => w.slice(i).join('').startsWith(q)) || typed.every((x) => w.some((y) => y.startsWith(x)))) return 2;
      if (q.length > 1 && w.map((x) => (/^\d+$/.test(x) ? x : [...x][0])).join('').startsWith(q)) return 3;
      return q.length > 2 && k.includes(q) ? 4 : -1;
    };
    return names.map((name) => ({ name, rank: rank(name) })).filter((x) => x.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, lang, { sensitivity: 'base', numeric: true }));
  }

  // Noms de jeux deja vus sur la page Campagnes : la recherche connait aussi ceux qui n'ont rien
  // d'ouvert en ce moment. Les plus recents d'abord, 600 au plus.
  function rememberGames(seen, list) {
    const out = new Map();
    [...(list || []).map((c) => c.game), ...(Array.isArray(seen) ? seen : [])]
      .forEach((g) => { if (typeof g === 'string' && key(g) && !out.has(key(g))) out.set(key(g), g.slice(0, 100)); });
    return [...out.values()].slice(0, MAX_SEEN);
  }

  // Reglages des jeux suivis. gamesFirst : jeux prioritaires, toujours pris dans la liste ; gamesOrder :
  // 'manual' (l'ordre de la liste) ou 'end' (la campagne qui finit le plus tot).
  function sanitizeFarm(s) {
    const games = sanitizeGames(s && s.games);
    const first = new Set(sanitizeGames(s && s.gamesFirst).map(key));
    return { games, gamesFirst: games.filter((g) => first.has(key(g))), gamesOrder: s && s.gamesOrder === 'manual' ? 'manual' : 'end' };
  }

  // Jeux bloques : ni ajoutes tout seuls, ni proposes, ni pris par "Tout ajouter". Un jeu suivi n'est
  // jamais bloque : l'ajouter a la main le debloque.
  function blockedGames(s) {
    const mine = new Set(sanitizeGames(s && s.games).map(key));
    return sanitizeGames(s && s.gamesBlocked).filter((g) => !mine.has(key(g)));
  }

  // Nouveaux jeux a suivre tout seul (settings.gamesAuto) : ceux dont une campagne est ouverte et qui n'ont
  // pas encore ete vus depuis l'activation. offered : { ready, keys } cles deja vues ; pas ready : premiere
  // lecture, on note sans rien ajouter. Un jeu retire de la liste y reste, il ne revient donc pas.
  function autoGames(s, list, offered, now) {
    const open = new Map();
    (list || []).forEach((c) => { const k = key(c.game); if (c.start <= now && c.end > now && !open.has(k)) open.set(k, c.game); });
    if (!open.size) return { add: [], offered };
    const { ready = false, keys: seen = [] } = offered || {};
    const known = new Set(seen);
    const mine = new Set([...sanitizeGames(s.games), ...blockedGames(s)].map(key));
    const add = !ready ? [] : [...open].filter(([k]) => !known.has(k) && !mine.has(k)).map(([, game]) => game);
    return { add, offered: { ready: true, keys: [...new Set([...known, ...open.keys()])] } };
  }

  // Ce qu'on peut encore retirer d'un clic, sauf les jeux qui ont recu une etoile. bulk : dernier "Tout
  // ajouter" { ts, games } ; fresh : ajoutes tout seuls [{ game, at }], le plus recent d'abord. 24 h chacun.
  function bulkLeft(s, bulk, now) {
    if (!bulk || !Array.isArray(bulk.games) || !(now - bulk.ts < UNDO_MS)) return [];
    const added = new Set(sanitizeGames(bulk.games).map(key));
    const { games, gamesFirst } = sanitizeFarm(s);
    return games.filter((g) => added.has(key(g)) && !gamesFirst.includes(g));
  }
  function freshLeft(s, fresh, now) {
    const { games, gamesFirst } = sanitizeFarm(s);
    const mine = new Map(games.filter((g) => !gamesFirst.includes(g)).map((g) => [key(g), g]));
    const recent = (Array.isArray(fresh) ? fresh : []).filter((x) => x && now - x.at < UNDO_MS && mine.has(key(x.game)));
    return [...new Set(recent.sort((a, b) => b.at - a.at).map((x) => mine.get(key(x.game))))];
  }

  // Deplace un jeu d'un cran (step -1 ou 1), ou tout en haut (step 'top'), parmi ceux de meme priorite :
  // les prioritaires restent devant.
  function moveGame(s, k, step) {
    const { games, gamesFirst } = sanitizeFarm(s);
    const first = new Set(gamesFirst.map(key));
    const group = games.filter((g) => first.has(key(g)) === first.has(k));
    const i = group.findIndex((g) => key(g) === k);
    if (step === 'top' && i > 0) {   // les jeux de l'autre priorite gardent leur place dans la liste
      const next = [group[i], ...group.filter((g) => g !== group[i])];
      return games.map((g) => (group.includes(g) ? next.shift() : g));
    }
    if (i < 0 || !group[i + step]) return games;
    const a = games.indexOf(group[i]); const b = games.indexOf(group[i + step]);
    [games[a], games[b]] = [games[b], games[a]];
    return games;
  }

  // Campagnes lues dans la page (campaigns.js). Seules celles qui se gagnent en REGARDANT sont
  // gardees : une recompense contre abonnement (subs) n'avance pas avec le temps.
  function sanitizeCampaigns(list) {
    const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const out = [];
    const seen = new Set();
    (Array.isArray(list) ? list.slice(0, 1000) : []).forEach((c) => {
      if (!c || typeof c !== 'object') return;
      const id = str(c.id, 64);
      const game = str(c.game, 100);
      const end = Number(c.end);
      const start = Number(c.start);
      const drops = (Array.isArray(c.drops) ? c.drops : []).slice(0, 50);
      const watched = drops.filter((d) => Array.isArray(d) && Number(d[0]) > 0 && Number(d[0]) < 1e5 && !Number(d[1]));
      const mins = watched.map((d) => Math.round(Number(d[0])));
      const ids = sanitizeIds(watched.map((d) => d[2]));
      if (!id || seen.has(id) || !key(game) || !(end > 0) || !Number.isFinite(start) || !mins.length) return;
      seen.add(id);
      const camp = { id, name: str(c.name, 120), game, start, end, mins };
      if (ids.length === mins.length) camp.ids = ids;
      const proof = camp.ids && sanitizeProof(c.proof, camp.ids);
      if (proof) camp.proof = proof;
      if (c.asked === true) camp.asked = true;
      const link = linkUrl(c.link);
      if (link) camp.link = link;
      if (Array.isArray(c.chans)) {
        const chans = [...new Set(c.chans.filter((x) => typeof x === 'string').map((x) => x.toLowerCase()).filter((x) => /^[a-z0-9_]{1,25}$/.test(x)))].slice(0, MAX_CHANS);
        if (chans.length || !c.chans.length) camp.chans = chans;   // noms illisibles : pas "toutes les chaines"
      }
      out.push(camp);
    });
    return out;
  }

  // Ou relier son compte de jeu a Twitch. Une adresse chez Twitch (vu le 31/12/2026 : ELDEN RING) : rien a relier.
  function linkUrl(v) {
    try {
      const u = new URL(typeof v === 'string' && v.length <= 500 ? v : '');
      return u.protocol === 'https:' && !/(^|\.)twitch\.tv$/.test(u.hostname) ? u.href : '';
    } catch (e) { return ''; }
  }

  // Identifiants de drops (page Campagnes, recompenses obtenues de l'inventaire), sans doublon.
  function sanitizeIds(list) {
    return [...new Set((Array.isArray(list) ? list : []).filter((x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)))].slice(0, 2000);
  }

  // Minutes des recompenses pas encore obtenues ; null si l'inventaire ne l'a pas dit. [] : campagne finie.
  function toEarn(c, earned) {
    if (!earned || !Array.isArray(earned.ids) || !c.ids) return null;
    const got = new Set(earned.ids);
    const no = new Set(earned.not || []);   // barre incomplete a l'instant : pas obtenu
    const proof = c.proof || {};
    // Objet obtenu : toutes les recompenses du drop, a lui seul, recues depuis son debut.
    c.ids.forEach((id) => {
      const d = U.own(proof, id);
      if (d && !d.x && !no.has(id) && d.b.length && d.b.every((b) => U.own(earned.claims, b) >= d.s)) got.add(id);
    });
    // Un seul temps de visionnage par campagne : une recompense obtenue prouve les plus courtes, meme quand
    // Twitch les a effacees de l'inventaire. Jamais a duree egale, ni quand des drops s'enchainent ou
    // n'ouvrent pas en meme temps.
    const all = Object.values(proof);
    const apart = all.some((d) => d.p) || new Set(all.map((d) => d.s)).size > 1;
    const top = apart ? 0 : Math.max(0, ...c.mins.filter((m, i) => got.has(c.ids[i])));
    return c.mins.filter((m, i) => !got.has(c.ids[i]) && (m >= top || no.has(c.ids[i])));
  }
  // Toutes les recompenses de la campagne sont dans les objets obtenus : recues, pas seulement regardees.
  function received(c, earned) {
    return !!earned && !!c.ids && c.ids.every((id) => { const d = U.own(c.proof || {}, id); return !!d && !d.x && d.b.length > 0 && d.b.every((b) => U.own(earned.claims, b) >= d.s); });
  }
  // Les objets obtenus ne valent que pour le compte dont vient la liste recente.
  function withClaims(earned, claims) {
    if (!earned) return null;
    return claims && (claims.who || '') === (earned.who || '') ? { ...earned, claims: claims.map } : earned;
  }

  // Identifiant d'une recompense (jusqu'a 122 caracteres le 31/12/2026, plus long que celui d'un drop).
  const benefitId = (x) => typeof x === 'string' && /^[\w-]{1,200}$/.test(x);
  // Lu sur la carte depliee (campaigns.js) : [drop, debut, recompenses, enchaine].
  function sanitizeProof(list, ids) {
    const proof = {};
    (Array.isArray(list) ? list.slice(0, 50) : []).forEach((d) => {
      if (!Array.isArray(d) || !ids.includes(d[0]) || !(Number(d[1]) > 0) || !Array.isArray(d[2])) return;
      const b = d[2].slice(0, 20);
      // Une recompense illisible : le drop ne peut pas etre prouve.
      proof[d[0]] = { s: Number(d[1]), b: b.every(benefitId) ? b : [], ...(d[3] ? { p: 1 } : {}) };
    });
    return Object.keys(proof).length ? proof : null;
  }
  // Qui donne chaque recompense : { recompense: drop, ou '' si plusieurs }. Garde d'une liste a l'autre : la
  // campagne qui la donnait aussi peut etre fermee. Une recompense a plusieurs drops ne dit pas lequel a ete
  // gagne (x), et tant qu'une campagne du jeu n'est pas lue, on ne sait pas qui d'autre la donne. Un drop deja
  // juge a lui seul (v) le reste : une nouvelle campagne pas encore lue ne fait pas oublier ce qui etait reconnu.
  // raw : la liste telle que la page l'envoie, campagnes par abonnement seul comprises (elles ne sont pas gardees).
  const MAX_GIVERS = 5000;
  function markShared(list, givers, raw) {
    const out = { ...givers };
    const note = (b, drop) => { const had = U.own(out, b); if (had === undefined) out[b] = drop; else if (had !== drop) out[b] = ''; };
    (Array.isArray(raw) ? raw.slice(0, 1000) : []).forEach((c) => (c && Array.isArray(c.proof) ? c.proof.slice(0, 50) : []).forEach((d) => {
      if (Array.isArray(d) && sanitizeIds([d[0]]).length && Array.isArray(d[2])) d[2].slice(0, 20).filter(benefitId).forEach((b) => note(b, d[0]));
    }));
    (list || []).forEach((c) => Object.entries(c.proof || {}).forEach(([id, d]) => d.b.forEach((b) => note(b, id))));
    const blind = new Set((list || []).filter((c) => !c.proof).map((c) => key(c.game)));
    (list || []).forEach((c) => Object.values(c.proof || {}).forEach((d) => {
      const shared = d.b.some((b) => U.own(out, b) === '');
      if (shared || (blind.has(key(c.game)) && !d.v)) { d.x = 1; delete d.v; } else { d.v = 1; delete d.x; }
    }));
    const all = Object.entries(out);
    return all.length > MAX_GIVERS ? Object.fromEntries(all.slice(-MAX_GIVERS)) : out;
  }

  // Objets obtenus gardes : { who, map: { recompense: recue le }, from, newest }. from : la lecture est complete
  // depuis cette date (0 : tout). msg : une lecture, du plus recent vers le plus ancien.
  const MAX_CLAIMS = 4000;
  function mergeClaims(old, msg) {
    const read = (Array.isArray(msg.list) ? msg.list.slice(0, MAX_CLAIMS) : []).filter((x) => Array.isArray(x) && benefitId(x[0]) && Number(x[1]) > 0);
    const who = typeof msg.who === 'string' && /^\w{1,25}$/.test(msg.who) ? msg.who : '';
    const was = (old && old.who) || '';
    const keep = old && !(who && was && who !== was) ? old : null;
    if (!read.length) return keep;
    const times = read.map((x) => Number(x[1]));
    const oldest = Math.min(...times);
    const newest = Math.max(...times, (keep && keep.newest) || 0);
    // Raccordee a la lecture gardee, elle la prolonge ; sinon il reste un trou entre les deux.
    const joined = keep && oldest <= keep.newest;
    const from = msg.all === true ? 0 : joined ? Math.min(keep.from, oldest) : oldest;
    const map = { ...(keep && keep.map) };
    read.forEach(([b, at]) => { map[b] = Math.max(Number(at), U.own(map, b) || 0); });
    const all = Object.entries(map);
    const kept = all.length > MAX_CLAIMS ? Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, MAX_CLAIMS)) : map;
    return { ...((who || was) && { who: who || was }), map: kept, from, newest, ...(typeof msg.hidden === 'boolean' && { hidden: msg.hidden }), ...(msg.pages >= 0 && { pages: Number(msg.pages) }) };
  }

  // Drops en cours (releve de l'inventaire) d'une campagne. Le nom de campagne tranche quand un jeu
  // en a plusieurs ; si aucun nom ne correspond, on ne sait pas : tous ceux du jeu. La carte d'une
  // campagne reservee n'a pas de lien vers son jeu (mesure du 23/12/2026, World of Tanks) : son nom suffit.
  function dropsOf(c, campaigns, stats) {
    const k = key(c.game);
    const all = (stats && Array.isArray(stats.inProgress) ? stats.inProgress : []).filter((d) => d && typeof d === 'object');
    const drops = all.filter((d) => key(d.gameSlug) === k || key(d.game) === k);
    const named = all.filter((d) => key(c.name) && key(d.campaign) === key(c.name) && (drops.includes(d) || (!d.gameSlug && !d.game)));
    if (named.length) return named;
    const others = (campaigns || []).filter((x) => x.id !== c.id && key(x.game) === k).map((x) => key(x.name));
    return drops.some((d) => others.includes(key(d.campaign))) ? [] : drops;
  }

  // Minutes encore a regarder : lues sur l'inventaire si la campagne y avance, sinon sa duree entiere.
  function leftMin(c, campaigns, stats, earned) {
    const left = U.campaignRemainingMin(dropsOf(c, campaigns, stats));
    const todo = toEarn(c, earned);
    return left != null ? left : Math.max(...(todo && todo.length ? todo : c.mins));
  }

  // Minutes jusqu'a la prochaine recompense (la plus proche), meme si le reste ne peut plus etre gagne.
  function soonMin(c, campaigns, stats, earned) {
    const v = dropsOf(c, campaigns, stats).map((d) => d.remainingMin).filter((x) => typeof x === 'number' && x > 0);
    const todo = toEarn(c, earned);
    return Math.min(...(v.length ? v : todo && todo.length ? todo : c.mins));
  }

  // L'inventaire dit que meme sa prochaine recompense arrive apres la fin : plus rien a y gagner. Le
  // pourcentage est arrondi vers le bas : le reste reel peut etre plus court de 1 % de la duree.
  function tooLate(c, campaigns, stats, now) {
    const drops = dropsOf(c, campaigns, stats);
    const least = (d) => d.remainingMin - (d.percent < 100 ? d.remainingMin / (100 - d.percent) : 0);
    return drops.length > 0 && drops.every((d) => typeof d.remainingMin === 'number' && least(d) * 60000 > c.end - now + PART_SPARE_MS);
  }

  // Mise de cote "rien n'avance" (k : le jeu, ou l'identifiant d'une campagne reservee) : les campagnes
  // concernees, et ou elles en sont. n : combien de fois de suite.
  function asideCamps(k, list, now) {
    return (list || []).filter((c) => c.start <= now && c.end > now && (reserved(c) ? c.id === k : key(c.game) === k));
  }
  // Deux campagnes du meme nom pour un jeu (vu le 29/12/2026 : Tarkov, une ouverte et une reservee) :
  // l'inventaire ne dit pas a laquelle est un drop, sauf par sa duree, si une seule des deux l'a encore a gagner.
  function asideDrops(c, list, stats, earned, now) {
    const twins = (list || []).filter((x) => x.id !== c.id && x.start <= now && x.end > now && key(x.game) === key(c.game) && key(x.name) === key(c.name));
    const has = (x, d) => (toEarn(x, earned) || x.mins).some((m) => Math.round(m * (1 - d.percent / 100)) === d.remainingMin);
    return dropsOf(c, list, stats).filter((d) => !twins.length || (has(c, d) && !twins.some((x) => has(x, d))));
  }
  function asideState(c, list, stats, earned, now) {
    const drops = asideDrops(c, list, stats, earned, now);
    const todo = toEarn(c, earned);
    return { n: drops.length, sum: drops.reduce((x, d) => x + (Number(d.percent) || 0), 0), todo: todo ? todo.length : null };
  }
  function asideNote(k, n, list, stats, earned, now) {
    const was = {};
    asideCamps(k, list, now).forEach((c) => { was[c.id] = asideState(c, list, stats, earned, now); });
    return { until: now + ASIDE_MS, why: 'stuck', at: now, n, was };
  }
  // Fin de cette mise de cote, revue chaque minute. 0 : ca avance quand meme (un pourcentage monte, ou une
  // recompense est obtenue), elle est levee. Plus tot que prevu si attendre ferait perdre un drop commence
  // (vu le 29/12/2026 : Escape from Tarkov mis de cote 12 h avec un drop a 89 %, campagne fermee 3 h apres).
  function asideUntil(a, k, list, stats, earned, now) {
    const camps = asideCamps(k, list, now);
    const moved = camps.some((c) => {
      const was = U.own(a.was, c.id);
      const is = asideState(c, list, stats, earned, now);
      if (was && ((is.n === was.n && is.sum > was.sum) || (is.todo != null && was.todo != null && is.todo < was.todo))) return true;
      // Drops apparus ou disparus : rien de prouve, mais c'est d'ici que la hausse suivante se mesure.
      if (!was || is.n !== was.n) a.was = { ...a.was, [c.id]: { ...is, todo: is.todo == null && was ? was.todo : is.todo } };
      return false;
    });
    if (moved) return 0;
    const at = a.at || a.until - ASIDE_MS;   // sans date : note par une version d'avant la 1.21
    const wait = ASIDE_SOON[a.n || 0];
    if (!wait) return a.until;
    const fits = (min, from, c) => from + min * 60000 + PART_SPARE_MS <= c.end;
    const lost = camps.some((c) => asideDrops(c, list, stats, earned, now).some((d) => d.percent > 0 && typeof d.remainingMin === 'number' &&
      !fits(d.remainingMin, at + ASIDE_MS, c) && fits(d.remainingMin, Math.max(now, at + wait), c)));
    return lost ? Math.min(a.until, at + wait) : a.until;
  }

  // Minutes encore a regarder pour chaque recompense pas obtenue, de la plus proche a la plus longue. Une
  // campagne n'a qu'un temps de visionnage : lu sur ses cartes d'inventaire, il vaut pour toutes ses
  // recompenses. Pourcentages arrondis vers le bas, donc la carte la plus avancee est la plus juste ; mais entre
  // deux campagnes du meme nom que rien ne departage, le plus petit temps, pour ne pas promettre trop.
  function rewardMins(c, list, stats, earned, now) {
    const todo = toEarn(c, earned) || c.mins;
    const watched = (drops) => drops.flatMap((d) => todo.filter((m) => Math.round(m * (1 - d.percent / 100)) === d.remainingMin).map((m) => m - d.remainingMin));
    const cards = dropsOf(c, list, stats).filter((d) => typeof d.remainingMin === 'number' && d.remainingMin > 0);
    const own = watched(asideDrops(c, list, stats, earned, now).filter((d) => cards.includes(d)));
    const any = own.length ? own : watched(cards);
    const mins = any.length || !cards.length
      ? todo.map((m) => Math.max(1, m - (own.length ? Math.max(...own) : any.length ? Math.min(...any) : 0)))
      : cards.map((d) => d.remainingMin);   // durees inconnues de la page Campagnes : le reste lu suffit
    return mins.sort((a, b) => a - b);
  }

  // Pause d'une campagne dont l'image s'arrete : une heure, moins si elle y perdait une recompense encore possible. La
  // moitie du temps de reste, pour garder d'autres essais (vu le 01/01/2027 : 65 min a regarder, 2 h devant elle, perdues).
  function haltMs(c, list, stats, earned, now) {
    const time = c.end - now;
    const can = rewardMins(c, list, stats, earned, now).filter((m) => m * 60000 <= time);
    return can.length ? Math.min(HALT_MS, Math.max(HALT_MIN_MS, (time - can[can.length - 1] * 60000) / 2)) : HALT_MS;
  }

  // Delai avant de rechercher a nouveau un jeu (sa cle) sans personne en direct. Avec beaucoup de jeux hors
  // ligne, les premiers seraient deja a reessayer avant que les derniers aient eu leur tour : il s'allonge.
  // Un jeu prioritaire ou dont une campagne ferme bientot n'attend pas les autres, seulement ses semblables ;
  // ceux-la prennent alors moins de la moitie du temps de recherche.
  // Une campagne reservee (notee a son identifiant) se verifie sans ouvrir de page : elle ne compte pas.
  function offlineWait(settings, campaigns, none, now) {
    const { games, gamesFirst } = sanitizeFarm(settings);
    const press = new Set(gamesFirst.map(key));
    (campaigns || []).forEach((c) => { if (!reserved(c) && c.start <= now && c.end > now && c.end - now <= CLOSING_MS) press.add(key(c.game)); });
    const off = games.map(key).filter((k) => U.own(none, k));
    const pressed = Math.max(OFFLINE_RETRY_MS, off.filter((k) => press.has(k)).length * OFFLINE_PRESS_MS);
    const others = Math.max(OFFLINE_RETRY_MS, off.length * OFFLINE_EACH_MS);
    return (k) => (press.has(k) ? Math.min(pressed, others) : others);
  }

  // Campagne reservee a certaines chaines. Personne en direct et mise de cote se notent alors pour elle
  // seule (none et aside a son identifiant), pas pour tout le jeu : les autres campagnes restent ouvertes.
  function reserved(c) { return !!c && Array.isArray(c.chans) && c.chans.length > 0; }

  // a passe avant b : jeu prioritaire d'abord, puis l'ordre choisi.
  function ahead(a, b, manual) {
    return Number(b.first) - Number(a.first) || (manual ? a.rank - b.rank : (a.due || 0) - (b.due || 0));
  }

  // r d'abord ferait perdre x : il ne resterait plus le temps de finir x ensuite.
  function costs(r, x, now) { return (r.left + x.left) * 60000 + SIDE_SPARE_MS > x.end - now; }

  // row.pack : campagnes reservees du jeu qui ferment en meme temps que celle choisie, elle comprise. La plus
  // courte est prise d'abord, mais il ne faut pas oublier les autres quand un autre jeu demande la place. Vaut
  // aussi une fois la campagne en cours : sinon l'autre jeu reprendrait la place une minute apres.

  // r, qu'on ne peut plus finir, ferait perdre x, qui peut l'etre.
  function spoils(r, x, now) { return r.part && r.first === x.first && x.pack.some((c) => !c.part && costs(r, c, now)); }

  // x, commencee et qui ferme bientot, passe avant r, qui a tout le temps d'etre finie apres (vu le
  // 28/12/2026 : un jeu reessaye pour rien 30 min a fait perdre un drop a 86 %). Un essai prend au moins
  // TRY_MIN. Un jeu prioritaire (etoile) passe quand meme devant un jeu qui ne l'est pas.
  function holds(x, r, now) {
    return x.first >= r.first && x.end - now <= CLOSING_MS && x.pack.some((c) => c.started && c.left * 60000 <= c.end - now + PART_SPARE_MS &&
      (Math.max(r.left, TRY_MIN) + c.left) * 60000 > c.end - now && !costs(c, r, now));
  }

  // Entre campagnes reservees d'un meme jeu : la fin la plus proche ; a fin egale, celles qu'on peut finir,
  // et la plus courte d'abord, pour en finir le plus possible (vu le 28/12/2026, World of Tanks : quatre
  // fermaient a 17 h, la plus longue d'abord). Pas pour les campagnes ouvertes a toutes les chaines :
  // elles avancent ensemble.
  function shortFirst(a, b) { return a.end - b.end || Number(a.part) - Number(b.part) || a.left - b.left; }

  // Campagnes d'un jeu qui ferment sous 24 h : { end, mins, camps }. Celles ouvertes a toutes les chaines et de meme
  // fin avancent ensemble, elles n'en font qu'une ; chaque campagne reservee compte a part.
  function closingOf(camps, minsOf, now) {
    const out = [];
    camps.filter((c) => c.end - now <= SOON_MS).forEach((c) => {
      const same = !reserved(c) && out.find((x) => x.end === c.end && !reserved(x.camps[0]));
      const it = same || { end: c.end, mins: [], camps: [] };
      it.camps.push(c);
      it.mins = [...it.mins, ...minsOf(c)].sort((a, b) => a - b);
      if (!same) out.push(it);
    });
    return out;
  }

  // Le plus de recompenses gagnables en commencant dans from minutes, a raison d'un jeu a la fois : { n, min, picks }.
  // Les faire dans l'ordre des fermetures suffit : tout choix faisable le reste dans cet ordre. stay : campagne en cours,
  // aucun changement a payer si elle continue.
  function most(items, from, now, stay) {
    let ways = [{ min: from, picks: [] }];   // ways[n] : la facon la plus courte d'en gagner n
    [...items].sort((a, b) => a.end - b.end).forEach((it) => {
      const next = [...ways];
      ways.forEach((w, n) => it.mins.forEach((m, i) => {
        const min = w.min + m + (it === stay && !w.picks.length ? 0 : SWAP_MIN);
        const at = n + i + 1;
        if (min * 60000 <= it.end - now && (!next[at] || next[at].min > min)) next[at] = { min, picks: [...w.picks, it] };
      }));
      ways = next;
    });
    const n = ways.length - 1;
    return { n, ...ways[n] };
  }

  // Une campagne qui ferme sous 24 h passe avant un jeu qui a le temps d'attendre, si celui-ci d'abord faisait perdre une
  // recompense (mesure des 29 et 30/12/2026 : 4 recompenses gagnees sur 9 possibles ; le 31, trois campagnes fermaient
  // le jour meme derriere une autre qui avait six jours). Entre celles qui ferment, l'ordre qui en gagne le plus.
  // list : deja dans l'ordre choisi ; la priorite (etoile) reste au-dessus. Rend { row, item } (item null : row continue
  // ce qu'il fait), ou null : rien n'y perd.
  function closing(list, current, now) {
    const top = list[0];
    const peers = list.filter((r) => r.first === top.first);
    const mine = (r) => r.soon.find((it) => it.camps.some((c) => c.id === r.id));   // celle que ce jeu ferait maintenant
    const real = peers.flatMap((r) => r.soon);
    if (!real.length) return null;
    const cur = peers.includes(current) ? current : null;
    const stay = cur ? mine(cur) : null;
    const spare = SIDE_SPARE_MS / 60000;
    // Recompenses gagnables avec r d'abord, puis les autres apres late minutes de marge.
    const withFirst = (r, late) => {
      const it = mine(r);
      if (!it) return most(real, r.left + late, now, stay).n;
      const others = real.filter((x) => x !== it);
      // Au pire, elle ne gagne rien et les autres suivent.
      return Math.max(most(others, it.mins[0] + late, now).n, ...it.mins.map((m, i) => {
        const end = m + (it === stay ? 0 : SWAP_MIN);
        return end * 60000 > it.end - now ? 0 : i + 1 + most(others, end + late, now).n;
      }));
    };
    // Le premier de la liste ne cede sa place que si on en gagne plus en lui gardant la meme marge.
    const own = mine(top);
    const items = real.map((it) => (it === own ? { ...it, end: it.end - SIDE_SPARE_MS, of: it } : it));
    const all = most(items, 0, now, own && own === stay ? items[real.indexOf(own)] : stay);
    if (all.n <= withFirst(top, spare + (stay && cur !== top ? STAY_MIN : 0))) {
      // best peut lui en preferer une autre : pas si on en gagnait moins, sinon les deux alterneraient.
      const other = best(list, now);
      return other !== top && withFirst(other, 0) < withFirst(top, 0) ? { row: top, item: null } : null;
    }
    if (!own && (all.min + top.left + spare) * 60000 > top.end - now) return null;
    if (stay && withFirst(cur, 0) >= all.n) return { row: cur, item: stay };
    // Une campagne reservee, passee devant celle du meme jeu qui ferme, finit tant que rien n'y perd.
    if (cur && !stay && cur.soon.length && withFirst(cur, spare) >= all.n) return { row: cur, item: null };
    // La fin la plus proche ; a fin egale, la recompense la plus courte d'abord, puis l'ordre choisi.
    const picks = all.picks.map((it) => it.of || it);
    const item = real.filter((it) => picks.includes(it)).sort((a, b) => a.end - b.end || a.mins[0] - b.mins[0])[0];
    return { row: peers.find((r) => r.soon.includes(item)), item };
  }

  // Le premier a farmer parmi list, deja dans l'ordre choisi.
  function best(list, now) {
    const clean = list.filter((r) => !list.some((x) => x !== r && spoils(r, x, now)));
    const top = clean[0] || list[0];
    return clean.find((x) => x !== top && holds(x, top, now)) || top;
  }

  // urgent : ce qui passe devant la campagne en cours, dans l'ordre : d'autres jeux, puis les campagnes
  // reservees du meme jeu (side).
  // Etat de chaque jeu suivi, dans l'ordre ou il sera farme : les prioritaires, puis la campagne qui
  // finit le plus tot, ou l'ordre de la liste (settings : sanitizeFarm). farm : { cur, none, aside, done } ecrit par le service worker ; earned : { ts, ids }
  // recompenses obtenues lues sur l'inventaire. status :
  //  current  en cours ; open  a farmer ; offline  personne en direct (retryAt) ; short  finit avant
  //  la prochaine recompense ; aside  mis de cote (until, why) ; done  plus rien a gagner ; empty.
  // part : pas le temps de tout gagner, left va jusqu'a la prochaine recompense.
  // link : ou relier le compte de jeu ; last : pas relie et sans etoile, passe apres tous les autres.
  const ORDER = { current: 0, open: 1, offline: 1, short: 2, aside: 3, done: 4, empty: 5 };
  function plan({ settings, campaigns, farm, stats, earned }, now) {
    const f = farm || {};
    const list = campaigns || [];
    const { games, gamesFirst, gamesOrder } = sanitizeFarm(settings);
    const manual = gamesOrder === 'manual';
    const offline = offlineWait(settings, list, f.none, now);
    // Ranger les campagnes par jeu une fois : la liste n'a pas de limite, et le popup refait ce calcul a chaque affichage.
    const byGame = new Map();
    list.forEach((c) => { const k = key(c.game); if (byGame.has(k)) byGame.get(k).push(c); else byGame.set(k, [c]); });
    const stars = new Set(gamesFirst);
    const rows = games.map((game, rank) => {
      const k = key(game);
      const row = { game, key: k, status: 'empty', first: stars.has(game), rank, soon: [] };
      const mine = byGame.get(k) || [];
      const open = mine.filter((c) => c.end > now && c.start <= now);
      if (!open.length) return row;
      const isCur = !!f.cur && f.cur.key === k;
      const finished = (c) => { const todo = toEarn(c, earned); return !!todo && !todo.length; };
      row.link = (open.find((c) => c.link && !(finished(c) && received(c, earned))) || {}).link || '';
      let todo = open.filter((c) => !U.own(f.done, c.id) && !finished(c)).map((c) => {
        const left = leftMin(c, mine, stats, earned);
        const soon = soonMin(c, mine, stats, earned);
        // En cours, elle est gardee tant que tooLate ne dit pas le contraire : pas de marge a reprendre.
        const reach = isCur && c.id === f.cur.id ? !tooLate(c, mine, stats, now) : soon * 60000 + PART_SPARE_MS <= c.end - now;
        const part = left * 60000 > c.end - now && soon < left && reach;
        return { ...c, left: part ? soon : left, part, started: dropsOf(c, mine, stats).some((d) => Number(d.percent) > 0) };
      }).sort((a, b) => a.end - b.end);
      // Regarder un jeu dont le compte n'est pas relie ne donne rien tant qu'il ne l'est pas : il passe apres les
      // autres (vu le 31/12/2026 : 1 h 35 sur Black Desert, drops retenus par Twitch, pendant que deux autres jeux
      // fermaient). Une etoile reste le choix de l'utilisateur.
      // Meme regle entre ses campagnes : celles dont Twitch garderait les drops attendent que les autres soient finies.
      const given = todo.filter((c) => !c.link && c.left * 60000 <= c.end - now);
      if (!row.first && given.length) todo = todo.filter((c) => !c.link || (isCur && c.id === f.cur.id));
      if (!todo.length) return { ...row, status: 'done', sure: open.every(finished) };
      const fit = todo.filter((c) => (isCur && c.id === f.cur.id) || c.left * 60000 <= c.end - now);
      // aside : 'stuck' rien n'y avance ; 'left' ses chaines jouaient a autre chose (se dit comme hors
      // ligne) ; 'skip' tout le jeu, a la demande de l'utilisateur.
      const noted = (x, left) => { const a = U.own(f.aside, reserved(x) ? x.id : k); return a && a.until > now && a.why !== 'skip' && (a.why === 'left') === left ? a : null; };
      const asideOf = (x) => noted(x, false);
      const retryOf = (x) => {
        const at = Number(U.own(f.none, reserved(x) ? x.id : k)) || 0;
        const wait = reserved(x) ? OFFLINE_RETRY_MS : offline(k);
        return Math.max(now - at < wait ? at + wait : 0, (noted(x, true) || { until: 0 }).until);
      };
      const free = fit.filter((x) => !asideOf(x));
      // Une campagne qu'on ne peut plus finir ne passe pas devant une autre qu'elle ferait perdre.
      const can = free.filter((x) => !retryOf(x));
      const late = (x) => x.part && can.some((y) => !y.part && costs(x, y, now));
      const lateLast = (a, b) => Number(late(a)) - Number(late(b));
      const ready = [...can.filter((x) => !late(x)), ...can.filter(late)];
      // Une campagne reservee passe avant celles ouvertes a toutes les chaines du jeu, tant qu'elles ont le
      // temps d'etre finies apres elle : son streamer n'est en direct que quelques heures.
      // Les essais sont espaces, et la moins recemment essayee passe la premiere.
      const cur = isCur && fit.find((x) => x.id === f.cur.id);
      const everyone = cur && !reserved(cur) ? [cur] : ready.filter((x) => !reserved(x));
      const triedAt = (x) => Number(U.own(f.firstAt, x.id)) || 0;
      const sides = !everyone.length || now - (f.sideAt || 0) < SIDE_MS ? [] : ready
        .filter((r) => reserved(r) && now - triedAt(r) >= SIDE_EACH_MS && everyone.every((x) => (x.left + r.left) * 60000 + SIDE_SPARE_MS <= x.end - now))
        .sort((a, b) => triedAt(a) - triedAt(b) || lateLast(a, b) || shortFirst(a, b));
      // Sans campagne ouverte a tous, ready n'a que des reservees.
      const own = [...ready].sort((a, b) => lateLast(a, b) || shortFirst(a, b));
      const c = cur || sides[0] || everyone[0] || own[0] || free[0] || fit[0] || todo[0];
      row.last = !row.first && !!c.link;
      // Le rang du jeu parmi les autres suit sa campagne la plus pressee, pas celle qui passe devant.
      row.due = Math.min(c.end, ...ready.map((x) => x.end));
      row.side = !cur && c === sides[0];
      row.soon = closingOf(cur ? [cur, ...ready.filter((x) => x !== cur)] : ready, (x) => rewardMins(x, mine, stats, earned, now), now);
      const mates = cur ? (reserved(cur) ? ready.filter(reserved) : []) : row.side ? sides : everyone.length ? [] : own;
      row.pack = [c, ...mates.filter((x) => x !== c && x.end === c.end && !late(x))];
      Object.assign(row, { id: c.id, campaign: c.name, end: c.end, left: c.left, chans: c.chans, part: c.part, started: c.started });
      if (isCur) {
        // Celles qui peuvent interrompre la campagne en cours du meme jeu.
        return { ...row, status: 'current', sides: cur && !reserved(cur) ? sides.map((r) => ({ ...row, id: r.id, campaign: r.name, end: r.end, left: r.left, chans: r.chans, status: 'open', side: true })) : [] };
      }
      const skip = U.own(f.aside, k);
      if (skip && skip.why === 'skip' && skip.until > now) return { ...row, status: 'aside', until: skip.until, why: 'skip' };
      if (fit.length ? !free.length : todo.every(asideOf)) return { ...row, status: 'aside', until: Math.min(...(fit.length ? fit : todo).map((x) => asideOf(x).until)), why: 'stuck' };
      if (!fit.length) return { ...row, status: 'short' };
      if (retryOf(c)) return { ...row, status: 'offline', retryAt: Math.min(...free.map(retryOf)), own: todo.every(reserved), resume: free.length < fit.length };
      return { ...row, status: 'open' };
    });
    // A la main, la liste affichee garde l'ordre choisi ; sinon les jeux a farmer remontent.
    rows.sort((a, b) => (manual ? 0 : ORDER[a.status] - ORDER[b.status] || Number(!!a.last) - Number(!!b.last)) || ahead(a, b, manual));
    const current = rows.find((r) => r.status === 'current') || null;
    // Un seul ordre pour tous, campagne en cours comprise : celles qui sortent avant elle la remplacent.
    const open = [...(current ? [current] : []), ...rows.filter((r) => r.status === 'open')].sort((a, b) => ahead(a, b, manual));
    const left = [...open];
    const order = [];
    // Seuls comptent ceux qui passent avant la campagne en cours, et le suivant.
    while (left.length && order.length < MAX_AHEAD && (!order.length || (current && (left.includes(current) || order.length < 2)))) {
      const linked = left.filter((x) => !x.last);
      const pool = linked.length ? linked : left;
      const hit = closing(pool, current, now);
      const r = hit ? hit.row : best(pool, now);
      if (hit && hit.item) {
        r.hurry = true;
        const c = hit.item.camps[0];
        // Le jeu en etait a une campagne qui a le temps, ou allait commencer par elle. Entre celles qui ferment, son
        // ordre ne change pas.
        const it = { id: c.id, campaign: c.name, end: c.end, left: c.left, chans: c.chans, part: c.part, started: c.started, pack: [c] };
        r.ahead = r !== pool[0] && (r !== current || r.end - now <= SOON_MS);   // le popup le dit
        if (r.end - now > SOON_MS) { if (r === current) current.sides = [{ ...r, ...it, status: 'open', side: true, closing: true, sides: [] }]; else Object.assign(r, it, { side: false }); }
      }
      order.push(...left.splice(left.indexOf(r), 1));
    }
    const next = order.find((r) => r !== current) || null;
    const before = !current ? [] : order.includes(current) ? order.slice(0, order.indexOf(current)) : order;
    before.forEach((r) => { r.closing = r.hurry || holds(r, current, now); });
    // Une campagne reservee du meme jeu n'interrompt pas celle en cours si cela faisait perdre une recompense ailleurs.
    if (current) current.sides = current.sides.filter((r) => r.closing || r.end - now <= SOON_MS || !closing([{ ...r, soon: [] }, ...open.filter((x) => current.last || !x.last)], current, now));
    return { rows, current, next, urgent: current ? [...before, ...current.sides] : [] };
  }

  // Annuaire du jeu, filtre sur les drops. Slug inconnu (la page Campagnes ne le donne pas) : l'adresse
  // par nom, que Twitch redirige vers la bonne page en perdant le filtre (mesure du 23/12/2026) ; le
  // module participate le remet. skip : chaines a ne pas reprendre ; tok : numero de la recherche,
  // rendu avec la reponse (une page qui repond en retard ne doit pas etre crue pour le jeu suivant).
  // chans : campagne reservee, les seules chaines a prendre (en direct a l'instant).
  function searchUrl(game, slug, skip, tok, chans) {
    const url = U.participateUrl(slug) ||
      `https://www.twitch.tv/directory/game/${encodeURIComponent(game)}?filter=drops&tawatch=1`;
    return url + (chans && chans.length ? `&tachan=${chans.join(',')}` : skip && skip.length ? `&taskip=${skip.join(',')}` : '') + (tok ? `&tatok=${tok}` : '');
  }

  const api = { key, reserved, sanitizeIds, toEarn, withClaims, markShared, mergeClaims, sanitizeGames, sanitizeFarm, blockedGames, autoGames, moveGame, searchGames, rememberGames, sanitizeCampaigns, dropsOf, leftMin, tooLate, haltMs, HALT_MS, asideNote, asideUntil, ASIDE_MS, offlineWait, plan, searchUrl, bulkLeft, freshLeft, UNDO_MS, OFFLINE_RETRY_MS, LIST_TTL_MS, LIST_FIRST_TTL_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TAFarm = api;
})(typeof self !== 'undefined' ? self : this);
