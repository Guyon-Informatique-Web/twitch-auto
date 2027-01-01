// Tests des modules reloader, keepalive, spoof, mute, participate et antiAfk : les VRAIS fichiers,
// dans un faux navigateur (horloge et minuteurs controles).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '../src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

function env({ hidden = false, pathname = '/chan', search = '', session = {} } = {}) {
  let clock = 1e9;
  let timers = [];
  let id = 0;
  const handlers = {};
  const e = { hidden, videos: [], playerText: '', title: '', sent: [], clicked: [], warns: [], reloads: 0, replaced: null, userPaused: false, activation: true, offline: false, found: {}, session };
  const add = (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); };
  function Document() {}
  Object.defineProperty(Document.prototype, 'hidden', { get: () => e.hidden, configurable: true });
  Document.prototype.hasFocus = () => false;
  const document = new Document();
  Object.assign(document, {
    addEventListener: add,
    removeEventListener: (type, fn) => { handlers[type] = (handlers[type] || []).filter((x) => x !== fn); },
    dispatchEvent: (ev) => { (handlers[ev.type] || []).slice().forEach((fn) => fn(ev)); return true; },
    querySelectorAll: (sel) => (sel === 'video' ? e.videos : sel.includes('preview-card') ? e.cards || [] : []),
    querySelector: (sel) => (sel.includes('stream-title') ? { textContent: e.title } : { textContent: e.playerText })
  });
  function HTMLMediaElement() {}
  HTMLMediaElement.prototype.pause = function () { this.paused = true; };
  class FakeDate extends Date { static now() { return clock; } }
  const g = {
    console, document, Document, HTMLMediaElement, URL, URLSearchParams, Date: FakeDate, Event: class { constructor(type) { this.type = type; } },
    navigator: { get userActivation() { return { hasBeenActive: e.activation }; } },
    location: { pathname, search, reload: () => { e.reloads += 1; }, replace: (u) => { e.replaced = u; } },
    sessionStorage: { getItem: (k) => (k in session ? session[k] : null), setItem: (k, v) => { session[k] = String(v); }, removeItem: (k) => { delete session[k]; } },
    setTimeout: (fn, ms) => { timers.push({ id: ++id, fn, due: clock + (ms || 0) }); return id; },
    clearTimeout: (x) => { timers = timers.filter((q) => q.id !== x); },
    setInterval: () => 0, clearInterval() {},
    chrome: { runtime: { sendMessage: async (m) => { e.sent.push(m); } }, storage: { local: { get: async () => ({ settings: e.settings, campaigns: e.campaigns, farm: e.farm, claims: e.claims }) } } }
  };
  g.window = g; g.self = g;
  const ctx = vm.createContext(g);
  vm.runInContext(read('shared/util.js'), ctx);
  vm.runInContext(read('content/selectors.js'), ctx);
  let tick = null;
  g.TA.log = { info() {}, warn: (m, t) => e.warns.push(t), error: (m, err) => { throw err; } };
  g.TA.dom = {
    subscribe: (cb) => { tick = cb; cb(); return () => { tick = null; }; },
    currentChannel: () => 'chan', isChannelOffline: () => e.offline, isUserPaused: () => e.userPaused,
    findFirst: (sels) => e.found[[].concat(sels)[0]] || null,
    findByText: () => e.found.text || null,
    click: (el) => { if (!el) return false; e.clicked.push(el); return true; }
  };
  return Object.assign(e, {
    g, document, now: () => clock,
    load: (f) => { vm.runInContext(read('content/' + f), ctx); return g.TA.modules; },
    tick: () => tick && tick(),
    fire: (type) => document.dispatchEvent({ type }),
    setHidden: (v) => { e.hidden = v; document.dispatchEvent({ type: 'visibilitychange' }); },
    advance(ms, each) {
      const end = clock + ms;
      for (;;) {
        const x = timers.filter((q) => q.due <= end).sort((a, b) => a.due - b.due)[0];
        if (!x) break;
        timers = timers.filter((q) => q !== x);
        clock = Math.max(clock, x.due);
        if (each) each();
        x.fn();
      }
      clock = end;
    }
  });
}
const video = (o) => ({ paused: false, ended: false, readyState: 4, currentTime: 0, muted: false, isConnected: true, addEventListener() {}, play() { this.paused = false; return Promise.resolve(); }, ...o });
const flush = () => new Promise((r) => setImmediate(r));

