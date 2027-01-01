// Tests de content.js (reglages -> modules, signaux a spoof.js, etat pour le popup) et de la partie
// d'observer.js qui reconnait une pause voulue. Les VRAIS fichiers, dans une fausse page.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');

const MEDIA = ['loadstart', 'emptied', 'waiting', 'stalled', 'playing', 'pause', 'ended', 'error', 'seeking', 'seeked'];
function page({ settings, pathname = '/chan', hidden = false } = {}) {
  let clock = 1e9;
  const on = {};
  const signals = [];
  const p = { hidden, videos: [], log: [], refreshed: 0, marks: [], farm: false };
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
      // Comme dans Chrome : un evenement media ne remonte pas, seule l'ecoute en capture le recoit.
      addEventListener: (type, fn, capture) => { if (capture === true || !MEDIA.includes(type)) (on[type] = on[type] || []).push(fn); }, removeEventListener() {},
      dispatchEvent: (e) => { signals.push(e.type); return true; },
      querySelector: () => null, querySelectorAll: (s) => (s === 'video' ? p.videos : s === '[data-a-target], [data-test-selector]' ? p.marks.map((m) => ({ getAttribute: (k) => m[k] || null })) : [])
    },
    sessionStorage: { getItem: (k) => (k === 'ta_farm' && p.farm ? '1' : null) },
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
    points: mod('points', 'points'), keepalive: mod('keepalive', 'keepAlive', { status: () => p.kick || null, look: (l) => ['vu ' + l.length] }),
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
const video = (o) => ({ paused: false, ended: false, readyState: 4, currentTime: 5, duration: Infinity, getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300 }), ...o });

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
  const q = p.ask('liveState').player; assert.deepStrictEqual(JSON.parse(JSON.stringify(q)), { v: ['1 ' + p.videos[0].readyState + ' 0 3 1 61 1 0 -1 300 0 -'], ad: false, txt: '' });
  p.videos = [video()]; assert.strictEqual(p.ask('liveState').player, null);
}
// Trace du lecteur, onglet du farm seulement : evenements des videos, passage devant, reperes de pub.
{
  const p = page({ settings: {}, hidden: true }); await flush(); const plain = (x) => JSON.parse(JSON.stringify(x));
  const main = video({ tagName: 'VIDEO', readyState: 2, networkState: 2, videoHeight: 160, currentSrc: 'blob:x', currentTime: 100, buffered: { length: 4, start: (i) => [0, 90, 100.3, 140][i], end: (i) => [98.9, 100.004, 103.6, 150][i] } }), ad = video({ tagName: 'VIDEO', readyState: 0, currentSrc: 'https://x/y.mp4', buffered: { length: 0, end: () => { throw new Error('vide'); } } });
  p.videos = [main, ad]; p.fire('playing', { target: main }); p.advance(480000);
  p.fire('loadstart', { target: ad }); p.fire('waiting', { target: main }); p.advance(20000); p.fire('waiting', { target: main }); p.fire('error', { target: { tagName: 'IMG' } });
  p.marks = [{ 'data-a-target': 'video-ad-label' }, { 'data-test-selector': 'ad-banner' }, { 'data-a-target': 'player-overlay', 'data-test-selector': 'load-more' }, { 'data-a-target': 'video-ad-label' }]; p.advance(60000);
  assert.strictEqual(p.ask('liveState').trace, null, 'pas un onglet du farm'); p.farm = true; p.advance(30000);
  assert.deepStrictEqual(plain(p.ask('liveState').trace), { log: ['-590 playing 0 2', '-110 loadstart 1 0', '-90 waiting*2 0 2'], ads: ['video-ad-label', 'ad-banner'], v: ['0 2 0 0 0 100 1 2 50 300 160 b', '0 0 0 0 0 5 1 0 -1 300 0 h'], buf: ['-10:0 0.3:3.6 40:50', ''], look: ['vu 2'] });
  assert.strictEqual(p.ask('liveState').player.v[0], '0 2 0 0 0 100 1 2 50 300 160 b');
  // Affiche, l'image repart ; la video de la pub a quitte la page ; les trente derniers evenements seulement.
  p.hidden = false; p.fire('visibilitychange'); p.videos = [main]; p.fire('playing', { target: main });
  assert.deepStrictEqual(plain(p.ask('liveState').trace.log), ['-590 playing 0 2', '-110 loadstart - 0', '-90 waiting*2 0 2', '0 visible', '0 playing 0 2']);
  for (let i = 0; i < 30; i++) { p.fire('pause', { target: main }); p.fire('playing', { target: main }); } assert.strictEqual(p.ask('liveState').trace.log.length, 30);
  assert.strictEqual(p.ask('liveState').kick, null); p.kick = { at: 1, ch: 'a', n: 1 }; assert.strictEqual(p.ask('liveState').kick.at, 1);
  // Les plus recents restent ; un evenement par video, chacun des dix types, et le passage derriere.
  MEDIA.forEach((t) => p.fire(t, { target: main })); p.videos = [main, ad]; p.fire('waiting', { target: main }); p.fire('waiting', { target: ad }); p.hidden = true; p.fire('visibilitychange');
  assert.deepStrictEqual(plain(p.ask('liveState').trace.log.slice(-13)), [...MEDIA.map((t) => '0 ' + t + ' 0 2'), '0 waiting 0 2', '0 waiting 1 0', '0 hidden']);
  // Reperes de pub : mot entier, toute casse, 40 caracteres et six noms au plus.
  const long = 'ad-' + 'x'.repeat(60), marks = (l) => { p.marks = l.map((n) => ({ 'data-a-target': n })); return plain(p.ask('liveState').trace.ads); };
  assert.deepStrictEqual(marks(['admin-menu', 'load-more', 'stream-ads-x', 'Video-AD', long]), ['stream-ads-x', 'Video-AD', long.slice(0, 40)]);
  assert.strictEqual(marks([1, 2, 3, 4, 5, 6, 7, 8].map((n) => 'ad-' + n)).length, 6);
  // Une trace ratee ne prive pas du reste.
  main.getBoundingClientRect = () => { throw new Error('x'); }; main.buffered = { length: 1, end: () => { throw new Error('x'); } }; p.marks = [{}]; p.marks[0] = null; assert.strictEqual(p.ask('liveState').trace, null);
}
console.log('OK content');
})().catch((e) => { console.error(e); process.exit(1); });
