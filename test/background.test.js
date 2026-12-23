// Tests du service worker : le VRAI src/background/background.js, dans un faux Chrome.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SW = path.join(__dirname, '../src/background');
const INV = 'https://www.twitch.tv/drops/inventory';

function boot({ store = {}, tabs = [], remote = null } = {}) {
  const on = {};
  const evt = (name) => ({ addListener: (fn) => { on[name] = fn; } });
  const calls = { created: [], reloaded: [], updated: [], notifs: [], badge: [], alarms: [], sent: [] };
  let clock = 1.8e12;
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const chrome = {
    runtime: {
      id: 'ext', onInstalled: evt('installed'), onStartup: evt('startup'), onMessage: evt('message'),
      getURL: (p) => 'chrome-extension://ext/' + p, getManifest: () => ({ version: '1.0.0' })
    },
    storage: {
      onChanged: evt('changed'),
      local: {
        get: async (k) => { const o = {}; [].concat(k).forEach((x) => { if (x in store) o[x] = clone(store[x]); }); return o; },
        set: async (o) => { Object.assign(store, clone(o)); },
        remove: async (k) => { [].concat(k).forEach((x) => delete store[x]); }
      }
    },
    alarms: { onAlarm: evt('alarm'), get: (n, cb) => cb(undefined), create: (n) => { calls.alarms.push(n); } },
    notifications: { onClicked: evt('click'), create: (...a) => { calls.notifs.push(a[a.length - 1]); }, clear() {} },
    action: { setBadgeText: (o) => { calls.badge.push(o.text); }, setBadgeBackgroundColor() {}, setTitle: (o) => { calls.title = o.title; } },
    windows: { update: async () => {}, get: async (id) => ({ state: id === 9 ? 'minimized' : 'normal' }) },
    tabs: {
      query: async ({ url }) => tabs.filter((t) => t.url.startsWith(url.replace(/\*$/, ''))),
      create: async (o) => { calls.created.push(o.url); const t = { id: 900 + tabs.length, status: 'loading', ...o }; tabs.push(t); return t; },
      reload: async (id) => { calls.reloaded.push(id); },
      get: async (id) => { const t = tabs.find((x) => x.id === id); if (!t) throw new Error('no tab'); return t; },
      update: async (id, o) => { calls.updated.push([id, o]); return tabs.find((t) => t.id === id); },
      sendMessage: async (id, m) => { if (m.type !== 'liveState') calls.sent.push([id, m.type]); const t = tabs.find((x) => x.id === id); if (!t.answers) throw new Error('no receiver'); return m.type === 'liveState' ? t.live || null : { ok: true }; }
    }
  };
  class FakeDate extends Date { static now() { return clock; } }
  const ctx = vm.createContext({
    chrome, console, URL, Date: FakeDate, setTimeout: (fn, ms) => { if (ms !== 3000) fn(); }, clearTimeout() {},
    fetch: async () => ({ ok: !!remote, json: async () => ({ tag_name: remote, assets: [] }) })
  });
  ctx.self = ctx;
  ctx.importScripts = (...f) => f.forEach((x) => vm.runInContext(fs.readFileSync(path.join(SW, x), 'utf8'), ctx));
  vm.runInContext(fs.readFileSync(path.join(SW, 'background.js'), 'utf8'), ctx);
  return {
    store, calls, on, tabs,
    send: (msg, tab) => on.message(msg, { tab, url: 'https://www.twitch.tv/x' }, () => {}),
    advance: (ms) => { clock += ms; }
  };
}
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const names = (o) => Object.keys(o);

