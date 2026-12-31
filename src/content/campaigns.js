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

  function fiberOf(el) {
    for (var k in el) if (k.indexOf('__reactFiber$') === 0) return el[k];
    return null;
  }
  // Recompenses obtenues, reclamees ou non : dans les deux cas, il n'y a plus rien a regarder.
  function findEarned() {
    // Depuis la fin, et sans limite : la liste vient apres toutes les campagnes en cours (vu le
    // 31/12/2026 : au bloc 3304 sur 3337, une limite a 3000 la rendait invisible).
    var els = document.querySelectorAll('main div');
    for (var i = els.length - 1; i >= 0; i--) {
      var fiber = fiberOf(els[i]);
      for (var n = 0; fiber && n < 12; n++, fiber = fiber.return) {
        var p = fiber.memoizedProps;
        if (p && !p.loading && Array.isArray(p.earnedDropRewards)) return p.earnedDropRewards;
      }
    }
    return null;
  }
  function lookEarned() {
    try {
      if (!/^\/drops\/inventory(\/|$)/i.test(location.pathname)) return;
      var list = findEarned();
      if (!list) return;
      var ids = [];
      list.forEach(function (e) { var id = e && e.group && e.group.id; if (id && ids.indexOf(id) < 0) ids.push(id); });
      var out = JSON.stringify(ids);
      if (out === told) return;
      told = out;
      document.dispatchEvent(new CustomEvent('ta-earned', { detail: out }));
    } catch (e) { /* page changee : on ne lit rien */ }
  }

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
  function readChannels(card, out) {
    var box = card;
    for (var up = 0; up < 6 && box.parentElement && box.parentElement.querySelectorAll('button[aria-expanded]').length === 1; up++) box = box.parentElement;
    var els = box.querySelectorAll('*');
    for (var i = 0; i < els.length; i++) {
      var list = null;
      var fiber = fiberOf(els[i]);
      for (var n = 0; fiber && n < 30; n++, fiber = fiber.return) {
        var p = fiber.memoizedProps;
        if (!p || typeof p !== 'object') continue;
        if (!list && Array.isArray(p.channels) && Array.isArray(p.timeBasedDrops)) list = p.channels;
        if (list && typeof p.dropID === 'string') { out[p.dropID] = list.map(function (c) { return c && c.name; }); break; }
      }
    }
  }
  // games : [[nom du jeu, identifiants de ses campagnes], ...]
  // Dans un onglet de fond, Chrome ne reveille la page qu'une fois par seconde : au bout de 50 s, on rend
  // ce qui a ete lu, avant que le module (60 s) ne renonce.
  function openCards(games, done) {
    var end = Date.now() + 50000;
    var out = {};
    var card = null;
    var tries = 0;
    // Carte absente, ou dont les chaines sont illisibles : null, pour ne pas passer devant a chaque lecture.
    function giveUp() { games.shift()[1].forEach(function (id) { if (!out[id]) out[id] = null; }); }
    var step = setInterval(function () {
      try {
        if (card) {
          readChannels(card, out);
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
        if (!games.length) { clearInterval(step); done(out); }
      } catch (e) { clearInterval(step); done(out); }
    }, 400);
  }
  document.addEventListener('ta-campaigns-open', function (e) {
    openCards(JSON.parse(e.detail), function (out) {
      document.dispatchEvent(new CustomEvent('ta-campaigns-chans', { detail: JSON.stringify(out) }));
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
