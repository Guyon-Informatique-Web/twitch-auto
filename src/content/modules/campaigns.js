// Page Campagnes : demande la liste a campaigns.js (monde de la page) et la transmet au service
// worker, qui la verifie. Page Inventaire : de meme pour les recompenses deja obtenues. Sert aux jeux
// suivis (popup, onglet Jeux).
window.TA = window.TA || {};
TA.modules = TA.modules || {};
TA.modules.campaigns = (function () {
  const LOGIN_WAIT = 20 * 1000;
  const CHANS_WAIT = 60 * 1000;
  const MAX_OPEN = 60;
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
    send({ list: l.map((c) => (Array.isArray(chans[c.id]) ? { ...c, chans: chans[c.id] } : c)) });
  }
  // Chaines autorisees des campagnes ouvertes des jeux suivis. Il faut deplier leurs cartes : jamais
  // sous les yeux de l'utilisateur, seulement dans l'onglet de lecture en arriere-plan.
  async function askChannels() {
    const { settings, campaigns } = await chrome.storage.local.get(['settings', 'campaigns']);
    const keys = new Set(settings && settings.autoFarm === true && Array.isArray(settings.games) ? settings.games.map(TAUtil.gameKey) : []);
    const now = Date.now();
    const games = new Map();
    list.forEach((c) => {
      if (!keys.has(TAUtil.gameKey(c.game)) || !(c.start <= now && c.end > now) || !c.drops.some((d) => d[0] > 0 && !d[1])) return;
      games.set(c.game, [...(games.get(c.game) || []), c.id]);
    });
    if (!games.size || !document.hidden) { sendList(); return; }
    // Avec beaucoup de jeux suivis, le temps manque pour deplier toutes les cartes, et les derniers de la
    // page n'etaient jamais lus (27/12/2026 : 4 jeux sur 28). Ceux dont les chaines ne sont pas encore
    // connues passent d'abord ; pour les autres, le service worker garde la lecture precedente.
    const known = new Set(((campaigns && campaigns.list) || []).filter((c) => Array.isArray(c.chans)).map((c) => c.id));
    const isNew = ([, ids]) => Number(ids.some((id) => !known.has(id)));
    const order = [...games].sort((a, b) => isNew(b) - isNew(a));
    chansTimer = setTimeout(() => sendList(), CHANS_WAIT);
    document.dispatchEvent(new CustomEvent('ta-campaigns-open', { detail: JSON.stringify(order.slice(0, MAX_OPEN)) }));
  }
  function onChans(e) {
    try { sendList(JSON.parse(e.detail)); } catch (err) { TA.log.error('campaigns', err); }
  }

  function onEarned(e) {
    try { send({ ids: JSON.parse(e.detail) }, 'earned'); } catch (err) { TA.log.error('campaigns', err); }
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
