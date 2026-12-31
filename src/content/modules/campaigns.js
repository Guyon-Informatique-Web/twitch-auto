// Page Campagnes : demande la liste a campaigns.js (monde de la page) et la transmet au service
// worker, qui la verifie. Page Inventaire : de meme pour les recompenses deja obtenues. Sert aux jeux
// suivis (popup, onglet Jeux).
window.TA = window.TA || {};
TA.modules = TA.modules || {};
TA.modules.campaigns = (function () {
  const LOGIN_WAIT = 20 * 1000;
  const CHANS_WAIT = 60 * 1000;
  const MAX_OPEN = 60;
  const WANTED_MS = 3 * 60 * 1000;   // demande du farm : le temps que cette page s'ouvre
  let timer = null;
  let chansTimer = null;
  let list = null;           // campagnes lues, en attente de leurs chaines

  function send(msg, type = 'campaigns') {
    try {
      const p = chrome.runtime.sendMessage({ type, ...msg });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* contexte d'extension invalide */ }
  }
  function onList(e) {
    try {
      clearTimeout(timer);
      list = JSON.parse(e.detail);
      askChannels().catch(() => sendList());
    } catch (err) { TA.log.error('campaigns', err); }
  }
  function sendList({ chans = {}, proof = {} } = {}) {
    clearTimeout(chansTimer);
    if (!list) return;
    const l = list;
    list = null;
    // Absente : son tour n'est pas venu. null : essayee, mais ses chaines n'ont pas pu etre lues.
    send({ list: l.map((c) => (chans[c.id] === undefined ? c : { ...c, asked: true, ...(Array.isArray(chans[c.id]) && { chans: chans[c.id] }), ...(proof[c.id] && { proof: proof[c.id] }) })) });
  }
  // Chaines autorisees des campagnes ouvertes des jeux suivis. Il faut deplier leurs cartes : jamais
  // sous les yeux de l'utilisateur, seulement dans l'onglet de lecture en arriere-plan.
  async function askChannels() {
    const { settings, campaigns, farm } = await chrome.storage.local.get(['settings', 'campaigns', 'farm']);
    const keys = new Set(settings && settings.autoFarm === true && Array.isArray(settings.games) ? settings.games.map(TAUtil.gameKey) : []);
    const now = Date.now();
    const games = new Map();
    list.forEach((c) => {
      if (!keys.has(TAUtil.gameKey(c.game)) || !(c.start <= now && c.end > now) || !c.drops.some((d) => d[0] > 0 && !d[1])) return;
      games.set(c.game, [...(games.get(c.game) || []), c.id]);
    });
    if (!games.size || !document.hidden) { sendList(); return; }
    // Avec beaucoup de jeux suivis, le temps manque pour deplier toutes les cartes (25 a 50 selon Twitch), et
    // les derniers de la page n'etaient jamais lus (27/12/2026 : 4 jeux sur 28). Les campagnes jamais
    // depliees passent d'abord, puis les moins recemment lues : d'une lecture a l'autre, toutes y passent.
    // Entre-temps, le service worker garde la lecture precedente.
    // Une carte dont on ne connait pas encore les recompenses passe avant celles lues le meme jour.
    const DAY = 24 * 3600 * 1000;
    const at = new Map(((campaigns && campaigns.list) || []).map((c) => [c.id, (c.readAt || (Array.isArray(c.chans) ? 1 : 0)) - (c.proof ? 0 : DAY)]));
    // Celle que le farm attend pour ouvrir un stream passe avant toutes.
    const asked = (farm && farm.chansAt) || {};
    const oldest = ([, ids]) => Math.min(...ids.map((id) => (now - (asked[id] || 0) < WANTED_MS ? -Infinity : at.has(id) ? at.get(id) : -DAY)));
    const order = [...games].sort((a, b) => oldest(a) - oldest(b));
    chansTimer = setTimeout(() => sendList(), CHANS_WAIT);
    document.dispatchEvent(new CustomEvent('ta-campaigns-open', { detail: JSON.stringify(order.slice(0, MAX_OPEN)) }));
  }
  function onChans(e) {
    try { sendList(JSON.parse(e.detail)); } catch (err) { TA.log.error('campaigns', err); }
  }

  // Avec le compte connecte (cookie que Twitch laisse lire) : la liste gardee est la sienne.
  function onEarned(e) {
    try { const { ids, not } = JSON.parse(e.detail); send({ ids, ...(not.length && { not }), ...who() }, 'earned'); } catch (err) { TA.log.error('campaigns', err); }
  }
  function who() {
    const login = /(?:^|;\s*)login=(\w{1,25})(?:;|$)/.exec(String(document.cookie || ''));
    return login && { who: login[1] };
  }

  // Jusqu'ou remonter dans les objets obtenus : au debut de la plus ancienne campagne ouverte d'un jeu suivi,
  // ou seulement jusqu'au dernier deja lu si la lecture gardee couvre deja ce debut.
  async function askClaims() {
    const { settings, campaigns, claims } = await chrome.storage.local.get(['settings', 'campaigns', 'claims']);
    if (!settings || settings.autoFarm !== true || !Array.isArray(settings.games)) return;
    const keys = new Set(settings.games.map(TAUtil.gameKey));
    const now = Date.now();
    const starts = ((campaigns && campaigns.list) || []).filter((c) => keys.has(TAUtil.gameKey(c.game)) && c.start <= now && c.end > now).map((c) => c.start);
    if (!starts.length) return;
    // 90 jours au plus : au-dela, la liste serait relue en entier a chaque rechargement.
    const since = Math.max(Math.min(...starts), now - 90 * 24 * 3600 * 1000);
    const mine = claims && (claims.who || '') === ((who() || {}).who || '');
    const until = mine && claims.newest && claims.from <= since ? claims.newest : since;
    document.dispatchEvent(new CustomEvent('ta-claims-ask', { detail: String(until) }));
  }
  function onClaims(e) {
    try {
      const { list: got, all, hidden, pages } = JSON.parse(e.detail);
      send({ list: got, all, hidden, pages, ...who() }, 'claims');
    } catch (err) { TA.log.error('campaigns', err); }
  }

  return {
    id: 'campaigns',
    settingKey: 'campaigns',   // pas d'interrupteur : absent = actif
    start() {
      if (/^\/drops\/inventory(\/|$)/i.test(location.pathname)) {
        document.addEventListener('ta-earned', onEarned);
        document.addEventListener('ta-claims', onClaims);
        document.dispatchEvent(new Event('ta-campaigns-ask'));
        askClaims().catch((err) => TA.log.error('campaigns', err));
        return;
      }
      if (!/^\/drops\/campaigns(\/|$)/i.test(location.pathname)) return;
      document.addEventListener('ta-campaigns', onList);
      document.addEventListener('ta-campaigns-chans', onChans);
      document.dispatchEvent(new Event('ta-campaigns-ask'));
      // Sans compte connecte, Twitch n'affiche aucune campagne : le dire plutot qu'attendre.
      timer = setTimeout(() => { if (TA.dom.isSignedOut()) send({ login: true }); }, LOGIN_WAIT);
    },
    stop() {
      clearTimeout(timer); clearTimeout(chansTimer); list = null;
      document.removeEventListener('ta-campaigns', onList); document.removeEventListener('ta-campaigns-chans', onChans);
      document.removeEventListener('ta-earned', onEarned);
      document.removeEventListener('ta-claims', onClaims);
    }
  };
})();
