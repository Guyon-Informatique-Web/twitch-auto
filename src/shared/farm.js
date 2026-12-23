// Jeux suivis : fonctions pures partagees par le service worker et le popup (testables en Node).
// Une campagne : { id, name, game, start, end, mins } ; mins = minutes de visionnage de chaque
// recompense. Un jeu est reconnu par son nom normalise (key), jamais par le texte exact : la page
// Campagnes ecrit "Tom Clancy's The Division", le lien du stream "tom-clancys-the-division".
(function (root) {
  const U = (typeof module !== 'undefined' && module.exports) ? require('./util.js') : root.TAUtil;
  const MAX_GAMES = 30;
  const OFFLINE_RETRY_MS = 15 * 60 * 1000;     // aucune chaine en direct : nouvel essai
  const LIST_TTL_MS = 3 * 60 * 60 * 1000;      // la liste des campagnes est relue au-dela

  function key(name) {
    let s = String(name == null ? '' : name);
    try { s = decodeURIComponent(s); } catch (e) { /* un "%" dans un nom de jeu */ }
    return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  }

  // Liste de jeux saisie ou importee : textes courts, sans doublon, 30 au plus.
  function sanitizeGames(list) {
    const out = [];
    const seen = new Set();
    (Array.isArray(list) ? list : []).forEach((x) => {
      const name = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      const k = key(name);
      if (!k || seen.has(k) || out.length >= MAX_GAMES) return;
      seen.add(k);
      out.push(name);
    });
    return out;
  }

  // Campagnes lues dans la page (campaigns.js). Seules celles qui se gagnent en REGARDANT sont
  // gardees : une recompense contre abonnement (subs) n'avance pas avec le temps.
  function sanitizeCampaigns(list) {
    const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const out = [];
    const seen = new Set();
    (Array.isArray(list) ? list.slice(0, 1000) : []).forEach((c) => {
      if (!c || typeof c !== 'object') return;
      const id = str(c.id, 64);
      const game = str(c.game, 100);
      const end = Number(c.end);
      const start = Number(c.start);
      const drops = (Array.isArray(c.drops) ? c.drops : []).slice(0, 50);
      const mins = drops
        .filter((d) => Array.isArray(d) && Number(d[0]) > 0 && Number(d[0]) < 1e5 && !Number(d[1])).map((d) => Math.round(Number(d[0])));
      if (!id || seen.has(id) || !key(game) || !(end > 0) || !Number.isFinite(start) || !mins.length) return;
      seen.add(id);
      const camp = { id, name: str(c.name, 120), game, start, end, mins };
      if (drops.length > mins.length) camp.subs = true;   // a aussi des recompenses qui ne se regardent pas
      out.push(camp);
    });
    return out;
  }

  // Drops en cours (releve de l'inventaire) d'une campagne. Le nom de campagne tranche quand un jeu
  // en a plusieurs ; si aucun nom ne correspond, on ne sait pas : tous ceux du jeu.
  function dropsOf(c, campaigns, stats) {
    const k = key(c.game);
    const drops = (stats && Array.isArray(stats.inProgress) ? stats.inProgress : [])
      .filter((d) => d && typeof d === 'object' && (key(d.gameSlug) === k || key(d.game) === k));
    const named = drops.filter((d) => key(d.campaign) === key(c.name));
    if (named.length) return named;
    const others = (campaigns || []).filter((x) => x.id !== c.id && key(x.game) === k).map((x) => key(x.name));
    return drops.some((d) => others.includes(key(d.campaign))) ? [] : drops;
  }

  // Minutes encore a regarder : lues sur l'inventaire si la campagne y avance, sinon sa duree entiere.
  function leftMin(c, campaigns, stats) {
    const left = U.campaignRemainingMin(dropsOf(c, campaigns, stats));
    return left != null ? left : Math.max(...c.mins);
  }

  // Etat de chaque jeu suivi, dans l'ordre ou il sera farme : la campagne qui finit le plus tot
  // d'abord. farm : { cur, none, aside, done, full } ecrit par le service worker. status :
  //  current  en cours ; open  a farmer ; offline  personne en direct (retryAt) ; short  finit avant
  //  qu'on ait le temps ; aside  mis de cote (until, why) ; done  plus rien a gagner ; empty.
  const ORDER = { current: 0, open: 1, offline: 1, short: 2, aside: 3, done: 4, empty: 5 };
  function plan({ games, campaigns, farm, stats }, now) {
    const f = farm || {};
    const list = campaigns || [];
    const rows = (games || []).map((game) => {
      const k = key(game);
      const row = { game, key: k, status: 'empty' };
      const open = list.filter((c) => key(c.game) === k && c.end > now && c.start <= now);
      if (!open.length) return row;
      const isCur = !!f.cur && f.cur.key === k;
      const todo = open.filter((c) => !U.own(f.done, c.id) && !U.own(f.full, c.id)).map((c) => ({ ...c, left: leftMin(c, list, stats) }))
        .sort((a, b) => a.end - b.end);
      if (!todo.length) return { ...row, status: 'done' };
      const fit = todo.filter((c) => (isCur && c.id === f.cur.id) || c.left * 60000 <= c.end - now);
      const c = (isCur && fit.find((x) => x.id === f.cur.id)) || fit[0] || todo[0];
      Object.assign(row, { id: c.id, campaign: c.name, end: c.end, left: c.left });
      if (isCur) return { ...row, status: 'current' };
      const aside = U.own(f.aside, k);
      if (aside && aside.until > now) return { ...row, status: 'aside', until: aside.until, why: aside.why };
      if (!fit.length) return { ...row, status: 'short' };
      const none = Number(U.own(f.none, k)) || 0;
      if (now - none < OFFLINE_RETRY_MS) return { ...row, status: 'offline', retryAt: none + OFFLINE_RETRY_MS };
      return { ...row, status: 'open' };
    });
    rows.sort((a, b) => ORDER[a.status] - ORDER[b.status] || (a.end || 0) - (b.end || 0));
    return { rows, current: rows.find((r) => r.status === 'current') || null, next: rows.find((r) => r.status === 'open') || null };
  }

  // Annuaire du jeu, filtre sur les drops. Slug inconnu (la page Campagnes ne le donne pas) : l'adresse
  // par nom, que Twitch redirige vers la bonne page en perdant le filtre (mesure du 23/12/2026) ; le
  // module participate le remet. skip : chaines a ne pas reprendre ; tok : numero de la recherche,
  // rendu avec la reponse (une page qui repond en retard ne doit pas etre crue pour le jeu suivant).
  function searchUrl(game, slug, skip, tok) {
    const url = U.participateUrl(slug) ||
      `https://www.twitch.tv/directory/game/${encodeURIComponent(game)}?filter=drops&tawatch=1`;
    return url + (skip && skip.length ? `&taskip=${skip.join(',')}` : '') + (tok ? `&tatok=${tok}` : '');
  }

  const api = { key, sanitizeGames, sanitizeCampaigns, dropsOf, leftMin, plan, searchUrl, MAX_GAMES, OFFLINE_RETRY_MS, LIST_TTL_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TAFarm = api;
})(typeof self !== 'undefined' ? self : this);
