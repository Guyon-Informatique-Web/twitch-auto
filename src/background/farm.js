// Jeux suivis : garde UNE chaine participante ouverte pour les jeux choisis dans le popup, et passe
// a la campagne suivante. Le choix du jeu est dans shared/farm.js ; ici, les onglets.
// Etat dans chrome.storage.local 'farm' (le service worker s'arrete vite), ecrit seulement par la
// file farmQueue :
//  tab      onglet du farm ; cur  { key, game, id, phase: 'search' | 'farm', channel, slug, tok... }
//           cur.tries : chaines a ne pas reprendre ; cur.fails : combien n'ont rien fait avancer
//  none     { jeu: date } personne en direct ; aside { jeu: { until, why: 'stuck' | 'skip' | 'left' } } ; done { campagne: date }
//           stuck : aussi at, n et was (TAFarm.asideNote) ; again { jeu: { n, at } } mises de cote de suite
//           campagne reservee a certaines chaines : none et aside portent son identifiant, pas le jeu
//  chansAt  { campagne: date } derniere relecture faite pour connaitre ses chaines
//  seen     { campagne: date } ses drops ont ete vus en cours ; slugs { jeu: slug Twitch }
//  hold     pas d'ouverture avant cette date ; reading { id, at } onglet de lecture des campagnes
//  readFail { at, why } derniere lecture ratee ; lost { at, had, reading } Chrome vient de redemarrer
//  tried    { campagne: { tries, fails, left, dead, at } } garde quand on quitte un jeu puis qu'on y revient
//  waiting  l'utilisateur regarde l'onglet du farm : la suite attend qu'il le quitte
//  already  jeu (suivi ou non) dont un autre onglet gagne deja les drops : rien ne s'ouvre
//  others   { 'onglet|chaine': date } depuis quand un autre onglet est vu la ou un drop se gagne
//  gone     { at, why: 'closed' | 'moved', tab, channel } dernier onglet du farm laisse a l'utilisateur
//  askedAt  debut de l'attente de la premiere lecture de l'inventaire
//  urgentAt derniere bascule vers une campagne qui passe devant ; firstAt { campagne: date } idem pour
//           un jeu prioritaire ou une campagne reservee du meme jeu ; sideAt  derniere de ces bascules
//  seq  numero de la derniere recherche ; stops  derniers arrets d'image { at, ch, back, small, v, ad, txt, log, ads, buf, look, after } (content.js, playerState et trace)
//  kicks  derniers deblocages de l'image sans afficher l'onglet { at, ch, n: essais, last: dernier essai, hole: secondes de trou, back: heure de la reprise } (keepalive.js)
const CAMPAIGNS_URL = 'https://www.twitch.tv/drops/campaigns';
const FARM_SHOW_MS = 5000;                   // duree d'affichage de la chaine, le temps que la video demarre
const FARM_SHOW_MAX_MS = 12000;
const FARM_HOLD_MS = 15 * 60 * 1000;         // onglet ferme ou repris a la main : on n'en rouvre pas un aussitot
const FARM_ASIDE_MS = TAFarm.ASIDE_MS;
const FARM_AGAIN_MS = 24 * 60 * 60 * 1000;   // sans nouvel echec, on repart du delai le plus court
const FARM_SEARCH_MAX_MS = 5 * 60 * 1000;
const FARM_READ_MAX_MS = 2 * 60 * 1000;
const FARM_READ_RETRY_MS = 30 * 60 * 1000;
const FARM_EMPTY_MIN = 15;                   // minutes regardees sans aucun drop en cours : rien a gagner ici
const FARM_STUCK_MIN = 30;
const FARM_MAX_CHANNELS = 2;                 // chaines essayees avant de mettre le jeu de cote
const FARM_MAX_SHOWS = 3;
const FARM_RAN_MIN = 10;                     // minutes de lecture d'affilee apres un affichage : il a bien relance l'image
const FARM_STOPS = 30;                       // arrets d'image gardes, pour en chercher la cause
const FARM_MAX_DEAD = 5;                     // chaines de suite dont l'image s'arrete : le jeu passe son tour
const FARM_DEAF_MIN = 3;                     // minutes sans reponse (onglet gele par Chrome) avant de le recharger
const FARM_DONE_MS = 12 * 60 * 60 * 1000;    // "termine" est une deduction : reverifie ensuite
const FARM_URGENT_MS = 60 * 60 * 1000;       // au plus une bascule par heure vers une campagne plus pressee
const FARM_FIRST_MS = 30 * 60 * 1000;        // jeu prioritaire : tout de suite, puis un essai par demi-heure
const FARM_EARNED_MS = 90 * 1000;            // premiere lecture de l'inventaire : 20 a 40 s en arriere-plan
const FARM_RESTORE_MS = 30 * 1000;           // au demarrage, le temps que Chrome rouvre ses onglets
const FARM_RESTORE_MAX_MS = 3 * 60 * 1000;   // et que le notre reponde
const FARM_CHANS_MS = 3 * 60 * 60 * 1000;    // chaines d'une campagne pas encore lues : au plus une relecture par delai
const FARM_LEFT_MS = 60 * 60 * 1000;         // campagne reservee, trois chaines de suite sur un autre jeu : pause
const FARM_MAX_LEFT = 3;
const FARM_PROBE_MS = 5000;                  // miniature sans reponse : on ne sait pas
const FARM_LIVE_MAX = 15;                    // chaines en direct transmises a la recherche
const FARM_TRIED_MS = 6 * 60 * 60 * 1000;    // une chaine qui n'avancait pas est oubliee au-dela

let farmChain = Promise.resolve();
let farmBusy = null;                         // onglet que farmShow prepare ou affiche
let farmShowing = null;                      // onglet affiche en ce moment par nous : son garde coupe

