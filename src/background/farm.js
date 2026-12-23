// Jeux suivis : garde UNE chaine participante ouverte pour les jeux choisis dans le popup, et passe
// a la campagne suivante. Le choix du jeu est dans shared/farm.js ; ici, les onglets.
// Etat dans chrome.storage.local 'farm' (le service worker s'arrete vite), ecrit seulement par la
// file farmQueue :
//  tab      onglet du farm ; cur  { key, game, id, phase: 'search' | 'farm', channel, slug, tries... }
//  none     { jeu: date } personne en direct ; aside { jeu: { until, why } } ; done { campagne: date }
//  seen     { campagne: date } ses drops ont ete vus en cours ; slugs { jeu: slug Twitch }
//  hold     pas d'ouverture avant cette date ; reading { id, at } onglet de lecture des campagnes
//  readFail { at, why } derniere lecture ratee
const CAMPAIGNS_URL = 'https://www.twitch.tv/drops/campaigns';
const FARM_SHOW_MS = 5000;                   // duree d'affichage de la chaine, le temps que la video demarre
const FARM_SHOW_MAX_MS = 12000;
const FARM_HOLD_MS = 15 * 60 * 1000;         // onglet ferme ou repris a la main : on n'en rouvre pas un aussitot
const FARM_ASIDE_MS = 12 * 60 * 60 * 1000;
const FARM_SEARCH_MAX_MS = 3 * 60 * 1000;
const FARM_READ_MAX_MS = 2 * 60 * 1000;
const FARM_READ_RETRY_MS = 30 * 60 * 1000;
const FARM_EMPTY_MIN = 15;                   // minutes regardees sans aucun drop en cours : rien a gagner ici
const FARM_STUCK_MIN = 30;
const FARM_MAX_CHANNELS = 2;                 // chaines essayees avant de mettre le jeu de cote
const FARM_MAX_SHOWS = 3;

let farmChain = Promise.resolve();
let farmShowing = null;                      // onglet affiche quelques secondes : son garde coupe

// Une passe a la fois. Les reglages sont relus a chaque passe, et 'farm' n'est ecrit que s'il change.
function farmQueue(fn) {
  const run = farmChain.then(async () => {
    const data = await chrome.storage.local.get(['settings', 'stats', 'campaigns', 'farm', 'inventoryRead']);
    const before = JSON.stringify(data.farm || {});
    const ctx = {
      now: Date.now(), settings: data.settings || {}, stats: data.stats || {},
      list: data.campaigns && Array.isArray(data.campaigns.list) ? data.campaigns.list : null,
      listAt: data.campaigns ? data.campaigns.ts : 0, inventoryRead: data.inventoryRead || 0,
      farm: { none: {}, aside: {}, done: {}, seen: {}, slugs: {}, ...(data.farm || {}) }
    };
    ctx.games = TAFarm.sanitizeGames(ctx.settings.games);
    ctx.on = farmWanted(ctx.settings);
    await fn(ctx);
    if (JSON.stringify(ctx.farm) !== before) await chrome.storage.local.set({ farm: ctx.farm });
    if (ctx.show) farmShow(ctx.show.tab, ctx.show.channel);
  });
  farmChain = run.catch(() => {});
  return run;
}
function farmWanted(s) { return !!s && s.enabled !== false && s.autoFarm === true && TAFarm.sanitizeGames(s.games).length > 0; }
function farmTick() { return farmQueue(farmStep).catch(() => {}); }

