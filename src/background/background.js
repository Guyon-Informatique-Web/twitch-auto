// Service worker : reglages par defaut, compteurs, notifications, badge, alertes erreur, MAJ.
importScripts('../shared/util.js', '../shared/i18n.js', '../shared/farm.js', 'farm.js');

const DEFAULT_SETTINGS = {
  enabled: true,
  points: true,
  drops: true,
  reload: true,
  lowQuality: true,
  antiAfk: true,
  muteBackground: true,
  notifications: true,
  keepAlive: true,        // relance la lecture des onglets en arriere-plan mis en pause
  autoInventory: false,   // garde/ouvre l'onglet inventaire des drops en arriere-plan (opt-in)
  tracker: true,          // suivi temps de visionnage / drops en cours (pas de toggle visible)
  autoSwitch: false,      // bascule si chaine hors-ligne (opt-in, redirige l'onglet)
  autoSwitchUrl: '',      // ancienne chaine de repli unique (avant la v1.13), migree dans la liste
  autoSwitchChannels: [], // chaines de repli, dans l'ordre (slugs, 5 au plus)
  autoReloadTabs: true,   // apres une mise a jour, recharge les onglets Twitch en arriere-plan
  autoWatch: false,       // drop bloque -> ouvre une chaine participante en arriere-plan (opt-in)
  autoFarm: false,        // jeux suivis : ouvre tout seul une chaine participante (opt-in)
  games: [],              // jeux suivis (noms, sans limite)
  gamesFirst: [],         // ceux qui passent devant les autres
  gamesAuto: false,       // ajoute tout seul un jeu dont une campagne ouvre pour la premiere fois (opt-in)
  gamesBlocked: [],       // jamais ajoutes tout seuls ni par "Tout ajouter"
  gamesOrder: 'end',      // 'end' : la campagne qui finit le plus tot ; 'manual' : l'ordre de la liste
  historyTtlMin: 0,       // vidage auto de l'historique apres X min (0 / vide = jamais)
  dropRetryMin: 60,       // drop en erreur (refuse par Twitch) : pas de nouvel essai avant X min
  errorEndpoint: ''       // URL log-error de giw-site-web (a renseigner ; vide = pas d'envoi)
};
const DEFAULT_STATS = {
  pointsClaimed: 0,
  pointsValue: 0,
  lastPointsClaim: null,
  dropsClaimed: 0,
  lastDropsClaim: null,
  watchSeconds: 0,        // temps de visionnage cumule
  byChannel: {},          // { slug: { points, drops, seconds } }
  inProgress: [],         // drops en cours { name, percent }
  inProgressTs: null,     // date du dernier snapshot non vide (anti-flicker au reload)
  heartbeats: {},         // { tabId: ts } -> nb d'onglets actifs
  gameBeats: {},          // { slug de jeu: date du dernier battement } : temps ecoule, pas somme des onglets
  watchByGame: {},        // { slug de jeu: secondes de lecture } -> alerte "drop bloque"
  progress: {},           // { cle de drop: { pct, since, watch, notified } } -> alerte "drop bloque"
  stuck: [],              // drops bloques au dernier releve (lus par le popup)
  autoWatchTs: {}         // { slug de jeu: date } -> ouverture auto d'une chaine participante
};
const BADGE_COLORS = { off: '#5a5a62', on: '#00b86b', next: '#0b7a4b', alert: '#c2410c' };
const ASK_TAB_MS = 3000;                    // un onglet gele par Chrome ne repond pas : on n'attend pas
const AUTO_WATCH_GAP = 60 * 60 * 1000;      // au plus une ouverture auto par jeu et par heure
const POINTS_NOTIFY_STEP = 5000;            // notif points tous les 5000 pts cumules
const HISTORY_MAX = 200;                    // nombre max d'evenements conserves
const ERROR_THROTTLE_MS = 60 * 60 * 1000;   // 1 email max / erreur identique / heure
const UPDATE_API = 'https://api.github.com/repos/Guyon-Informatique-Web/twitch-auto/releases/latest';

// Passe de dessin de l'icone (voir updateBadge) : declaree ici, le premier appel est plus haut qu'elle.
let badgePass = null;
let badgeAgain = false;
let tabsRead = null;                        // dernier releve des onglets { at, out }
const TABS_READ_MS = 20 * 1000;             // les compteurs changent sans cesse : onglets relus au plus toutes les 20 s
const TABS_READ_MIN_MS = 5 * 1000;
let readGen = 0;                            // un releve commence avant une mise a jour est jete
let reloading = { ids: new Set(), until: 0 };   // onglets recharges par nous apres une mise a jour

// File de serialisation : toutes les ecritures storage passent ici -> pas de read-modify-write
// concurrent (plusieurs onglets ecrivent stats/history via l'unique service worker).
let writeQueue = Promise.resolve();
function enqueue(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => {});
  return run;
}

