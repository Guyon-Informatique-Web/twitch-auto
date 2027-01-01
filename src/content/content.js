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
  // Ce qui arrive au lecteur, pour savoir pourquoi l'image s'arrete et ce qui la fait repartir : les derniers
  // evenements video, et le passage devant ou derriere. Un evenement : heure, nom, numero de la video dans la
  // page (- si elle n'y est plus), donnees pretes (0 a 4). Rien d'autre n'est lu ni garde.
  const TRAIL = 30;
  const trail = [];
  const videoOf = (x) => (x.v ? x.v.deref() : null);   // reference faible : une video retiree par Twitch reste liberable
  function note(name, v) {
    const last = trail[trail.length - 1];
    if (last && last.name === name && (videoOf(last) || null) === v) { last.at = Date.now(); last.n += 1; return; }   // repete : une ligne
    trail.push({ at: Date.now(), name, v: v ? new WeakRef(v) : null, n: 1, ready: v ? v.readyState || 0 : null });
    if (trail.length > TRAIL) trail.shift();
  }
  ['loadstart', 'emptied', 'waiting', 'stalled', 'playing', 'pause', 'ended', 'error', 'seeking', 'seeked'].forEach((type) => {
    document.addEventListener(type, (e) => { if (e.target && e.target.tagName === 'VIDEO') note(type, e.target); }, true);
  });
  document.addEventListener('visibilitychange', () => note(document.hidden ? 'hidden' : 'visible', null));
  // Noms des reperes de pub presents dans la page (jamais leur texte) : a comparer image arretee et repartie.
  function adMarks() {
    const names = new Set();
    document.querySelectorAll('[data-a-target], [data-test-selector]').forEach((el) => {
      [el.getAttribute('data-a-target'), el.getAttribute('data-test-selector')].forEach((n) => { if (n && /(^|[-_])ads?([-_]|$)/i.test(n)) names.add(n.slice(0, 40)); });
    });
    return Array.from(names).slice(0, 6);
  }
  function trace(videos) {
    const now = Date.now();
    return {
      log: trail.map((x) => [Math.round((x.at - now) / 1000), x.name + (x.n > 1 ? '*' + x.n : ''), ...(x.v ? [videos.includes(videoOf(x)) ? videos.indexOf(videoOf(x)) : '-', x.ready] : [])].join(' ')),
      ads: adMarks(),
      v: videoStates(videos),
      buf: videos.slice(0, 3).map(pieces),
      look: registry.keepalive && registry.keepalive.look ? registry.keepalive.look(videos.slice(0, 3)) : null
    };
  }
  // Morceaux de video en memoire autour de la position, en secondes ("-20:0 0.3:30") : un trou arrete l'image.
  function pieces(v) {
    const b = v.buffered;
    const at = (x) => Math.round((x - v.currentTime) * 100) / 100;
    const all = [];
    for (let i = 0; b && i < b.length; i++) { if (at(b.end(i)) >= -1) all.push(at(b.start(i)) + ':' + at(b.end(i))); }
    return all.slice(0, 4).join(' ');
  }
  function ahead(v) {
    const b = v.buffered;
    return b && b.length ? Math.round(b.end(b.length - 1) - v.currentTime) : -1;
  }
  // Par video : en pause, donnees pretes (0 a 4), finie, code d'erreur, muette, position en secondes, direct, reseau
  // (0 a 3), secondes d'avance en memoire (-1 : aucune), largeur affichee, hauteur de l'image, source (b : flux du
  // lecteur, h : fichier, comme certaines pubs, - : aucune).
  function videoStates(videos) {
    return videos.slice(0, 3).map((v) => [v.paused ? 1 : 0, v.readyState || 0, v.ended ? 1 : 0, (v.error && v.error.code) || 0, v.muted ? 1 : 0, Math.round(v.currentTime || 0), isFinite(v.duration) ? 0 : 1,
      v.networkState || 0, ahead(v), Math.round(v.getBoundingClientRect().width), v.videoHeight || 0, (v.currentSrc || '-')[0]].join(' '));
  }
  // Lecteur arrete : ce qu'on en voit, pour savoir pourquoi (pause de Chrome, flux coupe, erreur, pub).
  function playerState(videos) {
    const overlay = TA.dom.findFirst(TA.selectors.playerOverlay || []);
    return {
      v: videoStates(videos),
      ad: !!document.querySelector('[data-a-target*="video-ad"], [data-test-selector*="ad-banner"]'),
      txt: overlay ? String(overlay.textContent || '').trim().slice(0, 80) : ''
    };
  }
  // Une trace ratee ne doit pas empecher de lire l'etat de l'onglet.
  function safe(read, videos) { try { return read(videos); } catch (e) { return null; } }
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
      player: playing || !channel ? null : safe(playerState, videos),
      trace: channel && isFarmTab() ? safe(trace, videos) : null,
      kick: registry.keepalive && registry.keepalive.status ? registry.keepalive.status() : null,   // dernier deblocage de l'image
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
