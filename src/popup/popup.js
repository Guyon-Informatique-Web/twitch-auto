// Pilote du popup : compteurs, prochain drop, onglets en direct, reglages, historique,
// sauvegarde (export / import), reset, inventaire, MAJ, langue.
// Icones : jeu Lucide / Feather (licence ISC/MIT).

const ICONS = {
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  gift: '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
  package: '<line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  monitor: '<rect x="2" y="4" width="20" height="15" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="2" y1="9" x2="22" y2="9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  warn: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'
};

// Reglages par section (bloc #features-<section>) ; libelle et explication : i18n (feat.<cle>).
const FEATURES = {
  collect: ['points', 'drops', 'autoInventory', 'autoWatch'],
  tabs: ['keepAlive', 'muteBackground', 'lowQuality', 'reload', 'antiAfk', 'autoReloadTabs'],
  alerts: ['notifications', 'autoSwitch']
};
const MAX_FALLBACKS = 5;          // chaines de repli de l'auto-switch
const RELEASES_URL = 'https://github.com/Guyon-Informatique-Web/twitch-auto/releases/latest';
const DL_PREFIX = 'https://github.com/Guyon-Informatique-Web/twitch-auto/releases/download/';
const HISTORY_SHOWN = 60;       // lignes d'historique affichees (200 au plus sont gardees)
const LIVE_REFRESH_MS = 5000;   // rafraichissement de la vue "En direct" tant que le popup est ouvert
const STALE_MS = TAUtil.STALE_MS;   // au-dela, le releve des drops est signale comme ancien
const ASK_TAB_MS = 3000;            // un onglet qui ne repond pas ne bloque pas la vue En direct
const ERROR_SHOW_MS = 24 * 3600 * 1000;   // la derniere erreur n'est plus affichee apres 24 h
// Ordre d'affichage des cartes : les anomalies en haut (c'est ce qu'on doit voir en premier).
const STATE_ORDER = { inventoryAsleep: 0, stalled: 0, offline: 1, unreachable: 2, live: 3, paused: 4, inventory: 5, asleep: 6, other: 6, loading: 7 };

let lastUpdate = null;   // derniere info de MAJ connue (pour le bouton telecharger)
let currentLang = 'fr';  // langue active du popup (resolue depuis settings.lang ou auto)
let lastStats = {};      // derniers compteurs charges (temps par chaine pour la vue "En direct")
let resetArmed = false;  // reset en deux temps (declare tot : load() relit cet etat)
let importMsg = null;    // dernier message d'import { key, vars, kind } : retraduit si la langue change
// Textes poses par une action (diagnostic, telechargement) : gardes sous forme de cle, comme
// importMsg, pour suivre un changement de langue. { id de l'element: () => texte }
const liveTexts = {};
let stuckSig = '';       // signature de l'alerte "drop bloque" affichee : pas de re-rendu a l'identique
let stuckCount = 0;      // campagnes bloquees, comptees dans la pastille d'en-tete
let pillTabs = { farming: 0, alerts: 0 };   // derniers comptes d'onglets de la vue "En direct"
// Jeux dont une chaine participante a ete ouverte depuis ce popup : le bouton reste "Chaine
// ouverte" malgre les re-rendus (sinon il redevenait cliquable 30 s plus tard).
const openedSlugs = new Set();
const t = (key, vars) => TAi18n.t(currentLang, key, vars);
const plural = (n) => (n > 1 ? 's' : '');   // pluriel FR et EN ({s} dans les chaines)
const reserved = () => ((window.TA && TA.selectors && TA.selectors.notChannelPaths) || []);

function setLiveText(id, make) { liveTexts[id] = make; setText(document.getElementById(id), make()); }

// N'ecrit que si le texte change : evite de faire relire une zone a un lecteur d'ecran.
function setText(el, txt) { if (el.textContent !== txt) el.textContent = txt; }

// Applique les libelles statiques (attributs data-i18n*) dans la langue courante.
function applyStaticI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => { setText(el, t(el.dataset.i18n)); });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  document.documentElement.lang = currentLang;
}

