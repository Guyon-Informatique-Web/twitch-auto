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
// Image bloquee (mesure du 01/01/2027, 3 arrets sur 3) : onglet cache, une dizaine de secondes apres le debut
// d'une coupure pub, la video s'arrete sans pause ni erreur, avec 30 s d'avance en memoire, et ne repart que
// quand l'onglet est affiche, exactement ou elle en etait. Un saut de 0,1 s sur place relance le decodage ; arretee au
// bord d'un trou de la memoire (30 s au plus), elle passe de l'autre cote. Seul ce bout
// manquant est saute : la suite de la pub ou du stream est jouee. Trous de 0,1 s aux coupures pub, et de 6 a 16 s quand
// des morceaux ne sont jamais arrives (mesure du 01/01/2027, deux arrets). Trois essais au plus par
// arret (un trou de plus, atteint en lisant, n'en est pas un), puis le farm affiche l'onglet.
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
  const STUCK_MS = 8000;              // immobile depuis ce temps : bloquee
  const STUCK_AHEAD_S = 3;            // en dessous, elle attend des donnees : un saut n'y changerait rien
  const MAX_KICKS = 3;
  const KICK_S = 0.1;
  const HOLE_S = 30;                  // trou plus long : la page est a recharger
  const PIECE_S = 1;                  // morceau plus court entre deux trous : saute avec eux
  const EDGE_S = 0.5;
  let held = new WeakMap();           // video -> { t: position, at: immobile depuis, n: essais, kick, from: position apres le dernier essai, seen: dernier passage, why: refus }
  let kick = null;                    // dernier deblocage { at, ch, n: essais, last: dernier essai, hole: secondes de trou, back: heure de la reprise }
  let probe = null;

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

  // Secondes d'avance SANS TROU a partir de la position.
  function room(v) {
    const b = v.buffered;
    for (let i = 0; b && i < b.length; i++) { if (b.start(i) <= v.currentTime && v.currentTime <= b.end(i)) return b.end(i) - v.currentTime; }
    return 0;
  }
  // Position ou sauter : un peu plus loin s'il y a de l'avance, ou juste apres le trou. null : pas de donnees.
  function landing(v) {
    const t = v.currentTime;
    const left = room(v);
    if (left >= STUCK_AHEAD_S) return { to: t + KICK_S, hole: 0 };
    const b = v.buffered;
    for (let i = 0; left <= EDGE_S && b && i < b.length; i++) {
      if (b.start(i) <= t) continue;
      if (b.end(i) - b.start(i) < (i === b.length - 1 ? STUCK_AHEAD_S : PIECE_S)) continue;
      const hole = b.start(i) - t;
      return hole <= HOLE_S ? { to: b.start(i) + KICK_S, hole: Math.round(hole * 100) / 100 } : null;
    }
    return null;
  }
  // true : bloquee, a regarder de nouveau.
  function unstick(v) {
    const now = Date.now();
    const t = v.currentTime;
    let h = held.get(v);
    const since = h && h.kick ? t - h.from : 0;
    if (!h || Math.abs(since) > TAUtil.NUDGE_OK_S) {      // premiere vue, ou repartie pour de bon
      if (since > 0) h.kick.back = now;
      h = { t, at: now, n: 0, kick: null };
      held.set(v, h);
    }
    if (Math.abs(t - h.t) > 1) { h.t = t; h.at = now; }
    h.seen = now;
    const land = landing(v);
    // Arrivee au trou suivant apres un saut reussi : ce n'est pas un essai de plus sur le meme arret.
    const next = !!land && land.hole > 0 && since > EDGE_S;
    h.why = h.n >= MAX_KICKS && !next ? 'max' : '';
    if (h.why) return false;
    h.why = v.paused ? 'pause' : v.ended ? 'finie' : v.seeking ? 'saut' : v.readyState !== 2 ? 'prete ' + v.readyState : land ? '' : 'donnees';
    if (h.why) { h.at = now; return false; }
    if (now - h.at < STUCK_MS) return true;
    h.n += 1;
    h.at = now;
    h.t = h.from = land.to;   // notre saut n'est pas une reprise
    if (!h.kick) { h.kick = { at: now, ch: TA.dom.currentChannel() }; kick = h.kick; }
    h.kick.n = h.n;
    h.kick.last = now;
    h.kick.hole = land.hole;
    v.currentTime = h.t;
    TAUtil.videoNudged(v, h.t);
    return true;
  }

  // Retour devant pendant que la video etait encore arretee : personne ne l'a mise en pause.
  function resumeStopped() {
    stopped.forEach((v) => { if (v.isConnected && v.paused && !v.ended && !TA.dom.isUserPaused(v)) play(v, true); });   // une seule fois : sans garde
    stopped.clear();
  }

  function sweep() {
    if (!document.hidden || !TA.dom.currentChannel()) return;
    let again = false;
    document.querySelectorAll('video').forEach((v) => {
      if (shouldResume(v)) play(v);
      if (unstick(v)) again = true;
    });
    if (again && !probe) probe = setTimeout(() => { probe = null; sweep(); }, STUCK_MS);
  }

  // Apres un essai, la reprise est vue tout de suite : les minuteurs d'un onglet cache ne passent qu'une fois par minute.
  function onTime(e) {
    const h = held.get(e.target);
    if (h && h.kick && document.hidden) unstick(e.target);
  }

  // Affiche, l'image repart d'elle-meme : ce n'est pas notre relance.
  function forget() { held = new WeakMap(); document.querySelectorAll('video').forEach((v) => TAUtil.videoNudged(v, null)); }
  function onVis() { if (document.hidden) sweep(); else { forget(); giveSoundBack(); resumeStopped(); } }

  return {
    id: 'keepalive',
    settingKey: 'keepAlive',
    status: () => (kick ? { ...kick } : null),
    // Pour la trace : par video, secondes depuis le dernier passage, essais, raison du refus.
    look(videos) { return videos.map((v) => { const h = held.get(v); return h ? [Math.round((Date.now() - h.seen) / 1000), h.n, h.why].join(' ').trim() : '-'; }); },
    start() {
      active = true;
      // En capture : 'pause' et 'playing' ne remontent pas, et toute nouvelle video est couverte.
      document.addEventListener('pause', onPause, true);
      document.addEventListener('playing', onPlaying, true);
      document.addEventListener('waiting', sweep, true);
      document.addEventListener('timeupdate', onTime, true);
      unsub = TA.dom.subscribe(sweep);
      document.addEventListener('visibilitychange', onVis);
      document.addEventListener('click', giveSoundBack, true);
      timer = setInterval(sweep, 30000); // filet de securite
    },
    stop() {
      active = false;
      document.removeEventListener('pause', onPause, true);
      document.removeEventListener('playing', onPlaying, true);
      document.removeEventListener('waiting', sweep, true);
      document.removeEventListener('timeupdate', onTime, true);
      if (probe) { clearTimeout(probe); probe = null; }
      forget();
      if (retry) { clearTimeout(retry); retry = null; }
      stopped.clear();
      if (unsub) { unsub(); unsub = null; }
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('click', giveSoundBack, true);
      if (timer) { clearInterval(timer); timer = null; }
    }
  };
})();