// Une passe a la fois. Les reglages sont relus a chaque passe, et 'farm' n'est ecrit que s'il change.
function farmQueue(fn) {
  const run = farmChain.then(async () => {
    const data = await chrome.storage.local.get(['settings', 'stats', 'campaigns', 'farm', 'inventoryRead', 'earned', 'claims']);
    const before = JSON.stringify(data.farm || {});
    const ctx = {
      now: Date.now(), settings: data.settings || {}, stats: data.stats || {},
      list: data.campaigns && Array.isArray(data.campaigns.list) ? data.campaigns.list : null,
      listAt: data.campaigns ? data.campaigns.ts : 0, inventoryRead: data.inventoryRead || 0,
      earned: TAFarm.withClaims(data.earned, data.claims),
      farm: { none: {}, aside: {}, again: {}, done: {}, tried: {}, seen: {}, firstAt: {}, chansAt: {}, slugs: {}, ...(data.farm || {}) }
    };
    await checkRestart(ctx);
    ctx.games = TAFarm.sanitizeGames(ctx.settings.games);
    ctx.plan = () => TAFarm.plan({ settings: ctx.settings, campaigns: ctx.list, farm: ctx.farm, stats: ctx.stats, earned: ctx.earned }, ctx.now);
    ctx.on = farmWanted(ctx.settings);
    await fn(ctx);
    if (JSON.stringify(ctx.farm) !== before) await chrome.storage.local.set({ farm: ctx.farm });
    if (ctx.show) farmShow(ctx.show.tab, ctx.show.channel, ctx.show.quiet);
  });
  farmChain = run.catch(() => {});
  return run;
}
// Premiere passe depuis le demarrage de Chrome (la memoire de session est vide) : les numeros
// d'onglet notes ne valent plus rien. Verifie ici, car l'alarme peut passer avant onStartup.
async function checkRestart({ farm: f, now }) {
  const { farmSession } = await chrome.storage.session.get('farmSession');
  if (farmSession) return;
  await chrome.storage.session.set({ farmSession: true });
  // Extension relancee sans redemarrage de Chrome (mise a jour) : un numero note existe encore, les
  // onglets sont toujours la. On continue ou on en etait ; les oublier ouvrait un deuxieme stream si
  // l'utilisateur passait voir le premier.
  const get = (id) => (id != null ? chrome.tabs.get(id).catch(() => null) : null);
  const tab = await get(f.tab);
  const page = await get(f.reading && f.reading.id);
  if (tab || page) {
    // Page Campagnes d'avant la relance : elle ne repondra plus, on en rouvre une.
    if (page && !page.active && /^\/drops\/campaigns/.test(pathOf(page))) await chrome.tabs.remove(page.id).catch(() => {});
    f.reading = null;
    const searching = !!tab && onSearch(tab, f.cur);
    const raided = !!tab && /[?&]referrer=raid(&|$)/.test(tab.url || '');            // la chaine a change avec le raid
    if (searching) {
      // Recherche refaite dans le meme onglet : sa page ne peut plus nous donner la chaine choisie.
      f.cur = null;
      if (!tab.active) f.backAt = Math.max(f.backAt || 0, tab.lastAccessed || 0);
    } else if (f.tab != null && !(tab && (raided || isOurs(tab, f) || isOnChannel(tab, f.cur && f.cur.channel) || isOnChannel(tab, f.last && f.last.channel)))) letGo(f, now);
    return;
  }
  if (f.tab != null || f.reading) f.lost = { at: now, had: f.tab != null, reading: !!f.reading };
  f.cur = null; f.tab = null; f.reading = null; f.gone = null;
}
// Vrai demarrage de Chrome (onStartup) : la pause apres un onglet ferme ou repris n'a plus lieu d'etre.
function farmStartup() { return farmQueue((ctx) => { ctx.farm.hold = 0; return farmStep(ctx); }).catch(() => {}); }
function farmWanted(s) { return !!s && s.enabled !== false && s.autoFarm === true && TAFarm.sanitizeGames(s.games).length > 0; }
// Liste, priorites ou ordre changes dans le popup : sa demande passe sans attendre.
function farmReordered() { return farmQueue((ctx) => { ctx.farm.urgentAt = 0; ctx.farm.sideAt = 0; ctx.farm.firstAt = {}; return farmStep(ctx); }).catch(() => {}); }
function farmTick() { return farmQueue(farmStep).catch(() => {}); }

