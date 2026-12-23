// Auto-switch : quand la chaine regardee passe hors-ligne, bascule vers une chaine de repli
// (reglee dans le popup). Desactive par defaut (il redirige l'onglet).
// Depuis la v1.13, une LISTE ordonnee : on part sur la chaine qui suit la chaine courante dans la
// liste (la premiere si on n'y est pas). Si elle est hors ligne a son tour, son propre
// auto-switch passe a la suivante ; arrive au bout de la liste, on reste sur place.
window.TA = window.TA || {};
TA.modules = TA.modules || {};
TA.modules.autoswitch = (function () {
  const KEY = 'ta_autoswitch_log';                       // dates des bascules de CET onglet
  const TO_KEY = 'ta_autoswitch_to';                     // chaine ou la derniere bascule a mene cet onglet
  const MAX = 3;                                          // au plus 3 bascules / 10 min par onglet :
  const WINDOW = 10 * 60 * 1000;                          // jamais de boucle, quelle que soit la cible
  let unsub = null;
  let done = false;
  let switchTimer = null;
  let offlineHits = 0;                                    // confirmations consecutives d'etat hors-ligne
  // Derniere chaine vue EN DIRECT dans cet onglet. Aussi en sessionStorage : une coupure de stream
  // recharge souvent la page (erreur du lecteur) juste avant de l'afficher hors ligne.
  const LIVE_KEY = 'ta_autoswitch_live';
  const LIVE_KEEP = 15 * 60 * 1000;
  const SETTLE = 8000;                                    // apres un changement de chaine, l'ancienne video peut rester un instant
  let liveCh = '';
  let liveAt = 0;
  let chSince = 0;
  let capWarned = false;
  let hitsCh = '';                                        // chaine de reference du compteur (scope par chaine)

  // Bascules recentes, en sessionStorage : survivent a la navigation de l'onglet, pas a sa fermeture.
  function recent(now) {
    try { return JSON.parse(sessionStorage.getItem(KEY) || '[]').filter((t) => now - t < WINDOW); }
    catch (e) { return []; }
  }
  function record(now) {
    try { sessionStorage.setItem(KEY, JSON.stringify(recent(now).concat(now))); } catch (e) { /* quota */ }
  }

  function lastLive() {
    try { const l = JSON.parse(sessionStorage.getItem(LIVE_KEY) || '{}'); return Date.now() - l.at < LIVE_KEEP ? String(l.ch || '') : ''; }
    catch (e) { return ''; }
  }
  function noteLive(ch) {
    const now = Date.now();
    if (now - chSince < SETTLE || (liveCh === ch && now - liveAt < 30000)) return;
    liveCh = ch;
    liveAt = now;
    try { sessionStorage.setItem(LIVE_KEY, JSON.stringify({ ch, at: now })); } catch (e) { /* quota */ }
  }
  function arrivedBySwitch() { try { return sessionStorage.getItem(TO_KEY) || ''; } catch (e) { return ''; } }

  // Chaines de repli en slugs : la liste, ou a defaut l'ancienne chaine unique (avant la v1.13).
  function targets() {
    const s = TA.settings || {};
    const reserved = (TA.selectors && TA.selectors.notChannelPaths) || [];
    const raw = Array.isArray(s.autoSwitchChannels) && s.autoSwitchChannels.length ? s.autoSwitchChannels : [s.autoSwitchUrl || ''];
    const out = [];
    raw.forEach((x) => { const slug = TAUtil.channelSlug(x, reserved); if (slug && !out.includes(slug)) out.push(slug); });
    return out.slice(0, 5);
  }

  function tick() {
    try {
      if (done) return;
      const ch = TA.dom.currentChannel();
      // Parti ailleurs depuis la bascule : y revenir a la main n'est plus une progression dans la liste.
      const to = arrivedBySwitch();
      if (to && to !== ch) { try { sessionStorage.removeItem(TO_KEY); } catch (e) { /* */ } }
      if (!ch) return;                                     // seulement sur une page de chaine
      // SPA Twitch : un raid change de chaine SANS reload (start() n'est pas rappele). On scope
      // le compteur par chaine (comme le watchdog) pour ne pas reporter un hit offline de la
      // chaine quittee sur la chaine recue par raid -> sinon la garde 2-ticks tombe a 1 effectif.
      if (ch !== hitsCh) { hitsCh = ch; offlineHits = 0; chSince = Date.now(); }
      if (TA.dom.isChannelLive && TA.dom.isChannelLive()) noteLive(ch);
      // Cible ramenee a un slug : on compare des CHAINES, plus des prefixes d'URL. Une saisie
      // sans "www", avec une autre casse ou relative faisait boucler la redirection.
      const list = targets();
      const target = TAUtil.nextFallback(list, ch);
      if (!target || target === ch) return;                // pas de cible, ou bout de la liste atteint
      // Detection hors-ligne mutualisee (TA.dom) : meme garde live HLS que le watchdog.
      if (!TA.dom.isChannelOffline()) { offlineHits = 0; return; }
      // On exige 2 verifications consecutives avant de quitter : evite de partir pendant la
      // transition d'un raid (la cible peut etre brievement vue offline avant de monter en live).
      if (++offlineHits < 2) return;
      // Au premier plan, on ne part que d'une chaine vue en direct ici, ou atteinte par une bascule
      // (progression dans la liste). Ouvrir soi-meme la page d'une chaine hors ligne ne redirige pas.
      if (!document.hidden && liveCh !== ch && arrivedBySwitch() !== ch) return;
      const now = Date.now();
      const cap = Math.max(MAX, list.length);              // une liste de 5 doit pouvoir etre parcourue
      if (!TAUtil.shouldReload(recent(now), now, cap, WINDOW)) {
        if (!capWarned) TA.log.warn('autoswitch', `${cap} bascules en 10 min : on attend`);
        capWarned = true;
        return;                                            // reprend quand la fenetre de 10 min est passee
      }
      capWarned = false;
      done = true;
      TA.log.info('autoswitch', `chaine hors-ligne -> bascule vers ${target}`);
      // Re-validation apres le delai : si la chaine est redevenue EN DIRECT pendant ces 3s
      // (raid resolu, lecture reprise), on ne quitte PAS une chaine live -> on re-arme.
      switchTimer = setTimeout(() => {
        switchTimer = null;
        if (TA.dom.currentChannel() === ch && TA.dom.isChannelOffline()) {
          record(Date.now());
          // La memoire "vue en direct" ne sert qu'a un rechargement : revenir en arriere ne redirige pas.
          try { sessionStorage.setItem(TO_KEY, target); sessionStorage.removeItem(LIVE_KEY); } catch (e) { /* quota */ }
          location.assign('https://www.twitch.tv/' + target);
        } else { done = false; offlineHits = 0; }
      }, 3000);
    } catch (e) { TA.log.error('autoswitch', e); }
  }

  return {
    id: 'autoswitch',
    settingKey: 'autoSwitch',
    start() { done = false; offlineHits = 0; hitsCh = ''; liveCh = lastLive(); unsub = TA.dom.subscribe(tick); },
    stop() {
      if (unsub) { unsub(); unsub = null; }
      // Une bascule armee ne part pas si on coupe la fonction pendant les 3 s.
      if (switchTimer) { clearTimeout(switchTimer); switchTimer = null; }
      done = false;
    }
  };
})();