// L'alarme MV3 doit etre creee UNE seule fois : la recreer a chaque reveil du SW
// reinitialise le compteur et elle ne se declenche jamais.
function ensureAlarm() {
  chrome.alarms.get('checkUpdate', (a) => {
    if (!a) chrome.alarms.create('checkUpdate', { periodInMinutes: 360 });
  });
  // "Inventaire auto" : l'onglet est verifie regulierement (ferme, ou endormi par Chrome).
  chrome.alarms.get('inventory', (a) => {
    if (!a) chrome.alarms.create('inventory', { periodInMinutes: 5 });
  });
  // Icone : l'etat des onglets (fige, hors ligne...) ne previent pas, on le relit chaque minute.
  chrome.alarms.get('badge', (a) => {
    if (!a) chrome.alarms.create('badge', { periodInMinutes: 1 });
  });
}

// Garde l'onglet inventaire des drops en arriere-plan (option opt-in) : ouvert s'il manque, reveille
// s'il a ete endormi par l'Economiseur de memoire de Chrome (un onglet endormi ne reclame plus rien,
// reproduit le 23/12/2026). Rien si l'extension est coupee. Une seule passe a la fois : deux
// evenements au demarrage ouvraient sinon deux onglets.
// Les jeux suivis ont aussi besoin de l'inventaire : c'est lui qui dit si une campagne avance.
function wantsInventory(s) { return !!s && s.enabled !== false && (!!s.autoInventory || farmWanted(s)); }
let inventoryPass = null;
function ensureInventoryTab() {
  if (!inventoryPass) inventoryPass = keepInventoryTab().catch(() => {}).then(() => { inventoryPass = null; });
  return inventoryPass;
}
async function keepInventoryTab() {
  const { settings } = await chrome.storage.local.get('settings');
  if (!wantsInventory(settings)) return;
  const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/drops/inventory*' });
  if (!tabs.length) {
    // Onglet ouvert par nous il y a moins d'une heure et toujours la, mais parti ailleurs (page de
    // connexion, par exemple) : en rouvrir un toutes les 5 min en laisserait des dizaines.
    const { inventoryTab } = await chrome.storage.local.get('inventoryTab');
    if (inventoryTab && Date.now() - inventoryTab.at < 60 * 60 * 1000) {
      const mine = await chrome.tabs.get(inventoryTab.id).catch(() => null);
      if (mine) return;
    }
    const tab = await chrome.tabs.create({ url: 'https://www.twitch.tv/drops/inventory', active: false });
    if (tab && tab.id != null) await chrome.storage.local.set({ inventoryTab: { id: tab.id, at: Date.now() } });
    return;
  }
  if (tabs.every((t) => t.discarded || t.frozen || t.status === 'unloaded')) await chrome.tabs.reload(tabs[0].id);
}

// Un onglet qui travaille pour nous (stream en lecture, inventaire) ne doit pas etre endormi.
// L'onglet ouvert par nous est bien reste sur l'inventaire : s'il part ailleurs ensuite, c'est
// l'utilisateur, et on peut en rouvrir un sans attendre.
async function inventorySettled(tab) {
  const { inventoryTab } = await chrome.storage.local.get('inventoryTab');
  if (tab && inventoryTab && inventoryTab.id === tab.id) await chrome.storage.local.remove('inventoryTab');
}
async function allowSleep() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' });
    for (const t of tabs) if (t.autoDiscardable === false) chrome.tabs.update(t.id, { autoDiscardable: true }).catch(() => {});
  } catch (e) { /* ignore */ }
}
function keepAwake(tab) {
  if (!tab || tab.id == null || tab.autoDiscardable === false) return;
  chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
}

// Recharge le(s) onglet(s) inventaire deja ouverts (suite a un claim sur un stream),
// pour remettre a jour les barres de progression. Throttle pour absorber une rafale de claims.
const INVENTORY_RELOAD_THROTTLE = 30 * 1000;
let lastInventoryReload = 0;
async function reloadInventoryTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/drops/inventory*' });
    if (!tabs.length) return;                                           // aucun onglet : ne consomme pas le throttle
    const now = Date.now();
    if (now - lastInventoryReload < INVENTORY_RELOAD_THROTTLE) return;   // anti-rafale (best-effort, SW MV3)
    lastInventoryReload = now;
    for (const tab of tabs) {
      if (tab.id == null) continue;
      // L'onglet se recharge lui-meme, apres la verification d'un clic en cours. Sans reponse
      // (endormi, ou plus suivi), on le recharge d'ici.
      chrome.tabs.sendMessage(tab.id, { type: 'refreshInventory' })
        .then((r) => { if (!r || !r.ok) return chrome.tabs.reload(tab.id); }, () => chrome.tabs.reload(tab.id))
        .catch(() => {});
    }
  } catch (e) { /* ignore */ }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  // En file comme toutes les ecritures : un claim arrive pendant la mise a jour n'est pas efface.
  const settings = await enqueue(async () => {
    const cur = await chrome.storage.local.get(['settings', 'stats']);
    const merged = { ...DEFAULT_SETTINGS, ...(cur.settings || {}) };
    // v1.13 : l'ancienne chaine de repli unique devient le premier element de la liste.
    if ((!Array.isArray(merged.autoSwitchChannels) || !merged.autoSwitchChannels.length) && merged.autoSwitchUrl) {
      const slug = TAUtil.channelSlug(merged.autoSwitchUrl);
      merged.autoSwitchChannels = slug ? [slug] : [];
    }
    await chrome.storage.local.set({ settings: merged, stats: { ...DEFAULT_STATS, ...(cur.stats || {}) } });
    // Mise a jour : la liste des campagnes est relue sans attendre, elle peut manquer de ce qu'on lit depuis.
    if (details.reason === 'update') {
      const { campaigns } = await chrome.storage.local.get('campaigns');
      if (campaigns) await chrome.storage.local.set({ campaigns: { ...campaigns, ts: Date.now() - TAFarm.LIST_TTL_MS - 1000 } });
    }
    return merged;
  });
  ensureAlarm();
  updateBadge();
  checkUpdate();
  ensureInventoryTab();
  // Apres une installation ou une mise a jour (rechargement de l'extension compris), les
  // onglets Twitch deja ouverts n'ont plus de scripts : ils ne sont plus suivis. On recharge
  // ceux qui sont en arriere-plan ; l'onglet actif de chaque fenetre, peut-etre regarde, est
  // laisse au bouton "Recharger" du popup.
  const reload = (details.reason === 'install' || details.reason === 'update') && settings.enabled !== false && settings.autoReloadTabs !== false;
  const ids = reload ? await reloadBackgroundTwitchTabs() : new Set();
  // Rechargement en cours : ces onglets ne repondent pas encore, ce ne sont pas des alertes.
  reloading = { ids, until: Date.now() + 60 * 1000 };
  tabsRead = null;
  readGen += 1;
  updateBadge();
  unmuteLeftTabs(ids);
});