async function farmStep(ctx) {
  const { farm: f, now } = ctx;
  f.waiting = false;
  f.already = '';
  if (f.reading && now - f.reading.at > FARM_READ_MAX_MS) await endReading(f, { at: now, why: 'unreadable' });
  if (!ctx.on) { f.cur = null; f.hold = 0; f.lost = null; return; }
  if (f.lost) {
    if (now - f.lost.at < FARM_RESTORE_MS) return;
    if (!(await recoverTabs(f, now))) return;
  }
  const ttl = TAFarm.sanitizeFarm(ctx.settings).gamesFirst.length ? TAFarm.LIST_FIRST_TTL_MS : TAFarm.LIST_TTL_MS;
  if (!f.reading && now - ctx.listAt > ttl && !(f.readFail && now - f.readFail.at < FARM_READ_RETRY_MS)) await startReading(f, now);
  if (!ctx.list) return;
  // Menage : ce qui concerne une campagne disparue ou un delai passe.
  const ids = new Set(ctx.list.map((c) => c.id));
  for (const k in f.done) if (!ids.has(k) || now - f.done[k] > FARM_DONE_MS) delete f.done[k];
  for (const o of [f.seen, f.tried, f.firstAt, f.chansAt]) for (const k in o) if (!ids.has(k)) delete o[k];
  // Declaree finie, mais l'inventaire montre encore un de ses drops bien apres : elle ne l'est pas.
  for (const c of ctx.list) {
    const at = f.done[c.id];
    if (at && (ctx.stats.inProgressTs || 0) > at + 10 * 60 * 1000 && (ctx.stats.inProgress || []).some((d) => (TAFarm.key(d.game) === TAFarm.key(c.game) || (!d.game && !d.gameSlug)) && TAFarm.key(d.campaign) === TAFarm.key(c.name))) {
      delete f.done[c.id];
    }
  }
  const curCamp = f.cur && ctx.list.find((c) => c.id === f.cur.id);
  if (curCamp && (TAFarm.toEarn(curCamp, ctx.earned) || [0]).length === 0) f.cur = null;   // tout est obtenu
  // Ou plus rien ne peut l'etre avant la fin, d'apres un inventaire qui vient d'etre lu : au suivant.
  else if (curCamp && f.cur.phase === 'farm' && now - ctx.inventoryRead < 6 * 60 * 1000 && TAFarm.tooLate(curCamp, ctx.list, ctx.stats, now)) f.cur = null;
  for (const k in f.tried) if (now - (f.tried[k].at || 0) > FARM_TRIED_MS) delete f.tried[k];
  for (const k in f.again) if (now - f.again[k].at > FARM_AGAIN_MS) delete f.again[k];
  for (const k in f.aside) {
    const a = f.aside[k];
    if (a.why === 'stuck') a.until = TAFarm.asideUntil(a, k, ctx.list, ctx.stats, ctx.earned, now);
    if (!a.until) delete f.again[k];                                                // ca avance quand meme
    if (a.until <= now) delete f.aside[k];
  }
  const offline = TAFarm.offlineWait(ctx.settings, ctx.list, f.none, now);
  for (const k in f.none) if (now - f.none[k] > (ids.has(k) ? TAFarm.OFFLINE_RETRY_MS : offline(k))) delete f.none[k];
  if (f.cur && !ctx.games.some((g) => TAFarm.key(g) === f.cur.key)) f.cur = null;   // jeu retire de la liste
  if (f.cur) await followCurrent(ctx);
  if (f.cur && f.cur.phase === 'farm') await switchToUrgent(ctx);
  // Inventaire jamais lu : on lui laisse le temps de dire ce qui est deja obtenu, plutot que d'ouvrir
  // un stream pour rien.
  if (!ctx.earned) {
    f.askedAt = f.askedAt || now;
    if (now - f.askedAt < FARM_EARNED_MS) return;
  }
  if (!f.cur && now >= (f.hold || 0)) {
    const next = await firstLive(ctx, () => ctx.plan().next);
    if (next && !(await alreadyWatched(ctx, next))) {
      if (await needsChannels(ctx, next)) return;           // l'onglet du farm sert juste apres
      await openGame(ctx, next);
    }
  }
  if (!f.cur && f.tab != null && farmBusy !== f.tab) await closeFarmTab(f);
}
// Un autre onglet Twitch joue deja une chaine ou un drop se gagne (vu le 23/12/2026 : l'onglet du farm
// laisse a l'utilisateur continuait, et un deuxieme s'ouvrait 15 min plus tard), pour ce jeu ou pour un
// autre, suivi ou non (vu le 27/12/2026 : Albion Online dans un onglet, ARC Raiders ouvert par le farm,
// presque plus rien n'avancait) : Twitch ne compte qu'un stream a la fois, rien ne s'ouvre. C'est notre
// ancien onglet, reste sur la chaine que nous avions choisie pour ce jeu : on le reprend. Sinon il est a
// l'utilisateur, on n'y touche pas.
// Il lui faut une preuve : un pourcentage qui a bouge recemment. Sans elle, l'onglet compte une
// demi-heure, le temps que l'inventaire parle, puis le farm s'ouvre (sinon une carte figee, ou sans jeu,
// que l'alerte "drop bloque" ne juge pas, l'arreterait pour toujours).
async function alreadyWatched(ctx, next) {
  const { farm: f, now, stats } = ctx;
  const stuck = (stats.stuck || []).map((x) => x.key);
  const open = ctx.list.filter((c) => c.start <= now && c.end > now && !TAUtil.own(f.done, c.id) && (TAFarm.toEarn(c, ctx.earned) || [0]).length);
  const plays = (snap, k) => snap.game === TAUtil.own(f.slugs, k) || [snap.game, snap.gameName].some((g) => TAFarm.key(g) === k);
  const drops = (c) => TAFarm.dropsOf(c, ctx.list, stats);
  // Ouverte a toutes les chaines : celle-ci n'a peut-etre pas les drops. L'inventaire le dit.
  const moving = (c) => drops(c).length > 0 && !drops(c).every((d) => stuck.includes(TAUtil.dropKey(d)));
  const fresh = (c) => drops(c).some((d) => {
    const p = TAUtil.own(stats.progress, TAUtil.dropKey(d));
    const slow = typeof d.remainingMin === 'number' && d.percent < 100 ? 2 * d.remainingMin / (100 - d.percent) : 0;
    return !!p && now - p.since < Math.max(FARM_STUCK_MIN, slow) * 60000;
  });
  // Inventaire plus relu : aucune preuve a attendre. Pour le jeu a ouvrir, on n'ouvre pas de doublon.
  const blind = now - ctx.inventoryRead > 6 * 60 * 1000;
  const all = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' }).catch(() => []);
  f.others = f.others || {};
  for (const k in f.others) if (!all.some((t) => k.startsWith(t.id + '|'))) delete f.others[k];
  const tabs = all.filter((t) => t.id !== f.tab && !t.discarded && !t.frozen);
  const ex = f.gone && f.gone.tab;
  tabs.sort((a, b) => Number(b.id === ex) - Number(a.id === ex));                   // notre ancien onglet d'abord
  for (const tab of tabs) {
    const snap = await askTab(tab);
    if (!snap || !snap.playing || !snap.channel || !snap.game) continue;
    const camps = open.filter((c) => plays(snap, TAFarm.key(c.game)));
    // Jeu mis de cote : c'est notre choix de chaine qui n'avancait pas, l'onglet compte s'il avance. Une
    // campagne reservee mise de cote, elle, ne compte pas.
    // Le farm tourne sur ce jeu : ses drops ouverts a toutes les chaines avancent grace a lui.
    const ours = (c) => !!f.cur && TAFarm.key(c.game) === f.cur.key;
    const good = camps.filter((c) => (TAFarm.reserved(c) ? c.chans.includes(snap.channel) && !TAUtil.own(f.aside, c.id) && (moving(c) || !drops(c).length) : !ours(c) && moving(c)));
    if (!good.length) continue;
    const seen = tab.id + '|' + snap.channel;
    f.others[seen] = f.others[seen] || now;
    const early = now - f.others[seen] < FARM_STUCK_MIN * 60000;
    const ok = (c) => early || fresh(c) || (blind && TAFarm.key(c.game) === next.key);
    const camp = good.find((c) => TAFarm.reserved(c) && ok(c)) || good.find(ok);
    if (!camp) continue;
    f.already = TAFarm.key(camp.game);
    if (f.already === next.key && f.tab == null && !tab.active && f.gone && f.gone.tab === tab.id && f.gone.channel === snap.channel) {
      f.slugs[next.key] = snap.game;
      const { tries = [], fails = 0, left = 0, dead = 0 } = TAUtil.own(f.tried, camp.id) || {};
      f.cur = { key: next.key, game: next.game, id: camp.id, own: TAFarm.reserved(camp), at: now, slug: snap.game, channel: snap.channel, tries, fails, left, dead, stuck: false, phase: 'farm', watch0: watchedSec(ctx, snap.game), bad: 0, shows: 0, emptySince: null };
      Object.assign(f, { tab: tab.id, last: { key: next.key, channel: snap.channel }, shown: true, backAt: Math.max(now, tab.lastAccessed || 0), gone: null, already: '' });
    }
    return true;
  }
  return false;
}
// Campagne dont les chaines ne sont pas encore connues (jeu ajoute depuis la derniere lecture) : la
// page Campagnes est relue avant d'ouvrir un stream qui ne compterait peut-etre pas.
async function needsChannels({ farm: f, now }, row) {
  if (row.chans) return false;
  if (!f.reading) {
    if (now - (f.chansAt[row.id] || 0) < FARM_CHANS_MS || (f.readFail && now - f.readFail.at < FARM_READ_RETRY_MS)) return false;
    await startReading(f, now);
    if (f.reading) f.chansAt[row.id] = now;
  }
  return !!f.reading;
}
// Premier choix dont une chaine est en direct. Une campagne reservee dont toutes les chaines sont hors
// ligne est notee, sans rien ouvrir, et le choix est refait : la suivante, du meme jeu ou d'un autre.
async function firstLive(ctx, choose) {
  const { farm: f, now } = ctx;
  for (;;) {
    const row = choose();
    if (!row || !TAFarm.reserved(row)) return row;
    const { tries = [], fails = 0 } = TAUtil.own(f.tried, row.id) || {};
    row.live = await liveAmong(row.chans.filter((c) => !tries.includes(c)));
    if (row.live.length) return row;
    f.none[row.id] = now;
    if (!fails) delete f.tried[row.id];      // parties jouer a autre chose : elles peuvent revenir
  }
}
// Chaines en direct, d'apres leur miniature publique (celle de l'annuaire) : Twitch la sert (200) pour
// un direct et redirige vers une image vide sinon (mesure du 23/12/2026). Aucun cookie envoye.
// Reseau en panne : on ne sait pas, la chaine est gardee.
async function liveAmong(chans) {
  const live = [];
  for (let i = 0; i < chans.length && live.length < FARM_LIVE_MAX; i += 20) {
    const part = chans.slice(i, i + 20);
    const ok = await Promise.all(part.map((c) => fetch(`https://static-cdn.jtvnw.net/previews-ttv/live_user_${c}-80x45.jpg`, { redirect: 'manual', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(FARM_PROBE_MS) })
      .then((r) => r.ok, () => true)));
    live.push(...part.filter((c, j) => ok[j]));
  }
  return live.slice(0, FARM_LIVE_MAX);
}
// Plus rien a regarder pour l'instant : le stream (ou l'annuaire vide) est ferme. Si l'utilisateur est
// dessus, on attend qu'il le quitte.
async function closeFarmTab(f) {
  const tab = await chrome.tabs.get(f.tab).catch(() => null);
  if (tab && tab.active) return;
  if (tab && isOurs(tab, f)) await chrome.tabs.remove(tab.id).catch(() => {});
  f.tab = null;
  f.last = null;
}
// Recompenses obtenues, lues sur la page Inventaire (rechargee toutes les 3 min) : la preuve exacte
// qu'une campagne est finie, meme gagnee avant l'installation de l'extension. Twitch en efface les plus
// anciennes (vu le 31/12/2026 : au-dela de 15 jours environ) : ce qui a ete lu une fois est garde, pour le meme
// compte (who). Un autre compte repart de ce qui est lu.
let earnedAt = 0;
async function handleEarned(msg) {
  const read = TAFarm.sanitizeIds(msg.ids);
  const { earned } = await chrome.storage.local.get('earned');
  const who = typeof msg.who === 'string' && /^\w{1,25}$/.test(msg.who) ? msg.who : '';
  const was = (earned && earned.who) || '';
  const other = !!who && !!was && who !== was;
  const ids = TAFarm.sanitizeIds(other ? read : [...read, ...((earned && earned.ids) || [])]);
  const not = TAFarm.sanitizeIds(msg.not);
  const same = !!earned && JSON.stringify(earned.ids) === JSON.stringify(ids) && (who || was) === was && JSON.stringify(earned.not || []) === JSON.stringify(not);
  if (same && Date.now() - earnedAt < 60 * 1000) return;
  earnedAt = Date.now();
  await chrome.storage.local.set({ earned: { ts: earnedAt, ids, ...(not.length && { not }), ...((who || was) && { who: who || was }) } });
  if (!same) await farmTick();
}

