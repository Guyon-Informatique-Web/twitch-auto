// Anti-pause : maintient la lecture des onglets en arriere-plan (sinon pas de farm).
// On ecoute l'evenement 'pause' de la video (non throttle par Chrome, contrairement aux timers)
// pour relancer INSTANTANEMENT des que Twitch met en pause au changement d'onglet.
// Chrome refuse l'autoplay AVEC SON d'un onglet jamais clique -> repli en muet.
// Ne touche JAMAIS l'onglet au premier plan (respecte une pause volontaire).
window.TA = window.TA || {};
TA.modules = TA.modules || {};
TA.modules.keepalive = (function () {
  let unsub = null;
  let timer = null;
  let active = false;                 // les listeners 'pause' restent poses apres stop() : inertes
  const wired = new WeakSet();        // videos deja equipees du listener
  const lastPlay = new WeakMap();     // anti-boucle : derniere relance par video
  const mutedByUs = new Set();        // videos dont le son a ete coupe par le repli ci-dessous

  function play(v) {
    const now = Date.now();
    if (lastPlay.get(v) && now - lastPlay.get(v) < 1500) return; // garde anti-boucle
    lastPlay.set(v, now);
    const p = v.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        // Seul le refus d'autoplay de Chrome justifie de couper le son. Un AbortError (le lecteur
        // recharge son flux : pub, changement de qualite) laissait la video muette pour de bon.
        if (!err || err.name !== 'NotAllowedError') return;
        if (!v.muted) { v.muted = true; mutedByUs.add(v); }
        const p2 = v.play();
        if (p2 && typeof p2.catch === 'function') p2.catch(() => {});
      });
    }
  }

  // Une pause faite a la main au premier plan est respectee, meme apres un changement d'onglet.
  function shouldResume(v) {
    return document.hidden && !!TA.dom.currentChannel() && v.paused && !v.ended && !TA.dom.isUserPaused(v);
  }

  // Retour devant : on rend le son coupe par le repli. Sans geste de l'utilisateur dans la page,
  // Chrome mettrait la video en pause : on attend alors son premier clic.
  function giveSoundBack() {
    if (document.hidden || !mutedByUs.size) return;
    if (!(navigator.userActivation && navigator.userActivation.hasBeenActive)) return;
    mutedByUs.forEach((v) => { if (v.isConnected && v.muted) v.muted = false; });
    mutedByUs.clear();
  }

  function onPause(e) {
    if (!active) return;              // anti-pause desactive : on respecte la pause
    const v = e.target;
    if (shouldResume(v)) play(v);     // relance immediate quand Twitch met en pause en fond
  }

  function wire() {
    document.querySelectorAll('video').forEach((v) => {
      if (wired.has(v)) return;
      wired.add(v);
      v.addEventListener('pause', onPause);
    });
  }

  function sweep() {
    if (!document.hidden || !TA.dom.currentChannel()) return;
    document.querySelectorAll('video').forEach((v) => { if (shouldResume(v)) play(v); });
  }

  function tick() { wire(); sweep(); }
  function onVis() { if (document.hidden) sweep(); else giveSoundBack(); }

  return {
    id: 'keepalive',
    settingKey: 'keepAlive',
    start() {
      active = true;
      unsub = TA.dom.subscribe(tick);   // equipe les nouvelles videos + reprise
      document.addEventListener('visibilitychange', onVis);
      document.addEventListener('click', giveSoundBack, true);
      timer = setInterval(tick, 30000); // filet de securite
    },
    stop() {
      active = false;
      if (unsub) { unsub(); unsub = null; }
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('click', giveSoundBack, true);
      if (timer) { clearInterval(timer); timer = null; }
    }
  };
})();