// Les scripts d'avant la mise a jour ne rendront plus le son qu'ils avaient coupe : on le rend
// d'ici, sauf aux onglets qu'on recharge : leur nouveau script s'en charge.
async function unmuteLeftTabs(reloaded) {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' });
    for (const tab of tabs) {
      if (tab.id != null && tab.active && !reloaded.has(tab.id)) await setTabMuted(tab.id, false);
    }
  } catch (e) { /* ignore */ }
}

// Pages ou un rechargement peut faire perdre une saisie (paiement, reglages, abonnement...) :
// jamais rechargees d'office.
const NO_AUTO_RELOAD = /^\/(settings|subs|checkout|payments|redeem|wallet|bits|login|signup|activate|messages)(\/|$)/i;
async function reloadBackgroundTwitchTabs() {
  const done = new Set();
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' });
    let delay = 0;
    for (const tab of tabs) {
      if (tab.id == null || tab.discarded || tab.status === 'unloaded') continue;   // endormis : laisses tels quels
      // Onglet actif : laisse, sauf dans une fenetre reduite, que personne ne regarde.
      if (tab.active) {
        const w = await chrome.windows.get(tab.windowId).catch(() => null);
        if (!w || w.state !== 'minimized') continue;
      }
      // Onglet de fond qu'on entend (son non coupe) : tu l'ecoutes, on n'y touche pas. Un onglet
      // coupe par le mute de fond reste "audible" pour Chrome : celui-la est recharge.
      if (tab.audible && !(tab.mutedInfo && tab.mutedInfo.muted)) continue;
      let path = '';
      try { path = new URL(tab.url).pathname; } catch (e) { continue; }
      if (NO_AUTO_RELOAD.test(path)) continue;
      setTimeout(() => chrome.tabs.reload(tab.id).catch(() => {}), delay);   // espaces : pas de rafale
      delay += 800;
      done.add(tab.id);
    }
  } catch (e) { /* ignore */ }
  return done;
}

// Ouvre l'annuaire du jeu filtre sur les chaines qui ont les drops actives ; le module
// participate y choisit la premiere chaine en direct. Mesure du 06/10/2026 : Chrome ne charge
// pas la video d'un onglet ouvert en arriere-plan tant qu'il n'a jamais ete affiche. Le bouton du
// popup ouvre donc l'onglet au premier plan ; l'ouverture automatique le cree en fond et previent
// par une notification (un clic l'affiche, et la lecture demarre).
async function openParticipating(slug, active, notice) {
  const url = TAUtil.participateUrl(slug);
  if (!url) return;
  try {
    const tab = await chrome.tabs.create({ url, active: !!active });
    if (!active && notice && tab && tab.id != null) {
      chrome.notifications.create('watch-' + tab.id, {
        type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title: notice.title, message: notice.message
      });
    }
  } catch (e) { /* onglet refuse */ }
}

// Clic sur la notification d'une chaine ouverte en fond : on l'affiche (la lecture demarre).
chrome.notifications.onClicked.addListener((id) => {
  const m = /^watch-(\d+)$/.exec(id);
  if (!m) return;
  const tabId = Number(m[1]);
  chrome.tabs.update(tabId, { active: true }).then((tab) => {
    if (tab && tab.windowId != null) chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }).catch(() => {});
  chrome.notifications.clear(id);
});