async function farmStep(ctx) {
  const { farm: f, now } = ctx;
  if (f.reading && now - f.reading.at > FARM_READ_MAX_MS) await endReading(f, { at: now, why: 'unreadable' });
  if (!ctx.on) { f.cur = null; f.hold = 0; return; }
  if (!f.reading && now - ctx.listAt > TAFarm.LIST_TTL_MS && !(f.readFail && now - f.readFail.at < FARM_READ_RETRY_MS)) await startReading(f, now);
  if (!ctx.list) return;
  // Menage : ce qui concerne une campagne disparue ou un delai passe.
  const ids = new Set(ctx.list.map((c) => c.id));
  for (const k in f.done) if (!ids.has(k)) delete f.done[k];
  for (const k in f.seen) if (!ids.has(k)) delete f.seen[k];
  for (const k in f.aside) if (f.aside[k].until <= now) delete f.aside[k];
  for (const k in f.none) if (now - f.none[k] > TAFarm.OFFLINE_RETRY_MS) delete f.none[k];
  if (f.cur && !ctx.games.some((g) => TAFarm.key(g) === f.cur.key)) f.cur = null;   // jeu retire de la liste
  if (f.cur) await followCurrent(ctx);
  if (!f.cur && now >= (f.hold || 0)) {
    const { next } = TAFarm.plan({ games: ctx.games, campaigns: ctx.list, farm: f, stats: ctx.stats }, now);
    if (next) await openGame(ctx, next);
  }
}

// ---- Lecture de la page Campagnes, dans un onglet de fond referme aussitot.
async function startReading(f, now) {
  const tab = await chrome.tabs.create({ url: CAMPAIGNS_URL, active: false }).catch(() => null);
  if (tab && tab.id != null) f.reading = { id: tab.id, at: now };
  else f.readFail = { at: now, why: 'unreadable' };
}
async function endReading(f, fail) {
  const { id } = f.reading;
  f.reading = null;
  f.readFail = fail;
  await closeTab(id);
}
// Ferme un onglet ouvert par nous, sauf si l'utilisateur est dessus.
async function closeTab(id) {
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (tab && !tab.active) await chrome.tabs.remove(id).catch(() => {});
}
// Liste envoyee par la page (modules/campaigns.js). Ouverte par l'utilisateur, elle sert aussi.
async function handleCampaigns(msg, sender) {
  const list = TAFarm.sanitizeCampaigns(msg.list);
  if (!msg.login) await chrome.storage.local.set({ campaigns: { ts: Date.now(), list } });
  return farmQueue(async (ctx) => {
    const { farm: f } = ctx;
    const fail = msg.login ? { at: ctx.now, why: 'login' } : null;
    if (f.reading && sender.tab && f.reading.id === sender.tab.id) await endReading(f, fail);
    else f.readFail = fail;
    await farmStep(ctx);
  });
}

// ---- Ouverture d'une chaine.
async function openGame(ctx, row, tries) {
  const { farm: f, now } = ctx;
  const slug = TAUtil.own(f.slugs, row.key) || '';
  const last = f.last;
  const cur = { key: row.key, game: row.game, id: row.id, at: now, slug, channel: '', tries: tries || [], phase: 'search' };
  let tab = f.tab != null ? await chrome.tabs.get(f.tab).catch(() => null) : null;
  // Autre campagne du MEME jeu, chaine toujours en direct : on reste dessus.
  if (tab && !tries && last && last.key === row.key) {
    const snap = await askTab(tab);
    if (snap && snap.playing && snap.channel === last.channel && (!snap.game || snap.game === slug)) {
      f.cur = { ...cur, phase: 'farm', channel: last.channel, watch0: watchedSec(ctx, slug), tries: [last.channel] };
      return;
    }
  }
  // L'onglet du farm est reutilise, sauf si l'utilisateur est dessus ou l'a emmene ailleurs.
  if (tab && (tab.active || (last && last.channel && !isOnChannel(tab, last.channel) && touchedByUser(tab, f)))) tab = null;
  const url = TAFarm.searchUrl(row.game, slug, cur.tries);
  if (tab) tab = await chrome.tabs.update(tab.id, { url }).catch(() => null);
  if (!tab) {
    // Recherche en arriere-plan : l'annuaire n'a pas besoin d'etre vu, seule la chaine sera affichee.
    tab = await chrome.tabs.create({ url, active: false }).catch(() => null);
    if (!tab || tab.id == null) { f.tab = null; f.hold = now + FARM_HOLD_MS; return; }
    f.shown = false;
    f.backAt = now;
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
    const slug = typeof msg.slug === 'string' && /^[\w%.-]{1,100}$/.test(msg.slug) ? msg.slug : f.cur.slug;
    const channel = typeof msg.channel === 'string' && /^[a-z0-9_]{1,25}$/.test(msg.channel) ? msg.channel : '';
    if (slug) f.slugs[f.cur.key] = slug;
    if (!channel) {
      // Deja essaye une chaine sans que rien n'avance, et pas d'autre : le jeu est mis de cote.
      if (f.cur.tries.length) f.aside[f.cur.key] = { until: now + FARM_ASIDE_MS, why: 'stuck' };
      else f.none[f.cur.key] = now;
      f.cur = null;
      await farmStep(ctx);
      if (!f.cur && f.tab != null) { await closeTab(f.tab); f.tab = null; }   // annuaire vide : inutile
      return;
    }
    f.cur = { ...f.cur, phase: 'farm', at: now, slug, channel, watch0: watchedSec(ctx, slug), bad: 0, shows: 0, emptySince: null, tries: [...f.cur.tries, channel] };
    f.last = { key: f.cur.key, channel };
    // Chrome ne charge pas la video d'un onglet jamais affiche. Un onglet deja vu n'en a pas besoin.
    if (!f.shown) ctx.show = { tab: f.tab, channel };
  });
}