(async () => {
// --- reloader ---
{ // titre "TOP #1500" ecrit dans le lecteur en plein ecran, video a l'arret : aucune erreur
  const e = env(); e.title = 'TOP #1500 mondial'; e.playerText = 'chan ' + e.title + ' Rust'; e.videos = [video({ paused: true })];
  e.load('modules/reloader.js').reloader.start(); e.advance(60000);
  assert.strictEqual(e.reloads, 0);
}
{ // vraie erreur, titre qui contient "abonnes" : rechargee quand meme
  const e = env(); e.title = 'Soiree abonnés'; e.playerText = e.title + ' Erreur de réseau #2000';
  e.load('modules/reloader.js').reloader.start(); e.advance(6000);
  assert.strictEqual(e.reloads, 1);
}
{ // texte d'erreur mais image qui avance : jamais ; puis l'image s'arrete sans autre mutation : oui
  const e = env(); const v = video(); e.videos = [v]; e.playerText = 'Error #2000';
  e.load('modules/reloader.js').reloader.start();
  e.advance(120000, () => { v.currentTime += 5; });
  assert.strictEqual(e.reloads, 0, 'une video qui avance n est jamais rechargee');
  e.advance(60000);
  assert.strictEqual(e.reloads, 1, 'l arret qui suit est vu sans mutation du DOM');
}
{ // plafond : un seul avertissement
  const now = 1e9; const e = env({ session: { ta_reload_history: JSON.stringify([now, now, now, now, now]) } }); e.playerText = 'Error #2000';
  e.load('modules/reloader.js').reloader.start(); for (let i = 0; i < 20; i++) e.tick();
  assert.strictEqual(e.reloads, 0); assert.strictEqual(e.warns.length, 1);
}
{ // pause voulue avec un texte d'erreur a l'ecran : pas de rechargement
  const e = env(); e.playerText = 'Error #2000'; e.userPaused = true; e.videos = [video({ paused: true })];
  e.load('modules/reloader.js').reloader.start(); e.advance(60000); assert.strictEqual(e.reloads, 0);
}
// --- tracker : temps compte seulement quand l'image avance ---
{
  const e = env(); const v = video({ readyState: 2, currentTime: 3 }); e.videos = [v];
  e.g.TA.dom.currentGameSlug = () => 'rust';
  let beat = null; e.g.setInterval = (fn, ms) => { if (ms === 60000) beat = fn; return 1; };
  e.load('modules/tracker.js').tracker.start();
  e.advance(60000); beat(); e.advance(60000); v.currentTime = 63; beat();
  assert.deepStrictEqual(e.sent.filter((m) => m.type === 'watch').map((m) => m.seconds), [0, 0, 60]);
}
{ // Onglet de fond, reveille toutes les deux minutes : tout le temps compte, sauf s'il a change de chaine ou s'est arrete
  const e = env(); const v = video({ readyState: 2, currentTime: 0 }); e.videos = [v];
  e.g.TA.dom.currentGameSlug = () => 'rust'; let ch = 'a'; e.g.TA.dom.currentChannel = () => ch;
  let beat = null; e.g.setInterval = (fn, ms) => { if (ms === 60000) beat = fn; return 1; };
  e.load('modules/tracker.js').tracker.start();
  const go = (ms, plays = true) => { e.advance(ms); if (plays) v.currentTime += ms / 1000; beat(); };
  go(120000); go(120000); go(60000); go(8 * 3600e3); ch = 'b'; go(120000); go(120000); go(120000, false); go(120000); go(20000);
  assert.deepStrictEqual(e.sent.filter((m) => m.type === 'watch').map((m) => m.seconds), [0, 60, 120, 60, 120, 60, 120, 0, 60, 20]);
}
// --- keepalive ---
{ // en fond : relancee ; pause voulue : respectee ; premier plan : jamais touchee
  let e = env({ hidden: true }); let v = video({ paused: true }); e.videos = [v];
  e.load('modules/keepalive.js').keepalive.start(); assert.strictEqual(v.paused, false);
  e = env({ hidden: true }); v = video({ paused: true }); e.videos = [v]; e.userPaused = true;
  e.load('modules/keepalive.js').keepalive.start(); assert.strictEqual(v.paused, true, 'pause faite a la main');
  e = env(); v = video({ paused: true }); e.videos = [v];
  e.load('modules/keepalive.js').keepalive.start(); assert.strictEqual(v.paused, true);
}
{ // AbortError : le son reste ; NotAllowedError : coupe, puis rendu au retour
  const failing = (name) => video({ paused: true, n: 0, play() { this.n += 1; if (this.n === 1) return Promise.reject(Object.assign(new Error(name), { name })); this.paused = false; return Promise.resolve(); } });
  let e = env({ hidden: true }); let v = failing('AbortError'); e.videos = [v];
  e.load('modules/keepalive.js').keepalive.start(); await flush(); assert.strictEqual(v.muted, false);
  e = env({ hidden: true }); v = failing('NotAllowedError'); e.videos = [v]; e.activation = false;
  e.load('modules/keepalive.js').keepalive.start(); await flush(); assert.strictEqual(v.muted, true);
  e.setHidden(false); assert.strictEqual(v.muted, true, 'sans geste, Chrome mettrait la video en pause');
  e.activation = true; e.fire('click'); assert.strictEqual(v.muted, false, 'son rendu au premier clic');
}
{ // Chrome met en pause une video muette a chaque rechargement du flux : chaque pause est relancee tout de suite
  const e = env({ hidden: true }); const v = video({ n: 0, isConnected: true, play() { this.n += 1; this.paused = false; return Promise.resolve(); } }); e.videos = [v];
  const mod = e.load('modules/keepalive.js').keepalive; mod.start();
  const pause = () => { v.paused = true; e.document.dispatchEvent({ type: 'pause', target: v }); };
  pause(); e.advance(150); pause(); assert.deepStrictEqual([v.paused, v.n], [false, 2], 'deux pauses a 150 ms');
  for (let i = 0; i < 20; i++) pause();
  assert.deepStrictEqual([v.paused, v.n], [true, 8], 'anti-boucle');
  e.advance(12000); assert.deepStrictEqual([v.paused, v.n], [false, 9], 'relance differee');
  // Retour devant avant la reprise : relancee ; pause voulue ou faite devant : jamais.
  for (const [user, want] of [[false, false], [true, true]]) {
    e.advance(20000); e.hidden = true; v.play = () => Promise.resolve(); pause();
    v.play = function () { this.paused = false; return Promise.resolve(); };
    e.userPaused = user; e.setHidden(false); assert.strictEqual(v.paused, want);
    e.userPaused = false; e.document.dispatchEvent({ type: 'playing', target: v }); v.paused = false;
  }
  e.advance(20000); e.hidden = true; for (let i = 0; i < 12; i++) pause();
  e.setHidden(false); assert.strictEqual(v.paused, false, 'retour devant en pleine rafale');
  pause(); e.setHidden(false); assert.strictEqual(v.paused, true, 'pause au premier plan');
  mod.stop(); e.hidden = true; pause(); assert.strictEqual(v.paused, true, 'anti-pause coupe');
}
{ // Image bloquee onglet cache, donnees en memoire : un petit saut sur place la relance, trois fois au plus
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const go = (o = {}, hidden = true, ranges = [[90, 131]]) => {
    const e = env({ hidden }); let t = 100; const sauts = [];
    const v = video({ readyState: 2, muted: true, seeking: false, buffered: { get length() { return ranges.length; }, start: (i) => ranges[i][0], end: (i) => ranges[i][1] }, ...o });
    Object.defineProperty(v, 'currentTime', { get: () => t, set: (x) => { sauts.push(Math.round((x - t) * 10) / 10); t = x; if (e.repart) v.readyState = 4; } });
    e.videos = [v]; const mod = e.load('modules/keepalive.js').keepalive; mod.start(); const at = e.now();
    return { e, v, mod, sauts, at, joue: (s) => { t += s; }, wait: () => e.document.dispatchEvent({ type: 'waiting', target: v }), temps: () => e.document.dispatchEvent({ type: 'timeupdate', target: v }) };
  };
  // Le saut vient a 8 s, pas avant ; il fait repartir l'image : un seul, note avec l'heure de la reprise.
  let g = go(); g.e.repart = true; assert.strictEqual(g.mod.status(), null);
  g.e.advance(7999); assert.deepStrictEqual(g.sauts, []); g.e.advance(1); g.v.readyState = 2; g.e.tick(); assert.deepStrictEqual(g.sauts, [0.1], 'pas deux sauts de suite'); g.v.readyState = 4;
  assert.deepStrictEqual(plain(g.mod.status()), { at: g.at + 8000, ch: 'chan', n: 1, last: g.at + 8000, hole: 0 }); g.e.advance(2000); g.joue(10); g.temps(); assert.strictEqual(g.mod.status().back, undefined, 'dix secondes ne suffisent pas'); g.joue(0.5); g.temps();
  assert.deepStrictEqual(plain(g.mod.status()), { at: g.at + 8000, ch: 'chan', n: 1, last: g.at + 8000, hole: 0, back: g.at + 10000 }); g.e.advance(60000); assert.deepStrictEqual(g.sauts, [0.1]);
  // Nouvel arret plus tard, signale par 'waiting' : nouveau deblocage.
  g.v.readyState = 2; g.joue(5); g.wait(); g.e.advance(8000); assert.deepStrictEqual(g.sauts, [0.1, 0.1]); assert.strictEqual(g.mod.status().at, g.at + 78000);
  // Rien n'y fait : trois essais, une seule note, sans heure de reprise ; affichee, elle repart sans nous.
  g = go(); for (let i = 0; i < 9; i++) g.e.advance(8000); assert.deepStrictEqual(g.sauts, [0.1, 0.1, 0.1]); assert.deepStrictEqual(plain(g.mod.status()), { at: g.at + 8000, ch: 'chan', n: 3, last: g.at + 24000, hole: 0 });
  g.e.setHidden(false); g.v.readyState = 4; g.joue(30); g.e.setHidden(true); g.e.tick(); assert.strictEqual(g.mod.status().back, undefined);
  // Derniere position relevee un peu avant l'arret : nos sauts ne passent ni pour une reprise, ni pour une lecture.
  for (const ecart of [0.5, 0.75, 0.95, 1]) {
    g = go(); const lit = (sure) => !!g.e.g.TAUtil.playingVideo([g.v], g.e.now(), sure); g.joue(ecart); assert.strictEqual(lit(), true);
    for (let i = 0; i < 9; i++) { g.e.advance(8000); g.e.tick(); g.temps(); assert.deepStrictEqual([lit(), lit(true)], [false, false], ecart + ' s, tour ' + i); }
    assert.deepStrictEqual([g.sauts, g.mod.status().n, g.mod.status().back], [[0.1, 0.1, 0.1], 3, undefined], ecart + ' s');
    g.v.readyState = 4; g.joue(9.5); g.temps(); assert.deepStrictEqual([lit(), g.mod.status().back], [false, undefined]); g.joue(1); g.temps(); assert.deepStrictEqual([lit(), g.mod.status().back], [true, g.e.now()]);
    g.joue(-1); assert.strictEqual(lit(), true, 'position deja vue, apres la reprise');
  }
  // Onglet devant : l'heure qui avance n'est pas a mettre a notre compte. Etat qui change : les 8 s repartent.
  g = go(); g.e.advance(8000); g.v.readyState = 4; g.joue(15); g.e.hidden = false; g.temps(); assert.strictEqual(g.mod.status().back, undefined);
  g = go(); g.e.advance(4000); g.v.seeking = true; g.e.tick(); g.v.seeking = false; g.e.advance(4000); g.e.tick(); g.e.advance(3999); assert.deepStrictEqual(g.sauts, []); g.e.tick(); g.e.advance(8000); assert.deepStrictEqual(g.sauts, [0.1]);
  // Flux recharge depuis le debut : pas une reprise.
  g = go(); g.e.advance(8000); g.joue(-90); g.e.tick(); assert.strictEqual(g.mod.status().back, undefined);
  // Jamais : image qui avance, en pause voulue, finie, en plein saut, sans donnees devant elle (fin de la memoire ou trou), onglet devant.
  const jamais = (x, nom) => { for (let i = 0; i < 6; i++) { x.e.advance(8000); x.e.tick(); } assert.deepStrictEqual(x.sauts, [], nom); };
  jamais(go({ readyState: 4 }), 'prete'); jamais(go({ readyState: 1 }), 'sans image'); jamais(go({ ended: true }), 'finie'); jamais(go({ seeking: true }), 'en plein saut');
  jamais(go({}, true, [[90, 102.9]]), 'trop peu de donnees'); jamais(go({}, true, [[90, 100], [130.1, 200]]), 'trou de plus de 30 s'); jamais(go({}, true, [[90, 100.6], [101, 200]]), 'pas encore au bord du trou'); jamais(go({}, true, [[90, 100], [100.3, 103.2]]), 'trop peu de donnees apres le trou'); jamais(go({}, true, []), 'rien en memoire'); jamais(go({}, true, [[130.1, 200]]), 'donnees trop loin');
  // Au bord d'un petit trou : l'image passe de l'autre cote, pas plus loin.
  g = go({}, true, [[10, 40], [90, 100], [100.3, 131]]); g.e.repart = true; g.e.advance(7999); assert.deepStrictEqual(g.sauts, []); g.e.advance(1); assert.deepStrictEqual([g.sauts, g.mod.status().hole, g.mod.status().n], [[0.4], 0.3, 1]); g.joue(11); g.temps(); assert.ok(g.mod.status().back);
  // Grands trous releves le 01/01/2027 a 13 h 48 et 15 h 12 : de morceau en morceau, rien de ce qui est en memoire n'est passe.
  for (const [r, lu, sauts] of [[[[69.86, 100.05], [108.43, 110.38], [122.43, 311.88]], [1.85, 30], [8.5, 12.2]], [[[84, 99.97], [106.02, 109.97], [126.01, 129.97], [138.02, 143.97]], [3.85, 3.86, 5.85], [6.1, 16.1, 8.2]]]) {
    g = go({}, true, r); for (const s of lu) { g.e.advance(7999); g.e.advance(1); g.joue(s); g.temps(); g.e.tick(); } for (let i = 0; i < 4; i++) { g.e.advance(8000); g.e.tick(); }
    assert.deepStrictEqual(g.sauts.slice(0, sauts.length), sauts);
  }
  // Plus de trous que d'essais : chacun est passe, tant que l'image relit entre deux. Immobile au bord : trois essais, pas plus.
  g = go({}, true, [[84, 100], [106, 110], [120, 124], [130, 136], [142, 300]]); for (const s of [3.9, 3.9, 5.9, 2]) { g.e.advance(8000); g.joue(s); g.temps(); g.e.tick(); } assert.deepStrictEqual(g.sauts, [6.1, 10.1, 6.1, 6.1]);
  g = go({}, true, [[90, 100], [106, 200]]); for (let i = 0; i < 9; i++) { g.e.advance(8000); g.e.tick(); } assert.deepStrictEqual(g.sauts, [6.1, 0.1, 0.1]);
  // Le lecteur revient chaque fois au bord du trou : trois essais, pas une boucle.
  g = go({}, true, [[90, 100], [106, 200]]); for (let i = 0; i < 9; i++) { g.e.advance(8000); if (g.sauts.length > i) g.joue(-6.1); g.temps(); g.e.tick(); } assert.strictEqual(g.sauts.length, 3);
  // Miette entre deux trous : passee avec eux ; 1 s pleine : lue.
  for (const [r, s] of [[[[90, 100], [100.3, 101.2], [101.5, 200]], 1.6], [[[90, 100], [100.3, 101.3], [101.5, 200]], 0.4], [[[90, 100], [130, 200]], 30.1]]) { g = go({}, true, r); g.e.advance(8000); assert.strictEqual(g.sauts[0], s); }
  for (const r of [[[90, 100.5], [102, 131]], [[101.9, 131]]]) { g = go({}, true, r); g.e.advance(8000); assert.strictEqual(g.sauts.length, 1); }
  // Pour la trace : dernier passage, essais, raison du refus.
  const vu = (x) => plain(x.mod.look([x.v, {}])); g = go({}, true, [[90, 101]]); g.e.advance(5000); assert.deepStrictEqual(vu(g), ['5 0 donnees', '-']); g.e.userPaused = true; g.v.paused = true; g.e.tick(); assert.deepStrictEqual(vu(g), ['0 0 pause', '-']);
  for (const [o, r] of [[{}, '0 0'], [{ ended: true }, '0 0 finie'], [{ seeking: true }, '0 0 saut'], [{ readyState: 3 }, '0 0 prete 3']]) assert.strictEqual(vu(go(o))[0], r);
  g = go(); for (let i = 0; i < 9; i++) { g.e.advance(8000); g.e.tick(); } assert.strictEqual(vu(g)[0], '0 3 max'); jamais(go({}, false), 'onglet devant');
  g = go({ play() { return Promise.resolve(); } }); g.v.paused = true; jamais(g, 'en pause');
  g = go({}, true, [[0, 50], [90, 103]]); g.e.advance(8000); assert.deepStrictEqual(g.sauts, [0.1], 'deuxieme morceau, 3 s d avance');
  g = go(); for (let i = 0; i < 20; i++) { g.e.advance(4000); g.joue(3); g.e.tick(); } assert.deepStrictEqual(g.sauts, [], 'lente, mais elle avance');
  // Module arrete : plus rien, meme avec un controle en attente.
  g = go(); g.mod.stop(); g.e.advance(20000); g.wait(); g.e.advance(20000); assert.deepStrictEqual(g.sauts, []);
  g = go(); g.e.advance(8000); g.mod.stop(); g.joue(15); g.temps(); assert.strictEqual(g.mod.status().back, undefined);
  g.mod.start(); assert.strictEqual(g.mod.status().back, undefined, 'repartie pendant que le module etait coupe');
  // Repart un instant puis recale : trois essais en tout, jamais une lecture ni une reprise.
  g = go({}, true, [[90, 400]]); for (let i = 0; i < 9; i++) { g.e.advance(8000); g.joue(1.5); g.temps(); g.e.tick(); assert.ok(i > 4 || !g.e.g.TAUtil.playingVideo([g.v], g.e.now())); } assert.strictEqual(g.sauts.length, 3);
  // Affichee apres un saut rate : en lecture des qu'elle repart, sans attendre.
  g = go(); const lue = () => !!g.e.g.TAUtil.playingVideo([g.v], g.e.now()); g.e.advance(8000); assert.strictEqual(lue(), false); g.e.setHidden(false); g.v.readyState = 4; g.joue(1); assert.strictEqual(lue(), true);
}
// --- spoof (monde de la page) ---
{
  const e = env({ hidden: true }); e.load('spoof.js');
  const v = new e.g.HTMLMediaElement(); v.paused = false;
  assert.strictEqual(e.document.hidden, false); v.pause(); assert.strictEqual(v.paused, false, 'actif par defaut');
  e.fire('ta-spoof-pause-off'); v.pause(); assert.strictEqual(v.paused, true, 'anti-pause coupe : la page peut mettre en pause');
  assert.strictEqual(e.document.hidden, false, 'la visibilite ne depend que de l interrupteur general');
  e.fire('ta-spoof-visible-off');
  assert.strictEqual(e.document.hidden, true); assert.strictEqual(e.document.visibilityState, 'hidden'); assert.strictEqual(e.document.hasFocus(), false);
  e.fire('ta-spoof-visible-on'); assert.strictEqual(e.document.hidden, false);
}
// --- mute ---
{
  const e = env(); const m = e.load('modules/mute.js').mute; m.start(); e.setHidden(true); e.setHidden(false); m.stop();
  assert.deepStrictEqual(e.sent.map((x) => x.hidden), [false, true, false, false]);
}
// --- participate ---
{
  const link = (href) => ({ getAttribute: () => href });
  let e = env({ pathname: '/directory/category/rust', search: '?tawatch=1' });
  e.cards = [link('/SomeChan')]; e.load('modules/participate.js').participate.start();
  assert.strictEqual(e.replaced, 'https://www.twitch.tv/somechan');
  e = env({ pathname: '/directory/category/rust' }); e.cards = [link('/somechan')];
  e.load('modules/participate.js').participate.start(); assert.strictEqual(e.replaced, null, 'jamais sans la demande du popup');
  e = env({ pathname: '/directory/category/rust', search: '?tawatch=1' }); e.cards = [link('/a b/../x')];
  e.load('modules/participate.js').participate.start(); assert.strictEqual(e.replaced, null, 'lien inattendu ignore');
  // Jeux suivis : resultat rendu au service worker, chaines deja essayees sautees.
  const go = (o) => { e = env(o); e.cards = o.cards || []; e.load('modules/participate.js').participate.start(); return e; };
  const picks = () => e.sent.map((m) => [m.type, m.channel, m.slug]);
  go({ pathname: '/directory/category/rust', search: '?filter=drops&tawatch=1&taskip=un,deux&tatok=7', cards: [link('/un'), link('/deux'), link('/trois')] });
  assert.strictEqual(e.replaced, 'https://www.twitch.tv/trois'); assert.deepStrictEqual(picks(), [['farmPick', 'trois', 'rust']]); assert.strictEqual(e.sent[0].tok, '7');
  assert.deepStrictEqual(e.session, { ta_farm: '1' }, 'une seule bascule par demande ; onglet du farm marque');
  // Campagne reservee : une de ses chaines, pas la premiere de l'annuaire. Absente d'un annuaire court : personne ; d'un long : la premiere en direct.
  const res = '?filter=drops&tawatch=1&tachan=ami,amie&tatok=3'; const many = (n) => Array.from({ length: n }, (_, i) => link('/autre' + i));
  go({ pathname: '/directory/category/rust', search: res, cards: [link('/un'), link('/amie')] }); assert.strictEqual(e.replaced, 'https://www.twitch.tv/amie');
  go({ pathname: '/directory/category/rust', search: res, cards: many(5) }); assert.deepStrictEqual(picks(), []); e.advance(6000); assert.deepStrictEqual(picks(), [['farmPick', '', 'rust']]); assert.strictEqual(e.replaced, null);
  e.advance(200000); assert.strictEqual(picks().length, 1);
  go({ pathname: '/directory/category/rust', search: res, cards: many(30) }); e.advance(6000); assert.deepStrictEqual(picks(), [['farmPick', 'ami', 'rust']]);
  go({ pathname: '/directory/game/Rust', search: res }); Object.assign(e.g.location, { pathname: '/directory/category/rust', search: '' }); e.tick();
  assert.strictEqual(e.replaced, 'https://www.twitch.tv/directory/category/rust?filter=drops&tawatch=1&tachan=ami,amie&tatok=3');
  // Titre du jeu affiche et aucune carte pendant 60 s : personne en direct.
  go({ pathname: '/directory/category/rust', search: '?filter=drops&tawatch=1' });
  e.advance(59000); assert.deepStrictEqual(picks(), []); e.advance(2000); assert.deepStrictEqual(picks(), [['farmPick', '', 'rust']]);
  e.advance(200000); assert.strictEqual(picks().length, 1, 'un seul resultat');
  // L'utilisateur a emmene l'onglet ailleurs : rien n'est annonce, et la demande est oubliee.
  go({ pathname: '/directory/category/rust', search: '?filter=drops&tawatch=1' }); e.g.location.pathname = '/ami'; e.advance(125000);
  assert.deepStrictEqual(picks(), []); assert.deepStrictEqual(e.session, {});
  // Adresse par nom : le filtre perdu par la redirection de Twitch est remis avant de choisir.
  go({ pathname: '/directory/game/Rust', search: '?filter=drops&tawatch=1&taskip=un&tatok=8', cards: [link('/sansdrops')] });
  assert.strictEqual(e.replaced, null, 'redirection en cours');
  Object.assign(e.g.location, { pathname: '/directory/category/rust', search: '' }); e.tick();
  assert.strictEqual(e.replaced, 'https://www.twitch.tv/directory/category/rust?filter=drops&tawatch=1&taskip=un&tatok=8'); assert.deepStrictEqual(picks(), []);
  // Twitch a devine un autre jeu : aucune chaine ouverte. Titre pas encore affiche : on attend.
  const land = (name, slug, title) => {
    go({ pathname: '/directory/game/' + encodeURIComponent(name), search: '?filter=drops&tawatch=1&tatok=9', cards: [link('/autre')] });
    const h1 = { textContent: '' }; const q = e.g.document.querySelector; e.g.document.querySelector = (s) => (s === 'main h1' ? h1 : q(s));
    Object.assign(e.g.location, { pathname: '/directory/category/' + slug, search: '' }); e.tick(); const before = e.replaced; h1.textContent = title; e.tick(); return before;
  };
  land('CS2', 'carrot-slime-2', 'Carrot Slime 2'); assert.strictEqual(e.replaced, null); assert.deepStrictEqual(picks(), [['farmPick', '', '']], 'adresse du mauvais jeu jamais retenue');
  assert.strictEqual(land('原神', 'genshin-impact', '原神'), null); assert.ok(e.replaced.includes('/category/genshin-impact?filter=drops'));
  assert.ok(land('Diablo', 'diablo-1', '').includes('/category/diablo-1?filter=drops'), 'numero ajoute par Twitch');
}
// --- campaigns (page) : la liste est lue dans la prop React, sans clic ---
{
  const camp = (o) => ({ id: 'a', name: 'Rustmas', status: 'ACTIVE', startAt: '2026-12-09T19:00:00Z', endAt: '2027-01-07T18:59:59Z', game: { displayName: 'Rust' },
    timeBasedDrops: [{ id: 'd1', requiredMinutesWatched: 60, requiredSubs: 0, requiredTurboSubs: 0 }, { id: 'd2', requiredMinutesWatched: 0, requiredSubs: 1 }], ...o });
  const card = (campaigns) => ({ __reactFiber$x: { memoizedProps: {}, return: { memoizedProps: null, return: { memoizedProps: { campaigns } } } } });
  const e = env({ pathname: '/drops/campaigns' });
  e.g.CustomEvent = class { constructor(type, o) { this.type = type; this.detail = o.detail; } };
  let cards = [{ __reactFiber$x: { memoizedProps: { campaigns: ['autre chose'] } } }, {}];
  e.document.querySelectorAll = () => cards;
  let polls = null; e.g.setInterval = (fn) => { polls = fn; return 1; };
  e.g.TA.dom.isSignedOut = () => false;
  e.load('campaigns.js'); const m = e.load('modules/campaigns.js').campaigns;
  m.start(); assert.deepStrictEqual(e.sent, [], 'rien de reconnu : rien n est envoye');
  const open = [camp({ self: { isAccountConnected: false }, accountLinkURL: 'https://jeu.example/relier' }), camp({ id: 'b', status: 'EXPIRED' }), camp({ id: 'c', self: { isAccountConnected: true }, accountLinkURL: 'https://jeu.example/relier' })];
  cards = [card(open), card(open)]; polls(); await flush();
  assert.strictEqual(e.sent[0].list.splice(1).map((x) => x.id + ' ' + ('link' in x)).join(), 'c false', 'compte relie');
  assert.strictEqual(e.sent[0].list[0].link, 'https://jeu.example/relier', 'compte a relier'); delete e.sent[0].list[0].link;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(e.sent)), [{ type: 'campaigns', list: [{ id: 'a', name: 'Rustmas', game: 'Rust', start: Date.UTC(2026, 11, 9, 19), end: Date.UTC(2027, 0, 7, 18, 59, 59), drops: [[60, 0, 'd1'], [0, 1, 'd2']] }] }]);
  // Jeux suivis : dans l'onglet de lecture en arriere-plan, la carte du jeu est depliee, ses chaines lues, puis elle est refermee.
  const page = (o) => {
    const p = env({ pathname: '/drops/campaigns', hidden: o.hidden !== false }); p.settings = { autoFarm: true, games: o.games || ['rust'] }; p.campaigns = o.known && { list: o.known }; p.farm = o.farm; p.g.CustomEvent = e.g.CustomEvent; p.g.TA.dom.isSignedOut = () => false;
    let ticks = []; p.g.setInterval = (fn) => ticks.push(fn); p.g.clearInterval = (i) => { ticks[i - 1] = null; }; p.poll = async (n) => { for (let i = 0; i < n; i++) { ticks.forEach((f) => f && f()); p.advance(o.slow || 0); await flush(); } };
    const at = { startAt: '1970-01-02T00:00:00Z' }; const camps = [camp(at), camp({ ...at, id: 'b' }), camp({ ...at, id: 'z', game: { displayName: o.absent ? 'Absent' : 'Palia' } }), ...(o.more ? [camp({ ...at, id: 'y', game: { displayName: 'Zelda' } })] : [])]; p.clicks = [];
    const make = (game, ids) => {
      const b = { ...card(camps), open: false, click() { b.open = !b.open; p.clicks.push(game); }, querySelectorAll: () => [{ textContent: game }] };
      const row = (id) => ({ __reactFiber$x: { memoizedProps: { channels: o.chans[id], timeBasedDrops: o.drops || [] }, return: { memoizedProps: {}, return: { memoizedProps: { dropID: id } } } } });
      b.parentElement = { parentElement: null, querySelectorAll: (s) => (s === '*' ? (b.open && !o.mute ? ids.map(row) : []) : [b]) };
      return b;
    };
    const all = [make('Rust', ['a', 'b']), make('Palia', ['z']), make('Zelda', ['y'])];
    p.document.querySelectorAll = (s) => (s.includes('"false"') ? all.filter((b) => !b.open) : all);
    p.load('campaigns.js'); p.load('modules/campaigns.js').campaigns.start(); return p;
  };
  const chans = { a: [], b: [{ name: 'un' }, { name: 'Deux' }], z: [], y: [] };
  const got = (p) => p.sent.map((x) => x.list.map((y) => `${y.id} ${y.chans && y.chans.join()}`).join(' ; '));
  let p = page({ chans }); await p.poll(6);
  assert.deepStrictEqual(got(p), ['a  ; b un,Deux ; z undefined']); assert.deepStrictEqual(p.clicks, ['Rust', 'Rust'], 'jeu suivi seulement, refermee');
  p = page({ chans, hidden: false }); await p.poll(6); assert.deepStrictEqual(p.clicks, [], 'jamais sous les yeux de l utilisateur'); assert.strictEqual(p.sent.length, 1);
  p = page({ chans, mute: true }); await p.poll(20); assert.deepStrictEqual(got(p), ['a undefined ; b undefined ; z undefined'], 'detail illisible : la liste part quand meme');
  p = page({ chans, slow: 26000, more: true, games: ['Rust', 'Palia', 'Zelda'] }); await p.poll(6); assert.deepStrictEqual(got(p), ['a  ; b un,Deux ; z  ; y undefined'], 'trop lent : ce qui est lu part quand meme');
  p = page({ chans, drops: [{ id: 'd1', startAt: '1970-01-03T00:00:00Z', benefitEdges: [{ benefit: { id: 'b1' } }], preconditionDrops: null }, { id: 'd2', startAt: '1970-01-03T00:00:00Z', benefitEdges: null, preconditionDrops: [{ id: 'd1' }] }] }); await p.poll(6);
  assert.strictEqual(JSON.stringify(p.sent[0].list[0].proof), JSON.stringify([['d1', 172800000, ['b1'], 0], ['d2', 172800000, [], 1]]));
  // Pas le temps de tout lire : les jeux dont les chaines ne sont pas encore connues passent d'abord (Albion Online, dernier de la page, n'etait jamais lu).
  p = page({ chans, slow: 26000, more: true, games: ['Rust', 'Palia', 'Zelda'], known: [{ id: 'a', chans: [] }, { id: 'b', chans: ['un'] }, { id: 'z' }] }); await p.poll(6);
  assert.deepStrictEqual([...new Set(p.clicks)], ['Palia', 'Zelda']); assert.deepStrictEqual(got(p), ['a undefined ; b undefined ; z  ; y ']);
  assert.strictEqual(p.sent[0].list.map((c) => !!c.asked).join(), 'false,false,true,true', 'le service worker sait lesquelles ont ete depliees');
  // Ensuite, les moins recemment depliees d'abord, lisibles ou non : a la longue, toutes sont relues.
  p = page({ chans, slow: 26000, more: true, games: ['Rust', 'Palia', 'Zelda'], known: [{ id: 'a', chans: [], readAt: 9 }, { id: 'b', chans: ['un'], readAt: 9 }, { id: 'z', chans: [], readAt: 7 }, { id: 'y', readAt: 5 }] }); await p.poll(6);
  assert.deepStrictEqual([...new Set(p.clicks)], ['Zelda', 'Palia']);
  // Celle que le farm attend d'abord ; coupee par le delai, elle n'est pas notee ; absente de la page, elle l'est.
  for (const [age, first] of [[60000, 'Zelda'], [600000, 'Rust']]) {
    p = page({ chans, slow: 26000, more: true, games: ['Rust', 'Palia', 'Zelda'], farm: { chansAt: { y: e.now() - age } } }); await p.poll(6); assert.strictEqual(p.clicks[0], first);
  }
  p = page({ chans, slow: 51000, mute: true }); await p.poll(6); assert.ok(p.sent[0].list.every((c) => !c.asked), 'coupee par le delai : elle repassera la premiere');
  p = page({ chans, more: true, games: ['Rust', 'Absent'], absent: true }); await p.poll(8); assert.strictEqual(p.sent[0].list.map((c) => !!c.asked).join(), 'true,true,true,false', 'carte absente : essayee');
  p = page({ chans, mute: true }); await p.poll(20); assert.strictEqual(p.sent[0].list.map((c) => !!c.asked).join(), 'true,true,false', 'depliee mais illisible : ne repasse pas toujours la premiere');
  // Sans compte connecte.
  const f = env({ pathname: '/drops/campaigns' }); f.g.TA.dom.isSignedOut = () => true;
  f.load('modules/campaigns.js').campaigns.start(); f.advance(21000);
  assert.strictEqual(JSON.stringify(f.sent), '[{"type":"campaigns","login":true}]');
  // Page Inventaire : recompenses obtenues, une seule fois tant que rien ne change, et pas pendant le chargement.
  const v = env({ pathname: '/drops/inventory' }); v.g.CustomEvent = e.g.CustomEvent; v.g.setInterval = (fn) => { polls = fn; return 1; };
  const props = { loading: true, earnedDropRewards: [] }; v.document.querySelectorAll = () => [{}, { __reactFiber$x: { memoizedProps: null, return: { memoizedProps: props } } }];
  v.load('campaigns.js'); v.load('modules/campaigns.js').campaigns.start(); polls(); assert.deepStrictEqual(v.sent, []);
  Object.assign(props, { loading: false, earnedDropRewards: [{ group: { id: 'd1' }, status: 'CLAIMED' }, { group: { id: 'd1' } }, { group: null }, { group: { id: 'd2' }, status: 'CLAIMABLE' }] });
  polls(); polls(); assert.strictEqual(JSON.stringify(v.sent), '[{"type":"earned","ids":["d1","d2"]}]');
  // Le compte connecte accompagne la liste.
  v.document.cookie = 'a=1; login=valentin; b=2'; props.earnedDropRewards = [{ group: { id: 'd3' } }]; polls();
  assert.strictEqual(JSON.stringify(v.sent[1]), '{"type":"earned","ids":["d3"],"who":"valentin"}');
  // Une barre deja pleine ou reclamee dans les campagnes en cours : rien a regarder non plus.
  const q = env({ pathname: '/drops/inventory' }); q.g.CustomEvent = e.g.CustomEvent; q.g.setInterval = (fn) => { polls = fn; return 1; };
  const drop = (id, cur, claimed) => ({ id, requiredMinutesWatched: 60, self: { currentMinutesWatched: cur, isClaimed: claimed } });
  const inv = { loading: false, earnedDropRewards: [], dropCampaignsInProgress: [{ timeBasedDrops: [drop('plein', 60, false), drop('pris', 0, true), drop('avance', 59, false), { id: 'muet', requiredMinutesWatched: 60 }] }] };
  q.document.querySelectorAll = () => [{ __reactFiber$x: { memoizedProps: inv } }];
  q.load('campaigns.js'); q.load('modules/campaigns.js').campaigns.start(); polls(); await flush();
  assert.strictEqual(JSON.stringify(q.sent), '[{"type":"earned","ids":["plein","pris"],"not":["avance"]}]');
  // Objets obtenus : la suite est demandee jusqu'au debut de la plus ancienne campagne ouverte d'un jeu suivi,
  // jamais sous les yeux de l'utilisateur.
  const claimsPage = async ({ hidden = true, claims, games = ['Rust'], activation = true, ticks: n = 8 } = {}) => {
    const p = env({ pathname: '/drops/inventory', hidden }); p.activation = activation; p.observer = null;
    p.g.MutationObserver = class { constructor(fn) { this.fn = fn; } observe() { p.observer = this.fn; } disconnect() { p.observer = null; } }; p.g.CustomEvent = e.g.CustomEvent;
    const ticks = []; p.g.setInterval = (fn) => ticks.push(fn); p.g.clearInterval = (i) => { ticks[i - 1] = null; };
    const at = (n) => p.now() - (30 - n) * 1e6; const day = (n) => new Date(at(n)).toISOString();   // l'horloge du faux environnement
    const props = { loading: false, hasMore: true, loadingMore: false, dropAwards: [{ id: 'r30', lastAwardedAt: day(30) }], pages: 0,
      onLoadMore() { props.pages++; const n = 30 - 10 * props.pages; props.dropAwards = [...props.dropAwards, { id: 'r' + n, lastAwardedAt: day(n) }]; } };
    p.document.querySelectorAll = () => [{ __reactFiber$x: { memoizedProps: props } }];
    p.document.getElementsByTagName = () => ({ get length() { return props.dropAwards.length; } });
    p.settings = { autoFarm: true, games }; p.claims = claims && { from: at(claims.from), newest: at(claims.newest) };
    p.campaigns = { list: [{ game: 'Rust', start: at(12), end: p.now() + 1e9 }, { game: 'Autre', start: at(1), end: p.now() + 1e9 }] };
    p.load('spoof.js'); p.load('campaigns.js'); p.load('modules/campaigns.js').campaigns.start(); await flush();   // spoof.js passe avant, comme dans Chrome
    if (!n && ticks.length) ticks[ticks.length - 1] && ticks[ticks.length - 1]();   // un seul reveil, comme une fois par minute
    for (let i = 0; i < n; i++) { ticks.forEach((f) => f && f()); await flush(); }
    await flush();
    return { p, props, got: p.sent.filter((m) => m.type === 'claims') };
  };
  let cl = await claimsPage();
  assert.strictEqual(cl.props.pages, 2, 'jusqu au 10, avant le debut du 12');
  assert.strictEqual(cl.got[cl.got.length - 1].list.map((x) => x[0]).join(), 'r30,r20,r10'); assert.strictEqual(cl.got[0].all, false);
  cl = await claimsPage({ claims: { from: 1, newest: 25 } }); assert.strictEqual(cl.props.pages, 1, 'deja lu avant : jusqu au raccord');
  // Onglet visible et deja touche (Chrome garde cette marque d'un rechargement a l'autre) : on lit quand meme.
  cl = await claimsPage({ hidden: false }); assert.strictEqual(cl.props.pages, 2);
  assert.strictEqual(cl.got[0].hidden, false, 'la trace dit dans quel etat etait l onglet'); assert.strictEqual(cl.got[cl.got.length - 1].pages, 2);
  cl = await claimsPage({ games: ['Palia'] }); assert.strictEqual(cl.got.length, 0);
  // Onglet que Chrome ne reveille qu'une fois par minute : la suite avance des que la page s'allonge, sans minuterie.
  cl = await claimsPage({ ticks: 0 }); assert.strictEqual(cl.props.pages, 1, 'la premiere tranche, puis la suivante demandee');
  for (let i = 0; i < 6; i++) { if (cl.p.observer) cl.p.observer(); await flush(); }
  assert.strictEqual(cl.props.pages, 2); assert.strictEqual(cl.p.sent.filter((m) => m.type === 'claims').pop().list.length, 3); assert.strictEqual(cl.p.observer, null, 'fini : plus rien n est surveille');
  // Page Inventaire bien remplie : la liste des recompenses vient APRES toutes les campagnes en cours
  // (mesure du 31/12/2026 chez Valentin : 3337 blocs, la liste au bloc 3304). Elle n'etait plus lue depuis la veille.
  const long = env({ pathname: '/drops/inventory' }); long.g.CustomEvent = e.g.CustomEvent; long.g.setInterval = (fn) => { polls = fn; return 1; };
  const blocks = Array.from({ length: 3337 }, () => ({})); blocks[3304] = { __reactFiber$x: { memoizedProps: null, return: { memoizedProps: { loading: false, earnedDropRewards: [{ group: { id: 'd3' } }] } } } };
  long.document.querySelectorAll = () => blocks;
  long.load('campaigns.js'); long.load('modules/campaigns.js').campaigns.start(); polls();
  assert.strictEqual(JSON.stringify(long.sent), '[{"type":"earned","ids":["d3"]}]', 'liste lue meme loin dans la page');
}
// --- antiAfk ---
{
  const e = env(); const S = e.g.TA.selectors; e.found[S.matureAccept[0]] = { id: 'mature' };
  e.load('modules/antiAfk.js').antiAfk.start(); assert.deepStrictEqual(e.clicked.map((x) => x.id), ['mature']);
  delete e.found[S.matureAccept[0]]; e.found.text = { id: 'still' }; e.tick();
  assert.deepStrictEqual(e.clicked.map((x) => x.id), ['mature', 'still']);
}
console.log('OK modules');
})().catch((e) => { console.error(e); process.exit(1); });