// Surligne le drapeau de la langue active.
function setLangButtons(lang) {
  document.querySelectorAll('.lang-btn').forEach((b) => {
    const on = b.dataset.lang === lang;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

// Construit une icone SVG (sans innerHTML). extraClass : classe de couleur optionnelle.
function makeIcon(inner, extraClass, size) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size || 15));
  svg.setAttribute('height', String(size || 15));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', extraClass ? `fic ${extraClass}` : 'fic');
  svg.setAttribute('aria-hidden', 'true');
  const parsed = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`, 'image/svg+xml');
  Array.from(parsed.documentElement.childNodes).forEach((n) => svg.appendChild(document.importNode(n, true)));
  return svg;
}

// Bloc d'etat vide : une cause, une phrase, et le geste qui la corrige.
function makeEmpty(icon, title, hint, action) {
  const box = document.createElement('div');
  box.className = 'empty';
  const ic = document.createElement('span');
  ic.className = 'empty-ic';
  ic.appendChild(makeIcon(icon, null, 20));
  const b = document.createElement('b');
  b.textContent = title;
  const p = document.createElement('p');
  p.textContent = hint;
  box.append(ic, b, p);
  if (action) box.appendChild(action);
  return box;
}

function makeButton(label, className, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

// Re-rendu d'une zone : le bouton qui avait le focus clavier le retrouve (meme cle data-fk).
function focusedKeyIn(root) {
  const el = document.activeElement;
  return el && el !== document.body && root.contains(el) && el.dataset ? el.dataset.fk || '' : '';
}
function restoreFocus(root, key) {
  if (!key) return;
  const again = Array.from(root.querySelectorAll('[data-fk]')).find((b) => b.dataset.fk === key);
  if (again) again.focus();
}

// Bouton "Regarder une chaine participante". Son nom accessible cite le jeu et la campagne
// (plusieurs boutons identiques sinon, meme pour deux campagnes d'un meme jeu) ; apres le clic,
// il reste "Chaine ouverte", meme apres un re-rendu. aria-disabled plutot que disabled : un
// bouton desactive perdait le focus clavier.
function makeWatchButton(slug, game, campaign, className) {
  const btn = makeButton(t('ui.watchParticipating'), className, () => {
    if (openedSlugs.has(slug)) return;
    watchCampaign(slug);
    // Tous les boutons de ce jeu (alerte et campagnes) passent "Chaine ouverte".
    document.querySelectorAll('button[data-watch]').forEach((b) => { if (b.dataset.watch === slug) markWatchOpened(b); });
  });
  btn.dataset.watch = slug;
  btn.dataset.game = [game || slug, campaign].filter(Boolean).join(', ');
  btn.dataset.fk = className + ':' + slug + ':' + (campaign || '');
  btn.setAttribute('aria-label', t('ui.watchParticipatingAria', { game: btn.dataset.game }));
  if (openedSlugs.has(slug)) markWatchOpened(btn);
  return btn;
}
function markWatchOpened(btn) {
  btn.textContent = t('ui.watchOpened');
  btn.setAttribute('aria-disabled', 'true');
  btn.setAttribute('aria-label', t('ui.watchOpenedAria', { game: btn.dataset.game }));
}

function fmtDuration(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h) return `${h}h${String(m).padStart(2, '0')}`;
  return `${m} min`;
}

// Hauteur decodee -> libelle de qualite Twitch ("160p" couvre aussi les flux en 144 lignes).
function qualityLabel(h) { return h <= 180 ? '160p' : `${h}p`; }

// Les cases de reglage sont construites UNE fois, puis seulement mises a jour : les recreer a
// chaque ecriture du storage (toutes les 30 a 60 s par onglet qui farme) faisait perdre le focus.
const featureRows = new Map();   // cle -> { cb, name, hint }
const OPT_IN = ['autoInventory', 'autoSwitch', 'autoWatch'];
function renderFeatures(settings) {
  const disabled = settings.enabled === false;
  Object.keys(FEATURES).forEach((section) => FEATURES[section].forEach((key) => {
    let f = featureRows.get(key);
    if (!f) {
      const row = document.createElement('label');
      row.className = 'feature';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.addEventListener('change', () => update(key, cb.checked));
      const name = document.createElement('b');
      const sw = document.createElement('span'); sw.className = 'mini';
      sw.append(cb, document.createElement('i'));
      const hint = document.createElement('small');
      row.append(name, sw, hint);
      document.getElementById('features-' + section).appendChild(row);
      f = { cb, name, hint };
      featureRows.set(key, f);
    }
    setText(f.name, t('feat.' + key));
    setText(f.hint, t('feat.' + key + '.desc'));
    // Les fonctions "opt-in" (absentes = coupees) ne doivent pas apparaitre cochees par defaut.
    f.cb.checked = featureOn(settings, key);
    f.cb.disabled = disabled; // vraiment desactive (clavier inclus) quand l'extension est off
  }));
}
function featureOn(settings, key) { return OPT_IN.includes(key) ? settings[key] === true : settings[key] !== false; }

// Ligne d'historique : nom + heure, puis jeu et campagne EN ENTIER sur une deuxieme ligne
// (avant, la campagne etait tronquee a 96 px sur presque chaque ligne).
function makeHistRow(e) {
  const row = document.createElement('div');
  row.className = 'hist-row';
  const isDrop = e.type === 'drop';
  const label = document.createElement('span');
  label.className = 'hist-label';
  label.textContent = isDrop
    ? (TAUtil.cleanDropName(e.name) || t('hist.dropDefault'))
    : t('hist.pointsTier', { n: TAUtil.formatCompact(e.amount || 0, currentLang) });
  label.title = label.textContent;
  const time = document.createElement('span');
  time.className = 'hist-time';
  time.textContent = typeof e.ts === 'number' ? clock(e.ts) : '';
  const sub = document.createElement('span');
  sub.className = 'hist-sub';
  sub.textContent = !isDrop ? t('hist.pointsSub')
    : e.game ? (e.campaign ? `${e.game} · ${e.campaign}` : e.game)
      : t('hist.noGameSub');
  sub.title = sub.textContent;
  row.append(makeIcon(isDrop ? ICONS.gift : ICONS.gem, isDrop ? 'gold' : 'cyan'), label, time, sub);
  return row;
}

function clock(ts) {
  return new Date(ts).toLocaleTimeString(currentLang === 'en' ? 'en-US' : 'fr-FR', { hour: '2-digit', minute: '2-digit' });
}

// Intitule d'un jour : Aujourd'hui, Hier, puis "Lundi 5 octobre".
function dayLabel(day, now) {
  if (!day) return t('hist.dayUnknown');
  if (day === TAUtil.dayKey(now)) return t('hist.today');
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (day === TAUtil.dayKey(y.getTime())) return t('hist.yesterday');
  const [yy, mm, dd] = day.split('-').map(Number);
  const txt = new Date(yy, mm - 1, dd).toLocaleDateString(currentLang === 'en' ? 'en-US' : 'fr-FR',
    { weekday: 'long', day: 'numeric', month: 'long' });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function renderHistory(history, now) {
  const wrap = document.getElementById('history');
  wrap.replaceChildren();
  // Entrees mal formees (sauvegarde bricolee, ancien format) : ignorees, jamais bloquantes.
  const valid = (history || []).filter((e) => e && typeof e === 'object');
  if (!valid.length) {
    wrap.appendChild(makeEmpty(ICONS.clock, t('hist.empty'), t('hist.emptyHint')));
    return;
  }
  // Plus recent en premier, range par jour. L'affichage est plafonne, et le dit.
  const rows = valid.slice(-HISTORY_SHOWN).reverse();
  TAUtil.groupHistoryByDay(rows).forEach((g) => {
    const head = document.createElement('div');
    head.className = 'hist-group';
    head.textContent = dayLabel(g.day, now);
    wrap.appendChild(head);
    g.entries.forEach((e) => wrap.appendChild(makeHistRow(e)));
  });
  if (valid.length > rows.length) {
    const more = document.createElement('p');
    more.className = 'empty-note';
    more.textContent = t('hist.capped', { n: rows.length, total: valid.length });
    wrap.appendChild(more);
  }
}

// Intitule de l'alerte : "depuis 14:05" le jour meme, "depuis hier, 22:10", puis la date (le
// pourcentage peut ne plus avoir bouge depuis la veille, avant meme qu'on regarde le jeu).
function stuckTitle(x, now) {
  const name = x.name || x.campaign || x.game || t('inprog.defaultName');
  const time = clock(x.since);
  const day = TAUtil.dayKey(x.since);
  if (day === TAUtil.dayKey(now)) return t('ui.stuckTitle', { name, time });
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (day === TAUtil.dayKey(y.getTime())) return t('ui.stuckTitleYesterday', { name, time });
  const date = new Date(x.since).toLocaleDateString(currentLang === 'en' ? 'en-US' : 'fr-FR', { day: 'numeric', month: 'long' });
  return t('ui.stuckTitleDay', { name, day: date, time });
}

// Alerte "drop bloque" : une par campagne (ses drops avancent ensemble, une seule cause).
// Affichee seulement si le releve est frais : sans inventaire ouvert, rien n'est juge. Texte
// stable ("depuis 14:05", pas un compte de minutes qui change sans cesse) et zone reconstruite
// seulement quand il change : le bouton garde son focus, et la zone d'annonce (role=status,
// #stuck-live) ne parle qu'a l'apparition d'une alerte, pas a chaque releve.
function renderStuck(stats, now) {
  const box = document.getElementById('stuck');
  const items = TAUtil.stuckCampaigns(stats, now);   // le meme compte que l'icone
  stuckCount = items.length;
  renderPill();
  const shown = items.slice(0, 2);
  const titles = shown.map((x) => stuckTitle(x, now));
  // Signature sur le texte affiche : "aujourd'hui" devient "hier" a minuit, la zone suit.
  const sig = currentLang + JSON.stringify(shown.map((x, i) => [titles[i], x.game, x.campaign, x.gameSlug, openedSlugs.has(x.gameSlug)]));
  if (sig === stuckSig) return;
  stuckSig = sig;
  const focusKey = focusedKeyIn(box);
  box.replaceChildren();
  box.hidden = !shown.length;
  shown.forEach((x, i) => {
    const el = document.createElement('div');
    el.className = 'alertbox';
    const txt = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = titles[i];
    txt.append(b, document.createTextNode(' ' + t('ui.stuckHint')));
    if (x.gameSlug) txt.appendChild(makeWatchButton(x.gameSlug, x.game, x.campaign, 'alert-act'));
    el.append(makeIcon(ICONS.warn, null, 15), txt);
    box.appendChild(el);
  });
  setText(document.getElementById('stuck-live'), titles.join(' '));
  restoreFocus(box, focusKey);
}

// Ouvre une chaine en direct qui participe a la campagne, au premier plan : Chrome ne charge pas
// la video d'un onglet de fond jamais affiche (mesure du 06/10/2026). Le service worker ouvre
// l'annuaire du jeu filtre "drops", le script de contenu y choisit la premiere chaine.
function watchCampaign(slug) {
  openedSlugs.add(slug);
  try {
    const p = chrome.runtime.sendMessage({ type: 'watchCampaign', slug });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (e) { /* SW */ }
}

// Carte "prochain drop" : celui dont l'ETA est le plus court (a defaut, le plus avance).
function renderHero(list, stats, now) {
  const wrap = document.getElementById('hero');
  const focusKey = focusedKeyIn(wrap);
  wrap.replaceChildren();
  const sorted = TAUtil.sortDropsByEta(list);
  // L'etat vide porte deja son bouton "Ouvrir mon inventaire" : garder celui du pied donnerait
  // deux boutons violets identiques a l'ecran.
  document.querySelector('#tab-stats .foot').hidden = !sorted.length;
  if (!sorted.length) {
    const card = document.createElement('div');
    card.className = 'hero';
    const cta = makeButton(t('ui.noDropCta'), 'btn', openInventory);
    cta.dataset.fk = 'hero:inventory';
    card.appendChild(makeEmpty(ICONS.package, t('ui.noDropTitle'), t('ui.noDropHint'), cta));
    const note = document.createElement('p');
    note.className = 'empty-note';
    note.textContent = t('ui.noDropAuto');
    wrap.append(card, note);
    restoreFocus(wrap, focusKey);
    return sorted;
  }

  const d = sorted[0];
  const pct = Math.max(0, Math.min(100, d.percent || 0));
  const card = document.createElement('div');
  card.className = 'hero';

  const eyebrow = document.createElement('div');
  eyebrow.className = 'hero-eyebrow';
  eyebrow.textContent = t('ui.nextDrop');

  const name = document.createElement('div');
  name.className = 'hero-name';
  name.textContent = d.name || t('inprog.defaultName');
  name.title = name.textContent;

  // Sous l'heure : le nombre de minutes se lit d'un coup d'oeil ; au-dela on passe en h/min.
  // Sans duree totale lisible sur l'inventaire, on retombe sur le pourcentage.
  const count = document.createElement('div');
  count.className = 'hero-count';
  const big = document.createElement('span');
  big.className = 'hero-big';
  const unit = document.createElement('span');
  unit.className = 'hero-unit';
  if (d.remainingMin != null && d.remainingMin < 60) {
    big.textContent = String(d.remainingMin);
    unit.textContent = t(d.remainingMin > 1 ? 'ui.minutesLeft' : 'ui.minuteLeft');
  } else if (d.remainingMin != null) {
    big.textContent = fmtDuration(d.remainingMin * 60);
    unit.textContent = t('ui.remaining');
  } else {
    big.textContent = pct + ' %';
    unit.textContent = t('ui.done');
  }
  count.append(big, unit);

  const bar = document.createElement('div');
  bar.className = 'hero-bar';
  const fill = document.createElement('i');
  fill.style.width = pct + '%';
  bar.appendChild(fill);

  const meta = document.createElement('div');
  meta.className = 'hero-meta';
  const left = document.createElement('span');
  left.textContent = t('ui.dropsCount', { n: sorted.length, s: plural(sorted.length) });
  const right = document.createElement('span');
  right.className = 'num';
  // Sans ETA, le pourcentage est deja le gros chiffre : on ne le repete pas en pied de carte.
  right.textContent = d.remainingMin != null ? pct + ' %' : '';
  meta.append(left, right);

  card.append(eyebrow, name, count, bar, meta);
  // Releve ancien : sans onglet inventaire ouvert, le temps restant affiche ne bouge plus.
  if (stats.inProgressTs && now - stats.inProgressTs > STALE_MS) {
    const stale = document.createElement('p');
    stale.className = 'hero-stale';
    stale.textContent = t('ui.stale', { ago: TAUtil.formatRelativeTime(stats.inProgressTs, now, currentLang) });
    card.appendChild(stale);
  }
  wrap.appendChild(card);
  return sorted;
}

// Ligne d'un drop dans un bloc de campagne : nom + % + ETA, barre fine dessous.
function makeCampDrop(d) {
  const pct = Math.max(0, Math.min(100, d.percent || 0));
  const row = document.createElement('div'); row.className = 'camp-drop';
  const line = document.createElement('div'); line.className = 'camp-line';
  const name = document.createElement('span'); name.className = 'camp-dname';
  name.textContent = d.name || t('inprog.defaultName'); name.title = name.textContent;
  const p = document.createElement('span'); p.className = 'camp-pct';
  p.textContent = pct + ' %';
  // Colonne ETA toujours presente (vide si la duree est inconnue) : les % restent alignes.
  const eta = document.createElement('span'); eta.className = 'camp-eta';
  eta.textContent = d.remainingMin != null ? '~' + fmtDuration(d.remainingMin * 60) : '';
  line.append(name, p, eta);
  const bar = document.createElement('div'); bar.className = 'camp-bar';
  const fill = document.createElement('i'); fill.style.width = pct + '%';
  bar.appendChild(fill);
  row.append(line, bar);
  return row;
}

// Drops en cours ranges par jeu puis par campagne. Repli en liste plate "Ensuite" quand
// aucun jeu n'a pu etre lu : le regroupement peut echouer, la liste des drops jamais.
function renderDropGroups(sorted, now) {
  const sec = document.getElementById('next-section');
  const wrap = document.getElementById('next');
  const title = document.getElementById('next-title');
  const focusKey = focusedKeyIn(wrap);
  wrap.replaceChildren();
  const groups = TAUtil.groupDropsByGame(sorted);
  const flat = !groups.length || (groups.length === 1 && !groups[0].game);

  if (flat) {
    // "Ensuite" = les drops APRES celui mis en avant par la carte du haut.
    const rest = sorted.slice(1, 8);
    if (!rest.length) { sec.hidden = true; return; }
    sec.hidden = false;
    title.textContent = t('ui.next');
    rest.forEach((d) => {
      const row = document.createElement('div'); row.className = 'nx-row';
      const name = document.createElement('span'); name.className = 'nx-name';
      name.textContent = d.name || t('inprog.defaultName'); name.title = name.textContent;
      const bar = document.createElement('div'); bar.className = 'nx-bar';
      const fill = document.createElement('i');
      fill.style.width = Math.max(0, Math.min(100, d.percent || 0)) + '%';
      bar.appendChild(fill);
      const eta = document.createElement('span'); eta.className = 'nx-eta';
      eta.textContent = d.remainingMin != null ? '~' + fmtDuration(d.remainingMin * 60) : (d.percent || 0) + ' %';
      row.append(name, bar, eta);
      wrap.appendChild(row);
    });
    return;
  }

  // Vue par campagne : elle montre TOUS les drops, y compris celui de la carte du haut.
  // L'exclure fausserait le compte affiche en tete de campagne.
  sec.hidden = false;
  title.textContent = t('ui.campaigns');
  groups.forEach((g) => {
    g.campaigns.forEach((c) => {
      const box = document.createElement('div'); box.className = 'camp';
      const game = document.createElement('div'); game.className = 'camp-game';
      game.textContent = g.game || t('ui.noGame');
      game.title = game.textContent;
      const top = document.createElement('div'); top.className = 'camp-top';
      const nm = document.createElement('span'); nm.className = 'camp-name';
      // Nom de campagne illisible : un intitule generique plutot qu'une ligne vide.
      nm.textContent = c.campaign || t('ui.campUnnamed'); nm.title = nm.textContent;
      const count = document.createElement('span'); count.className = 'camp-count';
      // "n/m" seulement quand le tracker a vu des recompenses terminees dans le bloc ;
      // sinon on affiche ce qu'on a mesure : le nombre de drops encore en cours.
      count.textContent = (c.done != null && c.total != null)
        ? `${c.done}/${c.total}`
        : t('ui.campInProgress', { n: c.drops.length });
      top.append(nm, count);
      box.append(game, top);
      c.drops.forEach((d) => box.appendChild(makeCampDrop(d)));
      // Fin de campagne (lue sur l'inventaire) contre le temps de visionnage encore necessaire.
      const ends = (c.drops.find((d) => d.campEnds) || {}).campEnds;
      if (ends && ends > now) {
        const left = TAUtil.campaignRemainingMin(c.drops);
        const tight = left != null && now + left * 60000 > ends;
        const key = left == null ? 'ui.campEnds' : tight ? 'ui.campEndsTight' : 'ui.campEndsLeft';
        const line = document.createElement('div');
        line.className = 'camp-end' + (tight ? ' warn' : '');
        line.append(makeIcon(ICONS.clock, null, 12), document.createTextNode(t(key, {
          when: TAUtil.formatRelativeFuture(ends, now, currentLang),
          dur: left != null ? fmtDuration(left * 60) : ''
        })));
        box.appendChild(line);
      }
      const slug = (c.drops.find((d) => d.gameSlug) || {}).gameSlug;
      if (slug) box.appendChild(makeWatchButton(slug, g.game, c.campaign, 'camp-act'));
      wrap.appendChild(box);
    });
  });
  restoreFocus(wrap, focusKey);
}

function renderChannels(byChannel) {
  const sec = document.getElementById('channels-section');
  const wrap = document.getElementById('channels');
  wrap.replaceChildren();
  const entries = Object.entries(byChannel || {})
    .map(([name, c]) => ({ name, points: (c && c.points) || 0, drops: (c && c.drops) || 0, seconds: (c && c.seconds) || 0 }))
    .filter((c) => c.points || c.drops || c.seconds)
    .sort((a, b) => (b.drops - a.drops) || (b.points - a.points) || (b.seconds - a.seconds))
    .slice(0, 5);
  if (!entries.length) { sec.hidden = true; return; }
  sec.hidden = false;
  entries.forEach((c) => {
    const row = document.createElement('div'); row.className = 'ch-row';
    const av = document.createElement('span'); av.className = 'ch-av';
    av.textContent = (c.name[0] || '?').toUpperCase();
    const name = document.createElement('span'); name.className = 'ch-name';
    name.textContent = c.name; name.title = c.name;
    const stat = document.createElement('span'); stat.className = 'ch-stat';
    const parts = [];
    if (c.points) parts.push(TAUtil.formatCompact(c.points, currentLang) + ' pts');
    if (c.drops) parts.push(c.drops + ' drop' + plural(c.drops));
    // Chaine seulement regardee (ni coffre ni drop encore) : on montre au moins le temps passe.
    if (!parts.length && c.seconds) parts.push(fmtDuration(c.seconds));
    stat.textContent = parts.join(' · ');
    row.append(av, name, stat);
    wrap.appendChild(row);
  });
}

// ---------------------------------------------------------------------------
// Onglet "En direct" : un instantane demande a CHAQUE onglet Twitch ouvert.
// Rien n'est stocke : la verite vient des onglets eux-memes a l'ouverture du popup.
// ---------------------------------------------------------------------------

// Interroge un onglet. Forme callback volontaire : sans recepteur (script pas encore injecte),
// la version promesse rejette et pollue la console ; ici on lit lastError et on renvoie null.
// undefined : pas de reponse a temps, l'onglet n'est pas juge (meme regle que l'icone).
function askTab(tabId) {
  return new Promise((resolve) => {
    setTimeout(() => resolve(undefined), ASK_TAB_MS);
    try {
      chrome.tabs.sendMessage(tabId, { type: 'liveState' }, (r) => {
        void chrome.runtime.lastError; // pas de recepteur = cas normal (page en chargement)
        resolve(r && !r.error ? r : null);
      });
    } catch (e) { resolve(null); }
  });
}

function tabPath(tab) { try { return new URL(tab.url).pathname; } catch (e) { return ''; } }

async function collectTabs() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' }); } catch (e) { return []; }
  const snaps = await Promise.all(tabs.map((tab) => (tab.id != null && !tab.frozen ? askTab(tab.id) : Promise.resolve(null))));
  return tabs
    .map((tab, i) => ({ tab, snap: snaps[i], state: TAUtil.tabState(snaps[i], tab.frozen ? 'unloaded' : snaps[i] === undefined ? 'loading' : tab.status, tabPath(tab)) }))
    .sort((a, b) => (STATE_ORDER[a.state] - STATE_ORDER[b.state]) || 0);
}

function focusTab(tab) {
  if (tab.id != null) chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  if (tab.windowId != null) chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  window.close();
}

function makeLiveCard(entry) {
  const { tab, snap, state } = entry;
  const card = document.createElement('div');
  card.className = 'lcard';
  if (TAUtil.isTabAlert(state)) card.classList.add('warn');
  else if (state === 'paused') card.classList.add('paused');
  else if (state === 'inventory' || state === 'other' || state === 'loading' || state === 'asleep') card.classList.add('idle');

  // Ligne 1 : etat + nom.
  const top = document.createElement('div'); top.className = 'lcard-top';
  const label = document.createElement('span'); label.className = 'lcard-state';
  const frozen = state === 'paused' && !!snap.frozen;   // image arretee, pas encore 10 min
  label.textContent = t('live.state.' + (frozen ? 'stalled' : state));
  const name = document.createElement('span'); name.className = 'lcard-name';
  name.textContent = (snap && snap.channel) || tab.title || 'Twitch';
  name.title = tab.url || name.textContent;
  top.append(label, name);

  // Ligne 2 : ce qui se passe, en une phrase.
  const txt = document.createElement('p'); txt.className = 'lcard-txt';
  if (state === 'live') {
    const ch = (lastStats.byChannel || {})[snap.channel];
    txt.textContent = ch && ch.seconds
      ? `${t('live.playing')} · ${t('live.watched', { dur: fmtDuration(ch.seconds) })}`
      : t('live.playing');
  } else if (state === 'paused') {
    // Une image arretee, une pause voulue et un anti-pause coupe n'ont pas la meme suite.
    txt.textContent = t(snap.frozen ? (snap.autoReload === false ? 'live.frozenOffTxt' : 'live.frozenTxt') : snap.userPaused ? 'live.userPausedTxt'
      : snap.antiPause === false ? 'live.pausedOffTxt' : 'live.pausedTxt');
  } else if (state === 'offline') {
    txt.textContent = t('live.offlineTxt');
  } else if (state === 'stalled') {
    const parts = [t('live.stalledTxt', { n: snap.stalledMin != null ? snap.stalledMin : '?' })];
    if (snap.reloads) parts.push(t('live.reloadsN', { n: snap.reloads, s: plural(snap.reloads) }));
    txt.textContent = parts.join(' ');
  } else if (state === 'unreachable') {
    txt.textContent = t('live.unreachableTxt');
  } else if (state === 'inventoryAsleep' || state === 'asleep') {
    txt.textContent = t('live.' + state + 'Txt');
  } else if (state === 'inventory') {
    txt.textContent = t('live.inventoryTxt');
  } else if (state === 'other') {
    txt.textContent = t('live.otherTxt');
  } else {
    txt.textContent = t('live.loadingTxt');
  }

  // Ligne 3 : ce que l'onglet fait reellement + les actions. La qualite affichee est celle que
  // la video DECODE (la cle de qualite de Twitch est commune a tous les onglets).
  const foot = document.createElement('div'); foot.className = 'lcard-foot';
  const chip = (label2) => { const c = document.createElement('span'); c.className = 'chip'; c.textContent = label2; return c; };
  if (snap && snap.quality) foot.appendChild(chip(qualityLabel(snap.quality)));
  if (tab.mutedInfo && tab.mutedInfo.muted) foot.appendChild(chip(t('live.chip.muted')));
  if (snap && snap.enabled === false) foot.appendChild(chip(t('live.chip.off')));

  const acts = document.createElement('span'); acts.className = 'lcard-acts';
  const act = (key, onClick) => {
    const b = makeButton(t(key), 'act', onClick);
    b.setAttribute('aria-label', `${t(key)}, ${name.textContent}`);   // sinon tous les boutons ont le meme nom
    b.dataset.key = `${tab.id}:${key}`;   // pour rendre le focus clavier apres un re-rendu
    return b;
  };
  // Recharger a du sens pour un lecteur FIGE et pour un onglet injoignable (c'est meme le
  // seul remede la). Sur une chaine hors-ligne ca ne ramene rien : le reloader exclut deja
  // cet etat pour la meme raison (cf. reloadExcludePatterns).
  if (state === 'stalled' || state === 'unreachable' || state === 'inventoryAsleep' || state === 'asleep' || frozen) {
    acts.appendChild(act('live.reload', () => {
      if (tab.id != null) chrome.tabs.reload(tab.id).catch(() => {}).then(() => loadLive(true));
    }));
  }
  acts.appendChild(act('live.goTab', () => focusTab(tab)));
  // Fermeture manuelle : utile des qu'une chaine ne rapporte plus rien. Jamais automatique.
  acts.appendChild(act('live.close', () => {
    if (tab.id != null) chrome.tabs.remove(tab.id).catch(() => {}).then(() => loadLive(true));
  }));
  foot.appendChild(acts);

  card.append(top, txt, foot);
  return card;
}

function renderLive(list) {
  const wrap = document.getElementById('live');
  // Le rendu est rejoue toutes les 5 s : on rend le focus clavier au meme bouton apres coup.
  const focusedKey = wrap.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  wrap.replaceChildren();
  if (!list.length) {
    wrap.appendChild(makeEmpty(
      ICONS.monitor, t('live.emptyTitle'), t('live.emptyHint'),
      makeButton(t('live.openTwitch'), 'btn sec', () => chrome.tabs.create({ url: 'https://www.twitch.tv/' }))
    ));
    return;
  }
  // Apres une mise a jour, tous les onglets ouverts passent "a recharger" : un seul geste.
  const orphans = list.filter((x) => x.state === 'unreachable' && x.tab.id != null);
  if (orphans.length >= 2) {
    const bulk = document.createElement('div');
    bulk.className = 'bulk';
    const span = document.createElement('span');
    span.textContent = t('live.bulkTxt', { n: orphans.length });
    const btn = makeButton(t('live.bulkBtn'), 'act', () => {
      Promise.all(orphans.map((x) => chrome.tabs.reload(x.tab.id).catch(() => {}))).then(() => loadLive(true));
    });
    btn.dataset.key = 'bulk';
    bulk.append(span, btn);
    wrap.appendChild(bulk);
  }
  list.forEach((entry) => wrap.appendChild(makeLiveCard(entry)));
  if (focusedKey) {
    const again = Array.from(wrap.querySelectorAll('button[data-key]')).find((b) => b.dataset.key === focusedKey);
    if (again) again.focus();
  }
}

// Pastille d'en-tete : les alertes (onglet en defaut, campagne bloquee) priment sur le compte
// d'onglets qui farment. Sans argument : garde les derniers comptes d'onglets (appel de
// renderStuck, qui ne connait que les campagnes bloquees).
function renderPill(tabsFarming, tabAlerts) {
  if (tabsFarming != null) pillTabs = { farming: tabsFarming, alerts: tabAlerts || 0 };
  const farming = pillTabs.farming;
  const alerts = pillTabs.alerts + stuckCount;
  const pill = document.getElementById('pill');
  if (alerts > 0) {
    pill.hidden = false;
    pill.classList.add('warn');
    setText(pill, t('ui.pill.alerts', { n: alerts, s: plural(alerts) }));
  } else if (farming > 0) {
    pill.hidden = false;
    pill.classList.remove('warn');
    setText(pill, t('ui.pill.tabs', { n: farming, s: plural(farming) }));
  } else {
    pill.hidden = true;
  }
  setText(document.getElementById('watch-tabs'),
    farming > 0 ? t('ui.pill.tabs', { n: farming, s: plural(farming) }) : '');
}

// Signature d'un instantane : on ne recree pas des cartes identiques toutes les 5 s (un clic
// qui tombait pendant le remplacement etait perdu).
let liveSig = '';
let liveGen = 0;
async function loadLive(force) {
  const gen = ++liveGen;
  const list = await collectTabs();
  if (gen !== liveGen) return;   // un instantane plus recent est deja parti
  const byCh = lastStats.byChannel || {};
  const sig = currentLang + JSON.stringify(list.map(({ tab, snap, state }) => [
    tab.id, state, tab.title, tab.mutedInfo && tab.mutedInfo.muted,
    snap && [snap.channel, snap.quality, snap.enabled, snap.stalledMin, snap.reloads, snap.frozen, snap.autoReload, snap.userPaused, snap.antiPause],
    snap && snap.channel && byCh[snap.channel] ? Math.floor((byCh[snap.channel].seconds || 0) / 60) : 0
  ]));
  if (force === true || sig !== liveSig) { liveSig = sig; renderLive(list); }
  renderPill(
    // Un onglet dont l'extension est coupee ne farme pas, meme s'il joue.
    list.filter((x) => x.state === 'live' && !(x.snap && x.snap.enabled === false)).length,
    list.filter((x) => TAUtil.isTabAlert(x.state)).length
  );
}

// ---------------------------------------------------------------------------

async function load() {
  const { settings = {}, stats = {}, history = [], lastError, update: upd } =
    await chrome.storage.local.get(['settings', 'stats', 'history', 'lastError', 'update']);
  const now = Date.now();
  lastStats = stats;

  // Langue effective d'abord : conditionne tous les libelles ci-dessous.
  const prevLang = currentLang;
  currentLang = TAi18n.resolveLang(settings);
  applyStaticI18n();
  setLangButtons(currentLang);
  if (resetArmed) setText(resetBtn, t('ui.resetConfirm'));   // le libelle arme survit au re-rendu
  Object.keys(liveTexts).forEach((id) => setText(document.getElementById(id), liveTexts[id]()));
  if (importMsg) renderImportMsg();                            // message d'import dans la bonne langue
  if (prevLang !== currentLang) { loadLive(true); loadGames(); }

  // Banniere affichee seulement si la version dispo est STRICTEMENT plus recente que l'installee.
  const installed = chrome.runtime.getManifest().version;
  const banner = document.getElementById('update-banner');
  if (upd && upd.version && TAUtil.compareVersions(upd.version, installed) > 0) {
    banner.hidden = false;
    setText(document.getElementById('update-text'), t('update.bannerNew', { v: upd.version }));
    lastUpdate = upd;
  } else {
    banner.hidden = true;
    lastUpdate = null;
  }

  document.getElementById('master').checked = settings.enabled !== false;
  document.body.classList.toggle('off', settings.enabled === false);
  document.getElementById('offbar').hidden = settings.enabled !== false;

  setText(document.getElementById('points-value'), TAUtil.formatCompact(stats.pointsValue || 0, currentLang));
  setText(document.getElementById('points-last'), TAUtil.formatRelativeTime(stats.lastPointsClaim, now, currentLang));
  setText(document.getElementById('drops-value'), TAUtil.formatCompact(stats.dropsClaimed || 0, currentLang));
  setText(document.getElementById('drops-last'), TAUtil.formatRelativeTime(stats.lastDropsClaim, now, currentLang));
  setText(document.getElementById('watch-value'), fmtDuration(stats.watchSeconds));

  renderFeatures(settings);
  renderStuck(stats, now);
  renderDropGroups(renderHero(stats.inProgress || [], stats, now), now);
  renderChannels(stats.byChannel || {});
  // Vidage auto de l'historique : on filtre a l'affichage (meme sans nouveau claim) et, si des
  // entrees ont expire, on demande au background de persister la purge (ecriture serialisee via
  // enqueue -> pas de course avec un claim concurrent ; le popup n'ecrit jamais history lui-meme).
  const prunedHistory = TAUtil.pruneHistory(history, now, settings.historyTtlMin);
  if (prunedHistory.length !== history.length) {
    try {
      const p = chrome.runtime.sendMessage({ type: 'pruneHistory' });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* contexte invalide */ }
  }
  renderHistory(prunedHistory, now);

  // Chaines de repli de l'auto-switch (bloc visible seulement si le toggle est actif). Une
  // ancienne chaine unique invalide (page d'annuaire, /videos...) est signalee : sinon
  // l'utilisateur croit le repli en place.
  document.getElementById('autoswitch-row').hidden = settings.autoSwitch !== true;
  fallbacks = fallbackList(settings);
  renderFallbacks();
  if (!asPending) {
    const legacy = settings.autoSwitchUrl || '';
    const legacyBad = !fallbacks.length && legacy && !TAUtil.channelSlug(legacy, reserved());
    if (legacyBad) { setText(asErr, t('ui.autoswitchErr', { v: legacy.slice(0, 60) })); asErr.hidden = false; }
    else if (asNotice) { setText(asErr, t(asNotice.key, asNotice.vars)); asErr.hidden = false; }
    else asErr.hidden = true;
  }

  const histInput = document.getElementById('history-ttl');
  if (document.activeElement !== histInput) histInput.value = settings.historyTtlMin || '';
  const retryInput = document.getElementById('drop-retry');
  if (document.activeElement !== retryInput) retryInput.value = TAUtil.dropRetryMin(settings);

  // Derniere erreur : datee, et plus affichee au bout de 24 h (elle restait la pour toujours).
  const showErr = lastError && lastError.ts && now - lastError.ts < ERROR_SHOW_MS;
  setText(document.getElementById('diag'), showErr
    ? t('diag.lastError', { module: lastError.module, ago: TAUtil.formatRelativeTime(lastError.ts, now, currentLang), message: lastError.message })
    : '');
}

// Ecritures de reglages en file : deux cases cochees coup sur coup ne s'ecrasent plus
// (chacune relisait les reglages avant que l'autre ait ecrit). Le re-rendu vient de
// storage.onChanged, pas d'un load() en plus ici.
let settingsChain = Promise.resolve();
function update(key, val) {
  return patchSettings({ [key]: val });
}
function patchSettings(patch) {
  settingsChain = settingsChain.then(() => TAUtil.settingsLock(async () => {
    const { settings = {} } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, ...patch } });
  })).catch(() => {});
  return settingsChain;
}

function openInventory() {
  chrome.tabs.create({ url: 'https://www.twitch.tv/drops/inventory' });
}

document.getElementById('update-dl').addEventListener('click', () => {
  // On ne telecharge que depuis une URL de release de NOTRE repo (sinon on ouvre la page).
  // new URL() resout les "..", qu'une comparaison de debut de chaine laisserait passer.
  let url = '';
  try { url = new URL(lastUpdate.url).href; } catch (e) { /* pas d'adresse */ }
  if (url.startsWith(DL_PREFIX)) {
    chrome.downloads.download({ url })
      .then(() => setLiveText('update-hint', () => t('update.downloaded')))
      .catch(() => chrome.tabs.create({ url: RELEASES_URL }));
  } else {
    chrome.tabs.create({ url: RELEASES_URL });
  }
});

// Chaines de repli : une liste ordonnee de 5 chaines au plus. La saisie accepte un nom ou un
// lien (avec ou sans https / www), et plusieurs a la fois separes par des virgules ou des
// espaces ; on enregistre des slugs. Saisie invalide = message, rien d'enregistre.
const asErr = document.getElementById('autoswitch-err');
const asInput = document.getElementById('autoswitch-url');
// Saisie refusee en attente de correction : load() ne masque pas son message.
let asPending = false;
// Information sur la derniere saisie (liste pleine, chaine deja presente) : { key, vars }. Elle
// survit au re-rendu que declenche l'enregistrement (sinon le message clignotait et disparaissait).
let asNotice = null;
let fallbacks = [];

function fallbackList(settings) {
  const raw = Array.isArray(settings.autoSwitchChannels) && settings.autoSwitchChannels.length
    ? settings.autoSwitchChannels : [settings.autoSwitchUrl || ''];
  const out = [];
  raw.forEach((x) => { const slug = TAUtil.channelSlug(x, reserved()); if (slug && !out.includes(slug)) out.push(slug); });
  return out.slice(0, MAX_FALLBACKS);
}

function saveFallbacks(list) {
  // autoSwitchUrl est vide des qu'une liste existe : une seule source de verite.
  patchSettings({ autoSwitchChannels: list, autoSwitchUrl: '' });
}

function renderFallbacks() {
  const wrap = document.getElementById('autoswitch-list');
  const focusKey = focusedKeyIn(wrap);
  wrap.replaceChildren();
  fallbacks.forEach((ch, i) => {
    const chip = document.createElement('span');
    chip.className = 'as-chip';
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.dataset.fk = 'as:' + ch;
    rm.setAttribute('aria-label', t('ui.autoswitchRemove', { ch }));
    rm.addEventListener('click', () => {
      asNotice = null;
      asInput.focus();   // la puce disparait : le focus clavier ne doit pas tomber dans le vide
      saveFallbacks(fallbacks.filter((x) => x !== ch));
    });
    chip.append(document.createTextNode(`${i + 1}. ${ch}`), rm);
    wrap.appendChild(chip);
  });
  restoreFocus(wrap, focusKey);
}

asInput.addEventListener('change', (e) => {
  const parts = e.target.value.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  asNotice = null;
  if (!parts.length) { asPending = false; asErr.hidden = true; return; }
  const bad = parts.filter((x) => !TAUtil.channelSlug(x, reserved()));
  if (bad.length) {
    asErr.textContent = t('ui.autoswitchErr', { v: bad[0].slice(0, 60) });
    asErr.hidden = false;
    asPending = true;
    return;
  }
  const next = fallbacks.slice();
  const dup = [];
  parts.forEach((x) => {
    const slug = TAUtil.channelSlug(x, reserved());
    if (next.includes(slug)) { if (!dup.includes(slug)) dup.push(slug); } else next.push(slug);
  });
  asPending = false;
  // Liste pleine, ou chaine deja presente : on le dit (avant, la saisie disparaissait sans rien).
  if (next.length > MAX_FALLBACKS) asNotice = { key: 'ui.autoswitchFull' };
  else if (dup.length) asNotice = { key: 'ui.autoswitchDup', vars: { ch: dup.join(', ') } };
  if (asNotice) { asErr.textContent = t(asNotice.key, asNotice.vars); asErr.hidden = false; }
  else asErr.hidden = true;
  e.target.value = '';
  if (next.length !== fallbacks.length) saveFallbacks(next.slice(0, MAX_FALLBACKS));
});

// Vidage auto de l'historique : champ vide ou <= 0 -> 0 (desactive, n'efface rien).
document.getElementById('history-ttl').addEventListener('change', (e) => {
  const n = Math.floor(Number(e.target.value));   // Number et non parseInt : "1e3" vaut 1000, pas 1
  update('historyTtlMin', Number.isFinite(n) && n > 0 ? n : 0);
});

// Delai avant de reessayer un drop en erreur : 1 a 1440 min ; vide ou invalide -> 60 (defaut).
document.getElementById('drop-retry').addEventListener('change', (e) => {
  const n = e.target.value.trim() ? Math.floor(Number(e.target.value)) : NaN;
  const v = Number.isFinite(n) ? Math.min(Math.max(n, 1), TAUtil.DROP_RETRY_MAX_MIN) : TAUtil.DROP_RETRY_DEFAULT_MIN;
  e.target.value = v;
  update('dropRetryMin', v);
});

// Choix de la langue : clic sur un drapeau -> enregistre settings.lang et recharge.
document.querySelectorAll('.lang-btn').forEach((b) => {
  b.addEventListener('click', () => update('lang', b.dataset.lang));
});

document.getElementById('diag-test-btn').addEventListener('click', async () => {
  const say = (key, vars) => setLiveText('diag-result', () => t(key, typeof vars === 'function' ? vars() : vars));
  say('diag.running');
  let tab;
  try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); } catch (e) { /* */ }
  if (!tab || !/^https:\/\/www\.twitch\.tv\//.test(tab.url || '')) {
    say('diag.needTwitch');
    return;
  }
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'diagnose' });
    if (!r) { say('diag.noResponse'); return; }
    if (r.error) { say('diag.failed', { m: String(r.error).slice(0, 120) }); return; }
    const yn = (b) => (b ? t('diag.ok') : t('diag.missing'));
    say('diag.result', () => ({
      points: yn(r.points), balance: yn(r.pointsBalance),
      dropSel: yn(r.dropSelector), dropText: yn(r.dropText),
      overlay: yn(r.playerOverlay), bars: r.progressBars, ends: r.campaignEnds || '-'
    }));
  } catch (e) {
    say('diag.noResponse');
  }
});
// ---------------------------------------------------------------------------
// Onglet Jeux : jeux suivis. Le choix est fait par TAFarm.plan, le meme que le service worker : la
// liste affichee est exactement celle qu'il suit.
// ---------------------------------------------------------------------------
const GAME_SUGGESTIONS = 3;
let gamesSig = '';
let followed = [];
let shown = [];          // les memes, dans l'ordre affiche
let openGames = [];      // noms officiels des jeux qui ont une campagne ouverte
let gameEnds = new Map(); // fin de la premiere campagne de chacun
let knownGames = [];     // les memes, plus ceux deja vus sur la page Campagnes
let listRead = false;    // campagnes deja lues au moins une fois
let gameMsg = null;      // { key, vars } sous le champ d'ajout
let gameNote = null;     // { what: 'removed' | 'blocked' | 'unblocked', game } : ce qui vient d'etre fait, avec la suite en un clic
let blocked = [];        // jeux jamais ajoutes tout seuls

function farmSend(type, key) {
  try {
    const p = chrome.runtime.sendMessage({ type, key });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (e) { /* contexte invalide */ }
}
async function loadGames() {
  const { settings = {}, campaigns, farm = {}, stats = {}, gamesSeen, earned, claims, gamesBulk, gamesNew } = await chrome.storage.local.get(['settings', 'campaigns', 'farm', 'stats', 'gamesSeen', 'earned', 'claims', 'gamesBulk', 'gamesNew']);
  renderGames(settings, campaigns && Array.isArray(campaigns.list) ? campaigns : null, farm, stats, gamesSeen, TAFarm.withClaims(earned, claims), { gamesBulk, gamesNew }, Date.now());
}
function rowText(r, farming, firstOpen, now) {
  const [txt, cls] = stateText(r, farming, firstOpen, now);
  if (!r.link) return [txt, cls];
  return r.status === 'done' ? [t('games.st.held'), 'warn'] : [txt + '\n' + unlinkedText(r), 'warn'];
}
function unlinkedText(r) { return t(r.last ? 'games.unlinkedLast' : 'games.unlinked'); }
function stateText(r, farming, firstOpen, now) {
  const when = r.end ? TAUtil.formatRelativeFuture(r.end, now, currentLang) : '';
  const left = r.left != null ? fmtDuration(r.left * 60) : '';
  const at = (ts) => TAUtil.formatRelativeFuture(ts, now, currentLang);
  if (r.status === 'current') return [t('games.st.current'), 'go'];
  if (r.status === 'open' && r.part) return [t('games.st.part', { when, left }), ''];
  if (r.status === 'open') return [t(farming && r === firstOpen ? 'games.st.next' : 'games.st.open', { when, left }), ''];
  if (r.status === 'offline') return [t(r.own ? 'games.st.offlineOwn' : 'games.st.offline', { retry: at(r.retryAt) }), ''];
  if (r.status === 'short') return [t('games.st.short', { when, left }), 'warn'];
  if (r.status === 'aside') return [t(r.why === 'skip' ? 'games.st.skipped' : 'games.st.stuck', { until: at(r.until) }), r.why === 'skip' ? '' : 'warn'];
  return [t('games.st.' + r.status), ''];
}
// Carte du haut : ce qui se passe maintenant, ou ce qu'on attend.
function nowCard(settings, list, farm, p, now) {
  if (settings.enabled === false || settings.autoFarm !== true || !followed.length) return null;
  const cur = farm.cur;
  const at = (ts) => TAUtil.formatRelativeFuture(ts, now, currentLang);
  if (p.current && cur) {
    const r = p.current;
    const vars = { ch: cur.channel, when: at(r.end), left: fmtDuration(r.left * 60) };
    return { eyebrow: 'games.now', title: r.game, lines: [r.campaign, t(cur.phase === 'farm' ? (r.part ? 'games.nowPart' : 'games.nowOn') : 'games.nowSearch', vars), r.ahead && t('games.nowAhead'), r.link && unlinkedText(r)], skip: r.key };
  }
  const wait = (title, line, vars) => ({ eyebrow: 'games.waiting', title: t(title), lines: [t(line, vars)] });
  if (!list) return farm.readFail ? wait('games.w.readFail', readFailKey(farm)) : wait('games.w.reading', 'games.w.readingHint');
  const watched = farm.already && list.find((c) => TAFarm.key(c.game) === farm.already);   // pas forcement un jeu suivi
  if (watched) return wait('games.w.already', 'games.w.alreadyHint', { game: watched.game });
  if (farm.waiting) return wait('games.w.watching', 'games.w.watchingHint');
  if (farm.hold > now) return wait('games.w.closed', 'games.w.closedHint', { retry: at(farm.hold) });
  if (p.next) return wait('games.w.soon', 'games.w.soonHint', { game: p.next.game });
  const off = p.rows.filter((r) => r.status === 'offline').map((r) => r.retryAt);
  if (off.length) return wait('games.w.offline', 'games.w.offlineHint', { retry: at(Math.min(...off)) });
  return p.rows.every((r) => r.status === 'empty') ? wait('games.w.empty', 'games.w.emptyHint') : wait('games.w.nothing', 'games.w.nothingHint');
}
function readFailKey(farm) { return farm.readFail && farm.readFail.why === 'login' ? 'games.failLogin' : 'games.failRead'; }

function renderGames(settings, campaigns, farm, stats, gamesSeen, earned, added, now) {
  const { games, gamesFirst, gamesOrder } = TAFarm.sanitizeFarm(settings);
  const manual = gamesOrder === 'manual';
  followed = games;
  blocked = TAFarm.blockedGames(settings);
  const list = campaigns ? campaigns.list : null;
  const off = settings.enabled === false;
  const auto = document.getElementById('auto-farm');
  auto.checked = settings.autoFarm === true;
  auto.disabled = off;

  const p = TAFarm.plan({ settings, campaigns: list, farm, stats, earned }, now);
  shown = p.rows.map((r) => r.game);
  const card = nowCard(settings, list, farm, p, now);
  const farming = !!card && !!p.current;
  const rows = p.rows.map((r) => [r.game, r.key, r.sure ? 'sure' : r.status, r.first, ...(list ? rowText(r, farming, p.next, now) : [t('games.st.unknown'), '']), !!r.resume, (list && r.link) || '']);
  const mine = new Set(followed.map(TAFarm.key));
  const soon = (list || []).filter((c) => c.end > now && c.start <= now).sort((a, b) => a.end - b.end);
  gameEnds = new Map([...soon].reverse().map((c) => [TAFarm.key(c.game), c.end]));
  openGames = [...new Map(soon.map((c) => [TAFarm.key(c.game), c.game])).values()];
  knownGames = TAFarm.rememberGames(gamesSeen, list).map((g) => openGames.find((x) => TAFarm.key(x) === TAFarm.key(g)) || g);
  listRead = !!list;
  const no = new Set(blocked.map(TAFarm.key));
  const others = openGames.filter((g) => !mine.has(TAFarm.key(g)) && !no.has(TAFarm.key(g)));
  const bulk = TAFarm.bulkLeft(settings, added.gamesBulk, now);
  const fresh = TAFarm.freshLeft(settings, added.gamesNew, now);
  const recent = !!campaigns && now - campaigns.ts < 2 * TAFarm.LIST_TTL_MS;
  const read = farm.reading ? 'reading' : recent ? '' : farm.readFail && farm.readFail.at > ((campaigns && campaigns.ts) || 0) ? readFailKey(farm) : campaigns ? 'games.old' : 'games.none';

  // Rien de change a l'ecran : on ne touche a rien (focus, lecteur d'ecran, saisie en cours).
  const ago = campaigns ? TAUtil.formatRelativeTime(campaigns.ts, now, currentLang) : '';
  const sig = JSON.stringify([currentLang, off, manual, card, rows, others, bulk.length, fresh, settings.gamesAuto === true, read, read ? ago : '', gameMsg, gameNote, blocked]);
  if (sig === gamesSig) return;
  gamesSig = sig;
  const root = document.getElementById('tab-games');
  const focusKey = focusedKeyIn(root);

  const box = document.getElementById('farm-now');
  box.hidden = !card;
  box.replaceChildren();
  if (card) {
    const eyebrow = document.createElement('span'); eyebrow.className = 'hero-eyebrow'; eyebrow.textContent = t(card.eyebrow);
    const title = document.createElement('b'); title.textContent = card.title;
    box.append(eyebrow, title, ...card.lines.filter(Boolean).map((l) => { const e = document.createElement('p'); e.textContent = l; return e; }));
    if (card.skip) {
      // Ces boutons disparaissent apres le clic : le focus passe d'abord sur un element qui reste.
      const btn = makeButton(t('games.skip'), 'camp-act', () => { auto.focus(); farmSend('farmSkip', card.skip); });
      btn.dataset.fk = 'skip';
      box.appendChild(btn);
    }
  }

  // Lecteur d'ecran : le changement de jeu ou d'etat seulement, pas les minutes qui defilent.
  setText(document.getElementById('farm-say'), card ? t(card.eyebrow) + ' : ' + card.title : '');

  document.getElementById('game-auto').hidden = !rows.length && settings.gamesAuto !== true;   // allumee, on doit pouvoir la couper
  document.getElementById('games-auto').checked = settings.gamesAuto === true;
  document.getElementById('games-auto').disabled = off;
  renderBlocked();
  document.getElementById('game-order').hidden = rows.length < 2;
  document.querySelectorAll('#game-order [data-order]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.order === 'manual') === manual)));
  document.getElementById('game-first').hidden = rows.length < 2;
  const wrap = document.getElementById('games');
  if (!rows.length) {
    const e = document.createElement('p'); e.className = 'fine'; e.textContent = t('games.noGames');
    wrap.replaceChildren(e);
  } else {
    const ul = document.createElement('ul'); ul.className = 'games';
    rows.forEach(([game, key, status, first, txt, cls, resume, link], i) => {
      const li = document.createElement('li'); li.className = 'game';
      const b = document.createElement('b'); b.textContent = game;
      const s = document.createElement('small'); s.className = cls; s.textContent = txt;
      const side = document.createElement('span'); side.className = 'side';
      const rm = makeButton('×', 'ib', () => {
        document.getElementById('game-input').focus();   // la ligne disparait, pas le focus
        saveGames((s) => ({ games: s.games.filter((x) => TAFarm.key(x) !== key) }), outOfBulk(key));
        gameNote = { what: 'removed', game };
      });
      const star = makeButton(first ? '★' : '☆', 'ib star', () => saveGames((s) => ({
        gamesFirst: s.gamesFirst.includes(game) ? s.gamesFirst.filter((x) => x !== game) : [...s.gamesFirst, game] })));
      star.setAttribute('aria-pressed', String(first));
      star.setAttribute('aria-label', t('games.first', { game }));
      star.title = t('games.firstTip');
      star.dataset.fk = 'first:' + key;
      if ((status === 'aside' || status === 'done' || resume) && !off) {
        const back = makeButton(t('games.resume'), 'add back', () => { rm.focus(); farmSend('farmResume', key); });
        back.dataset.fk = 'back:' + key;
        back.setAttribute('aria-label', t('games.resumeAria', { game }));
        li.append(back);   // sous le nom : a cote, il ne lui laissait qu'un tiers de la ligne
      }
      if (link) {
        const go = makeButton(t('games.link'), 'add back link-account', () => chrome.tabs.create({ url: link }));
        go.dataset.fk = 'link:' + key;
        go.setAttribute('aria-label', t('games.linkAria', { game }));
        li.append(go);
      }
      // Fleches : parmi les jeux de meme priorite. aria-disabled garde le focus clavier en bout de liste.
      if (manual) [[-1, '↑', 'games.up'], [1, '↓', 'games.down']].forEach(([step, sign, label]) => {
        const end = !rows[i + step] || rows[i + step][3] !== first;
        const mv = makeButton(sign, 'ib', () => { if (!end) saveGames((s) => ({ games: TAFarm.moveGame(s, key, step) })); });
        mv.setAttribute('aria-label', t(label, { game }));
        mv.setAttribute('aria-disabled', String(end));
        mv.dataset.fk = label + ':' + key;
        side.appendChild(mv);
      });
      // Tout en haut, a partir du troisieme de son groupe : avant, une fleche suffit.
      if (manual && i > 1 && rows[i - 2][3] === first) {
        const top = makeButton('⤒', 'ib', (e) => {
          if (e.detail > 1) return;   // le jeu suivant a pris la place
          // La ligne part en haut, pas la page : le focus reste ici, sur le jeu qui prend sa place.
          document.querySelector(`#games [data-fk="games.up:${rows[i - 1][1]}"]`).focus({ preventScroll: true });
          saveGames((s) => ({ games: TAFarm.moveGame(s, key, 'top') }));
        });
        top.addEventListener('mousedown', (e) => e.preventDefault());   // un double-clic reprenait le focus, perdu avec la ligne
        top.setAttribute('aria-label', t('games.top', { game }));
        top.title = t('games.topTip');
        top.dataset.fk = 'top:' + key;
        side.prepend(top);
      }
      rm.setAttribute('aria-label', t('games.remove', { game }));
      rm.dataset.fk = 'rm:' + key;
      side.appendChild(rm);
      li.prepend(star, b, s);
      li.append(side);
      ul.appendChild(li);
    });
    wrap.replaceChildren(ul);
  }
  setText(document.getElementById('game-msg'), gameMsg ? t(gameMsg.key, gameMsg.vars) : '');

  setText(document.getElementById('game-note'), gameNote ? t('games.note.' + gameNote.what, { game: gameNote.game }) : '');
  const act = document.getElementById('game-note-act');
  act.hidden = !gameNote;
  if (gameNote) setText(act, t({ removed: 'games.block', blocked: 'games.undo', unblocked: 'games.addBtn' }[gameNote.what]));

  if (finder.open) renderFinder();
  const sug = document.getElementById('game-sug');
  sug.replaceChildren();
  // Ajoutes tout seuls, puis ajoutes d'un coup : dits et annulables chacun de son cote.
  const names = fresh.slice(0, 3).join(', ') + (fresh.length > 3 ? '…' : '');
  [[fresh, 'fresh', { n: fresh.length, names }, 'gamesNew'], [bulk, 'bulk', { n: bulk.length }, 'gamesBulk']].forEach(([left, id, vars, store]) => {
    if (!left.length) return;
    const line = document.createElement('div'); line.className = 'sug added';
    const e = document.createElement('span'); e.className = 'fine'; e.textContent = t('games.' + id, vars);
    const undo = makeButton(t(`games.${id}Undo`), 'add', () => { gameInput.focus(); undoAdded(store); });
    undo.dataset.fk = id + 'Undo';
    line.append(e, undo);
    sug.appendChild(line);
  });
  if (others.length) {
    const e = document.createElement('p'); e.className = 'fine'; e.textContent = t('games.others');
    const chips = document.createElement('div'); chips.className = 'sug';
    others.slice(0, GAME_SUGGESTIONS).forEach((g) => {
      const btn = makeButton('+ ' + g, 'add', () => { document.getElementById('game-input').focus(); addGame(g); });
      btn.setAttribute('aria-label', t('games.addAria', { game: g }));
      btn.dataset.fk = 'add:' + g;
      chips.appendChild(btn);
    });
    sug.append(e, chips);
    if (others.length > GAME_SUGGESTIONS) {
      const more = document.createElement('div'); more.className = 'sug';
      const see = makeButton(t('games.seeAll', { n: others.length }), 'add', () => { gameInput.value = ''; gameInput.focus(); openFinder(); });
      see.dataset.fk = 'seeAll';
      const all = makeButton(t('games.addAll', { n: others.length }), 'add', () => { gameInput.focus(); addAllGames(others); });
      all.dataset.fk = 'addAll';
      more.append(see, all);
      sug.appendChild(more);
    }
  }

  // Lecture de la page Campagnes : a la demande tant que le farm est coupe.
  const rd = document.getElementById('game-read');
  rd.replaceChildren();
  if (read && !off) {
    const e = document.createElement('p'); e.className = 'fine'; e.textContent = t(read === 'reading' ? 'games.reading' : read, { ago });
    rd.appendChild(e);
    if (read !== 'reading') {
      const btn = makeButton(t(read === 'games.failLogin' ? 'games.openCampaigns' : 'games.read'), 'add', () => {
        if (read === 'games.failLogin') chrome.tabs.create({ url: 'https://www.twitch.tv/drops/campaigns' });
        else { document.getElementById('game-input').focus(); farmSend('readCampaigns'); }
      });
      btn.dataset.fk = 'read';
      const line = document.createElement('div'); line.className = 'sug'; line.appendChild(btn);
      rd.appendChild(line);
    }
  }
  restoreFocus(root, focusKey);
}
function renderBlocked() {
  const box = document.getElementById('game-blocked');
  box.hidden = !blocked.length;
  setText(box.querySelector('summary'), t('games.blocked', { n: blocked.length }));
  const ul = box.querySelector('ul');
  const top = ul.scrollTop;
  ul.replaceChildren(...[...blocked].sort((a, b) => a.localeCompare(b, currentLang, { sensitivity: 'base', numeric: true })).map((game) => {
    const li = document.createElement('li');
    const name = document.createElement('span'); name.textContent = game;
    const btn = makeButton(t('games.unblock'), 'add', (e) => {
      if (e.detail > 1) return;   // la ligne du dessous a pris la place
      (blocked.length > 1 ? box.querySelector('summary') : gameInput).focus();   // la ligne disparait, pas le focus
      unblockGame(game, true);
    });
    btn.setAttribute('aria-label', t('games.unblockAria', { game }));
    btn.dataset.fk = 'unblock:' + TAFarm.key(game);
    li.append(name, btn);
    return li;
  }));
  ul.scrollTop = top;
}
// Modification de la liste, des priorites ou de l'ordre, en file comme les autres reglages.
// more : autres cles du stockage a ecrire en meme temps, d'apres celles qui y sont.
function saveGames(change, more) {
  gameMsg = null;
  gameNote = null;
  settingsChain = settingsChain.then(() => TAUtil.settingsLock(async () => {
    const { settings = {}, gamesBulk = null, gamesNew = null, gamesOffered = null } = await chrome.storage.local.get(['settings', 'gamesBulk', 'gamesNew', 'gamesOffered']);
    const farm = TAFarm.sanitizeFarm(settings);
    const next = change(farm, settings, { gamesBulk, gamesNew });
    const kept = TAFarm.sanitizeFarm({ ...farm, ...next });
    const gamesBlocked = TAFarm.blockedGames({ games: kept.games, gamesBlocked: next.gamesBlocked || TAFarm.blockedGames(settings) });
    await chrome.storage.local.set({ settings: { ...settings, ...next, ...kept, gamesBlocked }, ...(more && more({ gamesBulk, gamesNew, gamesOffered })) });
  })).catch(() => {});
}
// Ajout groupe : tous les jeux qui ont une campagne ouverte, apres ceux de la liste. Annulable d'un clic
// pendant 24 h ; un jeu qui a recu l'etoile entre-temps est garde.
function addAllGames(names) {
  saveGames((s) => ({ games: [...s.games, ...names] }), () => ({ gamesBulk: { ts: Date.now(), games: names } }));
}
// Un jeu retire ou rajoute a la main ne fait plus partie de l'ajout groupe : l'annuler n'y touche pas. Il
// compte aussi comme deja vu : l'ajout automatique ne le remettra pas.
const outOfBulk = (k) => ({ gamesBulk, gamesNew, gamesOffered }) => ({
  gamesNew: Array.isArray(gamesNew) ? gamesNew.filter((x) => TAFarm.key(x.game) !== k) : null,
  gamesBulk: gamesBulk && Array.isArray(gamesBulk.games) ? { ...gamesBulk, games: gamesBulk.games.filter((g) => TAFarm.key(g) !== k) } : null,
  gamesOffered: gamesOffered ? { ...gamesOffered, keys: [...new Set([...gamesOffered.keys, k])] } : null
});
function blockGame(game) {
  const k = TAFarm.key(game);
  saveGames((s, all) => ({ games: s.games.filter((g) => TAFarm.key(g) !== k), gamesBlocked: [...TAFarm.blockedGames(all), game] }),
    (d) => { const { gamesBulk, gamesNew } = outOfBulk(k)(d); return { gamesBulk, gamesNew }; });
  gameNote = { what: 'blocked', game };
}
// fresh : le jeu n'est plus compte comme deja vu, l'ajout automatique peut donc le reprendre. Sans lui,
// on annule un blocage fait a l'instant : le jeu redevient ce qu'il etait.
function unblockGame(game, fresh) {
  const k = TAFarm.key(game);
  saveGames((s, all) => ({ gamesBlocked: TAFarm.blockedGames(all).filter((g) => TAFarm.key(g) !== k) }),
    ({ gamesOffered }) => (fresh && gamesOffered ? { gamesOffered: { ...gamesOffered, keys: gamesOffered.keys.filter((x) => x !== k) } } : {}));
  if (fresh) gameNote = { what: 'unblocked', game };
}
// Double-clic : le second annulerait ce que le premier vient de faire.
document.getElementById('game-note-act').addEventListener('click', (e) => {
  if (!gameNote || e.detail > 1) return;
  const { what, game } = gameNote;
  gameInput.focus();   // le bouton change ou disparait, pas le focus
  if (what === 'removed') blockGame(game);
  else if (what === 'blocked') unblockGame(game, false);
  else addGame(game);
});
// store : 'gamesBulk' (Tout ajouter) ou 'gamesNew' (ajoutes tout seuls).
function undoAdded(store) {
  const left = store === 'gamesNew' ? TAFarm.freshLeft : TAFarm.bulkLeft;
  saveGames((s, all, added) => { const out = new Set(left(s, added[store], Date.now())); return { games: s.games.filter((g) => !out.has(g)) }; }, () => ({ [store]: null }));
}
function addGame(name) {
  const k = TAFarm.key(name);
  if (!k) return false;
  const known = knownGames.find((x) => TAFarm.key(x) === k);
  if (followed.some((g) => TAFarm.key(g) === k)) { gameMsg = { key: 'games.dup', vars: { game: name.slice(0, 60) } }; loadGames(); return true; }
  saveGames((s) => ({ games: [...s.games, known || name] }), outOfBulk(k));   // nom officiel si connu
  if (listRead && !gameEnds.has(k)) gameMsg = { key: known ? 'games.noneOpen' : 'games.unknownName', vars: { game: (known || name).slice(0, 60) } };
  farmSend('farmResume', k);   // un jeu passe puis rajoute repart de zero
  return true;
}
// Recherche : la liste sous le champ, jamais un choix fait a la place de l'utilisateur. Entree
// n'ajoute directement que le nom exact, ou un nom que rien ne rappelle.
const finder = { open: false, at: -1, items: [] };
const gameInput = document.getElementById('game-input');
const gameList = document.getElementById('game-list');
function closeFinder() { finder.open = false; finder.at = -1; renderFinder(); }
function openFinder() { finder.open = true; finder.at = -1; gameList.scrollTop = 0; renderFinder(); }
// Liste parcourue sans rien taper : elle reste ouverte, pour en ajouter plusieurs a la suite.
function pickGame(name) {
  const browsing = finder.open && !gameInput.value.trim();
  if (addGame(name)) gameInput.value = '';
  gameInput.focus();
  if (!browsing) closeFinder();
}
function renderFinder() {
  const typed = gameInput.value.trim();
  const mine = new Set(followed.map(TAFarm.key));
  const no = new Set(blocked.map(TAFarm.key));   // bloques : trouves en tapant leur nom, pas dans la liste a parcourir
  const was = finder.items[finder.at];   // la liste peut changer pendant la saisie : on suit le nom, pas la ligne
  const found = finder.open ? TAFarm.searchGames(typed, typed ? [...knownGames, ...blocked.filter((g) => !knownGames.some((x) => TAFarm.key(x) === TAFarm.key(g)))] : openGames, currentLang).filter((x) => !mine.has(TAFarm.key(x.name)) && (typed || !no.has(TAFarm.key(x.name)))) : [];
  finder.items = found.map((x) => ({ ...x, end: gameEnds.get(TAFarm.key(x.name)), blocked: no.has(TAFarm.key(x.name)) }));
  // Rien d'exact : on peut quand meme suivre ce qui est tape, pour un jeu que l'extension n'a jamais vu.
  if (found.length && TAFarm.key(typed) && !mine.has(TAFarm.key(typed)) && found[0].rank > 0) finder.items.push({ name: typed, raw: true });
  const same = was ? finder.items.findIndex((x) => x.name === was.name && !x.raw === !was.raw) : -1;
  // Celui qui vient d'etre ajoute quitte la liste : le suivant prend sa place.
  finder.at = was && same < 0 && !typed ? Math.min(finder.at, finder.items.length - 1) : same;
  gameList.hidden = !finder.items.length;
  gameInput.setAttribute('aria-expanded', String(!gameList.hidden));
  const now = Date.now();
  const top = gameList.scrollTop;
  gameList.replaceChildren(...finder.items.map((x, i) => {
    const li = document.createElement('li');
    li.id = 'game-opt-' + i;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(i === finder.at));
    const txt = document.createElement('span'); txt.textContent = x.raw ? t('games.asTyped', { game: x.name }) : x.name;
    li.append(txt);
    if (!x.raw) {
      const s = document.createElement('small');
      s.textContent = x.blocked ? t('games.blockedPick') : x.end ? t('games.ends', { when: TAUtil.formatRelativeFuture(x.end, now, currentLang) }) : t('games.st.empty');
      txt.append(s);
      li.setAttribute('aria-label', x.name + ', ' + s.textContent);
    }
    if (!x.raw && !x.blocked) {
      // Un bouton dans une option n'est pas lu par un lecteur d'ecran : au clavier, c'est la touche Suppr.
      const no = makeButton(t('games.block'), 'add', (e) => { e.stopPropagation(); if (e.detail < 2) blockGame(x.name); });
      no.tabIndex = -1;
      no.title = t('games.blockTip', { game: x.name });
      li.setAttribute('aria-keyshortcuts', 'Delete');
      li.append(no);
    }
    // Double-clic : le second tomberait sur le jeu suivant, qui a pris la place.
    li.addEventListener('click', (e) => { if (e.detail < 2) pickGame(x.name); });
    return li;
  }));
  gameList.scrollTop = top;
  const on = gameList.children[finder.at];
  if (on) { gameInput.setAttribute('aria-activedescendant', on.id); on.scrollIntoView({ block: 'nearest' }); }
  else gameInput.removeAttribute('aria-activedescendant');
}
gameInput.addEventListener('input', () => { gameMsg = null; gameNote = null; setText(document.getElementById('game-note'), ''); document.getElementById('game-note-act').hidden = true; setText(document.getElementById('game-msg'), ''); openFinder(); });
gameInput.addEventListener('click', openFinder);
gameInput.addEventListener('blur', closeFinder);
gameList.addEventListener('mousedown', (e) => e.preventDefault());   // le champ garde le focus, meme en tirant la barre de defilement
// Bouton clique sous la liste ouverte : elle ne se referme qu'apres le clic. Sinon la page remonte entre
// l'appui et le relachement, et le clic tombe a cote.
const outside = (e) => finder.open && !gameList.contains(e.target) && e.target.closest('button, label, input') && e.target !== gameInput;
document.addEventListener('mousedown', (e) => { if (outside(e)) e.preventDefault(); });
document.addEventListener('click', (e) => { if (outside(e) && !['seeAll', 'note'].includes(e.target.dataset.fk)) closeFinder(); });
gameInput.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!finder.open) openFinder();
    const n = finder.items.length;
    if (n) finder.at = e.key === 'ArrowDown' ? (finder.at + 1) % n : (finder.at <= 0 ? n : finder.at) - 1;
    renderFinder();
  } else if (e.key === 'Delete' && finder.open && finder.at >= 0 && gameInput.selectionStart === gameInput.value.length) {
    const x = finder.items[finder.at];
    e.preventDefault();
    if (!e.repeat && x && !x.raw && !x.blocked) blockGame(x.name);   // touche gardee enfoncee : un seul jeu
  } else if (e.key === 'Escape' && !gameList.hidden) {
    e.preventDefault();   // ferme la liste, pas le popup
    closeFinder();
  }
});
document.getElementById('game-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const typed = gameInput.value.trim();
  if (finder.at >= 0) { pickGame(finder.items[finder.at].name); return; }
  if (!TAFarm.key(typed)) return;
  if (followed.some((g) => TAFarm.key(g) === TAFarm.key(typed))) { pickGame(typed); return; }   // deja suivi : le dire
  if (!finder.open) openFinder();
  if (finder.items.length && finder.items[0].rank > 0) {
    gameMsg = { key: 'games.which', vars: { game: typed.slice(0, 60) } };
    setText(document.getElementById('game-msg'), t(gameMsg.key, gameMsg.vars));
    gameInput.focus();
    openFinder();
    return;
  }
  pickGame(typed);
});
document.querySelectorAll('#game-order [data-order]').forEach((b) => {
  // Premier passage a la main : la liste part de l'ordre affiche, pas de celui des ajouts. Ensuite,
  // l'ordre range a la main est retrouve tel quel (gamesSorted).
  b.addEventListener('click', () => saveGames((s, all) => {
    if (b.dataset.order === s.gamesOrder) return {};
    if (b.dataset.order === 'end') return { gamesOrder: 'end', gamesSorted: true };
    if (all.gamesSorted) return { gamesOrder: 'manual' };
    return { gamesOrder: 'manual', games: [...shown.filter((g) => s.games.includes(g)), ...s.games.filter((g) => !shown.includes(g))] };
  }));
});
document.getElementById('auto-farm').addEventListener('change', (e) => update('autoFarm', e.target.checked));
// Allumee : la page Campagnes est relue tout de suite, et ses jeux sont notes comme deja vus (pas
// ready : la prochaine lecture note sans rien ajouter). La liste gardee ici peut dater de plusieurs jours.
document.getElementById('games-auto').addEventListener('change', (e) => {
  const on = e.target.checked;
  saveGames(() => ({ gamesAuto: on }), () => ({ gamesOffered: on ? { ready: false, keys: [] } : null }));
  if (on) settingsChain.then(() => farmSend('readCampaigns'));
});