// Objets obtenus (page Inventaire). Une ecriture a la fois : la page en envoie une par tranche de 20.
let claimsChain = Promise.resolve();
function handleClaims(msg) {
  const run = claimsChain.then(async () => {
    const { claims } = await chrome.storage.local.get('claims');
    const next = TAFarm.mergeClaims(claims, msg);
    if (JSON.stringify(next) === JSON.stringify(claims || null)) return;
    if (next) await chrome.storage.local.set({ claims: next }); else await chrome.storage.local.remove('claims');
    await farmTick();
  });
  claimsChain = run.catch(() => {});
  return run;
}

// Une campagne qui passe devant (jeu prioritaire, fin plus proche, ou plus haut dans la liste) est
// possible (chaine de retour en direct, nouvelle campagne) : on y passe. Si personne ne la diffuse, la passe suivante reprend le jeu quitte.
async function switchToUrgent(ctx) {
  const { farm: f, now } = ctx;
  if (farmBusy != null || f.cur.paused) return;
  // closing : elle ferme bientot et serait perdue, sa chaine vient de revenir en direct.
  const isFirst = (r) => r.closing || (r.first && !ctx.plan().current.first);
  // Le premier qui n'attend pas deja son prochain essai.
  const next = await firstLive(ctx, () => ctx.plan().urgent.find((r) => (r.side && r.key === f.cur.key && !r.closing ? true : isFirst(r) ? now - (f.firstAt[r.id] || 0) >= FARM_FIRST_MS : now - (f.urgentAt || 0) >= FARM_URGENT_MS)));
  if (!next || (next.key !== f.cur.key && await alreadyWatched(ctx, next)) || await needsChannels(ctx, next)) return;
  const tab = await chrome.tabs.get(f.tab).catch(() => null);
  if (!tab || !isOurs(tab, f)) return;                                              // l'utilisateur regarde
  if (isFirst(next)) f.firstAt[next.id] = now;
  else if (next.key !== f.cur.key) f.urgentAt = now;
  await openGame(ctx, next);
}
// Chrome redemarre et rouvre ses onglets sous d'autres numeros : on reprend le notre au lieu d'en
// ouvrir un de plus a chaque demarrage, et on ferme la page Campagnes restee ouverte.
async function recoverTabs(f, now) {
  const { at, reading, had } = f.lost;
  const tabs = (await chrome.tabs.query({ url: 'https://www.twitch.tv/*' }).catch(() => [])).filter((t) => !t.pinned);
  const visited = (t) => !t.active && (t.lastAccessed || 0) > at;                   // l'utilisateur y est alle depuis
  const pages = tabs.filter((t) => /^\/drops\/campaigns/.test(pathOf(t)));
  if (reading && pages.length === 1 && !pages[0].active && !visited(pages[0])) await chrome.tabs.remove(pages[0].id).catch(() => {});
  let mine = null; let silent = false;
  for (const t of had && f.tab == null ? tabs : []) {
    if (visited(t)) continue;
    if (/[?&]tawatch=1(&|$)/.test(t.url || '')) { mine = t; break; }
    if (!f.last || !isOnChannel(t, f.last.channel)) continue;
    // Le module participate a marque notre onglet : l'utilisateur peut avoir le sien sur la meme chaine.
    const snap = await askTab(t);
    if (snap && snap.farm) { mine = t; break; }
    if (snap) continue;
    silent = true;
    // Chrome ne recharge pas toujours les onglets de fond : sans page, pas de marque a lire.
    if ((t.discarded || t.status === 'unloaded') && !f.lost.woken) { f.lost.woken = true; await chrome.tabs.reload(t.id).catch(() => {}); }
  }
  if (!mine && silent && now - at < FARM_RESTORE_MAX_MS) { f.lost.reading = false; return false; }   // pas encore charge
  f.lost = null;
  if (mine) { f.tab = mine.id; f.shown = !!mine.active; f.backAt = Math.max(now, mine.lastAccessed || 0); }
  return true;
}

