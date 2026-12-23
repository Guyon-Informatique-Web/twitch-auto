// Auto-claim des coffres bonus de points de chaine.
// Calcule le gain REEL via le solde affiche (repli sur 50 si illisible ou abrege).
window.TA = window.TA || {};
TA.modules = TA.modules || {};
TA.modules.points = (function () {
  // Un coffre apparait toutes les ~15 min : ces deux gardes ne retardent jamais un vrai claim,
  // mais empechent de recliquer (et de compter deux fois) un bouton encore present pendant
  // son animation de retrait.
  const COOLDOWN = 5000;              // delai mini entre deux clics, toutes chaines confondues
  const NODE_GUARD = 60 * 1000;       // un meme bouton n'est pas reclique avant 60 s
  const CHECK_STEP = 500;             // verification d'un clic : relu toutes les 0,5 s...
  const CHECK_MAX = 6000;             // ...pendant 6 s au plus (le solde affiche peut trainer)
  const clickedAt = new WeakMap();    // bouton -> date du clic (WeakMap : pas de fuite memoire)
  let unsub = null;
  let lastClaim = 0;

  // Solde de points de chaine : premier candidat lisible qui n'est PAS le solde de Bits voisin.
  function readBalance() {
    const S = TA.selectors;
    const bits = (S.bitsBalance || []).join(',');
    for (const sel of S.pointsBalance) {
      let els = [];
      try { els = document.querySelectorAll(sel); } catch (e) { continue; }
      for (const el of els) {
        if (bits && el.closest(bits)) continue;
        const c = TAUtil.parseCount(el.textContent);
        if (c) return c;
      }
    }
    return null;
  }

  // Verdict d'un clic. Le gain est mesure sur le solde des qu'il bouge. Sinon, un coffre n'est
  // compte (50 points) que si son bouton a disparu : un bouton toujours la apres 6 s = rien de
  // recu, rien de compte (reproduit le 23/12/2026 : 150 points comptes pour un solde immobile).
  // Un solde abrege ("12,3 k") ne permet pas de mesurer 50 points : la disparition suffit.
  function check(c) {
    setTimeout(() => {
      try {
        const after = readBalance();
        // Chaine changee entre-temps (raid) : l'ecart entre deux soldes de chaines n'est pas un gain.
        const exact = TA.dom.currentChannel() === c.channel && !!(c.before && after && c.before.exact && after.exact);
        const gain = exact ? after.value - c.before.value : 0;
        const gone = c.btn.isConnected === false || !TA.dom.isClickable(c.btn);
        const late = Date.now() - c.at >= CHECK_MAX;
        const steady = !!after && after.value === c.last;   // le solde defile : on attend qu'il s'arrete
        c.last = after ? after.value : null;
        if (gain > 0 && gain <= 100000 && !steady && !late) check(c);
        else if (gain > 0 && gain <= 100000) TA.report('points', { amount: gain, channel: c.channel });
        else if (gone && (!exact || late)) TA.report('points', { amount: 50, channel: c.channel });
        else if (late) TA.log.warn('points', 'coffre clique mais toujours affiche : non compte');
        else check(c);
      } catch (e) { TA.log.error('points', e); }
    }, CHECK_STEP);
  }

  function tick() {
    try {
      const now = Date.now();
      if (now - lastClaim < COOLDOWN) return;
      const btn = TA.dom.findFirst(TA.selectors.pointsClaim);
      if (!btn || now - (clickedAt.get(btn) || 0) < NODE_GUARD || !TA.dom.isClickable(btn)) return;
      const before = readBalance();
      if (!TA.dom.click(btn)) return;
      clickedAt.set(btn, now);
      lastClaim = now;
      TA.log.info('points', 'coffre reclame');
      check({ btn, before, at: now, channel: TA.dom.currentChannel() });
    } catch (e) { TA.log.error('points', e); }
  }

  return {
    id: 'points',
    settingKey: 'points',
    // Lecture seule, pour le diagnostic du popup : meme regle que le calcul du gain (Bits exclus).
    balance: readBalance,
    start() { unsub = TA.dom.subscribe(tick); },
    stop() { if (unsub) { unsub(); unsub = null; } }
  };
})();
