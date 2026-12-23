// Ouvre une chaine participante d'une campagne de drops. Le popup (bouton) ou le service worker
// (alerte "drop bloque", option) ouvre l'annuaire du jeu filtre sur les chaines qui ont les drops
// actives, avec ?tawatch=1 ; ici, sur cette page, on part sur la premiere chaine en direct.
window.TA = window.TA || {};
TA.modules = TA.modules || {};
TA.modules.participate = (function () {
  const FLAG = 'ta_watch_pick';
  // En onglet de fond jamais affiche, Chrome ralentit la page : mesure du 06/10/2026, 10 a 25 s
  // avant que les cartes apparaissent. Au-dela de 2 min, on renonce et l'annuaire reste affiche.
  const MAX_WAIT = 120 * 1000;
  // Titre du jeu affiche et toujours aucune carte : personne en direct. Bien plus que les 25 s
  // mesurees en fond, sinon un jeu diffuse passait pour absent.
  const EMPTY_WAIT = 60 * 1000;
  const SKIP = 'ta_watch_skip';   // chaines a ne pas reprendre (jeux suivis : rien n'y avancait)
  const CHANS = 'ta_watch_chans'; // campagne reservee (jeux suivis) : les seules chaines a prendre, en direct
  const CARDS_WAIT = 6 * 1000;    // cartes affichees mais aucune de ces chaines : le temps que la page se complete
  const FULL_PAGE = 20;           // en dessous, l'annuaire est affiche en entier (premiere page mesuree : 33 cartes)
  const TOK = 'ta_watch_tok';     // numero de la recherche (jeux suivis), rendu avec la reponse

  // Lu au chargement du script (document_start), avant que le routeur de Twitch ne puisse
  // reecrire l'URL. Le drapeau vit en sessionStorage : propre a CET onglet, perdu a sa fermeture.
  try {
    if (/[?&]tawatch=1(&|$)/.test(location.search)) {
      sessionStorage.setItem(FLAG, String(Date.now()));
      const skip = new URLSearchParams(location.search).get('taskip') || '';
      sessionStorage.setItem(SKIP, /^[a-z0-9_,]{0,200}$/.test(skip) ? skip : '');
      const chans = new URLSearchParams(location.search).get('tachan') || '';
      sessionStorage.setItem(CHANS, /^[a-z0-9_,]{0,500}$/.test(chans) ? chans : '');
      sessionStorage.setItem(TOK, (/[?&]tatok=(\d{1,12})(&|$)/.exec(location.search) || [])[1] || '');
    }
  } catch (e) { /* stockage indisponible */ }

  let byName = /^\/directory\/game\//.test(location.pathname);
  const asked = byName ? TAUtil.gameKey(location.pathname.split('/')[3]) : '';
  let unsub = null;
  let timer = null;
  let emptyTimer = null;
  let cardsAt = 0;

  function pending() {
    try { const t = Number(sessionStorage.getItem(FLAG)); return !!t && Date.now() - t < MAX_WAIT; }
    catch (e) { return false; }
  }
  function clear() { try { sessionStorage.removeItem(FLAG); sessionStorage.removeItem(SKIP); sessionStorage.removeItem(CHANS); sessionStorage.removeItem(TOK); } catch (e) { /* */ } }
  function names(k) { try { return (sessionStorage.getItem(k) || '').split(',').filter(Boolean); } catch (e) { return []; } }
  function skipped() { return names(SKIP); }

  function tok() { try { return sessionStorage.getItem(TOK) || ''; } catch (e) { return ''; } }
  function onDirectory() { return /^\/directory\/(category|game)\//.test(location.pathname); }

  // Resultat pour les jeux suivis : la chaine choisie, ou '' si personne ne diffuse. Le service
  // worker l'ignore quand la demande vient du bouton du popup.
  function report(channel, tok, slug = TAUtil.gameSlugFromHref(location.pathname)) {
    try {
      const p = chrome.runtime.sendMessage({ type: 'farmPick', channel, tok, slug });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* contexte d'extension invalide */ }
  }
  // Twitch devine un jeu quand il ne connait pas le nom demande (mesure du 23/12/2026 : "CS2" mene a
  // "Carrot Slime 2"). true : c'est le bon ; false : un autre ; null : titre pas encore affiche.
  function rightGame(slug) {
    if (!asked || [slug, slug.replace(/-\d+$/, '')].some((s) => TAUtil.gameKey(s) === asked)) return true;
    const h1 = document.querySelector('main h1');
    const title = h1 ? TAUtil.gameKey(h1.textContent) : '';
    return title ? title === asked : null;
  }
  // Parti ailleurs entre-temps : l'onglet sert a autre chose, il n'y a rien a dire du jeu.
  function giveUp(slug) { const id = tok(); clear(); stopWatching(); if (onDirectory()) report('', id, slug); }

  function firstChannel() {
    const skip = skipped();
    const only = names(CHANS);
    const seen = new Set();
    for (const link of document.querySelectorAll((TA.selectors.directoryChannelLink || []).join(','))) {
      const slug = ((link.getAttribute('href') || '').split('/')[1] || '').toLowerCase();
      if (!/^[a-z0-9_]{1,25}$/.test(slug)) continue;
      seen.add(slug);
      if (only.length ? only.includes(slug) : !skip.includes(slug)) return slug;
    }
    if (!only.length || !seen.size) return '';
    // Aucune des chaines de la campagne parmi les cartes. Annuaire court : elles jouent a autre chose.
    // Annuaire long : la suite n'est pas affichee, on prend la premiere, le service worker verifie son jeu.
    if (!cardsAt) { cardsAt = Date.now(); setTimeout(tick, CARDS_WAIT); }
    if (Date.now() - cardsAt < CARDS_WAIT) return '';
    if (seen.size >= FULL_PAGE) return only[0];
    giveUp();
    return '';
  }

  function tick() {
    try {
      if (!pending()) { stopWatching(); return; }
      if (!onDirectory()) return;
      // Adresse par nom de jeu (/directory/game/...) : Twitch redirige vers la bonne page mais perd le
      // filtre des drops. On l'y remet, une seule fois.
      const game = TAUtil.gameSlugFromHref(location.pathname);
      if (byName) {
        if (!/^\/directory\/category\//.test(location.pathname) || !game) return;   // redirection en cours
        const right = rightGame(game);
        if (right === null) return;
        if (!right) { TA.log.info('participate', 'Twitch a ouvert un autre jeu : ' + game); giveUp(''); return; }   // adresse a ne pas retenir
        byName = false;
        if (!/[?&]filter=drops(&|$)/.test(location.search)) {
          stopWatching();
          location.replace(TAUtil.participateUrl(game) + (names(CHANS).length ? '&tachan=' + names(CHANS).join(',') : skipped().length ? '&taskip=' + skipped().join(',') : '') + (tok() ? '&tatok=' + tok() : ''));
          return;
        }
      }
      const slug = firstChannel();
      if (!slug) {                                         // cartes pas encore rendues, ou personne
        if (pending() && !emptyTimer && document.querySelector('main h1')) emptyTimer = setTimeout(() => giveUp(), EMPTY_WAIT);
        return;
      }
      const id = tok();
      clear();                                             // une seule bascule par demande
      stopWatching();
      TA.log.info('participate', `chaine participante ouverte : ${slug}`);
      report(slug, id);
      // Rendu par Chrome avec l'onglet apres un redemarrage (lu par liveState).
      try { if (id) sessionStorage.setItem('ta_farm', '1'); } catch (e) { /* */ }
      // replace et non assign : l'annuaire ne reste pas dans l'historique, donc le bouton
      // Precedent ne rouvre pas l'annuaire (qui reposerait le drapeau et repartirait ici).
      location.replace('https://www.twitch.tv/' + slug);
    } catch (e) { TA.log.error('participate', e); }
  }

  function stopWatching() {
    if (unsub) { unsub(); unsub = null; }
    if (timer) { clearTimeout(timer); timer = null; }
    if (emptyTimer) { clearTimeout(emptyTimer); emptyTimer = null; }
  }

  return {
    id: 'participate',
    // Reglage propre, absent = actif, et hors interrupteur general : le bouton du popup doit
    // marcher meme drops coupes ou extension coupee (il n'agit que sur ?tawatch=1).
    settingKey: 'participate',
    ignoreMaster: true,
    start() {
      if (!pending()) return;
      if (!onDirectory()) { clear(); return; }             // l'onglet a ete emmene ailleurs
      unsub = TA.dom.subscribe(tick);
      timer = setTimeout(() => giveUp(byName ? '' : undefined), MAX_WAIT);
    },
    stop() { stopWatching(); }
  };
})();