chrome.runtime.onStartup.addListener(async () => {
  ensureAlarm();
  checkUpdate();
  farmStartup();
  await chrome.storage.local.remove('inventoryTab');   // les numeros d'onglet changent a chaque demarrage
  ensureInventoryTab();
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'checkUpdate') checkUpdate(); if (a.name === 'inventory') ensureInventoryTab(); if (a.name === 'badge') { updateBadge(true); farmTick().then(checkFiles).catch(() => {}); } });
// Dossier de l'extension remplace par une autre version : elle se relance seule, comme avec le bouton
// "Recharger" de chrome://extensions (verifie dans Chrome le 23/12/2026 : le manifest est relu sur le
// disque, et runtime.reload prend les nouveaux fichiers). Deux passes de suite avec la meme version,
// pour laisser finir la copie ; une seule relance par version, pour ne jamais tourner en boucle.
async function checkFiles() {
  const r = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
  const { version } = await r.json();                       // fichier a moitie copie : illisible, passe suivante
  if (!version || version === chrome.runtime.getManifest().version || farmBusy != null) return;
  const { newFiles } = await chrome.storage.session.get('newFiles');
  if (newFiles !== version) { await chrome.storage.session.set({ newFiles: version }); return; }
  const { reloadedFor } = await chrome.storage.local.get('reloadedFor');
  if (reloadedFor === version) return;
  await enqueue(async () => { await chrome.storage.local.set({ reloadedFor: version }); });
  chrome.runtime.reload();
}
// A chaque reveil du service worker : Chrome oublie le badge quand il redemarre, et la doc de
// chrome.alarms demande de verifier que l'alarme existe toujours.
ensureAlarm();
updateBadge();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.stats && !changes.settings) updateBadge();
  if (area === 'local' && changes.settings) {
    updateBadge(true);
    // Si on vient d'activer "Inventaire auto" ou de rallumer l'extension, on ouvre l'onglet tout de suite.
    const cur = changes.settings.newValue || {};
    const prev = changes.settings.oldValue || {};
    if (cur.autoInventory && !prev.autoInventory) chrome.storage.local.remove('inventoryTab');   // rallumee a la main : on repart de zero
    if (wantsInventory(cur) && !wantsInventory(prev)) ensureInventoryTab();
    const order = (s) => JSON.stringify(TAFarm.sanitizeFarm(s));
    if (order(cur) !== order(prev)) farmReordered();
    else if ((cur.enabled !== false) !== (prev.enabled !== false) || cur.autoFarm !== prev.autoFarm) farmTick();
    if (cur.enabled === false && prev.enabled !== false) allowSleep();   // coupee : Chrome reprend la main
  }
});

// Icone : prochain drop, alertes, "on" ou "off" (regles dans TAUtil.badgeState). Une seule passe a
// la fois ; une demande arrivee pendant la passe en relance une, pour finir sur l'etat le plus recent.
// fresh : relire les onglets, sauf si on vient de le faire (reveil par l'alarme : deux demandes).
function updateBadge(fresh) {
  if (fresh && tabsRead && Date.now() - tabsRead.at >= TABS_READ_MIN_MS) tabsRead = null;
  if (badgePass) { badgeAgain = true; return badgePass; }
  badgePass = (async () => {
    do { badgeAgain = false; await drawBadge().catch(() => {}); } while (badgeAgain);
    badgePass = null;
  })();
  return badgePass;
}
async function drawBadge() {
  const { settings, stats } = await chrome.storage.local.get(['settings', 'stats']);
  const on = !settings || settings.enabled !== false;   // meme lecture que le popup et les onglets
  const lang = TAi18n.resolveLang(settings);
  const now = Date.now();
  if (on && !(tabsRead && now - tabsRead.at < TABS_READ_MS)) {
    const gen = readGen;
    const out = await readTabs();
    if (gen !== readGen) { badgeAgain = true; return; }
    tabsRead = { at: now, out };
  }
  const tabs = on ? tabsRead.out : { alerts: 0, farming: 0, games: [] };
  const b = TAUtil.badgeState({ on, stats, lang, ...tabs, alerts: tabs.alerts + TAUtil.stuckCampaigns(stats, now).length }, now);
  chrome.action.setBadgeText({ text: b.text });
  chrome.action.setBadgeBackgroundColor({ color: BADGE_COLORS[b.kind] });
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: b.kind === 'on' ? '#06170f' : '#ffffff' });
  const tip = b.kind === 'alert' ? TAi18n.t(lang, 'ui.pill.alerts', { n: b.n, s: b.n > 1 ? 's' : '' })
    : b.kind === 'next' ? TAi18n.t(lang, 'badge.next', { name: b.name || TAi18n.t(lang, 'inprog.defaultName'), left: b.text })
      : TAi18n.t(lang, 'badge.' + b.kind);
  chrome.action.setTitle({ title: 'Twitch Auto\n' + tip });
}