// ---------------------------------------------------------------------------
// Diagnostic a copier : version, reglages, etat des onglets, derniere erreur. Rien n'est envoye, et
// les noms de chaines sont remplaces (chaine 1, chaine 2...), y compris dans le texte de l'erreur.
// ---------------------------------------------------------------------------
async function buildReport() {
  const { settings = {}, stats = {}, lastError, dropsRefused = {}, campaigns, farm = {} } =
    await chrome.storage.local.get(['settings', 'stats', 'lastError', 'dropsRefused', 'campaigns', 'farm']);
  const list = await collectTabs();
  const now = Date.now();
  const ago = (ts) => TAUtil.formatRelativeTime(ts, now, currentLang);

  const ids = new Map();   // meme chaine dans deux onglets = meme numero
  const tabs = list.map(({ tab, snap, state }) => {
    const ch = snap && snap.channel;
    if (ch && !ids.has(ch)) ids.set(ch, ids.size + 1);
    const frozen = state === 'paused' && snap.frozen;
    const bits = [(ch ? t('rep.channel', { n: ids.get(ch) }) + ' ' : '') + t('live.state.' + (frozen ? 'stalled' : state)).toLowerCase()];
    if (state === 'stalled' && snap.stalledMin != null) bits.push(t('rep.stalledMin', { n: snap.stalledMin }));
    if (snap && snap.reloads) bits.push(t('live.reloadsN', { n: snap.reloads, s: plural(snap.reloads) }));
    if (snap && snap.quality) bits.push(qualityLabel(snap.quality));
    if (tab.mutedInfo && tab.mutedInfo.muted) bits.push(t('live.chip.muted'));
    return bits.join(', ');
  });

  const off = Object.values(FEATURES).flat().filter((k) => !featureOn(settings, k)).map((k) => t('feat.' + k));
  const retry = TAUtil.dropRetryMin(settings);
  // Un drop refuse est note sous deux cles (campagne et jeu) a la meme date : compte une fois.
  const failed = new Set(Object.values(dropsRefused || {}).filter((x) => x && now - x.at < retry * 60000).map((x) => x.at)).size;
  const stuck = TAUtil.stuckCampaigns(stats, now).length;
  const known = [...ids.keys(), ...Object.keys(stats.byChannel || {}), ...fallbackList(settings),
    farm.cur && farm.cur.channel, ...((farm.cur && farm.cur.tries) || []), farm.last && farm.last.channel, farm.gone && farm.gone.channel];
  const ua = navigator.userAgent;
  const chromeV = (/Chrome\/(\d+)/.exec(ua) || [])[1] || '?';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : 'Linux';
  const err = lastError && lastError.ts && now - lastError.ts < ERROR_SHOW_MS;
  return [
    t('rep.head', { v: chrome.runtime.getManifest().version, chrome: chromeV, os }),
    t('rep.at', { date: new Date(now).toLocaleString(currentLang === 'en' ? 'en-US' : 'fr-FR', { dateStyle: 'short', timeStyle: 'short' }) }),
    t(settings.enabled === false ? 'rep.off' : 'rep.on'),
    t('rep.offSettings', { list: off.join(', ') || t('rep.none') }),
    t('rep.more', { n: retry, m: fallbackList(settings).length }),
    t('rep.tabs', { list: tabs.join(' ; ') || t('rep.none') }),
    t('rep.drops', { n: (stats.inProgress || []).length, stuck, err: failed, read: stats.inProgressTs ? t('rep.readAgo', { ago: ago(stats.inProgressTs) }) : t('rep.notRead') }),
    t('rep.farm', {
      state: t(settings.autoFarm !== true ? 'rep.farmOff' : farm.cur ? 'rep.farmOn' : 'rep.farmWait'), n: TAFarm.sanitizeGames(settings.games).length,
      list: campaigns ? t('rep.farmRead', { n: (campaigns.list || []).length, ago: ago(campaigns.ts) }) : t('rep.none'),
      fail: (farm.readFail ? t('rep.farmFail', { why: farm.readFail.why }) : '') +
        (farm.gone && now - farm.gone.at < ERROR_SHOW_MS ? t(farm.gone.why === 'closed' ? 'rep.farmClosed' : 'rep.farmMoved', { ago: ago(farm.gone.at) }) : '') +
        (farm.already ? t('rep.farmAlready') : '')
    }),
    err ? t('rep.err', { module: lastError.module, ago: ago(lastError.ts), message: TAUtil.maskNames(lastError.message, known, { link: t('rep.link'), mail: t('rep.mail'), channel: t('rep.anyChannel') }) }) : t('rep.noErr')
  ].join('\n');
}
const repText = document.getElementById('rep-text');
const repSee = document.getElementById('rep-see');
function showReport(text) {
  repText.hidden = !text;
  repText.textContent = text || '';
  repSee.setAttribute('aria-expanded', text ? 'true' : 'false');
  setLiveText('rep-see', () => t(text ? 'rep.hide' : 'rep.see'));
}
showReport('');
repSee.addEventListener('click', async () => {
  const wasHidden = repText.hidden;
  showReport(wasHidden ? await buildReport() : '');
  if (wasHidden) repText.scrollIntoView({ block: 'nearest' });
});
document.getElementById('rep-copy').addEventListener('click', async () => {
  const text = await buildReport();
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch (e) { ok = false; }
  if (!ok || !repText.hidden) showReport(text);   // le texte affiche est toujours celui qui est copie
  setLiveText('rep-status', () => t(ok ? 'rep.copied' : 'rep.copyFail'));
});