// ---- Lecture de la page Campagnes, dans un onglet de fond referme aussitot.
async function startReading(f, now) {
  const tab = await chrome.tabs.create({ url: CAMPAIGNS_URL, active: false }).catch(() => null);
  if (tab && tab.id != null) f.reading = { id: tab.id, at: now };
  else f.readFail = { at: now, why: 'unreadable' };
}
async function endReading(f, fail) {
  const { id, at } = f.reading;
  f.reading = null;
  f.readFail = fail;
  // Sauf si l'utilisateur est dessus, ou l'a emmene ailleurs.
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (tab && !tab.active && (/^\/drops\/campaigns/.test(pathOf(tab)) || (tab.lastAccessed || 0) <= at + 3000)) await chrome.tabs.remove(id).catch(() => {});
}
// Option "Ajouter les nouveaux jeux" : a la fin de la liste, et notes dans gamesNew, que le popup affiche
// avec de quoi les retirer pendant 24 h.
function addNewGames(list, now) {
  return TAUtil.settingsLock(async () => {
    const { settings, gamesOffered, gamesNew } = await chrome.storage.local.get(['settings', 'gamesOffered', 'gamesNew']);
    if (!settings || settings.enabled === false || settings.gamesAuto !== true) return;
    const { add, offered } = TAFarm.autoGames(settings, list, gamesOffered, now);
    if (JSON.stringify(offered) === JSON.stringify(gamesOffered)) return;
    const set = { gamesOffered: offered };
    if (add.length) {
      set.settings = { ...settings, games: [...TAFarm.sanitizeGames(settings.games), ...add] };
      set.gamesNew = [...(Array.isArray(gamesNew) ? gamesNew : []).filter((x) => x && now - x.at < TAFarm.UNDO_MS), ...add.map((game) => ({ game, at: now }))];
    }
    await chrome.storage.local.set(set);
  });
}
// Liste envoyee par la page (modules/campaigns.js). Ouverte par l'utilisateur, elle sert aussi.
async function handleCampaigns(msg, sender) {
  const list = TAFarm.sanitizeCampaigns(msg.list);
  if (!msg.login) {
    const { gamesSeen, campaigns } = await chrome.storage.local.get(['gamesSeen', 'campaigns']);
    // Page ouverte par l'utilisateur : ses cartes ne sont pas depliees, on garde les chaines deja lues.
    // readAt : derniere fois que sa carte a ete depliee, lisible ou non. La page commence par les plus anciennes.
    const now = Date.now();
    const known = new Map(((campaigns && campaigns.list) || []).map((c) => [c.id, c]));
    list.forEach((c) => {
      const old = known.get(c.id) || {};
      if (!c.chans && old.chans) c.chans = old.chans;
      if (!c.proof && old.proof) c.proof = old.proof;
      else if (c.proof && old.proof) Object.entries(c.proof).forEach(([id, d]) => { if ((TAUtil.own(old.proof, id) || {}).v) d.v = 1; });
      const at = c.asked ? now : old.readAt;
      delete c.asked;
      if (at) c.readAt = at;
    });
    const { givers } = await chrome.storage.local.get('givers');
    await chrome.storage.local.set({ givers: TAFarm.markShared(list, givers, msg.list) });
    await chrome.storage.local.set({ campaigns: { ts: now, list }, gamesSeen: TAFarm.rememberGames(gamesSeen, list) });
    await addNewGames(list, now);
  }
  return farmQueue(async (ctx) => {
    const { farm: f } = ctx;
    const fail = msg.login ? { at: ctx.now, why: 'login' } : null;
    if (f.reading && sender.tab && f.reading.id === sender.tab.id) await endReading(f, fail);
    else f.readFail = fail;
    await farmStep(ctx);
  });
}

