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
    querySelectorAll: (sel) => (sel === 'video' ? e.videos : []),
    querySelector: (sel) => (sel.includes('stream-title') ? { textContent: e.title } : { textContent: e.playerText })
  });
  function HTMLMediaElement() {}
  HTMLMediaElement.prototype.pause = function () { this.paused = true; };
  class FakeDate extends Date { static now() { return clock; } }
  const g = {
    console, document, Document, HTMLMediaElement, URL, Date: FakeDate, Event: class { constructor(type) { this.type = type; } },
    navigator: { get userActivation() { return { hasBeenActive: e.activation }; } },
    location: { pathname, search, reload: () => { e.reloads += 1; }, replace: (u) => { e.replaced = u; } },
    sessionStorage: { getItem: (k) => (k in session ? session[k] : null), setItem: (k, v) => { session[k] = String(v); }, removeItem: (k) => { delete session[k]; } },
    setTimeout: (fn, ms) => { timers.push({ id: ++id, fn, due: clock + (ms || 0) }); return id; },
    clearTimeout: (x) => { timers = timers.filter((q) => q.id !== x); },
    setInterval: () => 0, clearInterval() {},
    chrome: { runtime: { sendMessage: async (m) => { e.sent.push(m); } } }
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
    g, document,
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
  const P = e.g.TA.selectors.directoryChannelLink[0];
  e.found[P] = link('/SomeChan'); e.load('modules/participate.js').participate.start();
  assert.strictEqual(e.replaced, 'https://www.twitch.tv/somechan');
  e = env({ pathname: '/directory/category/rust' }); e.found[P] = link('/somechan');
  e.load('modules/participate.js').participate.start(); assert.strictEqual(e.replaced, null, 'jamais sans la demande du popup');
  e = env({ pathname: '/directory/category/rust', search: '?tawatch=1' }); e.found[P] = link('/a b/../x');
  e.load('modules/participate.js').participate.start(); assert.strictEqual(e.replaced, null, 'lien inattendu ignore');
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
