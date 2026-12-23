// Anti-pause : maintient la lecture des onglets en arriere-plan (sinon pas de farm).
// Mesure du 23/12/2026 (Chrome 159) : quand l'onglet passe derriere, Chrome met LUI-MEME en pause
// une video MUETTE, sans appeler pause() (spoof.js n'y voit rien), et recommence a chaque
// rechargement du flux (pub, changement de qualite), parfois 150 ms apres notre relance.
// On ecoute donc l'evenement 'pause' (non throttle par Chrome, contrairement aux timers) et on
// relance a CHAQUE fois, tout de suite : une pause ignoree attendait un timer, freine jusqu'a une
// fois par minute dans un onglet cache depuis longtemps. Au-dela de BURST relances en 10 s, une
// seule relance differee.
// Chrome refuse l'autoplay AVEC SON d'un onglet jamais clique -> repli en muet.
// Au premier plan, ne relance qu'au retour, et seulement une video arretee en fond : une pause
// volontaire est respectee.
window.TA = window.TA || {};
TA.modules = TA.modules || {};
TA.modules.keepalive = (function () {
  let unsub = null;
  let timer = null;
  let active = false;
  const BURST = 8;
  const BURST_MS = 10000;
  const RETRY_MS = 2000;
  const plays = new WeakMap();        // anti-boucle : instants des dernieres relances par video
  const stopped = new Set();          // videos arretees en fond, a relancer meme au retour devant
  let retry = null;
  const mutedByUs = new Set();        // videos dont le son a ete coupe par le repli ci-dessous

  function play(v, force) {
    const now = Date.now();
    const recent = (plays.get(v) || []).filter((t) => now - t < BURST_MS);
    if (!force && recent.length >= BURST) {     // garde anti-boucle
      if (!retry) retry = setTimeout(() => { retry = null; if (active) sweep(); }, RETRY_MS);
      return;
    }
    plays.set(v, recent.concat(now));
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
    const v = e.target;
    if (!shouldResume(v)) return;
    stopped.forEach((x) => { if (!x.isConnected) stopped.delete(x); });   // videos remplacees par Twitch
    stopped.add(v);
    play(v);
  }
  function onPlaying(e) { stopped.delete(e.target); }

  // Retour devant pendant que la video etait encore arretee : personne ne l'a mise en pause.
  function resumeStopped() {
    stopped.forEach((v) => { if (v.isConnected && v.paused && !v.ended && !TA.dom.isUserPaused(v)) play(v, true); });   // une seule fois : sans garde
    stopped.clear();
  }

  function sweep() {
    if (!document.hidden || !TA.dom.currentChannel()) return;
    document.querySelectorAll('video').forEach((v) => { if (shouldResume(v)) play(v); });
  }

  function onVis() { if (document.hidden) sweep(); else { giveSoundBack(); resumeStopped(); } }

  return {
    id: 'keepalive',
    settingKey: 'keepAlive',
    start() {
      active = true;
      // En capture : 'pause' et 'playing' ne remontent pas, et toute nouvelle video est couverte.
      document.addEventListener('pause', onPause, true);
      document.addEventListener('playing', onPlaying, true);
      unsub = TA.dom.subscribe(sweep);
      document.addEventListener('visibilitychange', onVis);
      document.addEventListener('click', giveSoundBack, true);
      timer = setInterval(sweep, 30000); // filet de securite
    },
    stop() {
      active = false;
      document.removeEventListener('pause', onPause, true);
      document.removeEventListener('playing', onPlaying, true);
      if (retry) { clearTimeout(retry); retry = null; }
      stopped.clear();
      if (unsub) { unsub(); unsub = null; }
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('click', giveSoundBack, true);
      if (timer) { clearInterval(timer); timer = null; }
    }
  };
})();