// ---- Ouverture d'une chaine.
// other : une AUTRE chaine pour la meme campagne, et pourquoi (voir changeChannel).
async function openGame(ctx, row, other) {
  const { farm: f, now } = ctx;
  const slug = TAUtil.own(f.slugs, row.key) || '';
  const last = f.last;
  const { tries = [], fails = 0, left = 0, dead = 0 } = TAUtil.own(f.tried, row.id) || {};
  const own = TAFarm.reserved(row);
  const cur = { key: row.key, game: row.game, id: row.id, own, at: now, slug, channel: '', tries, fails, left, dead, stuck: other === 'stuck', frozen: other === 'dead', phase: 'search' };
  let tab = f.tab != null ? await chrome.tabs.get(f.tab).catch(() => null) : null;
  // Autre campagne du MEME jeu, chaine toujours en direct : on reste dessus.
  if (tab && !other && last && last.key === row.key && (!own || row.chans.includes(last.channel))) {
    const snap = await askTab(tab);
    if (snap && snap.playing && snap.channel === last.channel && (!snap.game || snap.game === slug)) {
      f.cur = { ...cur, phase: 'farm', channel: last.channel, watch0: watchedSec(ctx, slug) };
      return;
    }
  }
  // L'utilisateur regarde ce stream : la suite attend, au lieu d'ouvrir une deuxieme chaine devant lui.
  // "Passer ce jeu" (ctx.force) est sa demande : l'onglet change de chaine sous ses yeux.
  const here = tab && (tab.id === farmShowing || (ctx.force && isOnChannel(tab, last && last.channel)));
  if (tab && tab.active && !here) {
    if (isOnChannel(tab, last && last.channel) || /^\/directory\//.test(pathOf(tab))) f.waiting = true;
    else letGo(f, now);
    return;
  }
  // L'onglet du farm est reutilise, sauf si l'utilisateur l'a emmene ailleurs : il le garde.
  if (tab && !here && !isOurs(tab, f)) { letGo(f, now); return; }
  if (row.side) { f.sideAt = now; f.firstAt[row.id] = now; }                        // essai note, reussi ou non
  f.seq = (f.seq || 0) + 1;
  cur.tok = String(f.seq);
  const url = TAFarm.searchUrl(row.game, slug, cur.tries, cur.tok, row.live);
  if (tab) tab = await chrome.tabs.update(tab.id, { url }).catch(() => null);
  if (!tab) {
    // Recherche en arriere-plan : l'annuaire n'a pas besoin d'etre vu, seule la chaine sera affichee.
    tab = await chrome.tabs.create({ url, active: false }).catch(() => null);
    if (!tab || tab.id == null) { f.tab = null; f.hold = now + FARM_HOLD_MS; return; }
    f.shown = false;
    f.backAt = now;
    if (f.gone) Object.assign(f.gone, { tab: null, channel: '' });                  // l'ancien reste a l'utilisateur
  }
  f.tab = tab.id;
  f.cur = cur;
  queueMute(tab.id, true);                   // pas de son pendant les secondes d'affichage
}

// Le module participate a choisi une chaine, ou n'en a trouve aucune.
function handleFarmPick(msg, sender) {
  return farmQueue(async (ctx) => {
    const { farm: f, now } = ctx;
    if (!f.cur || f.cur.phase !== 'search' || !sender.tab || sender.tab.id !== f.tab) return;
    if (String(msg.tok || '') !== f.cur.tok) return;   // reponse tardive de la recherche precedente
    const slug = typeof msg.slug === 'string' && /^[\w%.-]{1,100}$/.test(msg.slug) ? msg.slug : f.cur.slug;
    const channel = typeof msg.channel === 'string' && /^[a-z0-9_]{1,25}$/.test(msg.channel) ? msg.channel : '';
    if (slug) f.slugs[f.cur.key] = slug;
    if (!channel) {
      // Rien n'avancait sur la chaine precedente, et pas d'autre : le jeu est mis de cote.
      if (f.cur.stuck) putAside(ctx, f.cur);
      else if (f.cur.frozen) pauseCamp(ctx, f.cur);
      else f.none[offKey(f.cur)] = now;
      f.cur = null;
      await farmStep(ctx);
      return;
    }
    f.cur = { ...f.cur, phase: 'farm', at: now, slug, channel, watch0: watchedSec(ctx, slug), bad: 0, shows: 0, emptySince: null };
    f.last = { key: f.cur.key, channel };
    // Chrome ne charge pas la video d'un onglet jamais affiche. Un onglet deja vu n'en a pas besoin.
    // Il suffit alors de verifier que la chaine joue au bon jeu.
    ctx.show = { tab: f.tab, channel, quiet: !!f.shown };
  });
}

// Affiche l'onglet quelques secondes puis rend la page precedente. Rien si Chrome est reduit (la
// video ne demarrerait pas) ou en plein ecran (ca couperait un film ou un jeu) : reessaye ensuite.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function farmShow(tabId, channel, quiet) {
  if (farmBusy != null) return;
  farmBusy = tabId;
  let shown = false;
  let wrong = null;
  try {
    let tab = null;
    let page = null;
    // Page prete avant de l'afficher : on attend que le jeu du stream y soit ecrit, environ 20 s dans un
    // onglet de fond (mesure du 23/12/2026), 30 s au plus. L'etat "en chargement" ne dit rien : il peut
    // durer plus de 40 s alors que la page repond deja.
    for (let i = 0; i < 40; i++) {
      tab = await chrome.tabs.get(tabId);
      page = isOnChannel(tab, channel) ? await askTab(tab) : null;
      if (page && (page.pageGame || page.playing)) break;
      if (i >= 30 && isOnChannel(tab, channel) && (page || tab.status === 'complete')) break;
      await wait(1000);
    }
    if (!isOnChannel(tab, channel) || (!quiet && !(await canShow(tab)))) return;
    if (tab.active) { shown = true; queueMute(tabId, false); return; }              // l'utilisateur y est alle
    // Coupe, ou jeu passe pendant l'attente : on n'affiche plus rien.
    const { settings, farm } = await chrome.storage.local.get(['settings', 'farm']);
    if (!farmWanted(settings) || !farm || farm.tab !== tabId || !farm.cur || farm.cur.channel !== channel) return;
    // En direct, mais sur un autre jeu : inutile de l'afficher.
    if (page && page.channel === channel && page.pageGame && farm.cur.slug && page.pageGame !== farm.cur.slug) { wrong = tab; return; }
    if (quiet) return;
    shown = true;
    farmShowing = tabId;
    const [prev] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    await chrome.tabs.update(tabId, { active: true });
    for (let ms = 1000; ms <= FARM_SHOW_MAX_MS; ms += 1000) {
      await wait(1000);
      tab = await chrome.tabs.get(tabId);
      if (!tab.active) return;                // l'utilisateur a deja change d'onglet
      if (!isOnChannel(tab, channel)) break;  // jeu passe pendant l'affichage
      if (ms >= FARM_SHOW_MS && ((await askTab(tab)) || {}).playing) break;
    }
    if (prev && prev.id != null) await chrome.tabs.update(prev.id, { active: true });
  } catch (e) { /* onglet ferme entre-temps */ } finally {
    farmShowing = null;
    farmBusy = null;
    if (wrong) {
      farmQueue(async (ctx) => {
        const c = ctx.farm.cur;
        if (!ctx.on || ctx.farm.tab !== tabId || !c || c.phase !== 'farm' || c.channel !== channel) return;
        await changeChannel(ctx, wrong, 'left');
        if (!ctx.farm.cur) await farmStep(ctx);
      }).catch(() => {});
    }
    if (shown) farmQueue(async ({ farm: f }) => { if (f.tab === tabId) { f.shown = true; f.backAt = Date.now(); } }).catch(() => {});
  }
}
async function canShow(tab) {
  const w = await chrome.windows.get(tab.windowId).catch(() => null);
  return !!w && w.state !== 'minimized' && w.state !== 'fullscreen';
}

// ---- Suivi, chaque minute : la chaine joue-t-elle, la campagne avance-t-elle ?
function watchedSec(ctx, slug) { return Number(TAUtil.own(ctx.stats.watchByGame, slug)) || 0; }
function pathOf(tab) { try { return new URL(tab.url).pathname; } catch (e) { return ''; } }
function isOnChannel(tab, channel) { return !!channel && (pathOf(tab).split('/')[1] || '').toLowerCase() === channel; }
// Onglet affiche apres notre propre passage : c'est l'utilisateur, pas un raid.
function touchedByUser(tab, f) { return tab.active || (tab.lastAccessed || 0) > (f.backAt || 0) + 3000; }
// Onglet qu'on peut encore piloter ou fermer : l'utilisateur n'est pas dessus, et la page est l'une
// des notres (annuaire, chaine choisie) ou il n'y est jamais alle.
function isOurs(tab, f) {
  if (tab.id === farmShowing) return true;
  if (tab.active) return false;
  return onSearch(tab, f.cur) || isOnChannel(tab, f.cur && f.cur.channel) || isOnChannel(tab, f.last && f.last.channel) || !touchedByUser(tab, f);
}
// Annuaire du jeu cherche, et pas un autre ou l'utilisateur se promene.
function onSearch(tab, cur) {
  const m = /^\/directory\/(game|category)\/([^/]+)/.exec(pathOf(tab));
  return !!m && !!cur && cur.phase === 'search' && (m[2] === cur.slug || TAFarm.key(m[2]) === cur.key);
}
// L'utilisateur s'est servi de l'onglet pour autre chose : on le lui laisse.
function letGo(f, now, why = 'moved') {
  f.gone = { at: now, why, tab: f.tab, channel: (f.cur && f.cur.channel) || (f.last && f.last.channel) || '' };
  f.cur = null; f.tab = null; f.last = null; f.hold = now + FARM_HOLD_MS;
}
// Ou se note une campagne sans chaine : pour elle seule si elle est reservee, sinon pour le jeu.
function offKey(cur) { return cur.own ? cur.id : cur.key; }
// L'image s'arretait et il n'y a pas d'autre chaine : un autre jeu, et nouvel essai dans une heure, plus tot si la
// campagne va fermer, sur toutes les chaines. Un echec "aucun drop n'avancait" reste compte.
function pauseCamp({ farm: f, now, list, stats, earned }, cur) {
  // Pour tout le jeu si la campagne est ouverte a toutes les chaines : la plus pressee de ses campagnes decide.
  const camps = (list || []).filter((c) => c.id === cur.id || (!cur.own && TAFarm.key(c.game) === cur.key && !TAFarm.reserved(c) && c.start <= now && c.end > now));
  if (cur.fails) f.tried[cur.id] = { tries: [], fails: cur.fails, at: now }; else delete f.tried[cur.id];
  f.aside[offKey(cur)] = { until: now + Math.min(TAFarm.HALT_MS, ...camps.map((c) => TAFarm.haltMs(c, list, stats, earned, now))), why: 'left' };
  f.cur = null;
}
function putAside({ farm: f, now, list, stats, earned }, cur) {
  const { key, id } = cur;
  const k = offKey(cur);
  const { n = 0 } = TAUtil.own(f.again, k) || {};
  delete f.tried[id];
  f.aside[k] = TAFarm.asideNote(k, n, list, stats, earned, now);
  f.again[k] = { n: n + 1, at: now };
  delete f.slugs[key];                       // adresse du jeu peut-etre fausse : relue au prochain essai
}