// Memes etats que la vue "En direct" du popup (TAUtil.tabState) : l'icone et la pastille du popup
// comptent les memes alertes. Un onglet qui ne repond pas a temps n'est pas juge.
// Etat d'un onglet (liveState) : null s'il n'est plus suivi, undefined s'il ne repond pas a temps.
function askTab(tab) {
  return Promise.race([
    chrome.tabs.sendMessage(tab.id, { type: 'liveState' }).then((r) => (r && !r.error ? r : null), () => null),
    new Promise((r) => setTimeout(() => r(undefined), ASK_TAB_MS))
  ]);
}
async function readTabs() {
  const out = { alerts: 0, farming: 0, games: [] };
  const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' }).catch(() => []);
  await Promise.all(tabs.map(async (tab) => {
    if (tab.id == null) return;
    // Gele par Chrome : rien n'y tourne, meme etat qu'un onglet endormi.
    const snap = tab.frozen ? null : await askTab(tab);
    if (snap === undefined) return;
    let path = '';
    try { path = new URL(tab.url).pathname; } catch (e) { /* page en chargement */ }
    const state = TAUtil.tabState(snap, tab.frozen ? 'unloaded' : tab.status, path);
    if (TAUtil.isTabAlert(state) && !(state === 'unreachable' && reloading.ids.has(tab.id) && Date.now() < reloading.until)) out.alerts += 1;
    if (state === 'live' && snap.enabled !== false) { out.farming += 1; if (snap.game) out.games.push(snap.game); }
  }));
  return out;
}

// Verifie la derniere release publiee sur GitHub et signale si une MAJ existe.
async function checkUpdate() {
  try {
    const res = await fetch(UPDATE_API, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return;
    const data = await res.json();
    const remote = String(data.tag_name || '').replace(/^v/, '');
    if (!remote) return;
    const current = chrome.runtime.getManifest().version;
    const store = await chrome.storage.local.get(['update', 'settings']);
    const prev = store.update;
    if (TAUtil.compareVersions(remote, current) > 0) {
      const asset = (data.assets || []).find((a) => a.name && a.name.toLowerCase().endsWith('.zip'));
      const url = asset ? asset.browser_download_url : '';
      await chrome.storage.local.set({ update: { available: true, version: remote, url } });
      const { settings } = store;
      if ((!prev || prev.version !== remote) && !(settings && settings.notifications === false)) {
        const lang = TAi18n.resolveLang(store.settings);
        notify(TAi18n.t(lang, 'notif.update.title'), TAi18n.t(lang, 'notif.update.body', { v: remote }));
      }
    } else {
      await chrome.storage.local.set({ update: { available: false, version: current } });
    }
  } catch (e) { /* hors ligne / GitHub injoignable */ }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;
  // On garde le canal ouvert (return true) jusqu'a la fin de l'ecriture storage.
  if (msg.type === 'claim') {
    handleClaim(msg, sender).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'error') {
    handleError(msg, sender).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'mute') {
    // Mute/unmute au niveau de l'onglet (n'interrompt pas la lecture, contrairement a v.muted).
    // Jeux suivis : l'onglet affiche quelques secondes garde le son coupe.
    if (sender.tab && sender.tab.id != null && !(sender.tab.id === farmShowing && !msg.hidden)) queueMute(sender.tab.id, !!msg.hidden);
    return false;
  }
  if (msg.type === 'watch') { if (msg.seconds) keepAwake(sender.tab); handleWatch(msg, sender); return false; }
  if (msg.type === 'inprogress') { keepAwake(sender.tab); if (msg.pageAge > 20000) inventorySettled(sender.tab).catch(() => {}); noteInventoryRead(msg); handleInProgress(msg); return false; }
  if (msg.type === 'campaigns') { handleCampaigns(msg, sender).catch(() => {}); return false; }
  if (msg.type === 'earned') { handleEarned(msg).catch(() => {}); return false; }
  if (msg.type === 'claims') { handleClaims(msg).catch(() => {}); return false; }
  if (msg.type === 'farmPick') { handleFarmPick(msg, sender).catch(() => {}); return false; }
  if (msg.type === 'inventoryReload') { reloadInventoryTabs(); return false; }
  if (msg.type === 'dropRefused') { notifyDropRefused(msg); return false; }
  if (msg.type === 'pruneHistory') { pruneHistoryNow(); return false; }
  // Reset et import des compteurs : demandes par le popup SEUL, et ecrites dans la meme file
  // que les claims (sinon un battement d'onglet concurrent pouvait ressusciter les compteurs).
  // Onglet Jeux du popup.
  if (msg.type === 'readCampaigns' || msg.type === 'farmSkip' || msg.type === 'farmResume') {
    if (sender.url && sender.url.startsWith(chrome.runtime.getURL(''))) handleFarmCommand(msg).catch(() => {});
    return false;
  }
  // Bouton "Regarder une chaine participante" du popup.
  if (msg.type === 'watchCampaign') {
    if (!sender.url || !sender.url.startsWith(chrome.runtime.getURL(''))) return false;
    if (typeof msg.slug === 'string' && /^[\w%.-]+$/.test(msg.slug)) openParticipating(msg.slug, true);
    return false;
  }
  if (msg.type === 'resetStats' || msg.type === 'importStats') {
    if (!sender.url || !sender.url.startsWith(chrome.runtime.getURL(''))) return false;
    const job = msg.type === 'resetStats' ? resetStats() : importStats(msg);
    job.then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  return false;
});

// Coupe ou remet le son d'un onglet. On ne remet le son que si c'est NOUS qui l'avions coupe
// (mutedInfo.reason 'extension' + notre id) : un mute choisi a la main est respecte.
// En file PAR ONGLET : "cache" puis "visible" coup sur coup (Ctrl+Tab) relisaient sinon le meme
// etat avant la premiere ecriture, et l'onglet revenu devant restait coupe.
const muteChains = new Map();
function queueMute(tabId, mute) {
  const next = (muteChains.get(tabId) || Promise.resolve()).then(() => setTabMuted(tabId, mute));
  muteChains.set(tabId, next);
  next.then(() => { if (muteChains.get(tabId) === next) muteChains.delete(tabId); });
}
async function setTabMuted(tabId, mute) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const info = tab.mutedInfo || {};
    const ours = info.reason === 'extension' && info.extensionId === chrome.runtime.id;
    if (mute && !info.muted) await chrome.tabs.update(tabId, { muted: true });
    else if (!mute && info.muted && ours) await chrome.tabs.update(tabId, { muted: false });
  } catch (e) { /* onglet ferme entre-temps */ }
}

