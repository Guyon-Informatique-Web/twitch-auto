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
  function sendList(chans = {}) {
    clearTimeout(chansTimer);
    if (!list) return;
    const l = list;
    list = null;
    // Absente : son tour n'est pas venu. null : essayee, mais ses chaines n'ont pas pu etre lues.
    send({ list: l.map((c) => (chans[c.id] === undefined ? c : { ...c, asked: true, ...(Array.isArray(chans[c.id]) && { chans: chans[c.id] }) })) });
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
    const at = new Map(((campaigns && campaigns.list) || []).map((c) => [c.id, c.readAt || (Array.isArray(c.chans) ? 1 : 0)]));
    // Celle que le farm attend pour ouvrir un stream passe avant toutes.
    const asked = (farm && farm.chansAt) || {};
    const oldest = ([, ids]) => Math.min(...ids.map((id) => (now - (asked[id] || 0) < WANTED_MS ? -1 : at.get(id) || 0)));
    const order = [...games].sort((a, b) => oldest(a) - oldest(b));
    chansTimer = setTimeout(() => sendList(), CHANS_WAIT);
    document.dispatchEvent(new CustomEvent('ta-campaigns-open', { detail: JSON.stringify(order.slice(0, MAX_OPEN)) }));
  }
  function onChans(e) {
    try { sendList(JSON.parse(e.detail)); } catch (err) { TA.log.error('campaigns', err); }
  }

  // Avec le compte connecte (cookie que Twitch laisse lire) : la liste gardee est la sienne.
  function onEarned(e) {
    try {
      const login = /(?:^|;\s*)login=(\w{1,25})(?:;|$)/.exec(String(document.cookie || ''));
      send({ ids: JSON.parse(e.detail), ...(login && { who: login[1] }) }, 'earned');
    } catch (err) { TA.log.error('campaigns', err); }
  }

  return {
    id: 'campaigns',
    settingKey: 'campaigns',   // pas d'interrupteur : absent = actif
    start() {
      if (/^\/drops\/inventory(\/|$)/i.test(location.pathname)) {
        document.addEventListener('ta-earned', onEarned);
        document.dispatchEvent(new Event('ta-campaigns-ask'));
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
    }
  };
})();
