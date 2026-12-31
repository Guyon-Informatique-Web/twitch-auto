// Injecte dans le MONDE DE LA PAGE (world: MAIN), comme player.js. Lit la liste des campagnes de drops
// de la page twitch.tv/drops/campaigns, sur demande du module campaigns (evenement 'ta-campaigns-ask').
// Mesure du 23/12/2026 sur un compte connecte : le DOM ne porte que le nom du jeu et deux dates en
// clair ; les minutes a regarder n'y sont qu'apres un clic sur chaque carte. La page garde la liste
// complete (dates exactes, minutes) dans la prop 'campaigns' d'un composant React, dix a quinze
// niveaux au-dessus des cartes : on la lit, sans clic. Rien de reconnu : rien n'est envoye.
// Sur la page Inventaire, meme methode pour les recompenses deja obtenues (prop 'earnedDropRewards') :
// group.id y est l'identifiant du drop de la page Campagnes (verifie le meme jour : 78 sur 78).
(function () {
  var inventory = /^\/drops\/inventory(\/|$)/i.test(location.pathname);
  if (!inventory && !/^\/drops\/campaigns(\/|$)/i.test(location.pathname)) return;
  var timer = null;
  var told = null;
  // Vraie visibilite : spoof.js masque document.hidden sur l'objet document, pas sur le prototype.
  var hiddenDesc = typeof Document !== 'undefined' ? Object.getOwnPropertyDescriptor(Document.prototype, 'hidden') : null;
  function reallyHidden() { return hiddenDesc && hiddenDesc.get ? !!hiddenDesc.get.call(document) : !!document.hidden; }

  function fiberOf(el) {
    for (var k in el) if (k.indexOf('__reactFiber$') === 0) return el[k];
    return null;
  }
  // Composants de la page Inventaire : le premier dont les props conviennent a chaque test. Depuis la fin, et
  // sans limite de blocs : ces listes viennent apres toutes les campagnes en cours (vu le 31/12/2026 : au bloc
  // 3304 sur 3337, une limite a 3000 les rendait invisibles).
  function findProps(tests) {
    var found = tests.map(function () { return null; });
    var left = tests.length;
    var els = document.querySelectorAll('main div');
    for (var i = els.length - 1; i >= 0 && left; i--) {
      var fiber = fiberOf(els[i]);
      for (var n = 0; fiber && n < 20 && left; n++, fiber = fiber.return) {
        var p = fiber.memoizedProps;
        if (!p || typeof p !== 'object') continue;
        for (var t = 0; t < tests.length; t++) if (!found[t] && tests[t](p)) { found[t] = p; left--; }
      }
    }
    return found;
  }
  // Recompenses obtenues, reclamees ou non, et drops en cours deja regardes en entier : dans les deux cas,
  // il n'y a plus rien a regarder.
  function lookEarned() {
    try {
      if (!/^\/drops\/inventory(\/|$)/i.test(location.pathname)) return;
      var found = findProps([function (p) { return !p.loading && Array.isArray(p.earnedDropRewards); },
        function (p) { return Array.isArray(p.dropCampaignsInProgress); }]);
      if (!found[0]) return;
      var ids = [];
      var not = [];   // barres incompletes : pas obtenus, quoi que disent les objets obtenus
      function add(id) { if (id && ids.indexOf(id) < 0) ids.push(id); }
      found[0].earnedDropRewards.forEach(function (e) { add(e && e.group && e.group.id); });
      ((found[1] && found[1].dropCampaignsInProgress) || []).forEach(function (c) {
        ((c && c.timeBasedDrops) || []).forEach(function (d) {
          var s = d && d.self;
          if (!s || !(d.requiredMinutesWatched > 0)) return;
          if (s.isClaimed || s.currentMinutesWatched >= d.requiredMinutesWatched) add(d.id);
          else if (d.id && not.indexOf(d.id) < 0) not.push(d.id);
        });
      });
      var out = JSON.stringify({ ids: ids, not: not });
      if (out === told) return;
      told = out;
      document.dispatchEvent(new CustomEvent('ta-earned', { detail: out }));
    } catch (e) { /* page changee : on ne lit rien */ }
  }

  // Objets obtenus, en bas de l'inventaire : identifiant de la recompense et date de reception. Ils remontent
  // bien plus loin que la liste ci-dessus, 20 par 20 : la suite est demandee par la fonction du bouton
  // « Suite » de la page, jusqu'a la date voulue. Visible ou non : les lignes s'ajoutent tout en bas, sans
  // deplacer la page (chez Valentin le 31/12/2026, l'onglet restait visible et marque comme touche).
  var claimsTimer = null;
  var claimsWatch = null;
  function stopClaims() { clearInterval(claimsTimer); if (claimsWatch) claimsWatch.disconnect(); claimsWatch = null; }
  // Chrome ne reveille l'onglet qu'environ une fois par minute (vu chez Valentin le 31/12/2026 : 3 tranches par
  // rechargement) : la suite est demandee des que la page s'allonge, la minuterie ne sert que de filet.
  function readClaims(until) {
    var sent = -1;
    var asked = 0;
    var more = 0;
    var since = Date.now();   // derniere fois que la liste a grandi
    stopClaims();
    function step() {
      try {
        var p = findProps([function (x) { return Array.isArray(x.dropAwards) && 'hasMore' in x; }])[0];
        if (!p || p.loading) { if (Date.now() - since > 90000) stopClaims(); return; }
        var list = [];
        var oldest = Infinity;
        p.dropAwards.forEach(function (a) {
          var at = a && Date.parse(a.lastAwardedAt);
          if (!a || !a.id || !(at > 0)) return;
          list.push([a.id, at]);
          oldest = Math.min(oldest, at);
        });
        if (list.length !== sent) {
          sent = list.length;
          since = Date.now();
          document.dispatchEvent(new CustomEvent('ta-claims', { detail: JSON.stringify({ list: list, all: !p.hasMore, hidden: reallyHidden(), pages: more }) }));
        }
        if (!p.hasMore || oldest <= until || more >= 60 || Date.now() - since > 90000) { stopClaims(); return; }
        // Une demande par tranche recue ; sans reponse apres 15 s, on redemande.
        if (!p.loadingMore && typeof p.onLoadMore === 'function' && (p.dropAwards.length !== asked || Date.now() - since > 15000)) { asked = p.dropAwards.length; more++; p.onLoadMore(); }
      } catch (e) { stopClaims(); }
    }
    claimsTimer = setInterval(step, 1000);
    if (typeof MutationObserver === 'function') {
      var divs = document.getElementsByTagName('div');
      var count = divs.length;
      claimsWatch = new MutationObserver(function () { if (divs.length !== count) { count = divs.length; step(); } });
      claimsWatch.observe(document.documentElement || document.body, { childList: true, subtree: true });
    }
  }
  document.addEventListener('ta-claims-ask', function (e) { if (inventory) readClaims(Number(e.detail) || 0); });

  function find() {
    var lists = [];
    var cards = document.querySelectorAll('main button[aria-expanded]');
    for (var i = 0; i < cards.length; i++) {
      var fiber = fiberOf(cards[i]);
      for (var n = 0; fiber && n < 60; n++, fiber = fiber.return) {
        var c = fiber.memoizedProps && fiber.memoizedProps.campaigns;
        if (Array.isArray(c) && c.length && c[0] && c[0].game && c[0].endAt && Array.isArray(c[0].timeBasedDrops)) {
          if (lists.indexOf(c) < 0) lists.push(c);
          break;
        }
      }
    }
    return lists;
  }

  function compact(c) {
    return {
      id: c.id, name: c.name, game: c.game && c.game.displayName, start: Date.parse(c.startAt), end: Date.parse(c.endAt),
      // Compte de jeu pas relie a Twitch : l'adresse pour le faire. Sans lui, un drop regarde n'est pas donne.
      link: c.self && c.self.isAccountConnected === false && c.accountLinkURL || undefined,
      drops: (c.timeBasedDrops || []).map(function (d) { return [d.requiredMinutesWatched, (d.requiredSubs || 0) + (d.requiredTurboSubs || 0), d.id]; })
    };
  }

  // Chaines d'une campagne : seulement dans le detail d'une carte depliee (mesure du 23/12/2026 : prop
  // 'channels' d'un composant dont un parent porte dropID, l'identifiant de la campagne ; liste vide :
  // toutes les chaines du jeu). On deplie les cartes demandees une par une, puis on les referme.
  function cardOf(game) {
    var cards = document.querySelectorAll('main button[aria-expanded="false"]');
    for (var i = 0; i < cards.length; i++) {
      var texts = cards[i].querySelectorAll('p, h3');
      for (var j = 0; j < texts.length; j++) if (texts[j].textContent.trim() === game) return cards[i];
    }
    return null;
  }
  // proof : pour chaque drop de la campagne, de quoi le reconnaitre dans les objets obtenus :
  // [identifiant, debut, identifiants des recompenses, 1 s'il attend un autre drop].
  function readChannels(card, out, proof) {
    var box = card;
    for (var up = 0; up < 6 && box.parentElement && box.parentElement.querySelectorAll('button[aria-expanded]').length === 1; up++) box = box.parentElement;
    var els = box.querySelectorAll('*');
    for (var i = 0; i < els.length; i++) {
      var list = null;
      var drops = null;
      var fiber = fiberOf(els[i]);
      for (var n = 0; fiber && n < 30; n++, fiber = fiber.return) {
        var p = fiber.memoizedProps;
        if (!p || typeof p !== 'object') continue;
        if (!list && Array.isArray(p.channels) && Array.isArray(p.timeBasedDrops)) { list = p.channels; drops = p.timeBasedDrops; }
        if (list && typeof p.dropID === 'string') {
          out[p.dropID] = list.map(function (c) { return c && c.name; });
          proof[p.dropID] = drops.map(function (d) {
            return [d.id, Date.parse(d.startAt), (d.benefitEdges || []).map(function (b) { return b && b.benefit && b.benefit.id; }),
              d.preconditionDrops && d.preconditionDrops.length ? 1 : 0];
          });
          break;
        }
      }
    }
  }
  // games : [[nom du jeu, identifiants de ses campagnes], ...]
  // Dans un onglet de fond, Chrome ne reveille la page qu'une fois par seconde : au bout de 50 s, on rend
  // ce qui a ete lu, avant que le module (60 s) ne renonce.
  function openCards(games, done) {
    var end = Date.now() + 50000;
    var out = {};
    var proof = {};
    var card = null;
    var tries = 0;
    // Carte absente, ou dont les chaines sont illisibles : null, pour ne pas passer devant a chaque lecture.
    function giveUp() { games.shift()[1].forEach(function (id) { if (!out[id]) out[id] = null; }); }
    var step = setInterval(function () {
      try {
        if (card) {
          readChannels(card, out, proof);
          var late = Date.now() > end;
          if (!late && !games[0][1].every(function (id) { return out[id]; }) && ++tries < 12) return;
          card.click();
          card = null;
          // Coupee par le delai : pas jugee, elle repassera la premiere.
          if (late) games = []; else giveUp();
        }
        // La carte suivante est depliee dans la foulee : un seul reveil par jeu.
        for (tries = 0; games.length && !card; ) {
          card = cardOf(games[0][0]);
          if (card) card.click(); else giveUp();
        }
        if (!games.length) { clearInterval(step); done(out, proof); }
      } catch (e) { clearInterval(step); done(out, proof); }
    }, 400);
  }
  document.addEventListener('ta-campaigns-open', function (e) {
    openCards(JSON.parse(e.detail), function (out, proof) {
      document.dispatchEvent(new CustomEvent('ta-campaigns-chans', { detail: JSON.stringify({ chans: out, proof: proof }) }));
    });
  });

  function look() {
    try {
      var lists = find();
      if (!lists.length) return;
      clearInterval(timer);
      var out = [];
      lists.forEach(function (l) { l.forEach(function (c) { if (c && c.status === 'ACTIVE') out.push(compact(c)); }); });
      // Une chaine de caracteres : le seul contenu qui passe tel quel vers le monde isole.
      document.dispatchEvent(new CustomEvent('ta-campaigns', { detail: JSON.stringify(out) }));
    } catch (e) { /* page changee : on ne lit rien */ }
  }

  document.addEventListener('ta-campaigns-ask', function () {
    if (timer) return;
    if (inventory) { timer = setInterval(lookEarned, 5000); lookEarned(); return; }
    timer = setInterval(look, 1000);
    setTimeout(function () { clearInterval(timer); }, 110000);
    look();
  });
})();