(async () => {
// Reveil du service worker : badge et alarmes remis.
{
  const d = boot({ store: { settings: { enabled: false } } }); await flush();
  assert.deepStrictEqual(d.calls.badge, ['off']);
  assert.deepStrictEqual(d.calls.alarms, ['checkUpdate', 'inventory', 'badge']);
}
// Icone : prochain drop du jeu regarde, alertes devant, et "on" quand rien n'avance.
{
  const at = 1.8e12;
  const stats = { inProgressTs: at, inProgress: [
    { name: 'Pioche', percent: 90, remainingMin: 5, gameSlug: 'fortnite' }, { name: 'Casque', percent: 72, remainingMin: 78, gameSlug: 'rust' }] };
  const stream = (id, live) => ({ id, url: 'https://www.twitch.tv/c' + id, status: 'complete', answers: true, live: { channel: 'c' + id, enabled: true, ...live } });
  const text = async (o) => { const d = boot(o); await flush(); return d.calls.badge.pop(); };
  const live = stream(1, { playing: true, game: 'rust' });
  assert.strictEqual(await text({ store: { stats }, tabs: [live] }), '1h18', 'le drop de Fortnite, non regarde, n est pas annonce');
  assert.strictEqual(await text({ store: { stats }, tabs: [stream(1, { playing: true, game: '' })] }), '5m', 'jeu illisible : pas de filtre');
  assert.strictEqual(await text({ store: { stats }, tabs: [stream(1, { playing: false, game: '' })] }), 'on', 'rien ne joue : aucun chiffre');
  assert.strictEqual(await text({ store: { stats }, tabs: [stream(1, { playing: true, game: 'eve' })] }), 'on', 'jeu sans drop en cours');
  assert.strictEqual(await text({ store: { stats: { ...stats, inProgressTs: at - 16 * 60000 } }, tabs: [live] }), 'on', 'releve ancien');
  const stuck = [{ key: 'k', name: 'x', game: 'Rust', campaign: 'R', since: at - 1 }, { key: 'l', name: 'y', game: 'Rust', campaign: 'R', since: at - 1 }];
  assert.strictEqual(await text({ store: { stats: { ...stats, stuck } }, tabs: [live, stream(2, { stalled: true })] }), '2', 'un onglet fige et UNE campagne bloquee');
  assert.strictEqual(await text({ store: {}, tabs: [{ id: 1, url: INV, status: 'complete', frozen: true }] }), '1', 'inventaire gele');
  assert.strictEqual(await text({ store: { settings: { enabled: false }, stats }, tabs: [live] }), 'off');
  // Relu chaque minute, et des que les compteurs changent.
  const d = boot({ store: { stats }, tabs: [live] }); await flush();
  assert.ok(/Casque/.test(d.calls.title), d.calls.title);
  live.live = { channel: 'c1', enabled: true, stalled: true };
  d.on.alarm({ name: 'badge' }); await flush();
  assert.strictEqual(d.calls.badge.pop(), '1');
  live.live = { channel: 'c1', enabled: true, playing: true, game: 'rust' };
  d.on.changed({ stats: {} }, 'local'); d.on.changed({ stats: {} }, 'local'); await flush();
  assert.strictEqual(d.calls.badge.pop(), '1h18');
}
// Inventaire auto : endormi -> reveille ; ferme -> rouvert ; present -> laisse ; extension coupee -> rien.
{
  const settings = { autoInventory: true };
  let d = boot({ store: { settings }, tabs: [{ id: 1, url: INV, discarded: true, status: 'unloaded' }] });
  d.on.alarm({ name: 'inventory' }); await flush();
  assert.deepStrictEqual(d.calls.reloaded, [1], 'un inventaire endormi est reveille');
  d = boot({ store: { settings } });
  d.on.alarm({ name: 'inventory' }); d.on.startup(); await flush();
  assert.deepStrictEqual(d.calls.created, [INV], 'un seul onglet ouvert, meme pour deux evenements');
  d = boot({ store: { settings }, tabs: [{ id: 1, url: INV, status: 'complete' }] });
  d.on.alarm({ name: 'inventory' }); await flush();
  assert.strictEqual(d.calls.created.length + d.calls.reloaded.length, 0);
  d = boot({ store: { settings: { autoInventory: true, enabled: false } } });
  d.on.alarm({ name: 'inventory' }); d.on.startup(); await flush();
  assert.strictEqual(d.calls.created.length, 0, 'extension coupee : aucun onglet ouvert');
}
// Un onglet qui farme n'est plus endormi par Chrome.
{
  const d = boot();
  d.send({ type: 'inprogress', list: [], pageAge: 0 }, { id: 7, autoDiscardable: true });
  d.send({ type: 'watch', channel: 'a', seconds: 0 }, { id: 8, autoDiscardable: true }); await flush();
  assert.deepStrictEqual(d.calls.updated.map((x) => [x[0], x[1].autoDiscardable]), [[7, false]]);
}
// Meme drop vu par trois onglets : compte une fois. Deux paliers du meme nom dans UN onglet : deux.
{
  const d = boot();
  const drop = { type: 'claim', kind: 'drop', name: 'Casque', game: 'Rust', channel: 'a' };
  d.send(drop, { id: 1 }); d.send({ ...drop, campaign: 'R21' }, { id: 2 }); d.send(drop, { id: 3 }); await flush();
  assert.strictEqual(d.store.stats.dropsClaimed, 1);
  assert.strictEqual(d.store.history.length, 1);
  d.send(drop, { id: 1 }); await flush();
  assert.strictEqual(d.store.stats.dropsClaimed, 2, 'le meme onglet peut reclamer deux paliers homonymes');
  d.advance(91000); d.send(drop, { id: 2 }); await flush();
  assert.strictEqual(d.store.stats.dropsClaimed, 3, 'au-dela de la fenetre, c est un autre drop');
  d.send({ ...drop, name: '' }, { id: 1 }); d.send({ ...drop, name: '' }, { id: 2 }); await flush();
  assert.strictEqual(d.store.stats.dropsClaimed, 5, 'sans nom lisible, on ne devine pas un doublon');
}
// Coffre : meme chaine dans deux onglets = une fois ; deux chaines = deux.
{
  const d = boot();
  const p = (channel, id) => d.send({ type: 'claim', kind: 'points', amount: 50, channel }, { id });
  p('a', 1); p('a', 2); p('b', 3); await flush();
  assert.strictEqual(d.store.stats.pointsValue, 100);
}
// Une chaine nommee "constructor" est comptee comme les autres.
{
  const d = boot();
  d.send({ type: 'claim', kind: 'points', amount: 50, channel: 'constructor' }, { id: 1 });
  d.send({ type: 'watch', channel: 'constructor', seconds: 60 }, { id: 1 }); await flush();
  assert.deepStrictEqual(names(d.store.stats.byChannel), ['constructor']);
  assert.strictEqual(d.store.stats.byChannel.constructor.points, 50);
  assert.strictEqual(d.store.stats.byChannel.constructor.seconds, 60);
}
// Trois onglets du meme jeu pendant une minute : une minute de jeu, pas trois.
{
  const d = boot();
  for (let m = 0; m < 10; m++) {
    [1, 2, 3].forEach((id) => d.send({ type: 'watch', channel: 'c' + id, seconds: 60, gameSlug: 'rust' }, { id }));
    await flush();
    d.advance(60000);
  }
  assert.strictEqual(d.store.stats.watchByGame.rust, 600);
}
// Mise a jour : notification coupee si l'utilisateur a coupe les notifications, banniere gardee.
{
  let d = boot({ remote: 'v2.0.0', store: { settings: { notifications: false } } });
  d.on.startup(); await flush();
  assert.strictEqual(d.calls.notifs.length, 0);
  assert.strictEqual(d.store.update.version, '2.0.0');
  d = boot({ remote: 'v2.0.0' }); d.on.startup(); await flush();
  assert.strictEqual(d.calls.notifs.length, 1);
}
// Mise a jour de l'extension : le son coupe par nous est rendu, pas celui coupe a la main.
{
  const muted = (extensionId, reason) => ({ muted: true, reason, extensionId });
  const d = boot({ tabs: [
    { id: 1, url: 'https://www.twitch.tv/a', active: true, status: 'complete', mutedInfo: muted('ext', 'extension') },
    { id: 2, url: 'https://www.twitch.tv/b', active: true, status: 'complete', mutedInfo: muted(undefined, 'user') },
    { id: 3, url: 'https://www.twitch.tv/c', active: true, windowId: 9, status: 'complete', mutedInfo: muted('ext', 'extension') }
  ] });
  await d.on.installed({ reason: 'update' }); await flush();
  assert.deepStrictEqual(d.calls.updated.map((x) => [x[0], x[1].muted]), [[1, false]]);
  assert.deepStrictEqual(d.calls.reloaded, [3], 'fenetre reduite : onglet recharge, il gere de nouveau son son');
}
// Rechargement apres MAJ coupe : un onglet de fond reste muet, il ne se met pas a sonner.
{
  const d = boot({ store: { settings: { autoReloadTabs: false } }, tabs: [
    { id: 1, url: 'https://www.twitch.tv/a', active: false, status: 'complete', mutedInfo: { muted: true, reason: 'extension', extensionId: 'ext' } }] });
  await d.on.installed({ reason: 'update' }); await flush();
  assert.strictEqual(d.calls.updated.length + d.calls.reloaded.length, 0);
}
// Rechargement de l'inventaire : confie a l'onglet, force d'ici s'il ne repond pas.
{
  const d = boot({ tabs: [{ id: 1, url: INV, answers: true }, { id: 2, url: INV }] });
  d.send({ type: 'inventoryReload' }, { id: 5 }); await flush();
  assert.deepStrictEqual(d.calls.sent, [[1, 'refreshInventory'], [2, 'refreshInventory']]);
  assert.deepStrictEqual(d.calls.reloaded, [2]);
}
// Inventaire parti ailleurs (page de connexion) : pas un onglet de plus toutes les 5 min.
{
  const d = boot({ store: { settings: { autoInventory: true } } });
  for (let k = 0; k < 11; k++) {
    d.on.alarm({ name: 'inventory' }); await flush();
    d.tabs.forEach((t) => { t.url = 'https://www.twitch.tv/login'; });
    d.advance(5 * 60000);
  }
  assert.strictEqual(d.calls.created.length, 1);
  d.tabs.length = 0; d.on.alarm({ name: 'inventory' }); await flush();
  assert.strictEqual(d.calls.created.length, 2, 'ferme : rouvert aussitot');
  // Celui-ci est reste sur l'inventaire, puis l'utilisateur y a clique vers un stream : un autre est ouvert.
  const mine = d.tabs[0];
  d.send({ type: 'inprogress', list: [], pageAge: 30000 }, mine); await flush();
  mine.url = 'https://www.twitch.tv/stream'; d.on.alarm({ name: 'inventory' }); await flush();
  assert.strictEqual(d.calls.created.length, 3);
}
// Extension coupee : Chrome peut de nouveau endormir les onglets.
{
  const d = boot({ tabs: [{ id: 1, url: 'https://www.twitch.tv/a', autoDiscardable: false }] });
  d.on.changed({ settings: { newValue: { enabled: false }, oldValue: { enabled: true } } }, 'local'); await flush();
  assert.deepStrictEqual(d.calls.updated.map((x) => [x[0], x[1].autoDiscardable]), [[1, true]]);
}
console.log('OK background');
})().catch((e) => { console.error(e); process.exit(1); });