document.getElementById('master').addEventListener('change', (e) => update('enabled', e.target.checked));
document.getElementById('open-inventory').addEventListener('click', openInventory);

// ---------------------------------------------------------------------------
// Sauvegarde : un seul fichier JSON pour reglages + compteurs + historique.
// ---------------------------------------------------------------------------

document.getElementById('export').addEventListener('click', async () => {
  const { settings = {}, stats = {}, history = [] } = await chrome.storage.local.get(['settings', 'stats', 'history']);
  const payload = JSON.stringify({ exportedAt: new Date().toISOString(), settings, stats, history }, null, 2);
  const url = 'data:application/json;charset=utf-8,' + encodeURIComponent(payload);
  // Date dans le nom : deux sauvegardes ne s'ecrasent pas (twitch-auto-sauvegarde-2026-10-06.json).
  const day = new Date().toISOString().slice(0, 10);
  try {
    await chrome.downloads.download({ url, filename: `twitch-auto-sauvegarde-${day}.json` });
    if (importMsg && importMsg.key === 'ui.exportFail') { importMsg = null; renderImportMsg(); }
  }
  catch (e) { pendingStats = null; showImport('ui.exportFail', null, 'err'); }
});

const importResult = document.getElementById('import-result');
const importActions = document.getElementById('import-actions');
const importInput = document.getElementById('import-file');
let pendingStats = null;   // compteurs en attente de confirmation (import en deux temps)

