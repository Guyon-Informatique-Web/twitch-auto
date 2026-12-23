// Injecte dans le MONDE DE LA PAGE (world: MAIN), comme player.js. Lit la liste des campagnes de drops
// de la page twitch.tv/drops/campaigns, sur demande du module campaigns (evenement 'ta-campaigns-ask').
// Mesure du 23/12/2026 sur un compte connecte : le DOM ne porte que le nom du jeu et deux dates en
// clair ; les minutes a regarder n'y sont qu'apres un clic sur chaque carte. La page garde la liste
// complete (dates exactes, minutes) dans la prop 'campaigns' d'un composant React, dix a quinze
// niveaux au-dessus des cartes : on la lit, sans clic ni requete. Rien de reconnu : rien n'est envoye.
(function () {
  if (!/^\/drops\/campaigns(\/|$)/i.test(location.pathname)) return;
  var timer = null;

  function find() {
    var lists = [];
    var cards = document.querySelectorAll('main button[aria-expanded]');
    for (var i = 0; i < cards.length; i++) {
      var key = null;
      for (var k in cards[i]) if (k.indexOf('__reactFiber$') === 0) { key = k; break; }
      var fiber = key ? cards[i][key] : null;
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
      drops: (c.timeBasedDrops || []).map(function (d) { return [d.requiredMinutesWatched, (d.requiredSubs || 0) + (d.requiredTurboSubs || 0)]; })
    };
  }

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
    timer = setInterval(look, 1000);
    setTimeout(function () { clearInterval(timer); }, 110000);
    look();
  });
})();