// Reinitialise compteurs et historique. Les drops en cours sont gardes : ils decrivent la
// progression actuelle, pas un cumul (sans eux la carte "Prochain drop" tombait vide).
function resetStats() {
  return enqueue(async () => {
    const { stats } = await chrome.storage.local.get('stats');
    const cur = stats || {};
    await chrome.storage.local.set({
      stats: {
        ...DEFAULT_STATS, byChannel: {}, heartbeats: {}, watchByGame: {}, gameBeats: {}, progress: {}, stuck: [], autoWatchTs: {},
        inProgress: cur.inProgress || [], inProgressTs: cur.inProgressTs || null
      },
      history: []
    });
    // Les drops en erreur repartent aussi de zero : apres avoir lie son compte de jeu, la remise
    // a zero permet un nouvel essai sans attendre le delai.
    await chrome.storage.local.remove(['lastError', 'dropsRefused', 'recentClaims']);
  });
}

// Import des compteurs et de l'historique d'une sauvegarde (valeurs filtrees par TAUtil).
function importStats(msg) {
  return enqueue(async () => {
    const { stats } = await chrome.storage.local.get('stats');
    const patch = {};
    if (msg.stats && typeof msg.stats === 'object') {
      const cur = { ...DEFAULT_STATS, ...(stats || {}) };
      // Le suivi des drops bloques repart de zero : le temps importe ne doit pas faire passer
      // d'un coup tous les drops immobiles pour bloques.
      patch.stats = { ...cur, ...TAUtil.sanitizeStats(msg.stats), progress: {}, stuck: [] };
    }
    if (Array.isArray(msg.history)) patch.history = TAUtil.sanitizeHistory(msg.history, HISTORY_MAX);
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  });
}

// Meme recompense annoncee par DEUX onglets : comptee une fois. Un drop se reconnait a son jeu et
// a son nom, un coffre a sa chaine. Un meme onglet n'est jamais ecarte : deux paliers d'une
// campagne peuvent porter le meme nom. Memoire en stockage : le service worker s'arrete vite.
const SAME_CLAIM_MS = 90 * 1000;
function isRepeatClaim(recent, msg, tabId, now) {
  const what = msg.kind === 'drop' ? (msg.name ? `${msg.game || ''}|${msg.name}` : '') : msg.channel;
  if (!what || tabId == null) return false;
  const key = `${msg.kind}|${what}`.toLowerCase();
  const again = recent.some((r) => r.key === key && r.tab !== tabId);
  if (!again) recent.push({ key, tab: tabId, ts: now });
  return again;
}

function handleClaim(msg, sender) {
  return enqueue(async () => {
    const data = await chrome.storage.local.get(['stats', 'settings', 'history', 'recentClaims']);
    const recent = (Array.isArray(data.recentClaims) ? data.recentClaims : []).filter((r) => r && Date.now() - r.ts < SAME_CLAIM_MS);
    if (isRepeatClaim(recent, msg, sender && sender.tab ? sender.tab.id : null, Date.now())) return;
    const s = { ...DEFAULT_STATS, ...(data.stats || {}) };
    const settings = data.settings || {};
    const history = Array.isArray(data.history) ? data.history : [];
    const now = Date.now();
    const lang = TAi18n.resolveLang(settings);

    if (msg.kind === 'points') {
      const before = s.pointsValue;
      s.pointsClaimed += 1;
      s.pointsValue += (msg.amount || 0);
      s.lastPointsClaim = now;
      const crossed = Math.floor(s.pointsValue / POINTS_NOTIFY_STEP) > Math.floor(before / POINTS_NOTIFY_STEP);
      if (crossed) {
        history.push({ type: 'points', amount: s.pointsValue, ts: now });
        if (settings.notifications) notify(TAi18n.t(lang, 'notif.points.title'), TAi18n.t(lang, 'notif.points.body', { n: s.pointsValue }));
      }
    } else if (msg.kind === 'drop') {
      s.dropsClaimed += 1;
      s.lastDropsClaim = now;
      // game / campaign servent au regroupement dans l'historique. Champs OPTIONNELS : les
      // entrees d'avant la v1.12 et les claims sans categorie lisible n'en ont pas, et le
      // popup les range alors dans un groupe "sans jeu" au lieu de les perdre.
      const entry = { type: 'drop', name: msg.name || '', ts: now };
      if (msg.game) entry.game = msg.game;
      if (msg.campaign) entry.campaign = msg.campaign;
      history.push(entry);
      if (settings.notifications) {
        const body = msg.name ? TAi18n.t(lang, 'notif.drop.bodyNamed', { name: msg.name }) : TAi18n.t(lang, 'notif.drop.bodyAnon');
        notify(TAi18n.t(lang, 'notif.drop.title'), body);
      }
    }

    // Agregation par chaine.
    const ch = msg.channel || '';
    if (ch) {
      s.byChannel = s.byChannel || {};
      const c = TAUtil.own(s.byChannel, ch) || { points: 0, drops: 0, seconds: 0 };
      if (msg.kind === 'points') c.points += (msg.amount || 0);
      else if (msg.kind === 'drop') c.drops += 1;
      s.byChannel[ch] = c;
    }

    if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
    const pruned = TAUtil.pruneHistory(history, now, settings.historyTtlMin);
    await chrome.storage.local.set({ stats: s, history: pruned, recentClaims: recent.slice(-50) });
  });
}

