// Helpers DOM + MutationObserver unique partage par tous les modules.
window.TA = window.TA || {};
TA.dom = (function () {
  // Element visible et cliquable ?
  function isClickable(el) {
    if (!el || el.disabled) return false;
    if (el.offsetParent === null) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }

  // Premier element trouve parmi une liste de selecteurs candidats.
  function findFirst(candidates, root) {
    root = root || document;
    for (const sel of candidates) {
      try {
        const el = root.querySelector(sel);
        if (el) return el;
      } catch (e) { /* selecteur invalide -> on ignore */ }
    }
    return null;
  }

  // Recherche par texte/aria-label. exact=true -> le libelle doit EGALER un indice
  // (utile hors zone sure, ex. un stream, pour ne pas cliquer "Obtenir Turbo").
  function findByText(tag, hints, root, exact) {
    root = root || document;
    const low = hints.map((h) => h.toLowerCase());
    const els = Array.from(root.querySelectorAll(tag));
    return els.find((el) => {
      const t = (el.textContent || '').trim().toLowerCase();
      const a = (el.getAttribute('aria-label') || '').trim().toLowerCase();
      if (exact) return low.includes(t) || low.includes(a);
      return low.some((h) => t.includes(h) || a.includes(h));
    }) || null;
  }

  function click(el) {
    if (!isClickable(el)) return false;
    el.click();
    return true;
  }

  // Observation mutualisee avec debounce, demarree/arretee par comptage de references.
  let observer = null;
  let timer = null;
  const listeners = new Set();

  function runAll() {
    timer = null;
    for (const cb of listeners) {
      try { cb(); } catch (e) { if (TA.log) TA.log.error('observer', e); }
    }
  }
  function schedule() {
    if (timer) return;
    // Onglet en arriere-plan (farming AFK multi-onglets) : on relache la cadence -> moins de CPU.
    const delay = document.hidden ? 1200 : 150;
    timer = setTimeout(runAll, delay);
  }

  function ensureObserving() {
    if (observer) return;
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-label', 'disabled'] // 'class' retire : mutations massives et inutiles sur Twitch
    });
  }
  function disconnect() {
    if (observer) { observer.disconnect(); observer = null; }
    if (timer) { clearTimeout(timer); timer = null; }
  }

  function subscribe(cb) {
    listeners.add(cb);
    ensureObserving();
    try { cb(); } catch (e) { if (TA.log) TA.log.error('observer', e); }
    return () => {
      listeners.delete(cb);
      if (listeners.size === 0) disconnect(); // plus aucun module actif -> on libere l'observer
    };
  }

  // Slug de la chaine courante ('' si on n'est pas sur une page de chaine).
  function currentChannel() {
    const seg = (location.pathname.split('/')[1] || '').toLowerCase();
    const block = (TA.selectors && TA.selectors.notChannelPaths) || [];
    if (!seg || block.includes(seg)) return '';
    return seg;
  }

  // Texte de progression ("56 % de 30 minutes", "2 h") : jamais un nom de jeu ni de campagne.
  function isProgressText(t) { return TAUtil.isProgressText(t); }

  // Nom du jeu porte par un lien vers l'annuaire. On derive du SLUG de l'URL en priorite :
  // sur la page inventaire le libelle du lien est celui d'un bouton ("chaine en live
  // participante") et son alt est generique ("Image de campagne de drops"). Le slug est aussi
  // identique quel que soit l'endroit ou on capte le jeu, ce qui evite deux groupes pour un
  // meme jeu dans l'historique. Texte et alt ne servent que si l'URL n'est pas exploitable.
  function gameNameFrom(link) {
    const fromHref = TAUtil.gameNameFromHref(link.getAttribute('href') || '');
    if (fromHref) return fromHref;
    const img = link.querySelector && link.querySelector('img[alt]');
    const alt = img ? (img.getAttribute('alt') || '').trim() : '';
    if (alt && alt.length <= 60) return alt;
    const txt = (link.textContent || '').trim();
    return txt && txt.length <= 60 ? txt : '';
  }

  // Jeu de la chaine regardee (categorie affichee sous le titre du stream). Sert a etiqueter
  // un drop reclame depuis le bandeau d'un stream, ou la campagne n'est ecrite nulle part.
  function currentGame() {
    const link = findFirst((TA.selectors && TA.selectors.gameLink) || []);
    return link ? gameNameFrom(link) : '';
  }

  function isSignedOut() { return !!findFirst((TA.selectors && TA.selectors.loginButton) || []); }

  // Slug du jeu de la chaine regardee : sert au service worker a compter le temps de lecture PAR
  // JEU (alerte "drop bloque" : on ne juge un drop que sur le temps passe a regarder son jeu).
  function currentGameSlug() {
    const link = findFirst((TA.selectors && TA.selectors.gameLink) || []);
    return link ? TAUtil.gameSlugFromHref(link.getAttribute('href') || '') : '';
  }

  // Nom du jeu tel qu'affiche, dans la langue de l'utilisateur : son adresse peut differer
  // ("Evenements speciaux" est special-events, "Chess" est chess-1). Mesure du 23/12/2026.
  function currentGameLabel() {
    const link = findFirst((TA.selectors && TA.selectors.gameLink) || []);
    return link ? (link.textContent || '').trim().slice(0, 60) : '';
  }

  // Remonte depuis un element (barre de progression, bouton de reclamation) jusqu'au bloc de
  // campagne : le premier ancetre qui contient un lien vers l'annuaire du jeu, SANS sortir de la
  // carte de la campagne. Un ancetre qui contient plusieurs liens de campagne (/drops/campaigns)
  // regroupe plusieurs cartes : on s'arrete alors a la carte, jeu inconnu, mais avec son nom et
  // sa date de fin. Mesure du 06/10/2026 sur un inventaire connecte : la carte d'une campagne
  // terminee n'a pas de lien de jeu, et la remontee prenait celui de la carte voisine (drops
  // Rust ranges sous EVE Online, avec la date de fin d'EVE).
  // Le nom de campagne est le premier titre du bloc qui n'est ni le jeu ni un texte de
  // progression ; les vrais titres sont testes avant les paragraphes CoreText (moins surs).
  // Renvoie des chaines vides quand on ne conclut pas : l'affichage retombe alors sur une
  // liste plate, il ne se casse jamais.
  function findCampaign(fromEl) {
    const sel = ((TA.selectors && TA.selectors.gameLink) || []).join(',');
    const campSel = ((TA.selectors && TA.selectors.campaignLink) || []).join(',');
    const none = { game: '', campaign: '', slug: '', endsAt: null, block: null };
    if (!sel) return none;
    let el = fromEl;
    let card = null;      // plus grand ancetre deja visite qui ne deborde pas sur une autre carte
    for (let i = 0; i < 10 && el; i++) {
      if (card && campSel && countIn(el, campSel) > 1) {
        return { game: '', campaign: campaignNameIn(card, ''), slug: '', endsAt: campaignEndIn(card), block: card };
      }
      let link = null;
      try { link = el.querySelector ? el.querySelector(sel) : null; } catch (e) { link = null; }
      if (link) {
        const game = gameNameFrom(link);
        return {
          game,
          campaign: campaignNameIn(el, game),
          slug: TAUtil.gameSlugFromHref(link.getAttribute('href') || ''),   // annuaire des chaines participantes
          endsAt: campaignEndIn(el),
          block: el
        };
      }
      card = el;
      el = el.parentElement;
    }
    return none;
  }

  function countIn(el, sel) {
    try { return el.querySelectorAll ? el.querySelectorAll(sel).length : 0; } catch (e) { return 0; }
  }

  // Date de fin de la campagne : premier texte court du bloc qui porte un indice ("Date de fin",
  // "Ends"...) et dont TAUtil.parseEndDate tire une date. null sinon (rien n'est devine).
  function campaignEndIn(block) {
    const hints = (TA.selectors && TA.selectors.campaignEndHints) || [];
    if (!hints.length || !block.querySelectorAll) return null;
    const lang = document.documentElement.lang || '';
    let nodes = [];
    try { nodes = block.querySelectorAll('p, span, time'); } catch (e) { nodes = []; }
    for (const n of nodes) {
      const t = (n.textContent || '').trim();
      if (!t || t.length > 120) continue;
      // Texte a partir de l'indice seulement : "Debut : 3 oct. - Fin : 14 oct." ne doit jamais
      // donner la date de debut.
      const at = hints.map((re) => t.search(re)).filter((i) => i >= 0);
      if (!at.length) continue;
      const tail = t.slice(Math.min(...at));
      const iso = n.getAttribute && n.getAttribute('datetime');
      const ts = iso ? Date.parse(iso) : TAUtil.parseEndDate(tail, Date.now(), lang);
      if (Number.isFinite(ts)) return ts;
    }
    return null;
  }

  function campaignNameIn(block, game) {
    const noise = (TA.selectors && TA.selectors.campaignNoise) || [];
    const pass = ['[role="heading"], h1, h2, h3, h4, h5, h6', 'p[class*="CoreText"]'];
    for (const sel of pass) {
      let nodes = [];
      try { nodes = block.querySelectorAll(sel); } catch (e) { nodes = []; }
      for (const n of nodes) {
        const t = (n.textContent || '').trim();
        if (!t || t.length < 3 || t.length > 80) continue;
        if (t === game || isProgressText(t)) continue;
        if (/ic[oô]ne|image/i.test(t)) continue;
        if (noise.some((re) => re.test(t))) continue;   // etats, dates, mentions de service
        return t;
      }
    }
    return '';
  }

  // Chaine courante HORS-LIGNE ? Detection robuste et CONSERVATRICE cote faux positif :
  // un faux "offline" empecherait le watchdog de relancer un live fige (= perte de farm).
  // On combine plusieurs signaux par OR, du plus fiable au moins fiable, source UNIQUE
  // partagee par watchdog (s'arrete), autoswitch (bascule) et reloader (n'exclut).
  function isChannelOffline() {
    const S = TA.selectors || {};
    // 1) Garde LIVE la PLUS fiable, independante du CSS / de la langue / du mode theatre /
    //    plein ecran : un direct HLS a une <video> de duree infinie deja lancee. Tant qu'une
    //    telle video existe (meme mise en pause en arriere-plan), la chaine est EN DIRECT
    //    -> jamais hors-ligne (survit a pub, pause et gate mature).
    const vids = document.querySelectorAll('video');
    for (const v of vids) { if (!isFinite(v.duration) && v.currentTime > 0 && !v.ended) return false; }
    // 2) Anti-signaux LIVE structurels (panneau direct / compteur de spectateurs) en complement.
    if (S.liveSignals && findFirst(S.liveSignals)) return false;
    // 3) Signal POSITIF fort : conteneur present UNIQUEMENT sur une chaine hors-ligne. Le live
    //    etant deja ecarte, sa presence = hors-ligne certain, meme avec une video de preview
    //    en pause dans la page.
    if (S.offlineSignals && findFirst(S.offlineSignals)) return true;
    // 4) Repli TEXTE multi-langue sur un root BORNE (jamais document.body). Pas de root reconnu
    //    -> on ne conclut pas (return false : on prefere un faux negatif a un faux positif).
    const root = findFirst(S.offlineTextRoots || S.playerOverlay || []);
    if (!root) return false;
    const txt = root.textContent || '';
    return (S.offlinePatterns || []).some((re) => re.test(txt));
  }

  // Pause VOULUE par l'utilisateur : une pause au premier plan qui suit de peu un clic dans l'image
  // ou une touche de lecture. Les pauses de Twitch (pub, raid, onglet cache) n'en sont pas : les
  // retenir ferait perdre du farm. Oubliee des que la video repart ou que la chaine change.
  // Ecoute en capture : 'pause' et 'play' ne remontent pas dans le DOM.
  const USER_INPUT_MS = 1000;
  const userPauses = new WeakMap();   // video -> chaine au moment de la pause
  let lastInput = null;               // { at, x, y } : x null pour le clavier
  function inVideo(v, p) {
    if (p.x == null || !v.getBoundingClientRect) return true;
    const r = v.getBoundingClientRect();
    return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
  }
  function watchUserPauses() {
    document.addEventListener('pointerdown', (e) => { if (e.isTrusted) lastInput = { at: Date.now(), x: e.clientX, y: e.clientY }; }, true);
    document.addEventListener('keydown', (e) => {
      // Ecrire dans le chat (espace, k, Entree) n'est pas mettre en pause ; les touches media, si.
      const el = (e.composedPath && e.composedPath()[0]) || e.target;
      if (el && !/^Media/.test(e.key) && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.isTrusted && /^( |k|Enter|MediaPlayPause|MediaPause|MediaStop)$/i.test(e.key)) lastInput = { at: Date.now(), x: null };
    }, true);
    document.addEventListener('pause', (e) => {
      const v = e.target;
      if (document.hidden || !lastInput || Date.now() - lastInput.at > USER_INPUT_MS || !inVideo(v, lastInput)) return;
      userPauses.set(v, currentChannel());
    }, true);
    document.addEventListener('play', (e) => { userPauses.delete(e.target); }, true);
  }
  function isUserPaused(v) { return !!v.paused && userPauses.has(v) && userPauses.get(v) === currentChannel(); }
  if (typeof document !== 'undefined' && document.addEventListener) watchUserPauses();

  // La chaine est-elle EN DIRECT, de facon certaine ? (un flux HLS lance : duree infinie)
  function isChannelLive() {
    for (const v of document.querySelectorAll('video')) { if (!isFinite(v.duration) && v.currentTime > 0 && !v.ended) return true; }
    return false;
  }

  return {
    isUserPaused, isChannelLive,
    isClickable, findFirst, findByText, click, subscribe,
    isSignedOut, currentChannel, currentGame, currentGameSlug, currentGameLabel, findCampaign, isProgressText, isChannelOffline,
    start: ensureObserving, stop: disconnect
  };
})();