async function followCurrent(ctx) {
  const { farm: f, now } = ctx;
  const cur = f.cur;
  const tab = await chrome.tabs.get(f.tab).catch(() => null);
  if (!tab) { letGo(f, now, 'closed'); return; }                                         // ferme a la main
  // Chrome ne donne l'adresse que des pages Twitch : sans adresse, l'utilisateur l'a emmene ailleurs.
  if (!tab.url && !tab.pendingUrl && touchedByUser(tab, f)) { letGo(f, now); return; }
  if (cur.phase === 'search') {
    const path = pathOf(tab);
    if (path && !isOurs(tab, f) && !onSearch(tab, cur)) { letGo(f, now); return; }
    if (now - cur.at > FARM_SEARCH_MAX_MS) { f.none[offKey(cur)] = now; f.cur = null; }
    return;
  }
  if (farmBusy === f.tab) return;
  const camp = ctx.list.find((c) => c.id === cur.id);
  if (!camp || camp.end <= now) { f.cur = null; return; }                           // campagne finie
  cur.own = TAFarm.reserved(camp);                                                  // chaines lues entre-temps

  // Sans reponse : occupe un instant, ou gele par Chrome, et alors il ne repondra jamais.
  const snap = tab.frozen ? undefined : await askTab(tab);
  // Page chargee mais muette : ses scripts datent d'avant une mise a jour, il faut la recharger.
  if (!snap) {
    if (tab.active) return;
    if (pathOf(tab) && !isOnChannel(tab, cur.channel) && !isOurs(tab, f)) { letGo(f, now); return; }
    cur.deaf = (cur.deaf || 0) + 1;
    if (cur.deaf < FARM_DEAF_MIN) return;
    cur.deaf = 0;
    cur.revived = (cur.revived || 0) + 1;
    if (cur.revived > 1) await changeChannel(ctx, tab, 'gone');
    else await chrome.tabs.reload(tab.id).catch(() => {});
    return;
  }
  cur.deaf = 0;
  if (snap.kick) {
    const kicks = f.kicks || [], last = kicks[kicks.length - 1];
    if (last && last.at === snap.kick.at) Object.assign(last, snap.kick);
    else f.kicks = [...kicks, snap.kick].slice(-FARM_STOPS);
  }
  if (!tab.active && isOnChannel(tab, cur.channel)) f.backAt = Math.max(f.backAt || 0, tab.lastAccessed || 0);   // simple visite
  if (snap && snap.playing && snap.channel && (!snap.game || !cur.slug || snap.game === cur.slug)) {
    cur.bad = 0;
    cur.paused = false;
    if (cur.shows || cur.fresh) {
      cur.ran = (cur.ran || 0) + 1;
      if (cur.ran >= FARM_RAN_MIN) { cur.shows = 0; cur.ran = 0; cur.fresh = false; }
    }
    // Raid, ou chaine ouverte avant de connaitre la liste : cette campagne ne s'y gagne peut-etre pas.
    const moved = snap.channel !== cur.channel;
    // Autre chaine qui ne compte pas, choisie par l'utilisateur ou arrivee sous ses yeux : il garde l'onglet.
    if (moved && cur.own && !camp.chans.includes(snap.channel) && touchedByUser(tab, f)) { letGo(f, now); return; }
    if (moved) { Object.assign(cur, { channel: snap.channel, relit: false, fresh: false, shows: 0, ran: 0 }); f.last = { key: cur.key, channel: snap.channel }; }   // raid
    if (cur.own && !camp.chans.includes(snap.channel)) { await changeChannel(ctx, tab, 'gone'); return; }
    const stop = (f.stops || []).slice(-1)[0];
    if (cur.stopAt && stop && stop.at === cur.stopAt && stop.ch === cur.channel) { stop.back = now; if (snap.trace) stop.after = snap.trace; }   // reparti
    cur.halt = 0; cur.stopAt = 0;
    cur.left = 0;
    return checkProgress(ctx, camp, tab);
  }
  const same = !!snap && snap.channel === cur.channel;
  cur.paused = same && !!snap.userPaused;
  if (cur.paused) return;                                              // pause voulue
  const otherGame = same && snap.playing;                                           // en direct, sur un autre jeu
  const stopped = same && !snap.offline && !otherGame;
  const visible = !stopped || await canShow(tab);
  // Un arret, une note, meme Chrome reduit (small) : c'en est peut-etre la cause.
  if (stopped && !cur.stopAt) {
    cur.halt = (cur.halt || 0) + 1;
    if (cur.halt >= 2) {
      cur.stopAt = now;
      f.stops = [...(f.stops || []), { at: now, ch: cur.channel, ...(visible ? {} : { small: true }), ...(snap.player || {}), ...(snap.trace || {}) }].slice(-FARM_STOPS);
    }
  }
  if (!visible) return;                                                             // Chrome reduit : on attend
  cur.bad = (cur.bad || 0) + 1;
  cur.ran = 0;
  if (cur.bad < 2) return;
  if (!same && !isOurs(tab, f) && !isOnChannel(tab, cur.channel)) { letGo(f, now); return; }
  // Image arretee : l'onglet est affiche une fois. Si elle s'arrete encore, la campagne continue sur une autre
  // chaine (demande de Valentin du 31/12/2026). Seule une campagne reservee sans autre chaine en direct insiste.
  if (stopped && !tab.active && (cur.shows || 0) < FARM_MAX_SHOWS && (!cur.relit || (cur.own && !(await liveAmong(camp.chans.filter((c) => c !== cur.channel && !(cur.tries || []).includes(c)))).length))) {
    // L'affichage n'a pas suffi : la page est rechargee une fois, sans rien montrer (des morceaux de video manquent,
    // ils ne reviendront pas).
    if (cur.relit && !cur.fresh) { cur.fresh = true; cur.bad = 0; await chrome.tabs.reload(tab.id).catch(() => {}); return; }
    cur.relit = true;
    cur.shows = (cur.shows || 0) + 1;
    cur.bad = 0;
    ctx.show = { tab: f.tab, channel: cur.channel };
    return;
  }
  await changeChannel(ctx, tab, otherGame ? 'left' : stopped ? 'dead' : 'gone');
}