function handleWatch(msg, sender) {
  return enqueue(async () => {
    const { stats } = await chrome.storage.local.get('stats');
    const s = { ...DEFAULT_STATS, ...(stats || {}) };
    const now = Date.now();
    const sec = Math.max(0, Math.min(120, msg.seconds || 0)); // borne de securite
    s.watchSeconds = (s.watchSeconds || 0) + sec;
    // Temps de lecture PAR JEU (alerte "drop bloque" : un drop n'est juge que sur son jeu).
    if (sec && typeof msg.gameSlug === 'string' && /^[\w%.-]{1,80}$/.test(msg.gameSlug) && msg.gameSlug !== '__proto__') {
      s.watchByGame = { ...(s.watchByGame || {}) };
      // Lecture "propre" : un jeu nomme "constructor" ne doit pas lire Object.prototype.
      const prevSec = Number(TAUtil.own(s.watchByGame, msg.gameSlug)) || 0;
      // Trois onglets du meme jeu pendant une minute = une minute : l'alerte "drop bloque" annoncait
      // sinon 90 min pour 30 min passees devant l'ecran.
      s.gameBeats = { ...(s.gameBeats || {}) };
      const since = (now - (Number(TAUtil.own(s.gameBeats, msg.gameSlug)) || 0)) / 1000;
      s.watchByGame[msg.gameSlug] = prevSec + Math.min(sec, Math.max(0, Math.round(since)));
      s.gameBeats[msg.gameSlug] = now;
    }
    const ch = msg.channel || '';
    if (ch) {
      s.byChannel = s.byChannel || {};
      const c = TAUtil.own(s.byChannel, ch) || { points: 0, drops: 0, seconds: 0 };
      c.seconds += sec;
      s.byChannel[ch] = c;
    }
    // Onglets actifs : dernier battement par onglet, purge des vieux.
    s.heartbeats = s.heartbeats || {};
    if (sender.tab && sender.tab.id != null) s.heartbeats[sender.tab.id] = now;
    for (const k in s.heartbeats) { if (now - s.heartbeats[k] > 150000) delete s.heartbeats[k]; }
    await chrome.storage.local.set({ stats: s });
  });
}

// Date du dernier releve utilisable de l'inventaire, meme sans aucun drop en cours (une page fraiche,
// finie de charger, compte connecte) : les jeux suivis s'en servent pour savoir qu'il n'y a plus rien.
let inventoryNoted = 0;
function noteInventoryRead(msg) {
  const now = Date.now();
  if (msg.signedOut || !(msg.pageAge > 20000 && msg.pageAge < 10 * 60 * 1000) || now - inventoryNoted < 60000) return;
  inventoryNoted = now;
  chrome.storage.local.set({ inventoryRead: now }).catch(() => {});
}

