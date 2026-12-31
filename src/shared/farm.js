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
      if (c.asked === true) camp.asked = true;
      if (Array.isArray(c.chans)) {
        const chans = [...new Set(c.chans.filter((x) => typeof x === 'string').map((x) => x.toLowerCase()).filter((x) => /^[a-z0-9_]{1,25}$/.test(x)))].slice(0, MAX_CHANS);
        if (chans.length || !c.chans.length) camp.chans = chans;   // noms illisibles : pas "toutes les chaines"
      }
      out.push(camp);
    });
    return out;
  }

  // Identifiants de drops (page Campagnes, recompenses obtenues de l'inventaire), sans doublon.
  function sanitizeIds(list) {
    return [...new Set((Array.isArray(list) ? list : []).filter((x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)))].slice(0, 2000);
  }

  // Minutes des recompenses pas encore obtenues ; null si l'inventaire ne l'a pas dit. [] : campagne finie.
  function toEarn(c, earned) {
    if (!earned || !Array.isArray(earned.ids) || !c.ids) return null;
    const got = new Set(earned.ids);
    // Un seul temps de visionnage par campagne : une recompense obtenue prouve les plus courtes, meme quand
    // Twitch les a effacees de l'inventaire. Jamais a duree egale.
    const top = Math.max(0, ...c.mins.filter((m, i) => got.has(c.ids[i])));
    return c.mins.filter((m, i) => m >= top && !got.has(c.ids[i]));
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
      const row = { game, key: k, status: 'empty', first: stars.has(game), rank };
      const mine = byGame.get(k) || [];
      const open = mine.filter((c) => c.end > now && c.start <= now);
      if (!open.length) return row;
      const isCur = !!f.cur && f.cur.key === k;
      const finished = (c) => { const todo = toEarn(c, earned); return !!todo && !todo.length; };
      const todo = open.filter((c) => !U.own(f.done, c.id) && !finished(c)).map((c) => {
        const left = leftMin(c, mine, stats, earned);
        const soon = soonMin(c, mine, stats, earned);
        // En cours, elle est gardee tant que tooLate ne dit pas le contraire : pas de marge a reprendre.
        const reach = isCur && c.id === f.cur.id ? !tooLate(c, mine, stats, now) : soon * 60000 + PART_SPARE_MS <= c.end - now;
        const part = left * 60000 > c.end - now && soon < left && reach;
        return { ...c, left: part ? soon : left, part, started: dropsOf(c, mine, stats).some((d) => Number(d.percent) > 0) };
      }).sort((a, b) => a.end - b.end);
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
      // Le rang du jeu parmi les autres suit sa campagne la plus pressee, pas celle qui passe devant.
      row.due = Math.min(c.end, ...ready.map((x) => x.end));
      row.side = !cur && c === sides[0];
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
    rows.sort((a, b) => (manual ? 0 : ORDER[a.status] - ORDER[b.status]) || ahead(a, b, manual));
    const current = rows.find((r) => r.status === 'current') || null;
    // Un seul ordre pour tous, campagne en cours comprise : celles qui sortent avant elle la remplacent.
    const left = [...(current ? [current] : []), ...rows.filter((r) => r.status === 'open')].sort((a, b) => ahead(a, b, manual));
    const order = [];
    while (left.length) order.push(...left.splice(left.indexOf(best(left, now)), 1));
    const next = order.find((r) => r !== current) || null;
    const before = current ? order.slice(0, order.indexOf(current)) : [];
    before.forEach((r) => { r.closing = holds(r, current, now); });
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

  const api = { key, reserved, sanitizeIds, toEarn, sanitizeGames, sanitizeFarm, blockedGames, autoGames, moveGame, searchGames, rememberGames, sanitizeCampaigns, dropsOf, leftMin, tooLate, asideNote, asideUntil, ASIDE_MS, offlineWait, plan, searchUrl, bulkLeft, freshLeft, UNDO_MS, OFFLINE_RETRY_MS, LIST_TTL_MS, LIST_FIRST_TTL_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TAFarm = api;
})(typeof self !== 'undefined' ? self : this);