// Le message est garde sous forme de cle : il suit un changement de langue.
function showImport(key, vars, kind) {
  importMsg = { key, vars: vars || null, kind: kind || '' };
  renderImportMsg();
}
function renderImportMsg() {
  importResult.textContent = importMsg ? t(importMsg.key, importMsg.vars) : '';
  importResult.className = 'bk-result' + (importMsg && importMsg.kind ? ' ' + importMsg.kind : '');
  importActions.hidden = !(importMsg && importMsg.kind === 'ask' && pendingStats);
}

// Applique les REGLAGES tout de suite (valeurs filtrees), et met les compteurs en attente :
// ecraser 27 000 points par megarde n'est pas rattrapable, donc ca demande un clic explicite.
async function applyImport(data) {
  if (!data || typeof data !== 'object' || (!data.settings && !data.stats && !data.history)) {
    pendingStats = null;   // un fichier invalide n'arme jamais les compteurs du fichier precedent
    showImport('ui.importErr', null, 'err');
    return;
  }
  let n = 0;
  if (data.settings && typeof data.settings === 'object') {
    const clean = TAUtil.sanitizeSettings(data.settings, reserved());
    // Une liste abimee n'efface pas celle d'ici ; une liste vide est un choix.
    if (Array.isArray(data.settings.games)) {
      const g = TAFarm.sanitizeGames(data.settings.games);
      if (g.length || !data.settings.games.length) Object.assign(clean, TAFarm.sanitizeFarm(data.settings));
    }
    if (Array.isArray(data.settings.gamesBlocked)) {
      const g = TAFarm.sanitizeGames(data.settings.gamesBlocked);
      if (g.length || !data.settings.gamesBlocked.length) clean.gamesBlocked = g;
    }
    n = Object.keys(clean).length;
    // Une sauvegarde d'avant les jeux bloques garde ceux d'ici ; un jeu suivi n'est jamais bloque.
    if (clean.games || clean.gamesBlocked) {
      const { settings: here = {} } = await chrome.storage.local.get('settings');
      clean.gamesBlocked = TAFarm.blockedGames({ games: clean.games || here.games, gamesBlocked: clean.gamesBlocked || here.gamesBlocked });
    }
    if (clean.games) await chrome.storage.local.remove(['gamesBulk', 'gamesNew']);   // une autre liste : l'ajout groupe ne la concerne pas
    if (n) await patchSettings(clean);
  }
  const hasStats = (data.stats && typeof data.stats === 'object') || Array.isArray(data.history);
  if (hasStats) {
    pendingStats = { stats: data.stats, history: data.history, settings: n };
    showImport('ui.importAsk', null, 'ask');
  } else {
    pendingStats = null;
    if (n) showImport('ui.importOk', { n, s: plural(n) });
    else showImport('ui.importNone', null, 'err');
  }
}