function handleInProgress(msg) {
  return enqueue(async () => {
    const { stats } = await chrome.storage.local.get('stats');
    const s = { ...DEFAULT_STATS, ...(stats || {}) };
    const list = Array.isArray(msg.list) ? msg.list.slice(0, 200) : [];
    const now = Date.now();
    // Au reload de l'inventaire, la page renvoie brievement 0 drop : on ignore ce vidage
    // transitoire tant qu'on a eu une liste non vide il y a moins de 6 min.
    if (list.length === 0 && s.inProgressTs && now - s.inProgressTs < 6 * 60 * 1000) return;
    // Suivi de progression : un drop dont le % ne bouge plus alors qu'un stream joue est bloque.
    // Page inventaire figee (module drops coupe : plus de rechargement) -> rien n'est juge.
    const pageFresh = typeof msg.pageAge !== 'number' || msg.pageAge < 10 * 60 * 1000;
    const tracked = TAUtil.trackProgress(s.progress || {}, list, now, s.watchByGame || {});
    const progress = tracked.progress;
    const stuck = pageFresh ? tracked.stuck : [];
    const fresh = stuck.filter((x) => x.fresh);
    if (fresh.length) {
      const { settings = {} } = await chrome.storage.local.get('settings');
      const lang = TAi18n.resolveLang(settings);
      // Une notification par CAMPAGNE (ses drops avancent ensemble : une seule cause).
      const seen = new Set();
      fresh.forEach((x) => {
        progress[x.key].notified = true;
        const camp = x.game + '|' + x.campaign;
        if (seen.has(camp)) return;
        seen.add(camp);
        if (settings.notifications !== false) {
          notify(TAi18n.t(lang, 'notif.stuck.title'), TAi18n.t(lang, 'notif.stuck.body', { name: x.name || x.campaign || x.game, n: x.watchedMin }));
        }
        // Option : ouvrir une chaine participante, au plus une fois par jeu et par heure.
        s.autoWatchTs = { ...(s.autoWatchTs || {}) };
        if (settings.autoWatch === true && !farmHandles(settings, x) && x.gameSlug && now - (s.autoWatchTs[x.gameSlug] || 0) > AUTO_WATCH_GAP) {
          s.autoWatchTs[x.gameSlug] = now;
          openParticipating(x.gameSlug, false, {
            title: TAi18n.t(lang, 'notif.watch.title'),
            message: TAi18n.t(lang, 'notif.watch.body', { game: x.game || x.campaign || x.name })
          });
        }
      });
    }
    // 'since' (et non des minutes) : la vue ne change qu'a l'apparition ou la fin d'un blocage.
    const stuckView = stuck.map(({ key, name, game, campaign, gameSlug, since }) => ({ key, name, game, campaign, gameSlug, since }));
    // Liste identique et rien de nouveau : on ne reecrit pas 'stats' pour rien (chaque ecriture
    // fait re-rendre le popup ouvert), sauf pour rafraichir la date du releve toutes les 5 min.
    const same = JSON.stringify(list) === JSON.stringify(s.inProgress || []) &&
      JSON.stringify(stuckView) === JSON.stringify(s.stuck || []);
    if (same && !fresh.length && list.length && s.inProgressTs && now - s.inProgressTs < 5 * 60 * 1000) return;
    s.inProgress = list;
    s.progress = progress;
    s.stuck = stuckView;
    if (list.length) s.inProgressTs = now;
    await chrome.storage.local.set({ stats: s });
  });
}

// Purge de l'historique demandee par le popup. Passe par la file enqueue (comme toutes les
// ecritures de history) pour eviter un read-modify-write concurrent avec handleClaim.
function pruneHistoryNow() {
  return enqueue(async () => {
    const { settings = {}, history = [] } = await chrome.storage.local.get(['settings', 'history']);
    const pruned = TAUtil.pruneHistory(history, Date.now(), settings.historyTtlMin);
    if (pruned.length !== history.length) await chrome.storage.local.set({ history: pruned });
  });
}

function notify(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title,
    message
  });
}

// Drop refuse par Twitch faute de compte de jeu lie : le script de contenu n'envoie ce message
// qu'une fois par drop (memoire commune aux onglets). Notification soumise au meme reglage que les drops reclames.
async function notifyDropRefused(msg) {
  try {
    const { settings } = await chrome.storage.local.get('settings');
    if (!settings || !settings.notifications) return;
    const lang = TAi18n.resolveLang(settings);
    const name = typeof msg.name === 'string' ? msg.name.slice(0, 80) : '';
    const where = typeof msg.game === 'string' && msg.game ? msg.game.slice(0, 60) : '';
    const n = TAUtil.dropRetryMin({ dropRetryMin: msg.retryMin != null ? msg.retryMin : settings.dropRetryMin });
    notify(TAi18n.t(lang, 'notif.dropRefused.title'),
      TAi18n.t(lang, 'notif.dropRefused.body', { name: name || '?', game: where || 'Twitch', n }));
  } catch (e) { /* notification non essentielle */ }
}

async function handleError(msg, sender) {
  console.error('[TwitchAuto] erreur signalee:', msg.module, msg.message);
  const now = Date.now();
  const key = `${msg.module}:${msg.message}`;

  // Throttle PERSISTANT (survit aux morts du service worker) + ecriture de lastError, serialise.
  const endpoint = await enqueue(async () => {
    const { settings = {}, errorThrottle = {}, lastError } = await chrome.storage.local.get(['settings', 'errorThrottle', 'lastError']);
    // Une erreur qui se repete a chaque mutation du DOM n'est reecrite qu'une fois par minute.
    const same = lastError && lastError.module === msg.module && lastError.message === msg.message && now - lastError.ts < 60000;
    if (!same) await chrome.storage.local.set({ lastError: { module: msg.module, message: msg.message, ts: now } });
    const ep = settings.errorEndpoint || '';
    if (!ep) return '';
    if (now - (errorThrottle[key] || 0) < ERROR_THROTTLE_MS) return '';
    errorThrottle[key] = now;
    for (const k in errorThrottle) { if (now - errorThrottle[k] > ERROR_THROTTLE_MS) delete errorThrottle[k]; }
    await chrome.storage.local.set({ errorThrottle });
    return ep;
  });
  if (!endpoint) return;

  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'twitch-auto-extension',
        module: msg.module,
        message: msg.message,
        url: sender && sender.url,
        userAgent: navigator.userAgent,
        version: chrome.runtime.getManifest().version,
        ts: new Date().toISOString()
      })
    });
  } catch (e) {
    console.error('[TwitchAuto] echec POST erreur:', e);
  }
}