// Affiche l'onglet quelques secondes puis rend la page precedente. Rien si Chrome est reduit (la
// video ne demarrerait pas) ou en plein ecran (ca couperait un film ou un jeu) : reessaye ensuite.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function farmShow(tabId, channel) {
  if (farmShowing != null) return;
  farmShowing = tabId;
  let shown = false;
  try {
    let tab = null;
    // Page presque prete avant de l'afficher. Un onglet de fond peut rester "en chargement" plus de
    // 40 s (mesure du 23/12/2026) alors que son script repond deja : on n'attend pas la fin.
    for (let i = 0; i < 40; i++) {
      tab = await chrome.tabs.get(tabId);
      if (isOnChannel(tab, channel) && (tab.status === 'complete' || (i >= 6 && await askTab(tab)))) break;
      await wait(1000);
    }
    if (!isOnChannel(tab, channel) || !(await canShow(tab))) return;
    shown = true;
    if (tab.active) return;
    const [prev] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    await chrome.tabs.update(tabId, { active: true });
    for (let ms = 1000; ms <= FARM_SHOW_MAX_MS; ms += 1000) {
      await wait(1000);
      tab = await chrome.tabs.get(tabId);
      if (!tab.active) return;                // l'utilisateur a deja change d'onglet
      if (ms >= FARM_SHOW_MS && ((await askTab(tab)) || {}).playing) break;
    }
    if (prev && prev.id != null) await chrome.tabs.update(prev.id, { active: true });
  } catch (e) { /* onglet ferme entre-temps */ } finally {
    farmShowing = null;
    if (shown) farmQueue(async ({ farm: f }) => { if (f.tab === tabId) { f.shown = true; f.backAt = Date.now(); } }).catch(() => {});
  }
}
async function canShow(tab) {
  const w = await chrome.windows.get(tab.windowId).catch(() => null);
  return !!w && w.state !== 'minimized' && w.state !== 'fullscreen';
}

// ---- Suivi, chaque minute : la chaine joue-t-elle, la campagne avance-t-elle ?
function watchedSec(ctx, slug) { return Number(TAUtil.own(ctx.stats.watchByGame, slug)) || 0; }
function isOnChannel(tab, channel) {
  try { return new URL(tab.url).pathname.split('/')[1].toLowerCase() === channel; } catch (e) { return false; }
}
// Onglet affiche apres notre propre passage : c'est l'utilisateur, pas un raid.
function touchedByUser(tab, f) { return tab.active || (tab.lastAccessed || 0) > (f.backAt || 0) + 3000; }

