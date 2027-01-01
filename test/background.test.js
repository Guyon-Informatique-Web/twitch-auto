// Tests du service worker : le VRAI src/background/background.js, dans un faux Chrome.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SW = path.join(__dirname, '../src/background');
const INV = 'https://www.twitch.tv/drops/inventory';

function boot({ store = {}, session = {}, tabs = [], remote = null, windowState = 'normal', live = [], disk = { version: '1.0.0' } } = {}) {
  const on = {};
  const evt = (name) => ({ addListener: (fn) => { on[name] = fn; } });
  const calls = { created: [], reloaded: [], updated: [], notifs: [], badge: [], alarms: [], sent: [], removed: [], shown: [] };
  let clock = 1.8e12;
  const seen = (t) => (/^https:\/\/www\.twitch\.tv\//.test(t.url) ? t : { ...t, url: undefined });
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const chrome = {
    runtime: {
      id: 'ext', onInstalled: evt('installed'), onStartup: evt('startup'), onMessage: evt('message'),
      getURL: (p) => 'chrome-extension://ext/' + p, getManifest: () => ({ version: '1.0.0' }), reload: () => { calls.restarts = (calls.restarts || 0) + 1; }
    },
    storage: {
      onChanged: evt('changed'),
      session: { get: async (k) => (k in session ? { [k]: session[k] } : {}), set: async (o) => { Object.assign(session, o); } },
      local: {
        get: async (k) => { const o = {}; [].concat(k).forEach((x) => { if (x in store) o[x] = clone(store[x]); }); return o; },
        set: async (o) => { Object.assign(store, clone(o)); },
        remove: async (k) => { [].concat(k).forEach((x) => delete store[x]); }
      }
    },
    alarms: { onAlarm: evt('alarm'), get: (n, cb) => cb(undefined), create: (n) => { calls.alarms.push(n); } },
    notifications: { onClicked: evt('click'), create: (...a) => { calls.notifs.push(a[a.length - 1]); }, clear() {} },
    action: { setBadgeText: (o) => { calls.badge.push(o.text); }, setBadgeBackgroundColor() {}, setTitle: (o) => { calls.title = o.title; } },
    windows: { update: async () => {}, get: async (id) => ({ state: id === 9 ? 'minimized' : windowState }) },
    tabs: {
      onActivated: evt('activated'),
      // Comme Chrome sans la permission "tabs" : l'adresse des pages hors Twitch n'est pas donnee.
      query: async ({ url, active }) => tabs.filter((t) => (active ? t.active : t.url.startsWith(url.replace(/\*$/, '')))).map(seen),
      remove: async (id) => { calls.removed.push(id); const i = tabs.findIndex((t) => t.id === id); if (i >= 0) tabs.splice(i, 1); },
      create: async (o) => { calls.created.push(o.url); const t = { id: 900 + tabs.length, status: 'loading', ...o }; tabs.push(t); return t; },
      reload: async (id) => { calls.reloaded.push(id); },
      get: async (id) => { const t = tabs.find((x) => x.id === id); if (!t) throw new Error('no tab'); return seen(t); },
      update: async (id, o) => {
        calls.updated.push([id, o]); const t = tabs.find((x) => x.id === id);
        if (t && o.url) t.url = o.url;
        if (t && o.active) { tabs.forEach((x) => { x.active = x === t; }); calls.shown.push(id); }
        return t;
      },
      sendMessage: async (id, m) => { if (m.type !== 'liveState') calls.sent.push([id, m.type]); const t = tabs.find((x) => x.id === id); if (!t.answers) throw new Error('no receiver'); return m.type === 'liveState' ? t.live || null : { ok: true }; }
    }
  };
  class FakeDate extends Date { static now() { return clock; } }
  const ctx = vm.createContext({
    chrome, console, URL, AbortSignal, Date: FakeDate, setTimeout: (fn, ms) => { if (ms !== 3000) fn(); }, clearTimeout() {},
    fetch: async (u) => /manifest\.json$/.test(u) ? { json: async () => { if (!disk.version) throw new Error('copie en cours'); return disk; } } : /previews-ttv/.test(u) ? (calls.probed = (calls.probed || 0) + 1, { ok: live.includes(/live_user_(\w+)-80x45/.exec(u)[1]) }) : ({ ok: !!remote, json: async () => ({ tag_name: remote, assets: [] }) })
  });
  ctx.self = ctx;
  ctx.importScripts = (...f) => f.forEach((x) => vm.runInContext(fs.readFileSync(path.join(SW, x), 'utf8'), ctx));
  vm.runInContext(fs.readFileSync(path.join(SW, 'background.js'), 'utf8'), ctx);
  return {
    store, calls, on, tabs, api: chrome,
    send: (msg, tab) => on.message(msg, { tab, url: 'https://www.twitch.tv/x' }, () => {}),
    popup: (msg) => on.message(msg, { url: 'chrome-extension://ext/src/popup/popup.html' }, () => {}),
    minute: async (n = 1) => { for (let i = 0; i < n; i++) { clock += 60000; on.alarm({ name: 'badge' }); await flush(); } },
    advance: (ms) => { clock += ms; },
    now: () => clock
  };
}
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const names = (o) => Object.keys(o);

(async () => {
// Jeux suivis : lecture des campagnes, choix, ouverture, suivi.
{
  const T0 = 1.8e12; const H = 3600e3;
  const camp = (id, game, fin, mins = [60, 240]) => ({ id, name: 'Camp ' + id, game, start: T0 - 48 * H, end: T0 + fin * H, mins, ids: mins.map((m, i) => id + i), chans: [] });
  const LIST = [camp('t', 'Escape from Tarkov', 48), camp('f', 'Fortnite', 120), camp('r', 'Rocket League', 3, [240])];
  const start = async (o = {}) => {
    const d = boot({ windowState: o.windowState, live: o.live, tabs: [{ id: 1, url: 'https://exemple.fr/', active: true, windowId: 1, status: 'complete' }, { id: 2, url: INV, status: 'complete', answers: true }, ...(o.tabs || [])],
      store: { settings: { enabled: true, autoFarm: true, games: ['Fortnite', 'escape from tarkov', 'Rocket League'], ...o.settings }, campaigns: { ts: T0, list: LIST }, earned: { ts: T0, ids: [] }, stats: o.stats || {}, inventoryRead: T0, ...o.store } });
    await flush(); d.on.alarm({ name: 'badge' }); await flush();
    d.farmTab = () => d.tabs.find((t) => t.id === d.store.farm.tab);
    // La page de l'annuaire a choisi une chaine (ou aucune), puis l'onglet y est arrive.
    d.pick = async (channel, slug, o = {}) => {
      const t = d.farmTab(); const url = t.url;
      if (channel) Object.assign(t, { url: 'https://www.twitch.tv/' + channel, status: 'complete', answers: true, live: { channel, enabled: true, playing: true, game: slug } });
      d.send({ type: 'farmPick', channel, slug, tok: (/tatok=(\d+)/.exec(o.tok === undefined ? url : 'tatok=' + o.tok) || [])[1] }, t); await flush();
    };
    d.watch = async (min, slug) => { for (let i = 0; i < min; i++) { d.store.stats.watchByGame = { ...d.store.stats.watchByGame, [slug]: ((d.store.stats.watchByGame || {})[slug] || 0) + 60 }; d.store.inventoryRead += 60000; await d.minute(); } };
    return d;
  };
  // Coupe, ou sans jeu : rien ne s'ouvre.
  for (const settings of [{ autoFarm: false }, { games: [] }, { enabled: false }]) assert.deepStrictEqual((await start({ settings })).calls.created, []);

  // 28/12/2026 : Tarkov ferme dans 1 h 34, il y reste 92 min ; Elder Scrolls, plus haut dans la liste, est
  // de nouveau essayable. Il attend. Quand plus rien n'est gagnable a temps, on passe a lui.
  {
    const card = (name, percent, remainingMin) => ({ game: 'Escape from Tarkov', gameSlug: 'escape-from-tarkov', campaign: 'Camp t', name, percent, remainingMin });
    const w = await start({ settings: { games: ['The Elder Scrolls Online', 'Escape from Tarkov'], gamesOrder: 'manual' },
      stats: { inProgress: [card('Legendary', 83, 92), card('Rare', 92, 33)], watchByGame: {} },
      store: { campaigns: { ts: T0, list: [camp('t', 'Escape from Tarkov', 94 / 60), camp('s', 'The Elder Scrolls Online', 200, [600])] },
        farm: { aside: { theelderscrollsonline: { until: T0 + 10 * 60000, why: 'stuck' } } } } });
    assert.strictEqual(w.store.farm.cur.key, 'escapefromtarkov');
    await w.pick('chaine1', 'escape-from-tarkov');
    await w.watch(20, 'escape-from-tarkov');
    assert.strictEqual(w.store.farm.aside.theelderscrollsonline, undefined, 'le delai est passe');
    assert.strictEqual(w.store.farm.cur.key, 'escapefromtarkov', 'la campagne qui ferme garde la place');
    // Retard pris : il reste 74 min de campagne, le Legendary en demande 90, le Rare 20.
    w.store.stats.inProgress = [card('Legendary', 84, 90), card('Rare', 95, 20)];
    await w.watch(5, 'escape-from-tarkov');
    assert.strictEqual(w.store.farm.cur.key, 'escapefromtarkov', 'le Rare est encore gagnable');
    w.store.stats.inProgress = [card('Legendary', 84, 90)];
    await w.watch(1, 'escape-from-tarkov');
    assert.strictEqual(w.store.farm.cur && w.store.farm.cur.key, 'theelderscrollsonline', 'plus rien a gagner a temps');
    // Le jeu suivant est plus bas dans la liste : la campagne perdue est quittee aussi, si l'inventaire est frais.
    const v = await start({ settings: { games: ['Escape from Tarkov', 'The Elder Scrolls Online'], gamesOrder: 'manual' },
      stats: { inProgress: [card('Legendary', 83, 92)], watchByGame: {} },
      store: { campaigns: { ts: T0, list: [camp('t', 'Escape from Tarkov', 94 / 60), camp('s', 'The Elder Scrolls Online', 200, [600])] } } });
    await v.pick('chaine1', 'escape-from-tarkov');
    v.store.stats.inProgress = [card('Legendary', 83, 110)];
    v.store.inventoryRead = T0 - 60 * 60000;
    await v.minute();
    assert.strictEqual(v.store.farm.cur.key, 'escapefromtarkov', 'inventaire trop vieux : on ne juge pas');
    v.store.inventoryRead = T0 + 5 * 60000;
    await v.minute();
    assert.strictEqual(v.store.farm.cur && v.store.farm.cur.key, 'theelderscrollsonline');
    // Sa chaine coupe, l'autre jeu demarre ; elle revient : elle reprend la place, meme juste apres une bascule.
    const u = await start({ settings: { games: ['The Elder Scrolls Online', 'Escape from Tarkov'], gamesOrder: 'manual' },
      stats: { inProgress: [card('Legendary', 83, 60)], watchByGame: {} },
      store: { campaigns: { ts: T0, list: [camp('t', 'Escape from Tarkov', 94 / 60), camp('s', 'The Elder Scrolls Online', 200, [600])] },
        farm: { none: { escapefromtarkov: T0 - 12 * 60000 }, urgentAt: T0 } } });
    assert.strictEqual(u.store.farm.cur.key, 'theelderscrollsonline');
    await u.pick('chaine2', 'the-elder-scrolls-online');
    await u.watch(5, 'the-elder-scrolls-online');
    assert.strictEqual(u.store.farm.cur.key, 'escapefromtarkov');
  }

  // La campagne qui finit le plus tot parmi celles qu'on a le temps de finir (Rocket League : 4 h en 3 h).
  let d = await start();
  assert.deepStrictEqual(d.calls.created, ['https://www.twitch.tv/directory/game/escape%20from%20tarkov?filter=drops&tawatch=1&tatok=1']);
  assert.strictEqual(d.farmTab().active, false, 'recherche en arriere-plan');
  await d.pick('chaine1', 'escape-from-tarkov');
  assert.deepStrictEqual(d.calls.shown, [900 + 2, 1], 'affichee, puis retour a la page d avant');
  assert.strictEqual(d.store.farm.cur.phase, 'farm'); assert.strictEqual(d.store.farm.shown, true);
  await d.minute(3); assert.strictEqual(d.calls.created.length, 1, 'une seule chaine');

  // La campagne avance, puis plus aucun drop en cours : terminee, jeu suivant dans le MEME onglet, sans l'afficher.
  d.store.stats.inProgress = [{ name: 'Casque', game: 'Escape From Tarkov', gameSlug: 'escape-from-tarkov', campaign: 'Camp t', percent: 50, remainingMin: 30 }];
  await d.watch(10, 'escape-from-tarkov'); assert.ok(d.store.farm.seen.t);
  d.store.stats.inProgress = []; await d.watch(8, 'escape-from-tarkov');
  assert.ok(!d.store.farm.done.t, 'dix minutes de releves vides, pas moins'); await d.watch(5, 'escape-from-tarkov');
  assert.ok(d.store.farm.done.t); assert.strictEqual(d.store.farm.cur.game, 'Fortnite');
  assert.strictEqual(d.calls.created.length, 1); assert.ok(d.farmTab().url.includes('/directory/game/Fortnite?'));
  await d.pick('chaine2', 'fortnite'); assert.strictEqual(d.calls.shown.length, 2);

  // Jamais vue en cours : une autre chaine, puis le jeu est mis de cote.
  await d.watch(16, 'fortnite'); assert.ok(d.farmTab().url.includes('/directory/category/fortnite?filter=drops&tawatch=1&taskip=chaine2&'), d.farmTab().url);
  await d.pick('chaine3', 'fortnite'); await d.watch(16, 'fortnite');
  assert.strictEqual(d.store.farm.cur, null); assert.strictEqual(d.store.farm.aside.fortnite.why, 'stuck');
  d.popup({ type: 'farmResume', key: 'fortnite' }); await flush(); assert.strictEqual(d.store.farm.cur.game, 'Fortnite', 'Reprendre');

  // Personne en direct : jeu suivant ; plus aucun : onglet referme, nouvel essai 15 min apres.
  d = await start(); const id = d.store.farm.tab;
  await d.pick('', 'escape-from-tarkov'); assert.strictEqual(d.store.farm.cur.game, 'Fortnite');
  await d.pick('', 'fortnite'); assert.strictEqual(d.store.farm.cur, null); assert.deepStrictEqual(d.calls.removed, [id]);
  assert.deepStrictEqual(d.calls.shown, [], 'rien n est affiche pour rien');
  await d.minute(13); assert.strictEqual(d.calls.created.length, 1); await d.minute(3); assert.strictEqual(d.calls.created.length, 2);

  // "Passer ce jeu" ; un message de page ne peut pas le faire.
  d = await start(); await d.pick('chaine1', 'escape-from-tarkov');
  d.send({ type: 'farmSkip', key: 'escapefromtarkov' }, d.farmTab()); await flush(); assert.strictEqual(d.store.farm.cur.game, 'escape from tarkov');
  d.popup({ type: 'farmSkip', key: 'escapefromtarkov' }); await flush(); assert.strictEqual(d.store.farm.cur.game, 'Fortnite');

  // Onglet ferme a la main : pas rouvert avant 15 min.
  d = await start(); await d.pick('chaine1', 'escape-from-tarkov'); d.tabs.splice(d.tabs.indexOf(d.farmTab()), 1);
  await d.minute(10); assert.strictEqual(d.calls.created.length, 1); await d.minute(8); assert.strictEqual(d.calls.created.length, 2);

  // Chaine passee hors ligne : une autre, meme jeu. L'utilisateur est sur l'onglet : on n'y touche pas.
  d = await start(); await d.pick('chaine1', 'escape-from-tarkov'); let t = d.farmTab();
  t.live = { ...t.live, playing: false, offline: true }; t.active = true; d.tabs[0].active = false; await d.minute(4);
  assert.strictEqual(t.url, 'https://www.twitch.tv/chaine1'); t.active = false; await d.minute(2);
  assert.ok(t.url.includes('/directory/category/escape-from-tarkov?')); assert.ok(!t.url.includes('taskip'));

  // Raid vers un autre jeu : l'onglet est repris ; emmene ailleurs par l'utilisateur : laisse.
  d = await start(); await d.pick('chaine1', 'escape-from-tarkov'); t = d.farmTab();
  Object.assign(t, { url: 'https://www.twitch.tv/raid', live: { channel: 'raid', enabled: true, playing: true, game: 'chess' } });
  await d.minute(2); assert.ok(t.url.includes('/directory/')); assert.strictEqual(d.calls.created.length, 1);
  d = await start(); await d.pick('chaine1', 'escape-from-tarkov'); t = d.farmTab();
  Object.assign(t, { url: 'https://www.twitch.tv/ami', lastAccessed: T0 + 60e3, live: { channel: 'ami', enabled: true, playing: true, game: 'chess' } });
  await d.minute(3); assert.strictEqual(t.url, 'https://www.twitch.tv/ami'); assert.strictEqual(d.store.farm.tab, null);

  // Chrome reduit ou plein ecran : l'onglet n'est pas affiche, et la chaine n'est pas jugee.
  d = await start({ windowState: 'fullscreen' }); await d.pick('chaine1', 'escape-from-tarkov');
  d.farmTab().live.playing = false; await d.minute(6);
  assert.deepStrictEqual(d.calls.shown, []); assert.strictEqual(d.store.farm.cur.channel, 'chaine1');

  // Deux raids apres des drops qui avancaient : jamais mis de cote. Personne ensuite : 15 min, pas 12 h.
  const TK = 'escape-from-tarkov';
  const drop = (percent) => [{ name: 'Casque', game: 'Escape From Tarkov', gameSlug: TK, campaign: 'Camp t', percent, remainingMin: 30 }];
  const raid = (x) => Object.assign(x, { url: 'https://www.twitch.tv/raid', live: { channel: 'raid', enabled: true, playing: true, game: 'chess' } });
  d = await start(); await d.pick('chaine1', TK);
  for (const ch of ['chaine2', 'chaine3']) { d.store.stats.inProgress = drop(50); await d.watch(3, TK); raid(d.farmTab()); await d.minute(2); await d.pick(ch, TK); }
  assert.strictEqual(d.store.farm.cur.channel, 'chaine3'); assert.deepStrictEqual(d.store.farm.aside, {});
  raid(d.farmTab()); await d.minute(2); await d.pick('', TK); assert.deepStrictEqual(d.store.farm.aside, {}); assert.ok(d.store.farm.none.escapefromtarkov);
  // Un echec, puis des drops qui avancent : l'echec est oublie.
  d = await start(); await d.pick('chaine1', TK); await d.watch(16, TK); await d.pick('chaine2', TK); assert.strictEqual(d.store.farm.cur.fails, 1);
  d.store.stats.inProgress = drop(10); await d.watch(1, TK); d.store.stats.inProgress = drop(12); await d.watch(1, TK); assert.strictEqual(d.store.farm.cur.fails, 0);

  // Le streamer change de jeu : autre chaine, sans afficher l'onglet et sans compter d'echec.
  d = await start(); await d.pick('chaine1', TK); d.farmTab().live.game = 'chess'; await d.minute(2);
  assert.strictEqual(d.calls.shown.length, 2); assert.ok(d.farmTab().url.includes('taskip=chaine1')); assert.strictEqual(d.store.farm.cur.fails, 0);

  // Campagne plus pressee de nouveau possible : on y passe, au plus une fois par heure, et on revient.
  d = await start(); await d.pick('', TK); await d.pick('chaine2', 'fortnite');
  d.store.stats.inProgress = [{ name: 'Pioche', game: 'Fortnite', gameSlug: 'fortnite', campaign: 'Camp f', percent: 5, remainingMin: 200 }]; await d.watch(17, 'fortnite');
  assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov'); await d.pick('', TK); assert.strictEqual(d.store.farm.cur.key, 'fortnite');
  await d.pick('chaine2', 'fortnite'); await d.minute(30); assert.strictEqual(d.store.farm.cur.key, 'fortnite'); await d.minute(32); assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov');

  // Tout est obtenu selon l'inventaire : campagne finie sur-le-champ, jeu suivant ; plus aucun jeu : le stream est ferme.
  const earn = async (...ids) => { d.send({ type: 'earned', ids }, { id: 2 }); await flush(); };
  d = await start({ settings: { games: ['Escape from Tarkov', 'Fortnite'] } }); await d.pick('chaine1', TK); const farmId = d.store.farm.tab;
  await earn('t0'); assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov', 'une sur deux');
  await earn('t0', 't1'); assert.strictEqual(d.store.farm.cur.key, 'fortnite');
  await d.pick('chaine2', 'fortnite'); await earn('t0', 't1', 'f0', 'f1');
  assert.strictEqual(d.store.farm.cur, null); assert.deepStrictEqual(d.calls.removed, [farmId]); assert.strictEqual(d.store.farm.tab, null);
  await d.minute(900); assert.strictEqual(d.calls.created.filter((u) => u.includes('/directory/')).length, 1, 'jamais rouvert');
  // Fini avant l'activation : aucun stream ouvert. Inventaire jamais lu : on l'attend, 90 s au plus.
  const opened = () => d.calls.created.filter((u) => u.includes('/directory/')).length;
  d = await start({ settings: { games: ['Fortnite'] }, store: { earned: { ts: T0, ids: ['f0', 'f1'] } } }); await d.minute(30); assert.strictEqual(opened(), 0);
  d = await start({ settings: { games: ['Fortnite'] }, store: { earned: undefined } }); await d.minute(); assert.strictEqual(opened(), 0); await earn('f0', 'f1'); await d.minute(30); assert.strictEqual(opened(), 0);
  d = await start({ settings: { games: ['Fortnite'] }, store: { earned: undefined } }); await d.minute(2); assert.strictEqual(opened(), 1, 'page illisible : on continue sans');
  // Twitch efface de l'inventaire les recompenses de plus de 15 jours environ (vu le 31/12/2026) : ce qui a ete
  // obtenu reste obtenu, pour le meme compte. Un autre compte repart de sa propre liste.
  const as = async (who, ...ids) => { d.send({ type: 'earned', ids, who }, { id: 2 }); await flush(); };
  d = await start({ settings: { games: ['Fortnite'] } }); await earn('vieux', 'commun'); await earn('commun', 'neuf');
  assert.deepStrictEqual([...d.store.earned.ids].sort(), ['commun', 'neuf', 'vieux']);
  assert.deepStrictEqual(d.store.earned.ids.slice(0, 2), ['commun', 'neuf'], 'les dernieres lues devant : la limite coupe les plus vieilles');
  await earn(); assert.strictEqual(d.store.earned.ids.length, 3, 'page vide : rien n est oublie');
  await earn('seul'); assert.strictEqual(d.store.earned.ids.length, 4, 'aucune recompense commune : toujours le meme compte');
  await as('moi', 'commun'); assert.deepStrictEqual([d.store.earned.who, d.store.earned.ids.length], ['moi', 4], 'compte note, rien n est perdu');
  await earn('commun'); assert.strictEqual(d.store.earned.who, 'moi', 'compte illisible une fois : celui d avant reste');
  await as('ami', 'commun'); assert.deepStrictEqual([d.store.earned.who, d.store.earned.ids], ['ami', ['commun']]);
  await as('neuf'); assert.deepStrictEqual([d.store.earned.who, d.store.earned.ids], ['neuf', []], 'compte sans rien');
  // Objets obtenus : la campagne dont la recompense est deja recue n'est plus farmee, et ses cartes relues gardent
  // ce qu'on savait d'elle.
  const proven = { ...camp('f', 'Fortnite', 120), proof: { f0: { s: T0 - 48 * H, b: ['bf0'] }, f1: { s: T0 - 48 * H, b: ['bf1'] } } };
  d = await start({ settings: { games: ['Fortnite'] }, store: { campaigns: { ts: T0, list: [proven] } } }); await d.pick('chaine2', 'fortnite');
  d.send({ type: 'claims', list: [['bf1', T0 - H], ['bf0', T0 - 2 * H]] }, { id: 2 }); await flush(); await flush();
  assert.strictEqual(d.store.farm.cur, null); assert.strictEqual(d.store.claims.newest, T0 - H);
  d.send({ type: 'campaigns', list: [{ id: 'f', game: 'Fortnite', start: T0 - 48 * H, end: T0 + 120 * H, drops: [[60, 0, 'f0'], [240, 0, 'f1']] }] }, { id: 99 }); await flush();
  assert.deepStrictEqual(Object.keys(d.store.campaigns.list[0].proof), ['f0', 'f1']);
  await d.minute(30); assert.strictEqual(d.calls.created.filter((u) => u.includes('/directory/')).length, 1, 'jamais rouvert');
  assert.deepStrictEqual(d.store.givers, { bf0: 'f0', bf1: 'f1' });
  d.send({ type: 'earned', ids: [], not: ['f1'] }, { id: 2 }); await flush(); assert.deepStrictEqual(d.store.earned.not, ['f1']);
  // Mise a jour : la liste des campagnes est perimee d'office, pour lire ce qu'elle ne disait pas encore.
  d = await start(); await d.on.installed({ reason: 'update' }); await flush(); assert.ok(T0 - d.store.campaigns.ts > 3 * H);
  d = await start(); await d.on.installed({ reason: 'chrome_update' }); await flush(); assert.strictEqual(d.store.campaigns.ts, T0);
  // L'utilisateur regarde ce stream : ferme seulement une fois qu'il l'a quitte.
  d = await start({ settings: { games: ['Fortnite'] } }); await d.pick('chaine1', 'fortnite'); t = d.farmTab(); t.active = true; d.tabs[0].active = false;
  await earn('f0', 'f1'); assert.deepStrictEqual(d.calls.removed, []);
  t.active = false; await d.minute(); assert.deepStrictEqual(d.calls.removed, [t.id]);

  // Pendant la recherche, l'utilisateur emmene l'onglet ailleurs : ni detourne, ni ferme.
  d = await start(); t = d.farmTab(); Object.assign(t, { url: 'https://www.twitch.tv/ami', lastAccessed: T0 + 60e3 }); await d.minute(3);
  assert.strictEqual(t.url, 'https://www.twitch.tv/ami'); assert.deepStrictEqual(d.calls.removed, []); assert.strictEqual(d.store.farm.tab, null);
  d = await start(); t = d.farmTab(); const tok = d.store.farm.cur.tok; Object.assign(t, { url: 'https://www.twitch.tv/ami', lastAccessed: T0 + 60e3 });
  await d.pick('', TK, { tok }); assert.strictEqual(t.url, 'https://www.twitch.tv/ami'); assert.strictEqual(d.calls.created.length, 1, '15 min sans rien ouvrir');

  // Reponse tardive de la recherche precedente : ignoree, l'adresse du nouveau jeu n'est pas faussee.
  d = await start(); d.popup({ type: 'farmSkip', key: 'escapefromtarkov' }); await flush(); assert.strictEqual(d.store.farm.cur.key, 'fortnite');
  d.send({ type: 'farmPick', channel: 'chaine1', slug: TK, tok: '1' }, d.farmTab()); await flush();
  assert.strictEqual(d.store.farm.cur.phase, 'search'); assert.deepStrictEqual(d.store.farm.slugs, {});

  // Onglet gele : recharge au bout de 3 min, puis autre chaine s'il ne repond toujours pas.
  d = await start(); await d.pick('chaine1', TK); d.farmTab().frozen = true; await d.minute(3); assert.deepStrictEqual(d.calls.reloaded, [d.store.farm.tab]);
  assert.strictEqual(d.store.farm.cur.phase, 'farm'); await d.minute(3); assert.strictEqual(d.store.farm.cur.phase, 'search'); assert.strictEqual(d.store.farm.cur.fails, 0);

  // Extension coupee pendant que la chaine se charge : plus rien ne s'affiche.
  d = await start(); { const { get } = d.api.storage.local; let n = 0; d.api.storage.local.get = async (k) => { const v = await get(k); if (Array.isArray(k) && k.length === 2 && k[1] === 'farm') { n += 1; v.settings.autoFarm = false; } return v; }; await d.pick('chaine1', TK); assert.strictEqual(n, 1); }
  assert.deepStrictEqual(d.calls.shown, []);

  // Chrome redemarre : l'onglet rouvert est repris, la page Campagnes restee ouverte est fermee.
  d = await start({ tabs: [{ id: 50, url: 'https://www.twitch.tv/chaine1', status: 'unloaded' }, { id: 51, url: 'https://www.twitch.tv/drops/campaigns', status: 'complete' }],
    store: { farm: { tab: 7, last: { key: 'escapefromtarkov', channel: 'chaine1' }, cur: null, reading: { id: 8, at: T0 }, hold: T0 + H } } });
  d.on.startup(); await flush(); await d.minute(); assert.deepStrictEqual(d.calls.reloaded, [50], 'page pas rechargee par Chrome'); assert.deepStrictEqual(d.calls.created, []);
  Object.assign(d.tabs.find((x) => x.id === 50), { status: 'complete', answers: true, live: { channel: 'chaine1', enabled: true, farm: true } });
  await d.minute(); assert.strictEqual(d.store.farm.tab, 50); assert.deepStrictEqual(d.calls.created, []); assert.deepStrictEqual(d.calls.removed, [51]);

  // Extension relancee seule (memoire de session vide, memes onglets) : on garde le notre, meme si
  // l'utilisateur vient d'y passer et que sa page ne repond plus. Page muette : rechargee, une fois.
  for (const o of [{}, { lastAccessed: T0 + 2 * H, answers: false }]) {
    d = await start({ session: {}, tabs: [{ id: 7, url: 'https://www.twitch.tv/chaine1', status: 'complete', answers: true, live: { channel: 'chaine1', enabled: true, playing: true, game: TK, farm: true }, ...o }],
      store: { farm: { tab: 7, backAt: T0, slugs: { escapefromtarkov: TK }, last: { key: 'escapefromtarkov', channel: 'chaine1' }, cur: { key: 'escapefromtarkov', game: 'Escape from Tarkov', id: 't', phase: 'farm', channel: 'chaine1', slug: TK, at: T0, tries: [], fails: 0 } } } });
    await d.minute(4); assert.strictEqual(d.store.farm.tab, 7); assert.strictEqual(d.store.farm.cur.phase, 'farm'); assert.deepStrictEqual(d.calls.created, []);
    assert.strictEqual(d.tabs.find((x) => x.id === 7).url, 'https://www.twitch.tv/chaine1'); assert.deepStrictEqual(d.calls.reloaded, o.lastAccessed ? [7] : []);
  }

  // Raid juste avant la relance : meme onglet, autre chaine. Vu par l'utilisateur ou non, il est suivi.
  for (const o of [{}, { active: true, url: 'https://www.twitch.tv/chaine2?referrer=raid' }]) {
    d = await start({ session: {}, tabs: [{ id: 7, url: 'https://www.twitch.tv/chaine2', status: 'complete', answers: true, live: { channel: 'chaine2', enabled: true, playing: true, game: TK, farm: true }, ...o }],
      store: { farm: { tab: 7, backAt: T0, slugs: { escapefromtarkov: TK }, last: { key: 'escapefromtarkov', channel: 'chaine1' }, cur: { key: 'escapefromtarkov', game: 'Escape from Tarkov', id: 't', phase: 'farm', channel: 'chaine1', slug: TK, at: T0, tries: [], fails: 0 } } } });
    await d.minute(3); assert.strictEqual(d.store.farm.tab, 7); assert.strictEqual(d.store.farm.cur.channel, 'chaine2'); assert.deepStrictEqual(d.calls.created, []);
  }
  // Recherche en cours a la relance : refaite dans le meme onglet, sans declarer le jeu hors ligne.
  d = await start({ session: {}, tabs: [{ id: 7, url: 'https://www.twitch.tv/directory/category/' + TK, status: 'unloaded', discarded: true, lastAccessed: T0 }],
    store: { farm: { tab: 7, seq: 4, slugs: { escapefromtarkov: TK }, cur: { key: 'escapefromtarkov', game: 'Escape from Tarkov', id: 't', phase: 'search', channel: '', slug: TK, tok: '4', at: T0, tries: [], fails: 0 } } } });
  await d.minute(); assert.strictEqual(d.store.farm.tab, 7); assert.strictEqual(d.store.farm.cur.tok, '5'); assert.ok(d.tabs.find((x) => x.id === 7).url.includes('tatok=5')); assert.deepStrictEqual(d.calls.created, []); assert.deepStrictEqual(d.store.farm.none, {});
  // Lecture des campagnes en cours : page refermee et relecture tout de suite, pas dans 30 min.
  d = await start({ session: {}, tabs: [{ id: 8, url: 'https://www.twitch.tv/drops/campaigns', status: 'complete' }], store: { campaigns: { ts: 0, list: [] }, farm: { reading: { id: 8, at: T0 } } } });
  await d.minute(); assert.ok(d.calls.removed.includes(8)); assert.ok(d.calls.created.some((u) => u.includes('/drops/campaigns'))); assert.ok(!d.store.farm.readFail);
  // Onglet ferme ou repris juste avant la relance : la pause de 15 min tient. Chrome redemarre : elle tombe.
  for (const farm of [{ tab: null, hold: T0 + 10 * 60e3 }, { tab: 7, backAt: T0, last: { key: 'escapefromtarkov', channel: 'chaine1' } }]) {
    d = await start({ session: {}, tabs: farm.tab ? [{ id: 7, url: 'https://www.twitch.tv/ailleurs', status: 'complete', active: true, answers: true, live: { channel: 'ailleurs', enabled: true, playing: true } }] : [], store: { farm } });
    await d.minute(8); assert.deepStrictEqual(d.calls.created, []); assert.ok(d.store.farm.hold > T0);
    await d.minute(12); assert.strictEqual(d.calls.created.length, 1);
  }
  d = await start({ session: {}, store: { farm: { tab: null, hold: T0 + 10 * 60e3 } } }); d.on.startup(); await d.minute(3); assert.strictEqual(d.calls.created.length, 1);

  // Onglet epingle de l'utilisateur sur la meme chaine, ou farm sans onglet avant l'arret : pas touche.
  for (const [tab, extra] of [[7, { pinned: true }], [null, {}], [7, { answers: true, live: { channel: 'chaine1', enabled: true, playing: true } }], [7, { lastAccessed: T0 + H }]]) {
    d = await start({ tabs: [{ id: 50, url: 'https://www.twitch.tv/chaine1', status: 'complete', ...extra }], store: { farm: { tab, last: { key: 'escapefromtarkov', channel: 'chaine1' } } } });
    await d.minute(5); assert.strictEqual(d.tabs.find((x) => x.id === 50).url, 'https://www.twitch.tv/chaine1'); assert.notStrictEqual(d.store.farm.tab, 50);
  }
  // Deux pages Campagnes : on ne sait pas laquelle est la notre, aucune n'est fermee.
  d = await start({ tabs: [51, 52].map((id) => ({ id, url: 'https://www.twitch.tv/drops/campaigns', status: 'complete' })), store: { farm: { reading: { id: 8, at: T0 } } } }); await d.minute(2); assert.deepStrictEqual(d.calls.removed, []);
  // L'onglet du farm rouvert au premier plan est repris tel quel : pas de deuxieme chaine.
  d = await start({ tabs: [{ id: 50, url: 'https://www.twitch.tv/chaine1', status: 'complete', active: true, answers: true, live: { channel: 'chaine1', enabled: true, playing: true, game: TK, farm: true } }],
    store: { farm: { tab: 7, slugs: { escapefromtarkov: TK }, last: { key: 'escapefromtarkov', channel: 'chaine1' } } } });
  await d.minute(2); assert.strictEqual(d.store.farm.tab, 50); assert.strictEqual(d.store.farm.cur.phase, 'farm'); assert.deepStrictEqual(d.calls.created, []);

  // Rien n'avance sur deux chaines, avec un drop commence que 12 h d'attente feraient perdre : repris au bout
  // d'une heure, puis de trois. S'il avance entre-temps, il est repris tout de suite.
  {
    const drop = (percent) => ({ game: 'Fortnite', gameSlug: 'fortnite', campaign: 'Camp f', name: 'Rare', percent, remainingMin: 300 });
    const go = () => start({ settings: { games: ['Fortnite'] }, stats: { inProgress: [drop(20)], stuck: [{ key: 'Fortnite|Camp f|Rare' }], watchByGame: {} }, store: { campaigns: { ts: T0, list: [camp('f', 'Fortnite', 16)] } } });
    const fail = async (g) => { for (const c of ['c1', 'c2']) { await g.pick(c, 'fortnite'); await g.watch(31, 'fortnite'); } };
    const back = async (g) => { let n = 0; while (!g.store.farm.cur && n < 900) { n++; await wait(g, 1); } return n; };   // minutes avant le nouvel essai
    const wait = async (g, min) => { g.store.campaigns.ts = g.now() + min * 60000; g.store.inventoryRead = g.now() + min * 60000; await g.minute(min); };
    let g = await go(); await fail(g); assert.strictEqual(g.store.farm.cur, null); assert.strictEqual(g.store.farm.aside.fortnite.why, 'stuck');
    const waits = [await back(g)]; await fail(g); waits.push(await back(g)); assert.ok(Math.abs(waits[0] - 60) <= 2 && Math.abs(waits[1] - 180) <= 2, 'une heure, puis trois : ' + waits);
    g = await go(); g.store.campaigns.list = [camp('f', 'Fortnite', 90)]; await fail(g); assert.ok(await back(g) > 700, 'rien a perdre : douze heures');
    g = await go(); await fail(g); g.store.stats.inProgress = [drop(21)]; await wait(g, 2); assert.strictEqual(g.store.farm.cur.game, 'Fortnite'); assert.deepStrictEqual([g.store.farm.aside, g.store.farm.again], [{}, {}]);
  }

  // Echecs gardes malgre une bascule vers une campagne plus pressee : le jeu finit bien de cote.
  d = await start(); await d.pick('', TK); await d.pick('c1', 'fortnite'); await d.watch(16, 'fortnite'); assert.strictEqual(d.store.farm.cur.fails, 1);
  await d.pick('c2', 'fortnite'); await d.minute(); assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov'); await d.pick('', TK);
  assert.strictEqual(d.store.farm.cur.fails, 1); await d.pick('c2', 'fortnite'); await d.watch(16, 'fortnite'); assert.strictEqual(d.store.farm.aside.fortnite.why, 'stuck');
  // Mais un vieil echec ne transforme pas un "personne en direct" en mise de cote, et finit oublie.
  d = await start(); await d.pick('', TK); await d.pick('c1', 'fortnite'); await d.watch(16, 'fortnite'); await d.pick('c2', 'fortnite'); await d.minute(); d.farmTab().live = null; await d.pick('', TK); await d.pick('', 'fortnite');
  assert.deepStrictEqual(d.store.farm.aside, {}); assert.ok(d.store.farm.none.fortnite); assert.ok(d.store.farm.tried.f); await d.minute(361); assert.ok(!d.store.farm.tried.f);
  // Ordre change dans le popup : applique tout de suite, meme juste apres une bascule.
  const list = async (o) => { const old = JSON.parse(JSON.stringify(d.store.settings)); Object.assign(d.store.settings, o); d.on.changed({ settings: { oldValue: old, newValue: d.store.settings } }, 'local'); await flush(); };
  d = await start({ settings: { gamesOrder: 'manual', games: ['Fortnite', 'Escape from Tarkov'] } }); await d.pick('c1', 'fortnite');
  await list({ games: ['Escape from Tarkov', 'Fortnite'] }); assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov'); await d.pick('c2', TK);
  await list({ games: ['Fortnite', 'Escape from Tarkov'] }); assert.strictEqual(d.store.farm.cur.key, 'fortnite');
  // Deux jeux prioritaires : celui qui attend son prochain essai ne retient pas l'autre.
  d = await start({ settings: { games: ['Escape from Tarkov', 'Fortnite', 'Palia'], gamesFirst: ['Escape from Tarkov', 'Fortnite'] }, store: { campaigns: { ts: T0, list: [LIST[0], camp('p', 'Palia', 200)] }, farm: { none: { escapefromtarkov: T0 } } } });
  assert.strictEqual(d.store.farm.cur.key, 'palia'); await d.pick('c1', 'palia'); await d.minute(16); assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov'); await d.pick('', TK); await d.pick('c1', 'palia');
  await d.minute(16); assert.strictEqual(d.store.farm.cur.key, 'palia'); d.store.campaigns.list.push(LIST[1]); await d.minute(); assert.strictEqual(d.store.farm.cur.key, 'fortnite');
  // Chaine mise en pause par l'utilisateur : la bascule la laisse tranquille.
  d = await start(); await d.pick('', TK); await d.pick('c1', 'fortnite'); Object.assign(d.farmTab().live, { playing: false, userPaused: true }); await d.minute(40);
  assert.strictEqual(d.farmTab().url, 'https://www.twitch.tv/c1');

  // L'utilisateur s'est promene dans un autre annuaire, ou sur un autre site : son onglet lui est laisse.
  for (const o of [{ url: 'https://www.twitch.tv/directory/category/just-chatting', live: { channel: '', enabled: true } }, { url: 'https://exemple.fr/formulaire', status: 'loading', answers: false }]) {
    d = await start(); await d.pick('chaine1', TK); t = d.farmTab(); Object.assign(t, o, { lastAccessed: T0 + 60e3 }); await d.minute(8);
    assert.strictEqual(t.url, o.url); assert.deepStrictEqual(d.calls.reloaded, []); assert.strictEqual(d.calls.created.length, 1, '15 min sans rien ouvrir');
  }
  // Campagne finie pendant que l'utilisateur regarde : la suite attend son depart. "Passer ce jeu", non.
  d = await start(); await d.pick('chaine1', TK); t = d.farmTab(); t.active = true; d.tabs[0].active = false;
  await earn('t0', 't1');
  await d.minute(3); assert.strictEqual(d.calls.created.length, 1); assert.strictEqual(t.url, 'https://www.twitch.tv/chaine1'); assert.strictEqual(d.store.farm.waiting, true);
  t.active = false; await d.minute(); assert.ok(t.url.includes('/directory/game/Fortnite')); assert.strictEqual(d.store.farm.waiting, false);
  d = await start(); await d.pick('chaine1', TK); t = d.farmTab(); t.active = true; d.tabs[0].active = false;
  d.popup({ type: 'farmSkip', key: 'escapefromtarkov' }); await flush(); assert.ok(t.url.includes('/directory/game/Fortnite')); assert.strictEqual(d.calls.created.length, 1);

  // Meilleur ordre (1.22) : celle qui ferme prend la place tout de suite ; personne en direct, un essai par demi-heure au plus,
  // meme quand elle est du meme jeu que celle en cours.
  for (const [game, slug] of [['Fortnite', 'fortnite'], ['Escape from Tarkov', TK]]) {
    const long = { ...camp('e', 'Escape from Tarkov', 143), mins: [1500] };
    d = await start({ live: ['streamer'], settings: { games: ['Escape from Tarkov', 'Fortnite'], gamesOrder: 'manual' }, store: { campaigns: { ts: T0, list: [long] } } });
    await d.pick('c1', TK); assert.strictEqual(d.store.farm.cur.id, 'e');
    d.store.campaigns.list = [long, { ...camp('r', game, 5), mins: [60], chans: ['streamer'] }]; const tries = [];
    for (let i = 0; i < 65; i++) { await d.minute(); if (d.store.farm.cur.id === 'r') { tries.push(i); await d.pick('', slug); if (d.store.farm.cur.phase === 'search') await d.pick('c1', TK); } }
    assert.deepStrictEqual(tries, [0, 30, 60], game);
  }

  // Jeu prioritaire dont la campagne s'ouvre le soir : il passe devant tout de suite, meme s'il finit plus tard ;
  // personne en direct : le jeu quitte reprend, nouvel essai une demi-heure plus tard. Liste relue toutes les heures.
  d = await start({ settings: { gamesFirst: ['Fortnite'] }, store: { campaigns: { ts: T0, list: [LIST[0]] } } });
  assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov'); await d.pick('chaine1', TK); await d.minute(3); assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov');
  d.store.farm.urgentAt = d.store.stats.inProgressTs = T0 + 60e3; d.store.campaigns.list = LIST; await d.minute(); assert.strictEqual(d.store.farm.cur.key, 'fortnite');
  await d.pick('', 'fortnite'); assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov'); await d.pick('chaine1', TK);
  await d.minute(20); assert.strictEqual(d.store.farm.cur.key, 'escapefromtarkov'); await d.minute(12); assert.strictEqual(d.store.farm.cur.key, 'fortnite');
  for (const [first, n] of [[[], 0], [['Fortnite'], 1]]) {
    d = await start({ settings: { gamesFirst: first } }); await d.pick('chaine1', TK); await d.minute(62);
    assert.strictEqual(d.calls.created.filter((u) => u.includes('/drops/campaigns')).length, n);
  }
  // Ordre a la main : le premier de la liste, et changer l'ordre agit aussitot.
  d = await start({ settings: { gamesOrder: 'manual' } }); assert.strictEqual(d.store.farm.cur.key, 'fortnite');

  // Son : coupe pendant l'affichage, rendu quand l'utilisateur va sur l'onglet.
  d = await start(); await d.pick('chaine1', 'escape-from-tarkov'); t = d.farmTab(); t.mutedInfo = { muted: true, reason: 'extension', extensionId: 'ext' };
  assert.ok(d.calls.updated.some(([i, o]) => i === t.id && o.muted === true));
  d.on.activated({ tabId: t.id }); await flush(); assert.strictEqual(JSON.stringify(d.calls.updated.pop()), JSON.stringify([t.id, { muted: false }]));

  // Liste absente : page Campagnes lue en arriere-plan puis fermee, valeurs verifiees.
  d = await start({ store: { campaigns: null } });
  assert.deepStrictEqual(d.calls.created, ['https://www.twitch.tv/drops/campaigns']); const read = d.tabs[d.tabs.length - 1];
  const raw = (o) => ({ id: 'z', name: 'N', game: 'Fortnite', start: T0 - H, end: T0 + 99 * H, drops: [[60, 0]], chans: [], ...o });
  d.send({ type: 'campaigns', list: [raw(), raw({ id: 'subs', drops: [[0, 1], [30, 1]] }), raw({ id: 'x', end: 'demain' }), null, 'x', raw({ id: 7 })] }, read); await flush();
  assert.deepStrictEqual(d.store.campaigns.list.map((c) => c.id), ['z']); assert.deepStrictEqual(d.calls.removed, [read.id]);
  assert.strictEqual(d.store.farm.cur.game, 'Fortnite', 'le farm demarre dans la foulee');
  // Option "Ajouter les nouveaux jeux".
  {
    const three = ['Fortnite', 'escape from tarkov', 'Rocket League'];
    const g = await start({ settings: { gamesAuto: true } });
    const read = async (...games) => { g.send({ type: 'campaigns', list: games.map((game) => raw({ id: 'n-' + game, game })) }, { id: 77 }); await flush(); };
    await read('Fortnite', 'Palia'); assert.deepStrictEqual([g.store.settings.games, g.store.gamesOffered], [three, { ready: true, keys: ['fortnite', 'palia'] }], 'premiere lecture : notes, pas ajoutes');
    await read('Fortnite', 'Palia', 'Chess'); assert.deepStrictEqual(g.store.settings.games, [...three, 'Chess']);
    await read('Rust'); assert.deepStrictEqual([g.store.settings.games.slice(3), g.store.gamesNew.map((x) => x.game)], [['Chess', 'Rust'], ['Chess', 'Rust']]);
    g.store.settings.games = three; await read('Chess', 'Rust'); assert.deepStrictEqual(g.store.settings.games, three, 'retires : ils ne reviennent pas');
    g.advance(25 * H); await read('Aion 2'); assert.deepStrictEqual(g.store.gamesNew, [{ game: 'Aion 2', at: g.now() }], 'les anciens ne sont plus notes');
    // Bloque : pas ajoute a l'ouverture de sa campagne. Debloque (le popup retire sa cle) : ajoute a la lecture suivante.
    const n = g.store.settings.games.length; g.store.settings.gamesBlocked = ['Madden NFL 27'];
    await read('Madden NFL 27', 'Tetris'); assert.deepStrictEqual(g.store.settings.games.slice(n), ['Tetris']);
    g.store.settings.gamesBlocked = []; g.store.gamesOffered.keys = g.store.gamesOffered.keys.filter((k) => k !== 'maddennfl27');
    await read('Madden NFL 27', 'Tetris'); assert.deepStrictEqual(g.store.settings.games.slice(n), ['Tetris', 'Madden NFL 27']);
    for (const settings of [{}, { gamesAuto: true, enabled: false }]) { const o = await start({ settings, store: { gamesOffered: { ready: true, keys: ['fortnite'] } } }); o.send({ type: 'campaigns', list: [raw({ game: 'Palia' })] }, { id: 77 }); await flush(); assert.deepStrictEqual([o.store.settings.games, o.store.gamesOffered], [three, { ready: true, keys: ['fortnite'] }]); }
  }
  // Campagne reservee a certaines chaines : seules celles en direct sont cherchees, sans rien ouvrir si aucune ne l'est.
  {
    const own = (id, fin, ...chans) => ({ ...camp(id, 'Fortnite', fin), chans });
    const go = async (live, list, o = {}) => start({ live, settings: { games: ['Fortnite', 'Palia'] }, ...o, store: { campaigns: { ts: T0, list }, ...o.store } });
    let g = await go(['b'], [own('x', 20, 'a'), own('y', 30, 'a', 'b', 'c'), camp('p', 'Palia', 90)]);
    assert.strictEqual(g.store.farm.cur.id, 'y', 'premiere campagne du jeu hors ligne, la suivante est prise'); assert.ok(g.store.farm.none.x && !g.store.farm.none.fortnite);
    assert.ok(g.calls.created[0].includes('&tachan=b&tatok=')); assert.strictEqual(g.calls.created.length, 1);
    g = await go([], [own('x', 20, 'a'), camp('p', 'Palia', 90)]); assert.strictEqual(g.store.farm.cur.key, 'palia'); assert.strictEqual(g.calls.created.length, 1);
    g = await go([], [own('x', 20, 'a')]); assert.deepStrictEqual(g.calls.created, [], 'personne : aucun onglet'); await g.minute(14); const n = g.calls.probed; await g.minute(3); assert.ok(g.calls.probed > n, 'nouvel essai');
    // Urgente mais hors ligne : le jeu en cours continue, sans etre quitte.
    const live = []; g = await go(live, [own('x', 200, 'a'), camp('p', 'Palia', 90)], { settings: { games: ['Fortnite', 'Palia'], gamesFirst: ['Fortnite'] } }); await g.pick('c1', 'palia');
    await g.minute(20); assert.strictEqual(g.store.farm.cur.channel, 'c1'); live.push('a'); for (let i = 0; i < 16 && g.store.farm.cur.id === 'p'; i++) await g.minute(); assert.strictEqual(g.store.farm.cur.id, 'x');
    // Meme jeu : le streamer d'une campagne reservee lance son direct, elle passe devant ; il coupe, l'autre reprend. Pas plus d'un essai par demi-heure.
    const l2 = []; g = await go(l2, [camp('g', 'Fortnite', 90), own('x', 200, 'a')]); assert.strictEqual(g.store.farm.cur.id, 'g'); await g.pick('c1', 'fortnite');
    await g.minute(20); assert.strictEqual(g.store.farm.cur.channel, 'c1', 'hors ligne : rien n est quitte'); l2.push('a'); for (let i = 0; i < 16 && g.store.farm.cur.id === 'g'; i++) await g.minute();
    assert.strictEqual(g.store.farm.cur.id, 'x'); await g.pick('a', 'fortnite'); await g.minute(5); assert.strictEqual(g.store.farm.cur.channel, 'a'); assert.strictEqual(g.tabs.filter((x) => x.id >= 900).length, 1);
    l2.length = 0; Object.assign(g.farmTab().live, { playing: false, offline: true }); await g.minute(2); assert.strictEqual(g.store.farm.cur.id, 'g'); assert.ok(g.store.farm.none.x);
    await g.pick('c1', 'fortnite'); l2.push('a'); let back = 0; for (let i = 0; i < 60; i++) { await g.minute(); if (g.store.farm.cur.id === 'x') { back += 1; await g.pick('', 'fortnite'); await g.pick('c1', 'fortnite'); } } assert.ok(back >= 1 && back <= 2, 'une heure : deux essais au plus, ' + back);
    // Rien n'avance et pas d'autre chaine : seule cette campagne est mise de cote.
    g = await go(['a', 'b'], [own('x', 20, 'a'), own('y', 30, 'b')]); await g.pick('a', 'fortnite'); await g.watch(16, 'fortnite');
    assert.deepStrictEqual(names(g.store.farm.aside), ['x']); assert.strictEqual(g.store.farm.cur.id, 'y');
    // Meme jeu, la chaine en cours ne compte pas pour la campagne suivante : on en change.
    await g.pick('b', 'fortnite'); g.store.campaigns.list = [own('w', 40, 'a')]; await g.minute(2); assert.strictEqual(g.store.farm.cur.phase, 'search'); assert.ok(g.farmTab().url.includes('tachan=a'));
    // Raid vers une chaine hors liste.
    g = await go(['a', 'b'], [own('x', 20, 'a', 'b')]); await g.pick('a', 'fortnite'); Object.assign(g.farmTab(), { url: 'https://www.twitch.tv/raid' }); g.farmTab().live.channel = 'raid'; await g.minute(); assert.strictEqual(g.store.farm.cur.phase, 'search');
    // En direct sur un autre jeu : jamais affichee, la suivante est cherchee.
    g = await go(['a', 'b'], [own('x', 20, 'a', 'b')]); const ft = g.farmTab();
    Object.assign(ft, { url: 'https://www.twitch.tv/a', status: 'complete', answers: true, live: { channel: 'a', enabled: true, pageGame: 'chess' } }); g.send({ type: 'farmPick', channel: 'a', slug: 'fortnite', tok: '1' }, ft); await flush();
    assert.deepStrictEqual(g.calls.shown, []); assert.strictEqual(g.store.farm.cur.phase, 'search'); assert.ok(g.farmTab().url.includes('tachan=b&')); 
    // Trois chaines de suite sur un autre jeu : campagne en pause une heure, le reste du jeu continue. Meme sans affichage (onglet deja vu).
    const el = 'abcdefgh'.split(''); g = await go(el, [own('x', 50, ...el), camp('p', 'Palia', 90)]); g.store.farm.shown = true;
    const wrong = async () => { const f = g.farmTab(); const ch = /tachan=(\w)/.exec(f.url)[1]; const tok = /tatok=(\d+)/.exec(f.url)[1]; Object.assign(f, { url: 'https://www.twitch.tv/' + ch, status: 'complete', answers: true, live: { channel: ch, enabled: true, playing: true, game: 'chess', pageGame: 'chess' } }); g.send({ type: 'farmPick', channel: ch, slug: 'fortnite', tok }, f); await flush(); };
    await wrong(); assert.ok(g.farmTab().url.includes('tachan=b')); await wrong(); await wrong(); assert.strictEqual(g.store.farm.cur.key, 'palia'); assert.strictEqual(g.store.farm.aside.x.why, 'left'); assert.deepStrictEqual(g.calls.shown, []);
    // Image arretee (vu le 31/12/2026, Tarkov). Reservee : relancee une fois, puis l'autre chaine de la campagne, puis
    // un autre jeu, et nouvel essai une heure apres, pas douze.
    const stop = (x) => { x.farmTab().live.playing = false; };
    const on2 = [own('x', 50, 'a', 'b'), camp('p', 'Palia', 90)];
    g = await go(['a', 'b'], on2); assert.strictEqual(g.store.farm.cur.id, 'x'); await g.pick('a', 'fortnite'); g.calls.shown.length = 0; stop(g); await g.minute(2);
    assert.strictEqual(g.calls.shown.length, 2, 'une relance'); assert.strictEqual(g.store.farm.cur.channel, 'a'); await g.minute(2);
    assert.strictEqual(g.store.farm.cur.id, 'x'); assert.ok(g.farmTab().url.includes('tachan=b&'), 'meme campagne, autre chaine'); assert.strictEqual(g.store.farm.cur.fails, 0);
    await g.pick('b', 'fortnite'); stop(g); const vus = g.calls.shown.length; await g.minute(2); assert.deepStrictEqual([g.calls.shown.length - vus, g.calls.reloaded.length], [2, 0]); await g.minute(2); assert.deepStrictEqual([g.calls.shown.length - vus, g.calls.reloaded], [2, [g.store.farm.tab]], 'page rechargee, rien a l ecran'); await g.minute(5); assert.strictEqual(g.store.farm.cur.id, 'x', 'derniere chaine : trois relances'); assert.deepStrictEqual([g.calls.shown.length - vus, g.calls.reloaded.length], [6, 1]); await g.minute(1);
    assert.strictEqual(g.store.farm.cur.id, 'p'); assert.strictEqual(g.store.farm.aside.x.why, 'left'); assert.strictEqual(g.store.farm.aside.x.until - g.now(), H); assert.deepStrictEqual(g.store.farm.again, {}); assert.ok(!g.store.farm.tried.x);
    // Seule chaine de la campagne, que chaque relance fait repartir : gardee.
    g = await go(['a'], [own('x', 50, 'a'), camp('p', 'Palia', 90)]); await g.pick('a', 'fortnite');
    for (let i = 0; i < 6; i++) { stop(g); await g.minute(2); g.farmTab().live.playing = true; await g.minute(11); } assert.deepStrictEqual([g.store.farm.cur.id, g.store.farm.cur.channel, g.store.farm.aside], ['x', 'a', {}]);
    // Elle relit 10 min, puis s'arrete encore : rechargee a nouveau avant tout affichage.
    g = await go(['a'], [own('x', 50, 'a')]); await g.pick('a', 'fortnite'); for (const n of [1, 2, 3]) { stop(g); await g.minute(n === 1 ? 4 : 2); assert.strictEqual(g.calls.reloaded.length, n); g.farmTab().live.playing = true; await g.minute(11); }
    // Elle ferme dans 2 h, il reste 1 h a regarder : reprise avant une heure, a temps.
    g = await go(['a'], [own('x', 2, 'a'), camp('p', 'Palia', 90)]); assert.strictEqual(g.store.farm.cur.id, 'x'); await g.pick('a', 'fortnite'); stop(g); await g.minute(10); assert.strictEqual(g.store.farm.cur.id, 'p');
    assert.strictEqual(g.store.farm.aside.x.until - g.now(), (T0 + 2 * H - g.now() - H) / 2);
    // Ouverte a toutes : la pause vaut pour tout le jeu, la plus pressee de ses campagnes decide ; une autre, reservee, non.
    { const c2 = (id, min, o) => ({ ...camp(id, 'Fortnite', 2, [min]), ...o }); g = await go([], [c2('g', 15), c2('h', 70), c2('r', 100, { chans: ['z'] }), camp('p', 'Palia', 90)]);
      for (const c of ['c1', 'c2', 'c3', 'c4', 'c5']) { await g.pick(c, 'fortnite'); stop(g); await g.minute(4); } assert.strictEqual(g.store.farm.aside.fortnite.until - g.now(), Math.max(5 * 60e3, (T0 + 2 * H - g.now() - 70 * 60e3) / 2)); }
    // Reservee : sa pause ne depend que d'elle, pas de la campagne ouverte a tous qui ferme avant.
    g = await go(['a'], [{ ...own('x', 200, 'a'), mins: [60] }, camp('g', 'Fortnite', 3, [60])]); assert.strictEqual(g.store.farm.cur.id, 'x'); await g.pick('a', 'fortnite'); stop(g); await g.minute(10); assert.strictEqual(g.store.farm.aside.x.until - g.now(), H);
    // Ouverte a toutes les chaines : une autre apres chaque arret, jamais comptee comme un echec ; cinq de suite, un autre jeu.
    g = await go([], [camp('g', 'Fortnite', 50), camp('p', 'Palia', 90)]); assert.strictEqual(g.store.farm.cur.id, 'g');
    for (const c of ['c1', 'c2', 'c3', 'c4', 'c5']) { assert.deepStrictEqual([g.store.farm.cur.id, g.store.farm.cur.phase, g.store.farm.cur.fails], ['g', 'search', 0]); assert.ok(c === 'c1' || g.farmTab().url.includes('taskip=')); await g.pick(c, 'fortnite'); stop(g); await g.minute(4); }
    assert.strictEqual(g.store.farm.cur.id, 'p'); assert.strictEqual(g.store.farm.aside.fortnite.why, 'left');
    // Plus personne d'autre sur la campagne : un autre jeu tout de suite, sans mise de cote ni chaine ecartee ensuite.
    g = await go([], [camp('g', 'Fortnite', 50), camp('p', 'Palia', 90)]); await g.pick('c1', 'fortnite'); stop(g); await g.minute(4); await g.pick('', 'fortnite');
    assert.strictEqual(g.store.farm.cur.id, 'p'); assert.strictEqual(g.store.farm.aside.fortnite.until - g.now(), H); assert.deepStrictEqual([g.store.farm.tried, g.store.farm.again], [{}, {}]);
    // Chaque arret est note avec l'etat du lecteur, et l'heure de la reprise ; les trente derniers.
    g = await go(['a'], [own('x', 50, 'a')]); await g.pick('a', 'fortnite'); g.farmTab().live.player = { v: ['1 4 0 0 1 60 1'], ad: true, txt: '' }; g.farmTab().live.trace = { log: ['-90 waiting 0 2'], ads: ['video-ad-label'] }; stop(g); await g.minute(2); const at = g.now();
    g.farmTab().live.playing = true; g.farmTab().live.trace = { log: ['-9 playing 0 4'], ads: [] }; await g.minute(3); assert.deepStrictEqual(g.store.farm.stops, [{ at, ch: 'a', v: ['1 4 0 0 1 60 1'], ad: true, txt: '', log: ['-90 waiting 0 2'], ads: ['video-ad-label'], back: at + 60000, after: { log: ['-9 playing 0 4'], ads: [] } }]);
    // Deblocages de l'image : un par arret, complete a la reprise ; les trente derniers. Un essai rate n'empeche ni de noter l'arret, ni d'afficher l'onglet.
    { const h = await go(['a'], [own('x', 50, 'a')]); await h.pick('a', 'fortnite'); const live = h.farmTab().live; live.kick = { at: 5, ch: 'a', n: 1 }; await h.minute(2); assert.deepStrictEqual(h.store.farm.kicks, [{ at: 5, ch: 'a', n: 1 }]);
      live.kick = { at: 5, ch: 'a', n: 2, back: 9 }; await h.minute(1); assert.deepStrictEqual(h.store.farm.kicks, [{ at: 5, ch: 'a', n: 2, back: 9 }]); assert.ok(!h.store.farm.stops);
      for (let i = 10; i < 45; i++) { live.kick = { at: i, ch: 'a', n: 1 }; await h.minute(1); } assert.deepStrictEqual([h.store.farm.kicks.length, h.store.farm.kicks[29].at], [30, 44]);
      const vus = h.calls.shown.length; stop(h); live.kick = { at: 99, ch: 'a', n: 3 }; await h.minute(2); assert.deepStrictEqual([h.store.farm.stops.length, h.calls.shown.length, h.store.farm.kicks[29].at], [1, vus + 2, 99]); }
    for (let i = 0; i < 32; i++) { stop(g); await g.minute(2); g.farmTab().live.playing = true; await g.minute(11); } assert.strictEqual(g.store.farm.stops.length, 30);
    // Chrome reduit : l'arret est note quand meme, une fois, sans rien changer d'autre.
    g = await go(['a'], [own('x', 50, 'a')], { windowState: 'fullscreen' }); await g.pick('a', 'fortnite'); stop(g); await g.minute(2); const t2 = g.now(); await g.minute(6);
    assert.deepStrictEqual([g.store.farm.stops, g.store.farm.cur.channel, g.calls.shown], [[{ at: t2, ch: 'a', small: true }], 'a', []]);
    // Repris une heure apres sur la meme chaine : ce n'est pas la fin de cet arret.
    g = await go(['a'], [own('x', 50, 'a')]); await g.pick('a', 'fortnite'); stop(g); await g.minute(11); assert.strictEqual(g.store.farm.cur, null); for (let i = 0; i < 90 && !g.store.farm.cur; i++) { g.store.inventoryRead = g.now(); g.store.campaigns.ts = g.now(); await g.minute(); }
    await g.pick('a', 'fortnite'); await g.minute(2); assert.strictEqual(g.store.farm.cur.channel, 'a'); assert.deepStrictEqual(g.store.farm.stops.map((x) => x.back), [undefined]);
    // L'utilisateur est sur l'onglet arrete : un seul arret note, pas un par minute.
    g = await go(['a'], [own('x', 50, 'a')]); await g.pick('a', 'fortnite'); g.farmTab().active = true; g.tabs[0].active = false; stop(g); await g.minute(8); assert.strictEqual(g.store.farm.stops.length, 1);
    // Relances trop rapprochees (moins de 10 min de lecture d'affilee) : trois au plus.
    g = await go(['a'], [own('x', 50, 'a'), camp('p', 'Palia', 90)]); await g.pick('a', 'fortnite'); g.calls.shown.length = 0;
    for (let i = 0; i < 5 && g.store.farm.cur.id === 'x'; i++) { stop(g); await g.minute(2); if (g.store.farm.cur.id === 'x') { g.farmTab().live.playing = true; await g.minute(6); } } assert.deepStrictEqual([g.store.farm.cur.id, g.calls.shown.length], ['p', 6]);
    // "Rien n'avance" sur a, image arretee sur b : l'echec de a reste compte apres la pause.
    g = await go(['a', 'b'], on2); await g.pick('a', 'fortnite'); await g.watch(16, 'fortnite'); await g.pick('b', 'fortnite'); assert.strictEqual(g.store.farm.cur.fails, 1); stop(g); await g.minute(10);
    assert.strictEqual(g.store.farm.aside.x.why, 'left'); assert.deepStrictEqual([g.store.farm.tried.x.tries, g.store.farm.tried.x.fails], [[], 1]);
    // Raid : la nouvelle chaine a droit a sa relance.
    g = await go([], [camp('g', 'Fortnite', 50)]); await g.pick('c1', 'fortnite'); stop(g); await g.minute(2); Object.assign(g.farmTab(), { url: 'https://www.twitch.tv/r1' }); Object.assign(g.farmTab().live, { channel: 'r1', playing: true }); await g.minute(1);
    g.calls.shown.length = 0; stop(g); await g.minute(2); assert.deepStrictEqual([g.store.farm.cur.channel, g.calls.shown.length], ['r1', 2]);
    // Raid vers l'autre chaine de la campagne, page deja rechargee sur la premiere : elle y a droit aussi.
    { const l = ['a']; const r = await go(l, [own('x', 50, 'a', 'b')]); await r.pick('a', 'fortnite'); stop(r); await r.minute(4); assert.strictEqual(r.calls.reloaded.length, 1);
      l[0] = 'b'; r.farmTab().url = 'https://www.twitch.tv/b'; Object.assign(r.farmTab().live, { channel: 'b', playing: true }); await r.minute(1); stop(r); await r.minute(4); assert.deepStrictEqual([r.store.farm.cur.channel, r.calls.reloaded.length], ['b', 2]); }
    // Un drop qui avance entre deux arrets : le compte des streams arretes repart de zero.
    g = await go([], [camp('g', 'Fortnite', 50), camp('p', 'Palia', 90)], { stats: { inProgress: [], watchByGame: {} } });
    for (let i = 1; i <= 7; i++) { g.store.inventoryRead = g.now(); await g.pick('c' + i, 'fortnite'); for (const n of [0, 1]) { g.store.stats.inProgress = [{ name: 'Casque', game: 'Fortnite', gameSlug: 'fortnite', campaign: 'Camp g', percent: i * 5 + n, remainingMin: 200 }]; await g.watch(1, 'fortnite'); } stop(g); await g.minute(4); }
    assert.deepStrictEqual([g.store.farm.cur.id, g.store.farm.aside], ['g', {}]);
    // Mise de cote d'une campagne ouverte a tous : la reservee du meme jeu reste possible.
    g = await go(['a'], [camp('g', 'Fortnite', 90), own('x', 200, 'a')], { store: { farm: { aside: { fortnite: { until: T0 + 9 * H, why: 'stuck' } } } } }); assert.strictEqual(g.store.farm.cur.id, 'x');
    g = await go(['a'], [own('x', 200, 'a')], { store: { farm: { aside: { fortnite: { until: T0 + 9 * H, why: 'skip' } } } } }); assert.strictEqual(g.store.farm.cur, null, 'passe par l utilisateur');
    // Liste des chaines lue pendant le farm : la chaine en cours n'en est pas, on en change ; pas sous les yeux de l'utilisateur.
    g = await go(['a'], [{ ...camp('x', 'Fortnite', 90) }]); await g.pick('c1', 'fortnite'); g.store.campaigns.list[0].chans = ['a']; const u = g.farmTab(); g.tabs[0].active = false; u.active = true; await g.minute(2); assert.strictEqual(g.store.farm.cur.channel, 'c1');
    u.active = false; g.tabs[0].active = true; u.lastAccessed = 1.8e12 + 2 * 60e3; await g.minute(); assert.ok(u.url.includes('tachan=a')); assert.strictEqual(g.store.farm.tab, u.id);
    // L'utilisateur va lui-meme sur une chaine qui ne compte pas : l'onglet lui est laisse.
    g = await go(['a'], [own('x', 90, 'a')]); await g.pick('a', 'fortnite'); const mine = g.farmTab(); g.tabs[0].active = false; mine.active = true; mine.url = 'https://www.twitch.tv/ami'; mine.live.channel = 'ami'; await g.minute(); assert.strictEqual(g.store.farm.tab, null);
    g.tabs[0].active = true; mine.active = false; await g.minute(3); assert.strictEqual(mine.url, 'https://www.twitch.tv/ami'); assert.deepStrictEqual(g.calls.removed, []);
    // Huit streamers en direct sur un autre jeu : un essai par quart d'heure, l'autre campagne avance entre-temps.
    g = await go('abcdefgh'.split(''), [camp('g', 'Fortnite', 90), ...'abcdefgh'.split('').map((c) => own('x' + c, 200, c))]); let tried = [];
    const drive = async () => { for (let i = 0; i < 9 && g.store.farm.cur && g.store.farm.cur.phase === 'search'; i++) { if (g.store.farm.cur.id === 'g') await g.pick('c1', 'fortnite'); else { tried.push(g.store.farm.cur.id); await g.pick('', 'fortnite'); } } };
    await drive(); for (let i = 0; i < 120; i++) { await g.minute(); await drive(); }
    assert.ok(tried.length >= 7 && tried.length <= 9, 'essais en deux heures : ' + tried); assert.strictEqual(new Set(tried).size, Math.min(8, tried.length), 'chacune son tour'); assert.strictEqual(g.store.farm.cur.id, 'g');
    // Campagne suivante aux chaines inconnues : l'onglet du farm attend la lecture au lieu d'etre ferme.
    g = await go([], [camp('g', 'Fortnite', 90)]); await g.pick('c1', 'fortnite'); const keep = g.store.farm.tab; g.store.campaigns.list = [{ ...own('n', 90), chans: undefined }]; await g.minute(); assert.deepStrictEqual(g.calls.removed, []); assert.strictEqual(g.store.farm.tab, keep);
    // Chaines pas encore lues : la page Campagnes est relue d'abord, une fois ; une lecture sans elles garde celles connues.
    const bare = (c) => { const o = { ...c }; delete o.chans; return o; };
    g = await go(['a'], [bare(own('x', 20))]); assert.deepStrictEqual(g.calls.created, ['https://www.twitch.tv/drops/campaigns']); await g.minute(); assert.strictEqual(g.calls.created.length, 1);
    const rd = g.tabs[g.tabs.length - 1]; const seen = (chans) => [{ id: 'x', name: 'N', game: 'Fortnite', start: T0 - H, end: T0 + 99 * H, drops: [[60, 0]], ...(chans ? { chans } : {}) }];
    g.send({ type: 'campaigns', list: seen(['A']) }, rd); await flush(); assert.ok(g.calls.created[1].includes('tachan=a'), g.calls.created.join()); g.send({ type: 'campaigns', list: seen() }, { id: 77 }); await flush(); assert.deepStrictEqual(g.store.campaigns.list[0].chans, ['a']);
    // Date du dernier depliage : notee meme si les chaines sont illisibles, gardee si la carte n'a pas ete depliee.
    assert.ok(!('readAt' in g.store.campaigns.list[0])); g.send({ type: 'campaigns', list: seen(['A']).map((c) => ({ ...c, asked: true })) }, { id: 77 }); await flush();
    const read = g.store.campaigns.list[0].readAt; assert.ok(read > 0 && !('asked' in g.store.campaigns.list[0])); await g.minute();
    g.send({ type: 'campaigns', list: seen() }, { id: 77 }); await flush(); assert.strictEqual(g.store.campaigns.list[0].readAt, read);
    g.send({ type: 'campaigns', list: seen().map((c) => ({ ...c, asked: true })) }, { id: 77 }); await flush(); assert.ok(g.store.campaigns.list[0].readAt > read); assert.deepStrictEqual(g.store.campaigns.list[0].chans, ['a']);
    g.send({ type: 'campaigns', list: seen().map((c) => ({ ...c, id: 'neuve', asked: true })) }, { id: 77 }); await flush(); assert.ok(g.store.campaigns.list[0].readAt > 0 && !g.store.campaigns.list[0].chans, 'illisible des le premier essai : notee quand meme');
    // Beaucoup de jeux hors ligne : la note n'est pas effacee au bout de 15 min.
    { const many = Array.from({ length: 20 }, (_, i) => 'Jeu ' + i); g = await start({ settings: { games: many }, store: { campaigns: { ts: T0, list: many.map((x, i) => camp('m' + i, x, 90)) }, farm: { none: Object.fromEntries(many.map((x, i) => ['jeu' + i, T0])) } } });
      await g.minute(68); assert.deepStrictEqual([Object.keys(g.store.farm.none).length, g.calls.created.length], [20, 0]); await g.minute(4); assert.strictEqual(g.calls.created.length, 1); }
    g = await go([], [bare(own('x', 20))]); await g.minute(3); assert.strictEqual(g.store.farm.readFail.why, 'unreadable'); assert.ok(g.store.farm.cur, 'illisible : comme avant, une chaine de l annuaire');
  }
  // Un onglet gagne deja ce jeu : jamais de deuxieme stream (vu par Valentin le 23/12/2026).
  {
    const own = (id, name, ...chans) => ({ ...camp(id, 'Fortnite', 90, [120]), name, chans });
    const L = [{ ...camp('g', 'Fortnite', 90), name: 'Tous' }, own('x', 'Marta', 'a'), own('y', 'Bebe', 'b')];
    const go = async (o = {}) => { const g = await start({ live: ['a', 'b'], settings: { games: ['Fortnite', 'Palia'] }, ...o, store: { campaigns: { ts: T0, list: [...L, camp('p', 'Palia', 200)] }, ...o.store } }); return g; };
    const mineTab = (ch, o = {}, id = 60) => ({ id, url: 'https://www.twitch.tv/' + ch, status: 'complete', answers: true, live: { channel: ch, enabled: true, playing: true, game: 'fortnite', ...o } });
    // L'onglet du farm passe entre les mains de l'utilisateur, puis revient sur sa chaine : repris apres la pause, sans rien ouvrir.
    let g = await go({ settings: { games: ['Fortnite'] } }); assert.strictEqual(g.store.farm.cur.id, 'x'); await g.pick('a', 'fortnite'); const t1 = g.farmTab();
    g.tabs[0].active = false; Object.assign(t1, { active: true, url: 'https://www.twitch.tv/ami', lastAccessed: T0 + 60e3 }); t1.live.channel = 'ami'; await g.minute();
    assert.strictEqual(g.store.farm.tab, null); assert.deepStrictEqual([g.store.farm.gone.why, g.store.farm.gone.tab, g.store.farm.gone.channel], ['moved', t1.id, 'a']);
    g.tabs[0].active = true; Object.assign(t1, { active: false, url: 'https://www.twitch.tv/a' }); t1.live.channel = 'a'; await g.minute(10); assert.strictEqual(g.store.farm.tab, null, 'quinze minutes sans y toucher');
    await g.minute(20); assert.strictEqual(g.calls.created.length, 1, 'aucun deuxieme stream'); assert.strictEqual(g.store.farm.tab, t1.id); assert.deepStrictEqual([g.store.farm.cur.id, g.store.farm.cur.phase, g.store.farm.gone], ['x', 'farm', null]);
    g.store.earned = { ts: T0 + 99 * H, ids: ['x0', 'y0', 'g0', 'g1'] }; await g.minute(); assert.deepStrictEqual(g.calls.removed, [t1.id], 'referme quand tout est gagne');
    // Onglet de l'utilisateur : rien ne s'ouvre, et il n'est ni pris ni ferme. Parti, le farm demarre.
    g = await go({ tabs: [mineTab('b')] }); assert.deepStrictEqual(g.calls.created, []); assert.strictEqual(g.store.farm.already, 'fortnite'); assert.ok(g.store.farm.tab == null);
    g.tabs.splice(g.tabs.findIndex((x) => x.id === 60), 1); await g.minute(); assert.strictEqual(g.calls.created.length, 1); assert.strictEqual(g.store.farm.already, '');
    // Nom affiche different de l'adresse du jeu.
    assert.deepStrictEqual((await go({ tabs: [mineTab('b', { game: 'fortnite-1', gameName: 'Fortnite' })] })).calls.created, []);
    // En pause, sur un autre jeu, ou sur une chaine qui ne fait rien avancer : le farm s'ouvre.
    for (const x of [mineTab('b', { playing: false }), mineTab('b', { game: 'chess' }), mineTab('inconnue')]) assert.strictEqual((await go({ tabs: [x] })).calls.created.length, 1);
    // Campagne ouverte a tous : l'inventaire dit si elle avance.
    const inv = (o) => ({ stats: { inProgress: [{ campaign: 'Tous', game: 'Fortnite', gameSlug: 'fortnite', name: 'n', percent: 20 }], ...o } });
    assert.strictEqual((await go({ tabs: [mineTab('inconnue')], ...inv() })).calls.created.length, 0);
    const key = require('../src/shared/util.js').dropKey({ campaign: 'Tous', game: 'Fortnite', gameSlug: 'fortnite', name: 'n' });
    assert.strictEqual((await go({ tabs: [mineTab('inconnue')], ...inv({ stuck: [{ key }] }) })).calls.created.length, 1, 'drops bloques');
    // Un jeu prioritaire deja regarde ailleurs n'interrompt pas celui du farm.
    g = await go({ live: [], settings: { games: ['Palia'] } }); await g.pick('c1', 'palia'); g.tabs.push(mineTab('b')); Object.assign(g.store.settings, { games: ['Fortnite', 'Palia'], gamesFirst: ['Fortnite'] }); await g.minute(3);
    assert.strictEqual(g.store.farm.cur.key, 'palia'); assert.strictEqual(g.calls.created.length, 1);
    // Un onglet gagne deja des drops d'un AUTRE jeu : rien ne s'ouvre non plus, meme si ce jeu est mis de cote (vu par Valentin le 27/12/2026).
    const pal = (o = {}) => ({ inProgress: [{ campaign: 'Camp p', game: 'Palia', gameSlug: 'palia', name: 'n', percent: 20 }], ...o });
    const onPalia = (o) => mineTab('ami', { game: 'palia', ...o }); const pkey = require('../src/shared/util.js').dropKey(pal().inProgress[0]);
    g = await go({ settings: { games: ['Fortnite', 'Palia'], gamesOrder: 'manual' }, tabs: [onPalia()], stats: pal(), store: { farm: { aside: { palia: { until: T0 + 9 * H, why: 'stuck' } } } } });
    assert.deepStrictEqual(g.calls.created, [], 'un autre jeu avance deja'); assert.strictEqual(g.store.farm.already, 'palia'); await g.minute(20); assert.deepStrictEqual(g.calls.created, []);
    // Jeu pas suivi : pareil. Ses drops sont bloques, rien n'y est en cours, ou l'onglet est en pause : le farm s'ouvre.
    const alone = { settings: { games: ['Fortnite'] } };
    assert.deepStrictEqual((await go({ ...alone, tabs: [onPalia()], stats: pal() })).calls.created, []);
    for (const [x, s] of [[onPalia(), pal({ stuck: [{ key: pkey }] })], [onPalia(), {}], [onPalia({ playing: false }), pal()]]) assert.strictEqual((await go({ ...alone, tabs: [x], stats: s })).calls.created.length, 1);
    // Ouvert pendant que le farm tourne : le farm garde son stream tant qu'il avance. Quand plus rien n'y
    // avance, il laisse la place : son onglet se ferme, le jeu n'est PAS mis de cote, aucune autre chaine.
    const alone2 = { live: [], settings: { games: ['Fortnite'] } };
    g = await go(alone2); await g.pick('c1', 'fortnite'); const ft = g.store.farm.tab; g.store.stats = pal(); g.tabs.push(onPalia());
    await g.watch(8, 'fortnite'); assert.strictEqual(g.store.farm.tab, ft); await g.watch(12, 'fortnite');
    assert.deepStrictEqual([g.store.farm.tab, g.store.farm.cur, g.store.farm.already, names(g.store.farm.aside).length, names(g.store.farm.tried).length, g.calls.created.length], [null, null, 'palia', 0, 0, 1]); assert.deepStrictEqual(g.calls.removed, [ft]);
    g.tabs.splice(g.tabs.findIndex((x) => x.id === 60), 1); await g.minute(); assert.strictEqual(g.calls.created.length, 2, 'l autre onglet parti, le farm reprend');
    // Jamais bloque sans fin : sans mouvement depuis une demi-heure, l'autre onglet ne compte plus (carte sans jeu, que l'alerte ne juge pas ; campagne reservee sans rien en cours).
    const bare = { inProgress: [{ campaign: 'Camp p', game: '', gameSlug: '', name: 'n', percent: 20 }] };
    for (const o of [{ ...alone, tabs: [onPalia()], stats: bare }, { settings: { games: ['Fortnite'] }, tabs: [mineTab('b')], stats: { inProgress: [] } }]) {
      g = await go(o); await g.watch(25, 'chess'); assert.deepStrictEqual(g.calls.created, []); await g.watch(10, 'chess'); assert.strictEqual(g.calls.created.length, 1, 'le farm repart');
    }
    // Il avance : rien ne s'ouvre, aussi longtemps que ca dure.
    g = await go({ ...alone, tabs: [onPalia()], stats: pal() });
    for (let i = 0; i < 9; i++) { g.store.stats.progress = { [pkey]: { pct: 20 + i, since: g.now() } }; await g.watch(10, 'palia'); } assert.deepStrictEqual(g.calls.created, []);
    // Inventaire plus relu : un autre jeu ne bloque qu'une demi-heure ; le meme jeu, toujours (comme avant).
    g = await go({ ...alone, tabs: [onPalia()], stats: pal() }); await g.minute(35); assert.strictEqual(g.calls.created.length, 1);
    g = await go({ ...alone, tabs: [mineTab('inconnue')], ...inv() }); await g.minute(60); assert.deepStrictEqual(g.calls.created, []);
    // Le farm fait avancer Fortnite ; un autre onglet y joue une chaine quelconque : ce n'est pas lui qui gagne.
    const both = async () => { const x = await go(alone2); await x.pick('c1', 'fortnite'); x.store.stats = { ...inv().stats, progress: { [key]: { pct: 20, since: x.now() } } }; x.tabs.push(mineTab('inconnue')); await x.watch(3, 'fortnite'); return x; };
    g = await both(); const bt = g.farmTab(); bt.live = { ...bt.live, playing: false, offline: true }; await g.minute(5);
    assert.deepStrictEqual(g.calls.removed, [], 'direct fini : il change de chaine, il ne ferme pas'); assert.strictEqual(g.store.farm.cur.phase, 'search');
    g = await both(); Object.assign(g.store.settings, { games: ['Fortnite', 'Palia'], gamesFirst: ['Palia'] }); await g.minute(3); assert.strictEqual(g.store.farm.cur.key, 'palia', 'le jeu prioritaire passe devant');
    // Notre ancien onglet est repris meme si un autre onglet gagne aussi et vient avant lui.
    g = await go({ settings: { games: ['Fortnite'] } }); await g.pick('a', 'fortnite'); const ex = g.farmTab(); g.tabs[0].active = false; Object.assign(ex, { active: true, url: 'https://www.twitch.tv/ami', lastAccessed: T0 + 60e3 }); ex.live.channel = 'ami'; await g.minute();
    g.tabs[0].active = true; Object.assign(ex, { active: false, url: 'https://www.twitch.tv/a' }); ex.live.channel = 'a'; g.store.stats = pal(); g.tabs.unshift(onPalia()); await g.minute(20); assert.strictEqual(g.store.farm.tab, ex.id);
    // Ferme a la main : note pour le diagnostic.
    g = await go(); await g.pick('a', 'fortnite'); g.tabs.splice(g.tabs.indexOf(g.farmTab()), 1); await g.minute(); assert.strictEqual(g.store.farm.gone.why, 'closed');
    // Carte de l'inventaire sans jeu : la campagne reservee avance, elle n'est pas mise de cote.
    g = await go({ stats: { inProgress: [{ campaign: 'Marta', game: '', gameSlug: '', name: 'n', percent: 30 }, { campaign: 'Tous', game: 'Fortnite', gameSlug: 'fortnite', name: 'm', percent: 5 }] } });
    await g.pick('a', 'fortnite'); await g.watch(25, 'fortnite'); assert.deepStrictEqual([g.store.farm.cur.id, g.store.farm.cur.channel, names(g.store.farm.aside).length], ['x', 'a', 0]);
    // Elle n'avance plus du tout : quittee au bout d'une demi-heure, pas plus tot. Elle avance : gardee.
    await g.watch(20, 'fortnite'); assert.ok(g.store.farm.aside.x, 'carte figee sans jeu'); assert.notStrictEqual(g.store.farm.cur.id, 'x');
    g = await go({ stats: { inProgress: [{ campaign: 'Marta', game: '', gameSlug: '', name: 'n', percent: 1 }] } }); await g.pick('a', 'fortnite');
    for (let i = 0; i < 8; i++) { await g.watch(10, 'fortnite'); g.store.stats.inProgress[0].percent += 5; } assert.deepStrictEqual([g.store.farm.cur.id, names(g.store.farm.aside).length], ['x', 0]);
    // Un nouvel onglet a ete ouvert depuis : l'ancien, laisse a l'utilisateur, n'est plus jamais repris.
    g = await go({ settings: { games: ['Fortnite'] } }); await g.pick('a', 'fortnite'); const old = g.farmTab(); g.tabs[0].active = false; Object.assign(old, { active: true, url: 'https://www.twitch.tv/ami', lastAccessed: T0 + 60e3 }); old.live.channel = 'ami'; await g.minute();
    g.tabs[0].active = true; old.active = false; await g.minute(20); assert.strictEqual(g.calls.created.length, 2); const { tab: gt, channel: gc, why } = g.store.farm.gone; assert.deepStrictEqual([gt, gc, why], [null, '', 'moved']);
  }
  // Page illisible ou deconnectee : dit, et pas reessaye en boucle.
  d = await start({ store: { campaigns: null } }); await d.minute(3); assert.strictEqual(d.store.farm.readFail.why, 'unreadable');
  await d.minute(20); assert.strictEqual(d.calls.created.length, 1); await d.minute(12); assert.strictEqual(d.calls.created.length, 2);
  d.send({ type: 'campaigns', login: true }, d.tabs[d.tabs.length - 1]); await flush(); assert.strictEqual(d.store.farm.readFail.why, 'login'); assert.strictEqual(d.store.campaigns, null);

  // L'inventaire est garde ouvert pour les jeux suivis, meme sans "Inventaire auto".
  d = boot({ store: { settings: { enabled: true, autoFarm: true, games: ['Rust'] }, campaigns: { ts: T0, list: [] } } }); d.on.alarm({ name: 'inventory' }); await flush();
  assert.deepStrictEqual(d.calls.created, [INV]);
}
// Juste apres une mise a jour : les onglets qu'on recharge ne sont pas des alertes, celui qu'on laisse, si.
{
  const tw = (id, o) => ({ id, windowId: 1, status: 'complete', url: 'https://www.twitch.tv/c' + id, ...o });
  const d = boot({ store: { settings: {} }, tabs: [tw(1, { active: true }), tw(2), tw(3)] });
  await flush(); await d.on.installed({ reason: 'update' }); await flush(); assert.deepStrictEqual(d.calls.reloaded, [2, 3]); assert.strictEqual(d.calls.badge.at(-1), '1');
  d.advance(61000); await d.minute(); assert.strictEqual(d.calls.badge.at(-1), '3', 'toujours muets une minute apres : vraies alertes');
  // Un onglet lent retarde le releve du demarrage : fini apres coup, il ne doit pas etre garde.
  const e = boot({ store: { settings: {} }, tabs: [tw(1, { active: true }), tw(2), tw(3)] }); const send = e.api.tabs.sendMessage; let free; let slow = true;
  e.api.tabs.sendMessage = async (id, m) => { if (id === 3 && slow) await new Promise((r) => { free = r; }); return send(id, m); };
  await flush(); const done = e.on.installed({ reason: 'update' }); await flush(); slow = false; if (free) free(); await done; await flush(); assert.strictEqual(e.calls.badge.at(-1), '1', 'releve perime');
}
// Dossier remplace par une autre version : relancee seule, une fois, et pas pendant la copie.
{
  const disk = { version: '1.0.0' }; const d = boot({ disk }); await d.minute(5); assert.strictEqual(d.calls.restarts, undefined);
  disk.version = ''; await d.minute(3); assert.strictEqual(d.calls.restarts, undefined, 'manifest illisible');
  disk.version = '1.1.0'; await d.minute(); assert.strictEqual(d.calls.restarts, undefined, 'une minute de marge'); await d.minute(); assert.strictEqual(d.calls.restarts, 1);
  await d.minute(10); assert.strictEqual(d.calls.restarts, 1, 'jamais en boucle');
  disk.version = '1.0.0'; await d.minute(3); assert.strictEqual(d.calls.restarts, 1);
}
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
  d.advance(60000); d.on.alarm({ name: 'badge' }); await flush();
  assert.strictEqual(d.calls.badge.pop(), '1');
  live.live = { channel: 'c1', enabled: true, playing: true, game: 'rust' };
  // Les compteurs changent sans cesse : les onglets ne sont pas reinterroges a chaque fois.
  d.on.changed({ stats: {} }, 'local'); await flush(); assert.strictEqual(d.calls.badge.pop(), '1', 'dernier releve des onglets');
  d.advance(20000); d.on.changed({ stats: {} }, 'local'); d.on.changed({ stats: {} }, 'local'); await flush();
  assert.strictEqual(d.calls.badge.pop(), '1h18');
}
// Inventaire auto : endormi -> reveille ; ferme -> rouvert ; present -> laisse ; extension coupee -> rien.
{
  const settings = { autoInventory: true };
  let d = boot({ store: { settings }, tabs: [{ id: 1, url: INV, discarded: true, status: 'unloaded' }] });
  d.on.alarm({ name: 'inventory' }); await flush();
  assert.deepStrictEqual(d.calls.reloaded, [1], 'un inventaire endormi est reveille');
  d = boot({ store: { settings }, tabs: [{ id: 1, url: INV, status: 'complete', frozen: true }] }); d.on.alarm({ name: 'inventory' }); await flush();
  assert.deepStrictEqual(d.calls.reloaded, [1], 'gele aussi');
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
