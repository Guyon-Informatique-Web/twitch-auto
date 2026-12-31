// Point d'entree du content script : lit les reglages, demarre l'observer,
// active/desactive chaque module selon les toggles, et reagit en direct aux changements.
window.TA = window.TA || {};
(function () {
  const registry = TA.modules || (TA.modules = {});
  const active = new Set();
  let settings = null;

  function signalSpoof(what, on) {
    try { document.dispatchEvent(new Event(`ta-spoof-${what}-${on ? 'on' : 'off'}`)); } catch (e) { /* page fermee */ }
  }

  function apply() {
    if (!settings) return;
    const master = settings.enabled !== false;   // meme lecture que le popup : absent = actif
    // spoof.js tourne dans le monde de la page, sans acces aux reglages : on les lui signale.
    signalSpoof('visible', master);
    signalSpoof('pause', master && settings.keepAlive !== false);
    for (const id in registry) {
      const mod = registry[id];
      // ignoreMaster : module qui n'agit que sur une demande explicite (bouton du popup) ; il
      // tourne meme extension coupee, sinon le bouton ouvrait l'annuaire et s'arretait la.
      const want = (master || mod.ignoreMaster === true) && settings[mod.settingKey] !== false;
      const isOn = active.has(id);
      try {
        if (want && !isOn) { mod.start(); active.add(id); TA.log.info('core', 'start', id); }
        else if (!want && isOn) { mod.stop(); active.delete(id); TA.log.info('core', 'stop', id); }
      } catch (e) { TA.log.error('core', e); }
    }
  }

  async function init() {
    const data = await chrome.storage.local.get('settings');
    settings = data.settings || { enabled: true };
    TA.settings = settings;
    // L'observer demarre tout seul au 1er module actif (subscribe) et s'arrete quand
    // plus aucun module n'est actif. Pas de start() inconditionnel ici.
    apply();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      settings = changes.settings.newValue || { enabled: true };
      TA.settings = settings;
      apply();
    }
  });

  // Diagnostic des selecteurs (declenche depuis le popup) : indique ce que l'extension trouve
  // sur la page courante. "absent" peut etre normal selon la page (ex. pas de coffre dispo).
  function diagnose() {
    const S = TA.selectors;
    const has = (cands) => !!TA.dom.findFirst(cands);
    // Sur l'inventaire : combien de campagnes EN COURS ont une date de fin lisible (fonction
    // "fin de campagne", verifiable seulement connecte). Meme lecture que le releve du tracker,
    // donc les memes campagnes que le popup : les campagnes terminees n'y entrent pas.
    let camps = 0;
    let ends = 0;
    const tracker = registry.tracker;
    if (TAUtil.isInventoryPath(location.pathname) && tracker && typeof tracker.collect === 'function') {
      const seen = new Set();
      tracker.collect().forEach((d) => {
        const k = d.game + '|' + d.campaign;
        if (seen.has(k)) return;
        seen.add(k);
        camps += 1;
        if (d.campEnds) ends += 1;
      });
    }
    return {
      campaignEnds: camps ? `${ends}/${camps}` : '-',
      url: location.href,
      points: has(S.pointsClaim),
      // Meme lecture que le calcul du gain : le solde de Bits voisin ne compte pas comme un solde
      // de points (sur une page non connectee, il faisait afficher "Solde : OK" a tort).
      pointsBalance: !!(registry.points && registry.points.balance && registry.points.balance()),
      dropSelector: has(S.dropClaim),
      dropText: !!TA.dom.findByText('button, [role="button"], a', S.dropClaimTextHints),
      playerOverlay: has(S.playerOverlay),
      progressBars: document.querySelectorAll(S.dropProgress.join(',')).length
    };
  }
  // Instantane de l'onglet pour la vue "En direct" du popup. LECTURE SEULE : aucun clic,
  // aucune ecriture, aucun effet de bord (le popup interroge tous les onglets a son ouverture).
  // Chaque etat vient de sa source de verite : le watchdog pour le blocage, la video elle-meme
  // pour la qualite (la cle 'video-quality' est commune a tous les onglets, elle ne dit rien de
  // CET onglet), plutot que d'etre rededuit ici a partir des reglages.
  function isFarmTab() { try { return sessionStorage.getItem('ta_farm') === '1'; } catch (e) { return false; } }
  // Lecteur arrete : ce qu'on en voit, pour savoir pourquoi (pause de Chrome, flux coupe, erreur, pub). Par
  // video : en pause, donnees pretes (0 a 4), finie, code d'erreur, muette, position en secondes, direct.
  function playerState(videos) {
    const overlay = TA.dom.findFirst(TA.selectors.playerOverlay || []);
    return {
      v: videos.slice(0, 3).map((v) => [v.paused ? 1 : 0, v.readyState || 0, v.ended ? 1 : 0, (v.error && v.error.code) || 0, v.muted ? 1 : 0, Math.round(v.currentTime || 0), isFinite(v.duration) ? 0 : 1].join(' ')),
      ad: !!document.querySelector('[data-a-target*="video-ad"], [data-test-selector*="ad-banner"]'),
      txt: overlay ? String(overlay.textContent || '').trim().slice(0, 80) : ''
    };
  }
  // Une trace ratee ne doit pas empecher de lire l'etat de l'onglet.
  function safePlayerState(videos) { try { return playerState(videos); } catch (e) { return null; } }
  function liveState() {
    const channel = TA.dom.currentChannel();
    const videos = Array.from(document.querySelectorAll('video'));
    const current = TAUtil.playingVideo(videos, Date.now());   // la mesure du watchdog et du tracker
    const playing = !!current;
    const height = current ? current.videoHeight || 0 : 0;
    const wd = (registry.watchdog && registry.watchdog.status) ? registry.watchdog.status() : null;
    return {
      channel,
      inventory: TAUtil.isInventoryPath(location.pathname),
      playing,
      farm: isFarmTab(),   // onglet ouvert pour les jeux suivis, reconnu apres un redemarrage de Chrome
      pageGame: TA.dom.currentGameSlug(),
      game: playing ? TA.dom.currentGameSlug() : '',   // l'icone n'annonce que les drops d'un jeu regarde
      gameName: playing ? TA.dom.currentGameLabel() : '',
      frozen: !playing && videos.some((v) => !v.paused && !v.ended),   // image arretee sans etre en pause
      autoReload: !!wd,   // null = watchdog a l'arret (Reload auto ou extension coupes)
      userPaused: videos.some((v) => TA.dom.isUserPaused(v)),
      antiPause: !!settings && settings.enabled !== false && settings.keepAlive !== false,
      hidden: document.hidden,
      // Hors page de chaine (inventaire, annuaire...), la detection hors-ligne n'a pas de sens.
      offline: channel ? TA.dom.isChannelOffline() : false,
      player: playing || !channel ? null : safePlayerState(videos),
      stalled: !!(wd && wd.stalled),
      stalledMin: wd ? wd.stalledMin : null,
      reloads: wd ? wd.reloads : 0,
      quality: playing && height ? height : null,   // hauteur reellement decodee (160, 720, 1080...)
      enabled: !!settings && settings.enabled !== false
    };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'diagnose') {
      try { sendResponse(diagnose()); } catch (e) { sendResponse({ error: String(e) }); }
    }
    if (msg && msg.type === 'liveState') {
      try { sendResponse(liveState()); } catch (e) { sendResponse({ error: String(e) }); }
    }
    // Un drop vient d'etre pris sur un stream : l'inventaire se recharge, mais jamais pendant la
    // verification d'un clic (ce drop-la aurait ete obtenu sans etre compte).
    if (msg && msg.type === 'refreshInventory') {
      const drops = registry.drops;
      if (active.has('drops') && drops && drops.refreshSoon) { drops.refreshSoon(); sendResponse({ ok: true }); }
      else sendResponse({ ok: false });
    }
    return false;
  });

  init().catch((e) => TA.log.error('core', e));
})();