async function followCurrent(ctx) {
  const { farm: f, now } = ctx;
  const cur = f.cur;
  const tab = await chrome.tabs.get(f.tab).catch(() => null);
  if (!tab) { f.cur = null; f.tab = null; f.hold = now + FARM_HOLD_MS; return; }   // ferme a la main
  if (cur.phase === 'search') {
    if (now - cur.at > FARM_SEARCH_MAX_MS) { f.none[cur.key] = now; f.cur = null; }
    return;
  }
  if (farmShowing === f.tab) return;
  const camp = ctx.list.find((c) => c.id === cur.id);
  if (!camp || camp.end <= now) { f.cur = null; return; }                           // campagne finie

  const snap = await askTab(tab);
  if (snap === undefined || (!snap && tab.status === 'loading')) return;
  if (snap && snap.playing && snap.channel && (!snap.game || !cur.slug || snap.game === cur.slug)) {
    cur.bad = 0;
    if (snap.channel !== cur.channel) { cur.channel = snap.channel; f.last = { key: cur.key, channel: snap.channel }; }   // raid
    return checkProgress(ctx, camp, tab);
  }
  const same = !!snap && snap.channel === cur.channel;
  if (same && snap.userPaused) return;                                              // pause voulue
  if (same && !snap.offline && !(await canShow(tab))) return;                       // Chrome reduit : on attend
  cur.bad = (cur.bad || 0) + 1;
  if (cur.bad < 2) return;
  if (!same && snap && touchedByUser(tab, f)) { f.cur = null; f.tab = null; f.hold = now + FARM_HOLD_MS; return; }
  if (same && !snap.offline && !tab.active && (cur.shows || 0) < FARM_MAX_SHOWS) {
    cur.shows = (cur.shows || 0) + 1;
    cur.bad = 0;
    ctx.show = { tab: f.tab, channel: cur.channel };
    return;
  }
  await changeChannel(ctx, tab, same && snap.offline);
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
    const stuck = (stats.stuck || []).map((x) => x.key);
    if (watched >= FARM_STUCK_MIN && drops.every((d) => stuck.includes(TAUtil.dropKey(d)))) await changeChannel(ctx, tab);
    return;
  }
  cur.emptySince = cur.emptySince || now;
  if (watched < FARM_EMPTY_MIN || now - cur.emptySince < 5 * 60 * 1000) return;
  if (f.seen[camp.id]) { f.done[camp.id] = now; f.cur = null; }                     // tout est reclame
  else await changeChannel(ctx, tab);
}

// Autre chaine du meme jeu ; apres deux chaines sans resultat, le jeu est mis de cote.
async function changeChannel(ctx, tab, offline) {
  const { farm: f, now } = ctx;
  const cur = f.cur;
  if (tab.active) return;                                                           // l'utilisateur regarde
  // Chaine passee hors ligne : elle ne compte pas comme un echec de la campagne.
  const tries = offline ? cur.tries.slice(0, -1) : cur.tries;
  if (tries.length >= FARM_MAX_CHANNELS) {
    f.aside[cur.key] = { until: now + FARM_ASIDE_MS, why: 'stuck' };
    f.cur = null;
    return;
  }
  await openGame(ctx, { key: cur.key, game: cur.game, id: cur.id }, tries);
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
      if (f.cur && f.cur.key === k) f.cur = null;
    } else { delete f.aside[k]; delete f.none[k]; }
    await farmStep(ctx);
  });
}

// L'onglet du farm affiche par l'utilisateur retrouve le son que nous avions coupe.
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (tabId === farmShowing) return;
  const { farm } = await chrome.storage.local.get('farm');
  if (farm && farm.tab === tabId && tabId !== farmShowing) queueMute(tabId, false);
});
// Les numeros d'onglet changent a chaque demarrage de Chrome (appele par background.js).
function farmStartup() {
  farmQueue(async ({ farm: f }) => { f.cur = null; f.tab = null; f.reading = null; f.hold = 0; }).catch(() => {});
}
// Ce jeu est deja pris en charge ici : "Chaine a drops auto" n'ouvre pas un deuxieme onglet.
function farmHandles(settings, x) {
  return farmWanted(settings) && settings.games.some((g) => TAFarm.key(g) === TAFarm.key(x.gameSlug) || TAFarm.key(g) === TAFarm.key(x.game));
}