async function checkProgress(ctx, camp, tab) {
  const { farm: f, now, stats } = ctx;
  const cur = f.cur;
  if (now - ctx.inventoryRead > 6 * 60 * 1000) return;                              // inventaire pas relu : on ne juge pas
  if (watchedSec(ctx, cur.slug) < (cur.watch0 || 0)) cur.watch0 = 0;                // compteurs remis a zero
  const watched = (watchedSec(ctx, cur.slug) - (cur.watch0 || 0)) / 60;
  const drops = TAFarm.dropsOf(camp, ctx.list, stats);
  if (drops.length) {
    f.seen[camp.id] = f.seen[camp.id] || now;
    cur.emptySince = null;
    // Un % qui monte : la campagne se gagne bien ici, les echecs d'avant ne comptent plus.
    const pct = drops.reduce((n, d) => n + (Number(d.percent) || 0), 0);
    if (cur.pct != null && pct > cur.pct) { cur.fails = 0; cur.dead = 0; cur.tries = []; delete f.tried[camp.id]; delete f.again[offKey(cur)]; }
    const sec = watchedSec(ctx, cur.slug);
    if (pct !== cur.pct || !cur.still || sec < cur.still.sec) cur.still = { at: now, sec };
    cur.pct = pct;
    const stuck = (stats.stuck || []).map((x) => x.key);
    // Carte sans jeu (campagne reservee) : l'alerte "drop bloque" ne la juge jamais, on compte ici.
    const frozen = (d) => {
      const slow = typeof d.remainingMin === 'number' && d.percent < 100 ? 2 * d.remainingMin / (100 - d.percent) : 0;
      const min = Math.max(30, slow);
      return now - cur.still.at >= min * 60000 && (sec - cur.still.sec) / 60 >= min * 25 / 30;
    };
    if (watched >= FARM_STUCK_MIN && drops.every((d) => (d.gameSlug ? stuck.includes(TAUtil.dropKey(d)) : frozen(d)))) await changeChannel(ctx, tab, 'stuck');
    return;
  }
  cur.emptySince = cur.emptySince || now;
  if (watched < FARM_EMPTY_MIN || now - cur.emptySince < 10 * 60 * 1000) return;
  // L'inventaire dit exactement ce qui est obtenu, et la campagne n'est pas finie : rien n'avance ici.
  // Sans cette lecture (page changee), on le deduit : ses drops etaient en cours, il n'y en a plus.
  const sure = ctx.earned && now - ctx.earned.ts < 15 * 60 * 1000 && TAFarm.toEarn(camp, ctx.earned);
  if (f.seen[camp.id] && !sure) { f.done[camp.id] = now; f.cur = null; }
  else await changeChannel(ctx, tab, 'stuck');
}

// Autre chaine du meme jeu. why : 'stuck' rien n'y avance (un echec ; apres deux, le jeu est mis de
// cote) ; 'left' le streamer joue a autre chose ; 'gone' fin du direct, raid, onglet gele ; 'dead' l'image
// s'arrete : la faute au stream, pas a la campagne (vu le 31/12/2026 : Tarkov mis de cote 12 h pour ca).
async function changeChannel(ctx, tab, why) {
  const { farm: f, now } = ctx;
  const cur = f.cur;
  if (tab.active) return;                                                           // l'utilisateur regarde
  // Un autre onglet gagne deja des drops : c'est lui que Twitch compte, cette chaine n'y est pour rien.
  // On laisse la place (farmStep ferme notre onglet), sans mettre le jeu de cote.
  if (await alreadyWatched(ctx, cur)) { f.cur = null; return; }
  const tries = (why === 'gone' ? cur.tries || [] : [...(cur.tries || []), cur.channel]).slice(cur.own ? -100 : -5);
  const fails = (cur.fails || 0) + (why === 'stuck' ? 1 : 0);
  if (fails >= FARM_MAX_CHANNELS) {
    putAside(ctx, cur);
    f.cur = null;
    return;
  }
  const left = why === 'left' ? (cur.left || 0) + 1 : 0;
  const dead = (cur.dead || 0) + (why === 'dead' ? 1 : 0);
  if (cur.own && left >= FARM_MAX_LEFT) {
    f.tried[cur.id] = { tries, fails, at: now };
    f.aside[cur.id] = { until: now + FARM_LEFT_MS, why: 'left' };
    f.cur = null;
    return;
  }
  if (dead >= FARM_MAX_DEAD) { pauseCamp(ctx, cur); return; }
  f.tried[cur.id] = { tries, fails, left, dead, at: now };
  const row = { key: cur.key, game: cur.game, id: cur.id };
  if (cur.own) {
    row.chans = (ctx.list.find((c) => c.id === cur.id) || {}).chans || [];
    row.live = await liveAmong(row.chans.filter((c) => !tries.includes(c)));
    if (!row.live.length) {                                                         // aucune autre en direct
      if (why === 'stuck') putAside(ctx, cur);
      else if (why === 'dead') pauseCamp(ctx, cur);
      else { f.none[cur.id] = now; if (!fails) delete f.tried[cur.id]; }
      f.cur = null;
      return;
    }
  }
  await openGame(ctx, row, why);
}

// Boutons du popup : passer un jeu, le reprendre, lire les campagnes.
function handleFarmCommand(msg) {
  return farmQueue(async (ctx) => {
    const { farm: f, now } = ctx;
    const k = TAFarm.key(msg.key);
    if (msg.type === 'readCampaigns') { if (!f.reading && ctx.settings.enabled !== false) await startReading(f, now); return; }
    if (!k) return;
    f.hold = 0;
    if (msg.type === 'farmSkip') {
      f.aside[k] = { until: now + FARM_ASIDE_MS, why: 'skip' };
      if (f.cur && f.cur.key === k) { f.cur = null; ctx.force = true; }
    } else {
      delete f.aside[k]; delete f.again[k]; delete f.none[k]; delete f.slugs[k];
      (ctx.list || []).forEach((c) => { if (TAFarm.key(c.game) === k) { for (const o of [f.done, f.seen, f.tried, f.none, f.aside, f.again]) delete o[c.id]; } });
    }
    await farmStep(ctx);
  });
}

// L'onglet du farm affiche par l'utilisateur retrouve le son que nous avions coupe.
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (tabId === farmShowing) return;
  const { farm } = await chrome.storage.local.get('farm');
  if (farm && farm.tab === tabId && tabId !== farmShowing) queueMute(tabId, false);
});
// Ce jeu est deja pris en charge ici : "Chaine a drops auto" n'ouvre pas un deuxieme onglet.
function farmHandles(settings, x) {
  return farmWanted(settings) && settings.games.some((g) => TAFarm.key(g) === TAFarm.key(x.gameSlug) || TAFarm.key(g) === TAFarm.key(x.game));
}