// Confirmation : le service worker ecrit compteurs et historique (valeurs filtrees, meme file
// que les claims). Refus : on garde les compteurs actuels.
document.getElementById('import-confirm').addEventListener('click', async () => {
  if (!pendingStats) return;
  const { stats, history, settings } = pendingStats;
  pendingStats = null;
  let r = null;
  try { r = await chrome.runtime.sendMessage({ type: 'importStats', stats, history }); } catch (e) { r = null; }
  if (r && r.ok) showImport(settings ? 'ui.importOkStats' : 'ui.importOkStatsOnly');
  else showImport('ui.importFail', null, 'err');
});
document.getElementById('import-cancel').addEventListener('click', () => {
  const settings = pendingStats && pendingStats.settings;
  pendingStats = null;
  showImport(settings ? 'ui.importCancelled' : 'ui.importCancelledNone');
});

function readImportFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    let data = null;
    try { data = JSON.parse(String(reader.result)); } catch (e) { data = null; }
    applyImport(data);
  };
  reader.onerror = () => { pendingStats = null; showImport('ui.importErr', null, 'err'); };
  reader.readAsText(file);
}

document.getElementById('import').addEventListener('click', () => importInput.click());
importInput.addEventListener('change', (e) => {
  readImportFile(e.target.files && e.target.files[0]);
  e.target.value = ''; // reimporter deux fois le meme fichier doit redeclencher le change
});

