// Tests de content.js (reglages -> modules, signaux a spoof.js, etat pour le popup) et de la partie
// d'observer.js qui reconnait une pause voulue. Les VRAIS fichiers, dans une fausse page.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');

function page({ settings, pathname = '/chan', hidden = false } = {}) {
  let clock = 1e9;
  const on = {};
  const signals = [];
  const p = { hidden, videos: [], log: [], refreshed: 0 };
  let onMessage = null;
  let onChanged = null;
  class FakeDate extends Date { static now() { return clock; } }
  const g = {
    console, Date: FakeDate, URL, Event: class { constructor(type) { this.type = type; } },
    MutationObserver: class { observe() {} disconnect() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    getComputedStyle: () => ({}),
    location: { pathname, href: 'https://www.twitch.tv' + pathname },
    document: {
      get hidden() { return p.hidden; }, body: { textContent: '' }, documentElement: {},
      addEventListener: (type, fn) => { (on[type] = on[type] || []).push(fn); }, removeEventListener() {},
      dispatchEvent: (e) => { signals.push(e.type); return true; },
      querySelector: () => null, querySelectorAll: (s) => (s === 'video' ? p.videos : [])
    },
    chrome: {
      storage: { local: { get: async () => ({ settings }) }, onChanged: { addListener: (fn) => { onChanged = fn; } } },
      runtime: { sendMessage: async () => {}, onMessage: { addListener: (fn) => { onMessage = fn; } } }
    }
  };
  g.window = g; g.self = g;
  const ctx = vm.createContext(g);
  ['shared/util.js', 'content/selectors.js', 'content/observer.js'].forEach((f) => vm.runInContext(read(f), ctx));
  g.TA.log = { info() {}, warn() {}, error: (m, e) => { throw e; } };
  const mod = (id, settingKey, more) => ({ id, settingKey, start: () => p.log.push('+' + id), stop: () => p.log.push('-' + id), ...more });
  g.TA.modules = {
    points: mod('points', 'points'), keepalive: mod('keepalive', 'keepAlive'),
    drops: mod('drops', 'drops', { refreshSoon: () => { p.refreshed += 1; } }),
    participate: mod('participate', 'participate', { ignoreMaster: true })
  };
  vm.runInContext(read('content/content.js'), ctx);
  return Object.assign(p, {
    dom: g.TA.dom, signals,
    fire: (type, e) => (on[type] || []).forEach((fn) => fn({ type, isTrusted: true, ...e })),
    advance: (ms) => { clock += ms; },
    change: (s) => onChanged({ settings: { newValue: s } }, 'local'),
    ask: (type) => { let r; onMessage({ type }, {}, (x) => { r = x; }); return r; }
  });
}
const flush = () => new Promise((r) => setImmediate(r));
const video = (o) => ({ paused: false, ended: false, readyState: 4, currentTime: 5, duration: Infinity, getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 200 }), ...o });

(async () => {
// Extension coupee : seul "participate" demarre, et la page n'est plus modifiee.
{
  const p = page({ settings: { enabled: false } }); await flush();
  assert.deepStrictEqual(p.log, ['+participate']);
  assert.deepStrictEqual(p.signals, ['ta-spoof-visible-off', 'ta-spoof-pause-off']);
  assert.strictEqual(p.ask('refreshInventory').ok, false, 'module drops arrete : le service worker recharge lui-meme');
}
// Anti-pause coupe : visibilite gardee, pauses permises ; puis extension coupee en direct.
{
  const p = page({ settings: { keepAlive: false } }); await flush();
  assert.deepStrictEqual(p.log, ['+points', '+drops', '+participate']);
  assert.deepStrictEqual(p.signals, ['ta-spoof-visible-on', 'ta-spoof-pause-off']);
  assert.strictEqual(p.ask('refreshInventory').ok, true); assert.strictEqual(p.refreshed, 1);
  p.log.length = 0; p.signals.length = 0; p.change({ enabled: false });
  assert.deepStrictEqual(p.log, ['-points', '-drops']);
  assert.deepStrictEqual(p.signals, ['ta-spoof-visible-off', 'ta-spoof-pause-off']);
}
// Pause voulue : clic dans l'image, ou touche de lecture. Oubliee des que la video repart.
{
  const p = page({ settings: {} }); await flush();
  const v = video(); p.videos = [v];
  const pause = () => { v.paused = true; p.fire('pause', { target: v }); return p.dom.isUserPaused(v); };
  const play = () => { v.paused = false; p.fire('play', { target: v }); };
  assert.strictEqual(pause(), false, 'sans geste : pause de Twitch'); play();
  p.fire('pointerdown', { clientX: 50, clientY: 50 }); assert.strictEqual(pause(), true);
  assert.strictEqual(p.ask('liveState').userPaused, true);
  play(); assert.strictEqual(p.dom.isUserPaused(v), false);
  p.advance(5000); assert.strictEqual(pause(), false, 'geste trop ancien'); play();
  p.fire('pointerdown', { clientX: 900, clientY: 50 }); assert.strictEqual(pause(), false, 'clic hors de l image'); play();
  p.advance(5000);
  p.fire('keydown', { key: 'k', target: { tagName: 'DIV', isContentEditable: true } }); assert.strictEqual(pause(), false, 'frappe dans le chat'); play();
  p.fire('keydown', { key: 'k', target: { tagName: 'BODY' } }); assert.strictEqual(pause(), true); play();
  p.fire('pointerdown', { clientX: 50, clientY: 50, isTrusted: false }); p.advance(5000);
  p.fire('pointerdown', { clientX: 50, clientY: 50 }); p.hidden = true; assert.strictEqual(pause(), false, 'onglet cache : pause de Twitch');
}
// Chaine en direct : flux sans fin deja lance, rien d'autre.
{
  const p = page({ settings: {} }); await flush();
  assert.strictEqual(p.dom.isChannelLive(), false);
  p.videos = [video({ duration: 30 })]; assert.strictEqual(p.dom.isChannelLive(), false, 'publicite ou rediffusion');
  p.videos = [video({ currentTime: 0 })]; assert.strictEqual(p.dom.isChannelLive(), false);
  p.videos = [video()]; assert.strictEqual(p.dom.isChannelLive(), true);
}
// Etat donne au popup : image arretee, et Reload auto coupe (pas de watchdog).
{
  const p = page({ settings: {} }); await flush();
  p.videos = [video()]; assert.strictEqual(p.ask('liveState').playing, true);
  p.advance(30000);
  const s = p.ask('liveState');
  assert.deepStrictEqual([s.playing, s.frozen, s.autoReload], [false, true, false]);
  // Etat du lecteur, seulement quand il est arrete.
  p.videos = [video({ paused: true, muted: true, currentTime: 61.4, error: { code: 3 } })];
  const q = p.ask('liveState').player; assert.deepStrictEqual(JSON.parse(JSON.stringify(q)), { v: ['1 ' + p.videos[0].readyState + ' 0 3 1 61 1'], ad: false, txt: '' });
  p.videos = [video()]; assert.strictEqual(p.ask('liveState').player, null);
}
console.log('OK content');
})().catch((e) => { console.error(e); process.exit(1); });
