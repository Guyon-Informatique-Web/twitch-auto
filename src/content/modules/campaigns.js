// Page Campagnes : demande la liste a campaigns.js (monde de la page) et la transmet au service
// worker, qui la verifie. Sert aux jeux suivis (popup, onglet Jeux).
window.TA = window.TA || {};
TA.modules = TA.modules || {};
TA.modules.campaigns = (function () {
  const LOGIN_WAIT = 20 * 1000;
  let timer = null;

  function send(msg) {
    try {
      const p = chrome.runtime.sendMessage({ type: 'campaigns', ...msg });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* contexte d'extension invalide */ }
  }
  function onList(e) {
    try {
      clearTimeout(timer);
      send({ list: JSON.parse(e.detail) });
    } catch (err) { TA.log.error('campaigns', err); }
  }

  return {
    id: 'campaigns',
    settingKey: 'campaigns',   // pas d'interrupteur : absent = actif
    start() {
      if (!/^\/drops\/campaigns(\/|$)/i.test(location.pathname)) return;
      document.addEventListener('ta-campaigns', onList);
      document.dispatchEvent(new Event('ta-campaigns-ask'));
      // Sans compte connecte, Twitch n'affiche aucune campagne : le dire plutot qu'attendre.
      timer = setTimeout(() => { if (TA.dom.isSignedOut()) send({ login: true }); }, LOGIN_WAIT);
    },
    stop() { clearTimeout(timer); document.removeEventListener('ta-campaigns', onList); }
  };
})();