// Glisser-deposer sur le bloc Sauvegarde : selon la plateforme, ouvrir le selecteur de fichier
// peut fermer le popup (perte de focus). Le drop, lui, marche toujours.
const backup = document.querySelector('.backup');
backup.addEventListener('dragover', (e) => { e.preventDefault(); });
backup.addEventListener('drop', (e) => {
  e.preventDefault();
  readImportFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
});

// Reset en deux temps (evite d'effacer compteurs + historique par megarde). Les drops en cours
// sont gardes : ils decrivent la progression actuelle, pas un cumul.
let resetTimer = null;
const resetBtn = document.getElementById('reset');
function disarmReset() { resetArmed = false; setText(resetBtn, t('ui.reset')); }
resetBtn.addEventListener('click', async () => {
  if (!resetArmed) {
    resetArmed = true;
    setText(resetBtn, t('ui.resetConfirm'));
    resetTimer = setTimeout(disarmReset, 3000);
    return;
  }
  clearTimeout(resetTimer);
  disarmReset();
  let r = null;
  try { r = await chrome.runtime.sendMessage({ type: 'resetStats' }); } catch (e) { r = null; }
  if (!r || !r.ok) setText(document.getElementById('diag'), t('ui.resetFail'));
});

document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;

// Onglets : Stats / En direct / Jeux / Historique / Reglages. Clavier : fleches, Debut, Fin
// (motif ARIA "tabs" : un seul onglet dans l'ordre de tabulation, celui qui est actif).
const TAB_NAMES = ['stats', 'live', 'games', 'history', 'settings'];
function showTab(name) {
  document.querySelectorAll('.tab').forEach((tab) => {
    const on = tab.dataset.tab === name;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
    tab.tabIndex = on ? 0 : -1;
  });
  TAB_NAMES.forEach((n) => {
    document.getElementById('tab-' + n).hidden = (n !== name);
  });
  document.getElementById('scroll').scrollTop = 0;   // chaque onglet s'ouvre en haut
  if (name === 'live') loadLive(true); // etat frais des l'affichage, sans attendre le prochain tick
}
document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => showTab(tab.dataset.tab)));
document.querySelector('.tabs').addEventListener('keydown', (e) => {
  const cur = TAB_NAMES.indexOf(document.activeElement && document.activeElement.dataset.tab);
  if (cur < 0) return;
  let next = null;
  if (e.key === 'ArrowRight') next = (cur + 1) % TAB_NAMES.length;
  else if (e.key === 'ArrowLeft') next = (cur + TAB_NAMES.length - 1) % TAB_NAMES.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = TAB_NAMES.length - 1;
  if (next == null) return;
  e.preventDefault();
  showTab(TAB_NAMES[next]);
  document.getElementById('tabbtn-' + TAB_NAMES[next]).focus();
});
showTab('stats');

// Rafraichit le popup en direct quand compteurs/reglages/historique/MAJ changent.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.stats || changes.settings || changes.history || changes.lastError || changes.update)) load();
  if (area === 'local' && (changes.settings || changes.campaigns || changes.farm || changes.stats || changes.earned || changes.claims)) loadGames();
});

// Premier rendu : libelles dans la langue auto avant meme le retour du storage (anti-flash),
// puis load() affine avec le choix explicite eventuel (settings.lang).
currentLang = TAi18n.detectLang();
applyStaticI18n();
setLangButtons(currentLang);
load();
loadLive();
loadGames();
// Le minuteur meurt avec le popup : pas besoin de le liberer (et l'evenement 'unload',
// deprecie par Chrome, n'est plus utilise).
setInterval(loadLive, LIVE_REFRESH_MS);
setInterval(loadGames, 30000);   // "dans 14 min" avance sans attendre un changement
