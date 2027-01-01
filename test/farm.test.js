// Jeux suivis : regles pures de shared/farm.js.
const assert = require('assert');
const F = require('../src/shared/farm.js');

// Un jeu est reconnu par son nom, quelle que soit l'ecriture (page Campagnes, lien, saisie).
assert.strictEqual(F.key("Tom Clancy's The Division: Resurgence"), F.key('tom-clancys-the-division-resurgence'));
assert.strictEqual(F.key('Pokémon GO'), F.key('pokemon-go'));
assert.strictEqual(F.key('%E5%8E%9F%E7%A5%9E'), F.key('原神'));
assert.strictEqual(F.key('100% Orange Juice'), '100orangejuice');
assert.strictEqual(F.key(null), '');
assert.deepStrictEqual(F.sanitizeGames([' Rust ', 'rust', '', '!!', 3, null, 'Palia']), ['Rust', 'Palia']);
// Pas de limite (demande de Valentin du 29/12/2026) : le dernier d'une longue liste est garde, et farme.
{
  const games = Array.from({ length: 700 }, (_, i) => 'jeu' + i);
  assert.deepStrictEqual(F.sanitizeGames(games), games);
  const p = F.plan({ settings: { games, gamesOrder: 'manual' }, campaigns: [{ id: 'z', name: 'Z', game: 'jeu699', start: 0, end: 2e9, mins: [60], chans: [] }], farm: {} }, 1e9);
  assert.deepStrictEqual([p.rows.length, p.next.game], [700, 'jeu699']);
}
// Nouveaux jeux ajoutes tout seuls : ceux ouverts pour la premiere fois depuis l'activation.
{
  const c = (game, start = 0, end = 100) => ({ id: game, game, name: 'C', start, end, mins: [60] });
  const list = [c('Rust'), c('Palia'), c('Chess'), c('Plus tard', 60), c('Fini', 0, 40), c('RUST')];
  assert.deepStrictEqual(F.autoGames({ games: ['Rust'] }, list, null, 50), { add: [], offered: { ready: true, keys: ['rust', 'palia', 'chess'] } }, 'premiere lecture : rien a ajouter');
  const seen = (...keys) => ({ ready: true, keys });
  assert.deepStrictEqual(F.autoGames({}, list, { ready: false, keys: ['retire'] }, 50), { add: [], offered: seen('retire', 'rust', 'palia', 'chess') }, 'retire avant la premiere lecture : garde');
  assert.deepStrictEqual(F.autoGames({ games: ['Rust'] }, list, seen('rust', 'palia'), 50), { add: ['Chess'], offered: seen('rust', 'palia', 'chess') });
  assert.deepStrictEqual(F.autoGames({ games: ['Rust', 'chess'] }, list, seen('palia'), 50).add, [], 'deja suivis');
  assert.deepStrictEqual(F.autoGames({ games: ['Rust'] }, list, seen('rust', 'palia', 'chess'), 70).add, ['Plus tard'], 'sa campagne vient d ouvrir');
  assert.deepStrictEqual(F.autoGames({}, [], null, 50), { add: [], offered: null }, 'page vide : pas une premiere lecture');
  assert.deepStrictEqual(F.autoGames({ games: ['Rust'], gamesBlocked: ['CHESS', 'rust'] }, list, seen(), 50).add, ['Palia'], 'bloque : jamais ajoute');
  assert.deepStrictEqual(F.blockedGames({ games: ['Rust'], gamesBlocked: ['CHESS', 'rust', 'chess', 4, ''] }), ['CHESS'], 'un jeu suivi n est pas bloque');
  for (const s of [null, {}, { gamesBlocked: 'x' }]) assert.deepStrictEqual(F.blockedGames(s), []);
}
// Ce qui peut encore etre retire d'un clic.
{
  const DAY = 24 * 3600e3; const s = { games: ['Rust', 'Palia', 'Chess', 'Aion 2'], gamesFirst: ['Chess'] };
  assert.deepStrictEqual(F.bulkLeft(s, { ts: 0, games: ['palia', 'Chess', 'Parti'] }, DAY - 1), ['Palia'], 'ni l etoile, ni un jeu retire');
  for (const bulk of [null, {}, { ts: 0, games: ['Palia'] }]) assert.deepStrictEqual(F.bulkLeft(s, bulk, DAY), []);
  const fresh = [{ game: 'Rust', at: 0 }, { game: 'palia', at: 5 }, { game: 'Aion 2', at: 9 }, { game: 'Chess', at: 9 }, null];
  assert.deepStrictEqual(F.freshLeft(s, fresh, DAY - 1), ['Aion 2', 'Palia', 'Rust'], 'le plus recent d abord');
  assert.deepStrictEqual(F.freshLeft(s, fresh, DAY + 5), ['Aion 2'], 'chacun ses 24 h'); assert.deepStrictEqual(F.freshLeft(s, null, 0), []);
}
// Beaucoup de jeux sans personne en direct (2 min de recherche chacun, le pire cas) : le dernier de la liste a son tour quand
// meme, avant que les premiers soient reessayes. Peu de jeux hors ligne : 15 min, comme avant.
{
  const MIN = 60000; const names = Array.from({ length: 100 }, (_, i) => 'jeu' + i);
  const list = names.map((game) => ({ id: 'c-' + game, name: 'C', game, start: 0, end: 90 * 24 * 60 * MIN, mins: [60], ids: ['d-' + game], chans: [] }));
  // Avec des jeux prioritaires hors ligne, reessayes plus souvent, il faut plus de recherches, mais tous y passent.
  for (const [gamesOrder, stars, searches] of [['manual', 0, 100], ['end', 0, 100], ['manual', 3, 170], ['manual', 20, 170], ['end', 100, 100]]) {
    const gamesFirst = names.slice(0, stars); const none = {}; const seen = []; let now = 24 * 60 * MIN;
    for (let i = 0; i < searches; i++, now += 2 * MIN) {
      const wait = F.offlineWait({ games: names, gamesFirst }, list, none, now); for (const k in none) if (now - none[k] > wait(k)) delete none[k];
      const { next } = F.plan({ settings: { games: names, gamesFirst, gamesOrder }, campaigns: list, farm: { none } }, now);
      if (next) { seen.push(next.game); none[next.key] = now; }
    }
    assert.strictEqual(new Set(seen).size, 100, gamesOrder + ' ' + stars);
  }
  const off = (n) => Object.fromEntries(names.slice(0, n).map((g) => [g, 1]));
  const wait = (none, k = 'jeu0', camps = list, gamesFirst = []) => F.offlineWait({ games: names, gamesFirst }, camps, none, 24 * 60 * MIN)(k) / MIN;
  assert.strictEqual(wait(off(4)), 15); assert.strictEqual(wait(off(20)), 70);
  // Prioritaire, ou une campagne ferme dans les 4 h : seulement ses semblables. Reservee : ne change rien au jeu.
  assert.strictEqual(wait(off(40), 'jeu0', list, ['jeu0']), 15); assert.strictEqual(wait(off(40), 'jeu1', list, ['jeu0']), 140); assert.strictEqual(wait(off(40), 'jeu0', list, names.slice(0, 10)), 50);
  const soon = (chans) => list.map((c) => (c.game === 'jeu5' ? { ...c, end: 27 * 60 * MIN, chans } : c));
  assert.strictEqual(wait(off(40), 'jeu5', soon([])), 15); assert.strictEqual(wait(off(40), 'jeu5', soon(['a'])), 140); assert.strictEqual(wait(off(6), 'jeu0', list, names.slice(0, 6)), 21);
  assert.strictEqual(wait({ 'c-jeu1': 1, autre: 1 }), 15, 'campagnes reservees et jeux retires ne comptent pas');
  // L'heure affichee est celle du nouvel essai, et une campagne reservee garde ses 15 min.
  const at = 24 * 60 * MIN; const none = { ...Object.fromEntries(names.slice(0, 20).map((g) => [g, at])), 'c-jeu50': at };
  const own = list.map((c) => (c.game === 'jeu50' ? { ...c, chans: ['a'] } : c));
  const { rows } = F.plan({ settings: { games: names, gamesOrder: 'manual' }, campaigns: own, farm: { none } }, at + MIN);
  assert.strictEqual(rows[3].retryAt, at + 70 * MIN); assert.strictEqual(rows[50].retryAt, at + 15 * MIN);
}
assert.deepStrictEqual(F.sanitizeGames('Rust'), []);

const now = 1e12; const H = 3600e3;
const c = (id, game, fin, mins, name) => ({ id, game, name: name || 'C' + id, start: now - H, end: now + fin * H, mins });
const list = [c('a', 'Rust', 48, [60, 240]), c('b', 'Palia', 24, [120]), c('d', 'Rocket League', 3, [300]), { ...c('e', 'Chess', 90, [60]), start: now + H }, c('g', 'constructor', 70, [60])];
const st = (o, t = now) => F.plan({ settings: { games: ['Rust', 'Palia', 'Rocket League', 'Chess', 'constructor'] }, campaigns: list, ...o }, t);
const states = (p) => p.rows.map((r) => r.key + ':' + r.status);

let p = st({});
assert.deepStrictEqual(states(p), ['palia:open', 'rust:open', 'constructor:open', 'rocketleague:short', 'chess:empty'], 'la fin la plus proche d abord ; trop courte ; pas commencee');
assert.strictEqual(p.next.game, 'Palia');
p = st({ farm: { cur: { key: 'rust', id: 'a' }, none: { palia: now - 60e3 } } });
assert.deepStrictEqual(states(p).slice(0, 3), ['rust:current', 'palia:offline', 'constructor:open']);
assert.strictEqual(p.rows[1].retryAt, now + 14 * 60e3);
p = st({ farm: { done: { b: 1 }, aside: { rust: { until: now + H, why: 'skip' } } } });
assert.deepStrictEqual(states(p), ['constructor:open', 'rocketleague:short', 'rust:aside', 'palia:done', 'chess:empty']);
// L'avance lue sur l'inventaire raccourcit ce qu'il reste : la campagne n'est plus trop courte.
p = st({ stats: { inProgress: [{ gameSlug: 'rocket-league', campaign: 'Cd', remainingMin: 90 }] } });
assert.strictEqual(p.next.game, 'Rocket League'); assert.strictEqual(p.next.left, 90);
// Deux campagnes d'un meme jeu : le nom tranche ; noms inconnus : on ne conclut pas.
const two = [c('x', 'Rust', 9, [60], 'Noel'), c('y', 'Rust', 99, [300], 'Hiver')];
// Campagne reservee a certaines chaines : personne en direct et mise de cote ne valent que pour elle.
{
  const L = [{ ...c('r1', 'Rust', 20, [60]), chans: ['un'] }, { ...c('r2', 'Rust', 30, [60]), chans: ['deux'] }, { ...c('r3', 'Rust', 40, [60]), chans: [] }];
  const r = (farm, l = L) => F.plan({ settings: { games: ['Rust'] }, campaigns: l, farm }, now).rows[0];
  assert.strictEqual(r({}).id, 'r1'); assert.strictEqual(r({ none: { r1: now } }).id, 'r2'); assert.strictEqual(r({ none: { r1: now }, aside: { r2: { until: now + H } } }).id, 'r3');
  let x = r({ none: { r1: now, r2: now - 60000, rust: now } }); assert.deepStrictEqual([x.status, x.retryAt, x.own], ['offline', now - 60000 + F.OFFLINE_RETRY_MS, false]);
  assert.strictEqual(r({ none: { r1: now, r2: now } }, L.slice(0, 2)).own, true);
  x = r({ aside: { r1: { until: now + 2 * H }, r2: { until: now + H } } }, L.slice(0, 2)); assert.deepStrictEqual([x.status, x.until, x.why], ['aside', now + H, 'stuck']);
  // L'ordre entre les jeux suit la campagne la plus pressee de chacun, pas celle qui passe devant.
  {
    const G = [c('g', 'Rust', 20, [60]), { ...c('x', 'Rust', 200, [60]), chans: ['un'] }, c('p', 'Palia', 50, [60])]; const q = (farm) => F.plan({ settings: { games: ['Rust', 'Palia'] }, campaigns: G, farm }, now);
    assert.strictEqual(q({}).next.id, 'x'); assert.strictEqual(q({ none: { x: now } }).next.id, 'g'); assert.strictEqual(q({ firstAt: { x: now }, sideAt: now }).next.id, 'g');
    assert.deepStrictEqual(q({ cur: { key: 'rust', id: 'x' } }).urgent, []); assert.deepStrictEqual(q({ cur: { key: 'palia', id: 'p' } }).urgent.map((v) => v.id), ['x']);
    const late = F.plan({ settings: { games: ['Rust'] }, campaigns: G, farm: { aside: { rust: { until: now + H, why: 'stuck' } }, none: { x: now } } }, now).rows[0]; assert.deepStrictEqual([late.status, late.own, late.resume], ['offline', false, true]);
    assert.strictEqual(F.plan({ settings: { games: ['Rust'] }, campaigns: [c('g', 'Rust', 8.05, [240]), { ...c('x', 'Rust', 200, [240]), chans: ['un'] }] }, now).next.id, 'g', 'marge');
  }
  // Reservee d'abord, sauf si la campagne ouverte a tous n'aurait plus le temps apres.
  const all = c('g', 'Rust', 10, [60]); const one = (o) => ({ ...c('s', 'Rust', 90, [120]), chans: ['un'], ...o });
  assert.strictEqual(r({}, [all, one()]).id, 's'); assert.strictEqual(r({}, [{ ...all, end: now + 2.5 * H }, one()]).id, 'g'); assert.strictEqual(r({ none: { s: now } }, [all, one()]).id, 'g');
  // Reservees qui ferment ensemble : la plus courte d'abord. Une fin plus proche passe toujours avant.
  {
    const R = (id, h, m) => ({ ...c(id, 'Rust', h, [m]), chans: [id] });
    const four = [R('nm', 1.3, 50), R('cc', 1.3, 6), R('mc', 1.3, 19), R('sm', 1.3, 42)];
    assert.strictEqual(r({}, four).id, 'cc'); assert.strictEqual(r({ none: { cc: now } }, four).id, 'mc', 'personne en direct : la suivante');
    assert.strictEqual(r({}, [R('nm', 1.3, 50), R('cc', 2, 6)]).id, 'nm', 'fin plus proche');
    assert.strictEqual(r({ cur: { key: 'rust', id: 'nm' } }, four).id, 'nm', 'celle en cours est gardee');
    // Campagne ouverte a tous en plus : meme ordre, sauf celles deja essayees, qui attendent leur tour.
    const more = [all, R('l', 90, 120), R('k', 90, 30)];
    assert.strictEqual(r({}, more).id, 'k'); assert.strictEqual(r({ firstAt: { k: now - H } }, more).id, 'l');
    // Ouvertes a toutes les chaines : l'ordre ne change pas.
    assert.strictEqual(r({}, [c('p', 'Rust', 9, [120]), c('q', 'Rust', 9, [30])]).id, 'p');
    // Celle qu'on ne peut plus finir reste derriere une autre qu'elle ferait perdre, meme plus courte.
    assert.strictEqual(r({}, [{ ...c('v', 'Rust', 2, [40, 300], 'V'), chans: ['v'] }, R('w', 2, 60)]).id, 'w');
    const V = { ...c('v', 'Rust', 1.5, [40, 300], 'V'), chans: ['v'] };
    assert.strictEqual(r({}, [c('g', 'Rust', 50, [60]), V, R('w', 1.5, 60)]).id, 'w', 'meme a cote d une campagne ouverte a tous');
    assert.strictEqual(r({}, [V, R('w', 2, 60)]).id, 'w', 'meme si elle ferme plus tot'); assert.strictEqual(r({}, [c('g', 'Rust', 50, [60]), V, R('w', 2, 60)]).id, 'w');
    // A fin egale, celle qu'on peut finir passe avant le prochain palier d'une autre, meme plus proche.
    assert.strictEqual(r({}, [{ ...c('v', 'Rust', 130 / 60, [20, 134, 400], 'V'), chans: ['v'] }, R('w', 130 / 60, 60)]).id, 'w');
    // La plus courte est choisie, mais une autre du jeu, commencee, ferme : le jeu passe quand meme devant.
    const S = { ...R('s', 1, 360), name: 'S' };
    const pal = (extra, on = true) => F.plan({ settings: { games: ['Palia', 'Rust'], gamesOrder: 'manual' }, campaigns: [c('p', 'Palia', 40, [200]), ...extra], farm: { cur: { key: 'palia', id: 'p' } }, stats: { inProgress: on ? [{ game: 'Rust', campaign: 'S', percent: 86, remainingMin: 50 }] : [] } }, now).urgent.map((x) => [x.id, x.closing]);
    assert.deepStrictEqual(pal([S]), [['s', true]]); assert.deepStrictEqual(pal([S, R('f', 1, 10)]), [['f', true]]); assert.deepStrictEqual(pal([S, R('f', 1, 10)], false), [['f', true]], 'meme pas commencee (1.22)'); assert.deepStrictEqual(pal([{ ...S, end: now + 3 * H }, R('f', 1, 10)]), [['f', true]], 'pas la meme heure');
    // Un autre jeu, qui ne peut plus etre fini, n'en fait pas perdre une en se fiant a la plus courte.
    const sp = (l) => F.plan({ settings: { games: ['Palia', 'Rust'], gamesOrder: 'manual' }, campaigns: [c('p', 'Palia', 2, [20, 300]), ...l], farm: {} }, now).next.id;
    assert.strictEqual(sp([R('f', 2, 6)]), 'p'); assert.strictEqual(sp([R('f', 2, 6), R('e', 2, 70)]), 'f');
    // Et la minute suivante, une fois ouverte, elle garde la place.
    const on = (order, l, id) => F.plan({ settings: { games: ['Palia', 'Rust'], gamesOrder: order }, campaigns: [{ ...c('p', 'Palia', 1.9, [20, 300]), chans: ['p'] }, ...l], farm: { cur: { key: 'rust', id } } }, now).urgent.map((x) => x.id);
    for (const o of ['end', 'manual']) { assert.deepStrictEqual(on(o, [R('e', 2, 70), R('f', 2, 6)], 'f'), []); assert.deepStrictEqual(on(o, [R('f', 2, 6)], 'f'), ['p']); assert.deepStrictEqual(on(o, [R('e', 2, 70), c('f', 'Rust', 2, [6])], 'f'), [], 'en cours ouverte a tous : les deux comptent (1.22)'); }
  }
  // La campagne qui ferme prend la place si celle choisie pour l'autre jeu garde le temps ; une plus longue du
  // meme jeu, dont on ne sait pas si la chaine est en direct, ne l'en empeche pas.
  {
    const R = (id, g, h, m) => ({ ...c(id, g, h, [m], id), chans: [id] });
    const q = (l, cur) => F.plan({ settings: { games: ['Palia', 'Rust'], gamesOrder: 'manual' }, campaigns: [R('s', 'Rust', 1, 50), ...l], farm: cur ? { cur } : {}, stats: { inProgress: [{ game: 'Rust', campaign: 's', percent: 80, remainingMin: 40 }] } }, now)[cur ? 'urgent' : 'next'];
    const ab = [R('a', 'Palia', 4, 10), R('b', 'Palia', 4, 180)];
    assert.strictEqual(q(ab.slice(0, 1)).id, 's'); assert.strictEqual(q(ab).id, 's'); assert.strictEqual(q(ab.slice(1)).id, 'b', 'elle y perdrait');
    assert.deepStrictEqual(q(ab, { key: 'rust', id: 's' }), [], 'en cours, elle garde la place');
  }
  const urg = (l, farm = {}, id = 'g') => F.plan({ settings: { games: ['Rust'] }, campaigns: l, farm: { cur: { key: 'rust', id }, ...farm } }, now).urgent.map((x) => x.id);
  assert.deepStrictEqual(urg([all, one()]), ['s']); assert.deepStrictEqual(urg([{ ...all, end: now + 2.5 * H }, one()]), []); assert.deepStrictEqual(urg([all, one()], { none: { s: now } }), []);
  assert.deepStrictEqual(urg([all, one(), one({ id: 's2' })], {}, 's'), [], 'une reservee n en interrompt pas une autre');
  assert.deepStrictEqual(F.sanitizeCampaigns([{ id: 'a', game: 'Rust', start: 1, end: 2, drops: [[60, 0]], chans: ['Un', 'un', 'a b', 4, 'x'.repeat(26)] }])[0].chans, ['un']);
  assert.ok(!('chans' in F.sanitizeCampaigns([{ id: 'a', game: 'Rust', start: 1, end: 2, drops: [[60, 0]], chans: [null] }])[0]));
}
const drops = (campaign) => ({ inProgress: [{ gameSlug: 'rust', campaign, remainingMin: 10 }] });
assert.strictEqual(F.dropsOf(two[0], two, drops('NOËL')).length, 1);
assert.strictEqual(F.dropsOf(two[1], two, drops('Noël')).length, 0);
assert.strictEqual(F.dropsOf(two[1], two, drops('')).length, 1);
assert.strictEqual(F.dropsOf(two[0], two, { inProgress: [{ gameSlug: '', game: '', campaign: 'Noël' }] }).length, 1, 'carte sans jeu : le nom suffit');
assert.strictEqual(F.dropsOf(two[0], two, { inProgress: [{ gameSlug: 'palia', game: 'Palia', campaign: 'Noël' }] }).length, 0);
assert.strictEqual(F.plan({ settings: { games: ['Rust'] }, campaigns: null, farm: null, stats: null }, now).next, null);
assert.strictEqual(F.searchUrl("Garry's Mod", '', ['a', 'b']), "https://www.twitch.tv/directory/game/Garry's%20Mod?filter=drops&tawatch=1&taskip=a,b");
// Priorite, puis ordre choisi. Une campagne prioritaire passe devant celle en cours, et l'inverse jamais.
const G = ['Rust', 'Palia', 'constructor'];
const by = (s, farm) => F.plan({ settings: { games: G, ...s }, campaigns: list, farm }, now);
const names = (q) => q.rows.map((r) => r.game).join();
{ // Pause d'une campagne dont l'image s'arrete : une heure, moins si une recompense encore possible y passerait
  const M = 60000; const pause = (min, cards, mins = [300]) => F.haltMs({ id: 'd', game: 'Tarkov', name: 'Day 5', start: 0, end: now + min * M, mins, chans: ['h'], ids: mins.map((m) => 'i' + m) }, [], { inProgress: (cards || []).map(([percent, remainingMin]) => ({ name: 'Common', game: '', gameSlug: '', campaign: 'Day 5', percent, remainingMin })) }, null, now) / M;
  assert.strictEqual(pause(125, [[78, 65]]), 30, 'le cas du 01/01/2027'); assert.strictEqual(pause(95, [[78, 65]]), 15); assert.strictEqual(pause(66, [[78, 65]]), 5, 'jamais moins de 5 min');
  assert.strictEqual(pause(185, [[78, 65]]), 60); assert.strictEqual(pause(5000, []), 60); assert.strictEqual(pause(60, [[78, 65]]), 60, 'plus rien a y gagner');
  assert.strictEqual(pause(100, [[78, 66], [39, 366]], [300, 600]), 17, 'celle qui ne tient plus ne compte pas'); assert.strictEqual(pause(500, [[78, 66], [39, 366]], [300, 600]), 60); assert.strictEqual(pause(400, [[78, 66], [39, 366]], [300, 600]), 17, 'la plus longue encore possible'); assert.strictEqual(pause(65, [[78, 65]]), 5);
}
assert.strictEqual(names(by({ gamesFirst: ['constructor'] })), 'constructor,Palia,Rust'); assert.strictEqual(by({ gamesFirst: ['constructor'] }).next.first, true);
assert.strictEqual(names(by({ gamesOrder: 'manual' })), 'Rust,Palia,constructor'); assert.strictEqual(by({ gamesOrder: 'manual' }).next.game, 'Rust');
assert.strictEqual(names(by({ gamesOrder: 'manual', gamesFirst: ['PALIA'] })), 'Palia,Rust,constructor');
const on = (key, id) => ({ cur: { key, id } });
assert.strictEqual(by({}, on('rust', 'a')).urgent.length > 0, true, 'Palia finit avant');
assert.strictEqual(by({}, on('palia', 'b')).urgent.length > 0, false);
assert.strictEqual(by({ gamesFirst: ['Rust'] }, on('rust', 'a')).urgent.length > 0, false);
assert.strictEqual(by({ gamesFirst: ['constructor'] }, on('palia', 'b')).urgent.length > 0, true);
assert.strictEqual(by({ gamesOrder: 'manual' }, on('rust', 'a')).urgent.length > 0, false);
assert.strictEqual(by({ gamesOrder: 'manual' }, on('palia', 'b')).urgent.length > 0, true);
// Regle dite par Valentin le 31/12/2026 : un jeu etoile ne passe devant que s'il reste une recompense a gagner en
// regardant et pas encore obtenue ; une fois tout obtenu, le farm reprend le premier jeu a farmer de la liste.
{
  const camp = (id, game) => ({ id, game, name: id, start: 0, end: now + 5 * 86400e3, mins: [120, 240], ids: [id + '1', id + '2'] });
  const settings = { games: ['Aion 2', 'Palia', 'Star Citizen'], gamesFirst: ['Star Citizen'], gamesOrder: 'manual' };
  const run = (got, farm) => F.plan({ settings, campaigns: [camp('a', 'Aion 2'), camp('p', 'Palia'), camp('s', 'Star Citizen')], farm, earned: { ts: now, ids: got } }, now);
  const onAion = { cur: { key: 'aion2', id: 'a' } };
  assert.deepStrictEqual(run([], onAion).urgent.map((r) => r.game), ['Star Citizen'], 'rien obtenu : l etoile prend la place');
  assert.deepStrictEqual(run(['s1'], onAion).urgent.map((r) => r.game), ['Star Citizen'], 'il en reste une');
  assert.deepStrictEqual(run(['s1', 's2'], onAion).urgent, [], 'deja tout obtenu : on reste sur le jeu en cours');
  assert.strictEqual(run(['s1', 's2']).next.game, 'Aion 2', 'etoile finie : on reprend au premier de la liste');
}
// Une campagne compte un seul temps de visionnage : une recompense obtenue prouve les plus courtes (31/12/2026 :
// Star Wars, 4 h et 7 h obtenues, 1 h effacee de l'inventaire par Twitch). Jamais l'inverse, ni a duree egale.
{
  const c = { mins: [240, 60, 420, 420], ids: ['m', 'c', 'l', 'l2'] };
  assert.deepStrictEqual(F.toEarn(c, { ids: ['l', 'm'] }), [420], 'l heure est prouvee, l autre 7 h reste a obtenir');
  assert.deepStrictEqual(F.toEarn(c, { ids: ['c'] }), [240, 420, 420]);
  assert.deepStrictEqual(F.toEarn(c, { ids: [] }), [240, 60, 420, 420]);
}
// Objets obtenus (31/12/2026, ses vraies donnees) : Star Citizen gagne 20 jours plus tot, absent de la liste
// recente. La recompense recue depuis le debut du drop le prouve ; jamais une recompense partagee ou plus ancienne.
{
  const star = 'jeu_CUSTOM_ID_' + 'a'.repeat(80);
  const raw = (id, proof, extra) => ({ id, game: 'Star Citizen', start: 1000, end: now + 86400e3, drops: [[120, 0, id + '1'], [240, 0, id + '2']], proof, ...extra });
  const [c] = F.sanitizeCampaigns([raw('s', [['s1', 1000, [star], 0], ['s2', 1000, ['b2'], 0], ['inconnu', 1000, ['b3'], 0]])]);
  assert.deepStrictEqual(c.proof, { s1: { s: 1000, b: [star] }, s2: { s: 1000, b: ['b2'] } })
  const left = (claims, camp = c) => F.toEarn(camp, { ids: [], claims });
  assert.deepStrictEqual(left({ [star]: 2000, b2: 3000 }), []);
  assert.deepStrictEqual(left({ b2: 999 }), [120, 240], 'recue avant le debut : une autre campagne');
  assert.deepStrictEqual(left({ b2: 3000 }), [], 'la plus longue prouve la plus courte');
  assert.deepStrictEqual(left({ [star]: 3000 }), [240]);
  assert.deepStrictEqual(left(undefined), [120, 240]);
  // Drops enchaines : la duree ne prouve plus rien.
  const [chain] = F.sanitizeCampaigns([raw('s', [['s1', 1000, ['b1'], 0], ['s2', 1000, ['b2'], 1]])]);
  assert.deepStrictEqual(left({ b2: 3000 }, chain), [120]);
  // Toutes les recompenses du drop, et aucune illisible.
  const [two] = F.sanitizeCampaigns([raw('s', [['s1', 1000, ['b1', 'b2'], 0], ['s2', 1000, ['a b'], 0]])]);
  assert.deepStrictEqual(left({ b1: 3000 }, two), [120, 240]); assert.deepStrictEqual(left({ b1: 3000, b2: 3000, 'a b': 3000 }, two), [240]);
  // Une recompense donnee par deux drops, meme de deux campagnes : on ne sait pas lequel.
  const list = F.sanitizeCampaigns([raw('s', [['s1', 1000, ['caisse'], 0]]), raw('t', [['t1', 1000, ['caisse'], 0], ['t2', 1000, ['seule'], 0]])]);
  const givers = F.markShared(list);
  assert.deepStrictEqual(left({ caisse: 3000 }, list[0]), [120, 240]); assert.deepStrictEqual(left({ seule: 3000 }, list[1]), []);
  F.markShared([list[0]], givers); assert.deepStrictEqual(left({ caisse: 3000 }, list[0]), [120, 240], 'l autre campagne est fermee : toujours partagee');
  // Donnee aussi contre abonnement.
  const abo = [raw('s', [['s1', 1000, ['b1'], 0], ['abo', 1000, ['b1'], 0]])];
  const [sub] = F.sanitizeCampaigns(abo);
  F.markShared([sub], {}, abo); assert.deepStrictEqual(left({ b1: 3000 }, sub), [120, 240]);
  // Meme quand la campagne qui la donne n'est que par abonnement : elle n'est pas gardee dans la liste.
  const both = [raw('s', [['s1', 1000, ['b1'], 0]]), { id: 'abo', game: 'Star Citizen', start: 1000, end: now + 1e6, drops: [[0, 1, 'abo1']], proof: [['abo1', 1000, ['b1'], 0]] }];
  const onlyWatch = F.sanitizeCampaigns(both); assert.strictEqual(onlyWatch.length, 1);
  F.markShared(onlyWatch, {}, both); assert.deepStrictEqual(left({ b1: 3000 }, onlyWatch[0]), [120, 240]);
  // Deja reconnu : une nouvelle campagne du jeu pas encore lue ne le fait pas oublier.
  const kept = F.sanitizeCampaigns([raw('s', [['s1', 1000, ['seul'], 0]])]); F.markShared(kept);
  F.markShared([kept[0], F.sanitizeCampaigns([raw('t', undefined)])[0]]); assert.deepStrictEqual(left({ seul: 3000 }, kept[0]), [240]);
  // Une autre campagne du jeu pas encore depliee : on ne sait pas ce qu'elle donne.
  const two2 = F.sanitizeCampaigns([raw('s', [['s1', 1000, ['b1'], 0]]), raw('t', undefined)]);
  F.markShared(two2); assert.deepStrictEqual(left({ b1: 3000 }, two2[0]), [120, 240]);
  // Une barre incomplete l'emporte sur les objets et sur la deduction par la duree.
  assert.deepStrictEqual(F.toEarn(c, { ids: [], not: ['s1'], claims: { [star]: 3000, b2: 3000 } }), [120]);
  // Des drops qui n'ouvrent pas le meme jour : la plus longue ne prouve rien.
  const [week] = F.sanitizeCampaigns([raw('s', [['s1', 5000, ['b1'], 0], ['s2', 1000, ['b2'], 0]])]);
  assert.deepStrictEqual(left({ b2: 3000 }, week), [120]);
  // Un autre compte : les objets ne comptent pas.
  assert.strictEqual(F.withClaims({ ids: [], who: 'ami' }, { who: 'moi', map: { b: 1 } }).claims, undefined);
  assert.deepStrictEqual(F.withClaims({ ids: [], who: 'moi' }, { who: 'moi', map: { b: 1 } }).claims, { b: 1 }); assert.strictEqual(F.withClaims(undefined, null), null);
}
// Lectures des objets obtenus : cumulees, et on sait jusqu'ou elles remontent.
{
  const one = F.mergeClaims(undefined, { list: [['b', 500], ['a', 300]], who: 'moi' });
  assert.deepStrictEqual(one, { who: 'moi', map: { b: 500, a: 300 }, from: 300, newest: 500 });
  const next = F.mergeClaims(one, { list: [['c', 900], ['b', 500]] });
  assert.deepStrictEqual([next.who, next.from, next.newest, Object.keys(next.map).length], ['moi', 300, 900, 3], 'raccordee');
  assert.strictEqual(F.mergeClaims(one, { list: [['d', 900], ['e', 800]] }).from, 800, 'un trou : complete seulement depuis la nouvelle');
  assert.strictEqual(F.mergeClaims(one, { list: [['c', 900]], all: true }).from, 0);
  assert.deepStrictEqual(F.mergeClaims(one, { list: [['z', 900]], who: 'ami' }), { who: 'ami', map: { z: 900 }, from: 900, newest: 900 });
  assert.strictEqual(F.mergeClaims(one, { list: [], who: 'ami' }), null);
  assert.strictEqual(F.mergeClaims(one, { list: [] }), one);
  assert.strictEqual(F.mergeClaims(undefined, { list: [['a b', 1], ['x'.repeat(201), 1], ['ok', 0]] }), null);
  assert.strictEqual(F.mergeClaims(one, { list: [['c', 900]], hidden: false }).hidden, false); assert.ok(!('hidden' in one));
}
// Reglages abimes, et priorite d'un jeu retire de la liste.
assert.deepStrictEqual(F.sanitizeFarm({ games: ['Rust'], gamesFirst: ['Palia', 'rust'], gamesOrder: 'x' }), { games: ['Rust'], gamesFirst: ['Rust'], gamesOrder: 'end' });
assert.deepStrictEqual(F.sanitizeFarm(null), { games: [], gamesFirst: [], gamesOrder: 'end' });
// Deplacer : parmi les jeux de meme priorite seulement ; en bout de liste, rien ne bouge.
assert.deepStrictEqual(F.moveGame({ games: G }, 'palia', -1), ['Palia', 'Rust', 'constructor']);
assert.deepStrictEqual(F.moveGame({ games: G }, 'rust', -1), G); assert.deepStrictEqual(F.moveGame({ games: G }, 'absent', 1), G);
assert.deepStrictEqual(F.moveGame({ games: G, gamesFirst: ['Palia'] }, 'rust', 1), ['constructor', 'Palia', 'Rust']);
assert.deepStrictEqual(F.moveGame({ games: G, gamesFirst: ['Palia'] }, 'palia', 1), G);
// Tout en haut : devant ceux de meme priorite, les autres gardent leur ordre.
{
  const five = ['A', 'B', 'C', 'D', 'E'];
  assert.deepStrictEqual(F.moveGame({ games: five }, 'd', 'top'), ['D', 'A', 'B', 'C', 'E']);
  assert.deepStrictEqual(F.moveGame({ games: five, gamesFirst: ['B', 'E'] }, 'd', 'top'), ['D', 'B', 'A', 'C', 'E'], 'les prioritaires gardent leur place');
  assert.deepStrictEqual(F.moveGame({ games: five, gamesFirst: ['A', 'B', 'C'] }, 'c', 'top'), ['C', 'A', 'B', 'D', 'E']);
  for (const k of ['a', 'absent']) assert.deepStrictEqual(F.moveGame({ games: five }, k, 'top'), five);
}
// Mise de cote : plus courte si attendre 12 h ferait perdre un drop commence, levee des que ca avance.
{
  const H1 = 3600e3; const c = (o) => ({ id: 'z', name: 'C', game: 'Rust', start: 0, end: 15 * H1, mins: [60, 600], ids: ['i', 'j'], chans: [], ...o });
  const inv = (...l) => ({ inProgress: l.map(([percent, remainingMin]) => ({ game: 'Rust', gameSlug: 'rust', campaign: 'C', name: 'Rare', percent, remainingMin })) });
  const left = (l, stats, n = 0, o = {}) => { const a = F.asideNote('rust', n, l, stats, null, 0); return F.asideUntil(a, 'rust', l, o.stats || stats, o.earned, o.now || 0) / H1; };
  assert.strictEqual(left([c()], inv([20, 480])), 1, 'il faut encore 8 h, il n en resterait que 3');
  assert.deepStrictEqual([left([c()], inv([20, 480]), 1), left([c()], inv([20, 480]), 2)], [3, 12], 'de plus en plus espace');
  assert.strictEqual(left([c()], inv([89, 30])), 12, 'le temps de le finir apres');
  assert.strictEqual(left([c()], inv([0, 480])), 12, 'jamais commence');
  assert.strictEqual(left([c()], inv([1, 900])), 12, 'perdu de toute facon');
  assert.strictEqual(left([c({ end: 99 * H1 })], inv([20, 480])), 12); assert.strictEqual(left([c({ chans: ['a'] })], inv([20, 480])), 12, 'campagne reservee : notee a son nom');
  // Deux drops du meme nom : seul un vrai progres leve la mise de cote.
  const two = inv([54, 60], [24, 120]); assert.strictEqual(left([c()], two), 12); assert.strictEqual(left([c()], two, 0, { stats: inv([54, 60], [25, 118]) }), 0);
  assert.strictEqual(left([c()], two, 0, { stats: inv([24, 120]) }), 12, 'un drop de moins : l inventaire ne dit pas pourquoi');
  // Reservee et ouverte du meme nom : l'ouverte avance, la reservee reste de cote.
  { const l = [c({ chans: ['a'] }), c({ id: 'o' })]; const a = F.asideNote('z', 0, l, inv([10, 480]), null, 0);
    assert.strictEqual(F.asideUntil(a, 'z', l, inv([11, 475]), null, 0) / H1, 12); }
  // Tarkov, 29/12/2026 : ouverte et reservee du meme nom, meme fin, mise de cote notee avant la 1.21. La duree
  // dit a qui est un drop, s'il n'est plus a gagner que dans une des deux.
  {
    const mins = [540, 600, 60, 120, 180, 240, 300, 360, 420, 480]; const own = [60, 120, 180, 240, 300];
    const o = c({ id: 'o', end: 15.3 * H1, mins, ids: mins.map((m) => 'o' + m) }); const r = c({ end: 15.3 * H1, mins: own, ids: own.map((m) => 'r' + m), chans: ['a'] });
    const card = (m, p) => [p, Math.round(m * (1 - p / 100))]; const earned = { ids: ['o60', 'o120', 'r60'] };
    const now = (n, m) => inv(...[[600, 21], [180, 72], [240, 54], [300, 43], [360, 36], [420, 30], [480, 27], [540, 24]].map(([x, p]) => card(x, p + n)), ...[[120, 80], [180, 53], [240, 40], [300, 32]].map(([x, p]) => card(x, p + m)));
    const until = (a, k, st) => F.asideUntil(a, k, [o, r], st, earned, 9.4 * H1) / H1;
    assert.strictEqual(until({ until: 12 * H1, why: 'stuck', was: { o: { n: 0, sum: 0, todo: 8 } } }, 'rust', now(0, 0)), 1, 'des drops commences seraient perdus');
    const note = (k) => F.asideNote(k, 2, [o, r], now(0, 0), earned, 0);
    assert.deepStrictEqual([until(note('rust'), 'rust', now(1, 0)), until(note('z'), 'z', now(1, 0))], [0, 12], 'l ouverte avance');
    assert.deepStrictEqual([until(note('rust'), 'rust', now(0, 1)), until(note('z'), 'z', now(0, 1))], [12, 0], 'la reservee avance');
  }
  // Meme nom, mais pas encore ouverte ou deja fermee : elle ne gene pas.
  for (const t of [{ start: 24 * H1, end: 48 * H1 }, { start: -48 * H1, end: 0 }]) assert.strictEqual(left([c(), c({ id: 'y', ...t })], inv([20, 480])), 1);
  // Une carte apparait apres coup : c'est la hausse suivante qui leve la mise de cote (note d'avant la 1.21 comprise).
  for (const a of [F.asideNote('rust', 2, [c()], inv(), null, 0), { until: 12 * H1, why: 'stuck' }]) {
    const at = (p) => F.asideUntil(a, 'rust', [c()], inv([p, 30]), null, 0) / H1;
    assert.deepStrictEqual([at(8), at(8), at(9)], [12, 12, 0]);
  }
  const got = F.asideNote('rust', 0, [c()], two, { ids: [] }, 0); assert.strictEqual(F.asideUntil(got, 'rust', [c()], inv([24, 120]), { ids: ['i'] }, 0), 0, 'recompense obtenue');
  assert.strictEqual(F.asideUntil({ until: 12 * H1, why: 'stuck' }, 'rust', [c()], inv([20, 480]), null, 0) / H1, 1, 'note par une version precedente');
}
// Recherche : le nom exact d'abord, puis le debut, les mots, les initiales, et jamais un jeu sans rapport.
const NAMES = ['Trust', 'Carrot Slime 2', 'Rust', 'Counter-Strike 2', "Tom Clancy's The Division: Resurgence", 'Grand Theft Auto V', 'Call of Duty: Warzone', 'Rustler', 'Pokémon GO', 'Age of Wonders 4', '原神'];
const look = (q) => F.searchGames(q, NAMES, 'fr').map((x) => x.name);
assert.deepStrictEqual(look('rust'), ['Rust', 'Rustler', 'Trust']); assert.strictEqual(F.searchGames('RUST', NAMES)[0].rank, 0);
assert.deepStrictEqual(look('division'), ["Tom Clancy's The Division: Resurgence"]); assert.deepStrictEqual(look('tom clancys the div'), ["Tom Clancy's The Division: Resurgence"]);
assert.deepStrictEqual(look('gta'), ['Grand Theft Auto V']); assert.deepStrictEqual(look('call duty'), ['Call of Duty: Warzone']);
assert.deepStrictEqual(look('cs2'), ['Carrot Slime 2', 'Counter-Strike 2'], 'ambigu : les deux, au choix'); assert.deepStrictEqual(look('counter strike'), ['Counter-Strike 2']);
assert.deepStrictEqual(look('pokemon'), ['Pokémon GO']); assert.deepStrictEqual(look('原'), ['原神']); assert.deepStrictEqual(look('zzz'), []);
assert.deepStrictEqual(look(''), ['原神', 'Age of Wonders 4', 'Call of Duty: Warzone', 'Carrot Slime 2', 'Counter-Strike 2', 'Grand Theft Auto V', 'Pokémon GO', 'Rust', 'Rustler', "Tom Clancy's The Division: Resurgence", 'Trust'].sort((a, b) => a.localeCompare(b, 'fr')));
assert.deepStrictEqual(F.rememberGames(['Warframe', 'rust', 5, ''], [{ game: 'Rust' }]), ['Rust', 'Warframe']); assert.deepStrictEqual(F.rememberGames(undefined, null), []);
// Recompenses obtenues : toutes, la campagne est finie ; une partie, il ne reste que les autres.
const E1 = [{ ...c('a', 'Rust', 48, [60, 240]), ids: ['d1', 'd2'] }];
const won = (...ids) => F.plan({ settings: { games: ['Rust'] }, campaigns: E1, earned: { ts: now, ids } }, now).rows[0];
assert.deepStrictEqual([won('d1', 'd2').status, won('d1', 'd2').sure], ['done', true]);
assert.deepStrictEqual([won('d1').status, won('d1').left], ['open', 240]); assert.strictEqual(won('d2').status, 'done', 'la plus longue prouve la plus courte'); assert.strictEqual(won('autre').left, 240);
assert.strictEqual(F.plan({ settings: { games: ['Rust'] }, campaigns: [list[0]], earned: { ts: now, ids: ['d1'] } }, now).rows[0].status, 'open', 'identifiants inconnus');
const raw = (drops) => F.sanitizeCampaigns([{ id: 'x', name: 'N', game: 'Rust', start: 1, end: 2, drops }])[0];
assert.deepStrictEqual(raw([[60, 0, 'd1'], [0, 1, 'abo'], [120, 0, 'd3']]).ids, ['d1', 'd3']); assert.strictEqual(raw([[60, 0, 'd1'], [120, 0]]).ids, undefined);
assert.deepStrictEqual(F.sanitizeIds(['a-1', 'a-1', 5, '<b>', '']), ['a-1']); assert.deepStrictEqual(F.sanitizeIds('x'), []);
// Pas le temps de tout gagner : la campagne reste a farmer tant que sa prochaine recompense l'est.
{
  const run = (l, o = {}) => F.plan({ settings: { games: ['Rust', 'Palia', 'Chess'], gamesOrder: 'manual', ...o.set }, campaigns: l, stats: { inProgress: o.cards || [] }, farm: o.farm || {} }, now);
  const card = (id, game, percent, remainingMin) => ({ game, gameSlug: F.key(game), campaign: 'C' + id, name: 'd' + percent, percent, remainingMin });
  const cur = (id, k) => ({ farm: { cur: { key: k, id } } });
  const one = run([c('a', 'Rust', 0.8, [600])], { cards: [card('a', 'Rust', 86, 84), card('a', 'Rust', 95, 27)] });
  assert.deepStrictEqual([one.rows[0].status, one.rows[0].part, one.rows[0].left, one.next.id], ['open', true, 27, 'a'], '48 min : le Rare (27 min), pas le Legendary (84)');
  assert.strictEqual(run([c('a', 'Rust', 0.5, [600])], { cards: [card('a', 'Rust', 86, 84), card('a', 'Rust', 95, 27)] }).rows[0].status, 'short', 'marge de 5 min');
  assert.strictEqual(run([c('a', 'Rust', 3, [60, 240])]).rows[0].left, 60, 'jamais commencee : premier palier');
  assert.strictEqual(run([c('a', 'Rust', 3, [240])]).rows[0].status, 'short');
  assert.strictEqual(run([c('a', 'Rust', 5, [60, 240])]).rows[0].part, false, 'le temps de tout gagner');
  // Elle ne fait pas perdre une campagne qui, elle, peut etre finie, meme plus bas dans la liste.
  const L2 = [c('a', 'Rust', 3, [60, 240]), c('b', 'Palia', 4, [200])];
  assert.strictEqual(run(L2).next.id, 'b');
  assert.strictEqual(run([L2[0], c('b', 'Palia', 40, [200])]).next.id, 'a', 'Palia peut attendre');
  assert.deepStrictEqual(run(L2, cur('b', 'palia')).urgent, [], 'ni ne l interrompt');
  assert.strictEqual(run([L2[0], { ...c('z', 'Rust', 4, [200]) }]).next.id, 'z', 'meme jeu');
  // Commencee et qui ferme bientot : un jeu plus haut dans la liste attend, s'il en a le temps.
  const T = c('b', 'Palia', 1.6, [600]); const tc = { cards: [card('b', 'Palia', 83, 90)] };
  const urg = (l, o) => run(l, { ...tc, ...cur('b', 'palia'), ...o }).urgent.map((r) => r.id);
  const far = c('a', 'Rust', 200, [600]);
  assert.deepStrictEqual(urg([far, T]), []);
  assert.strictEqual(run([far, T], tc).next.id, 'b', 'meme regle quand rien ne tourne');
  assert.deepStrictEqual(urg([c('a', 'Rust', 11, [600]), T]), ['a'], 'l autre serait perdue : l ordre choisi');
  assert.deepStrictEqual(urg([far, T], { set: { gamesFirst: ['Rust'] } }), ['a'], 'l etoile passe devant');
  assert.deepStrictEqual(urg([far, T], { set: { gamesFirst: ['Palia'] } }), []);
  assert.deepStrictEqual(urg([far, T], { cards: [] }), ['a'], '10 h a regarder, elle ferme dans 1 h 36');
  assert.deepStrictEqual(urg([far, c('b', 'Palia', 30, [600])]), ['a'], 'ferme dans longtemps');
  assert.deepStrictEqual(urg([c('a', 'Rust', 200, [5]), c('b', 'Palia', 3.9, [600])]), ['a'], 'le temps de faire les deux');
  assert.deepStrictEqual(urg([far, c('b', 'Palia', 1.6, [90])], { cards: [] }), [], 'pas commencee, mais le temps de la finir (1.22)');
  assert.deepStrictEqual(urg([c('a', 'Rust', 400, [3000]), c('b', 'Palia', 10, [600])]), [], 'elle ferme dans 10 h et l autre a deux semaines (1.22)');
  assert.deepStrictEqual(urg([far, c('b', 'Palia', 1, [600])]), ['a'], 'elle ne peut plus etre finie');
  assert.strictEqual(run(L2, { set: { gamesFirst: ['Rust'] } }).next.id, 'a', 'prioritaire, meme en partie');
  // Plus rien a gagner avant la fin, l'inventaire le dit.
  const late = (min, end, cards) => F.tooLate(c('b', 'Palia', end, [600]), [], { inProgress: cards || [card('b', 'Palia', 83, min)] }, now);
  assert.deepStrictEqual([late(84, 0.8), late(50, 0.8), late(84, 2), late(0, 0.8, [])], [true, false, false, false]);
  assert.strictEqual(late(0, 0.8, [card('b', 'Palia', 83, 84), card('b', 'Palia', 100, 0)]), false, 'arrondi a zero : elle arrive');
  assert.strictEqual(late(0, 84.5 / 60, [card('b', 'Palia', 85, 90)]), false, 'pourcentage arrondi vers le bas : 84 a 90 min');
  assert.strictEqual(late(0, 0.8, [card('b', 'Palia', 83, null)]), false, 'reste inconnu');
  // Un autre jeu tourne (relecture du 28/12/2026) : le meme ordre vaut entre ceux qui veulent sa place.
  const X = c('x', 'Chess', 300, [600]); const onX = cur('x', 'chess');
  for (const set of [{}, { gamesOrder: 'end' }]) {
    const p = run([...L2, X], { ...onX, set });
    assert.deepStrictEqual([p.next.id, p.urgent[0].id], ['b', 'b'], 'la campagne finissable avant la partielle');
  }
  const p2 = run([far, T, X], { ...tc, ...onX });
  assert.deepStrictEqual([p2.next.id, p2.urgent[0].id, p2.urgent[0].closing], ['b', 'b', true]);
  assert.deepStrictEqual(run(L2, cur('a', 'rust')).urgent.map((r) => r.id), ['b'], 'la partielle en cours cede');
  assert.deepStrictEqual(run([far, T], { ...tc, ...cur('a', 'rust') }).urgent.map((r) => [r.id, r.closing]), [['b', true]], 'de retour en direct : elle reprend la place');
  assert.deepStrictEqual(run([far, c('b', 'Palia', 100, [600])], { ...tc, ...cur('a', 'rust') }).urgent, [], 'pas pressee : l ordre choisi');
  // Deux campagnes qui ferment : la partielle ne double pas celle qui peut etre finie.
  const two = [card('b', 'Palia', 86, 84), card('b', 'Palia', 95, 27), card('x', 'Chess', 20, 200)];
  assert.strictEqual(run([far, c('b', 'Palia', 0.8, [600]), c('x', 'Chess', 3.9, [600])], { cards: two }).next.id, 'x');
  // Moins de 5 min de marge, en cours : on finit ce qui est encore gagnable.
  const near = run([far, c('b', 'Palia', 31 / 60, [600])], { cards: [card('b', 'Palia', 86, 84), card('b', 'Palia', 95, 27)], ...cur('b', 'palia') });
  assert.deepStrictEqual([near.urgent, near.current.part, near.current.left], [[], true, 27]);
  assert.deepStrictEqual(urg([c('a', 'Rust', 200, [5]), c('b', 'Palia', 96 / 60, [600])]), [], 'un essai prend 30 min, meme pour 5 min a regarder');
}
// Meilleur ordre (1.22) : une campagne qui ferme sous 24 h passe devant si attendre lui faisait perdre une recompense.
{
  const names = ['Aion', 'Tarkov', 'Desert', 'First'];
  const run = (l, o = {}) => F.plan({ settings: { games: names, gamesOrder: 'manual', ...o.set }, campaigns: l, farm: { cur: o.cur ? { key: F.key(l.find((x) => x.id === o.cur).game), id: o.cur } : null, ...o.farm }, stats: { inProgress: o.cards || [] }, earned: o.earned }, now);
  const first = (l, o) => { const q = run(l, o); return q.current && !q.urgent.length ? q.current.id : (q.urgent[0] || q.next).id; };
  const steps = (m, n) => Array.from({ length: n }, (_, i) => m * (i + 1));
  const own = (x) => ({ ...x, chans: [x.id] });
  // Vu le 31/12/2026 a 9 h 47 : Aion (six jours devant lui) etait regarde, trois autres fermaient le jour meme.
  const A = c('a', 'Aion', 143, [240]); const T = c('t', 'Tarkov', 6.2, steps(60, 10)); const D = c('d', 'Desert', 3.2, [35, 96]); const P = own(c('p', 'First', 6.2, steps(30, 5)));
  const q = run([A, T, D, P], { cur: 'a' });
  assert.deepStrictEqual([q.urgent[0].id, q.urgent[0].closing, q.urgent[0].ahead], ['d', true, true], 'la premiere a fermer');
  assert.strictEqual(first([A, T, P], { cur: 'a' }), 'p', 'a fin egale, la recompense la plus courte');
  assert.strictEqual(first([A, T, D, P]), 'd', 'pareil quand rien ne tourne');
  assert.strictEqual(first([A, T, D, P], { cur: 'd' }), 'd', 'en cours, elle garde la place');
  assert.strictEqual(first([A, T, P], { cur: 't' }), 't', 'autant de recompenses : pas de changement');
  assert.strictEqual(first([A, T, D, P], { cur: 'a', farm: { none: { desert: now, tarkov: now, p: now } } }), 'a', 'personne en direct');
  // Rien a y perdre, l'autre serait perdu, ou elle ferme plus tard que demain : l'ordre choisi.
  assert.strictEqual(first([c('a', 'Aion', 143, [30]), c('t', 'Tarkov', 6, [60])]), 'a');
  assert.strictEqual(first([c('a', 'Aion', 25, [1400]), c('t', 'Tarkov', 6, [60])]), 'a', 'il n aurait plus le temps apres');
  assert.strictEqual(first([c('a', 'Aion', 143, [1500]), c('t', 'Tarkov', 24.5, [60])]), 'a');
  assert.strictEqual(first([c('a', 'Aion', 143, [1500]), c('t', 'Tarkov', 23.5, [60])]), 't');
  // Une etoile reste devant ; entre jeux etoiles, meme regle.
  assert.strictEqual(first([A, T, D, P], { cur: 'a', set: { gamesFirst: ['Aion'] } }), 'a');
  assert.strictEqual(first([A, T, D, P], { cur: 'a', set: { gamesFirst: ['Aion', 'Desert'] } }), 'd');
  assert.strictEqual(run([A, T, D, P], { cur: 'd', set: { gamesFirst: ['Desert'] } }).current.ahead, undefined, 'premier de toute facon');
  // Le premier de la liste ferme aussi : il ne cede que si on en gagne plus, 45 min de marge gardees pour lui.
  assert.strictEqual(first([c('a', 'Aion', 5, [280]), c('t', 'Tarkov', 5, steps(60, 4))]), 't', 'quatre au lieu d une');
  assert.strictEqual(first([c('a', 'Aion', 4, [180]), c('t', 'Tarkov', 1, [45])]), 'a', 'les deux tiendraient, mais sans marge');
  assert.strictEqual(first([c('a', 'Aion', 5, [180]), c('t', 'Tarkov', 1, [45])]), 't');
  // Deja obtenue, ou deja regardee en partie : seules comptent les minutes qui restent.
  const ids = (x) => ({ ...x, ids: x.mins.map((m) => x.id + m) });
  assert.strictEqual(first([A, ids(c('t', 'Tarkov', 3.9, [30, 235]))], { earned: { ts: now, ids: ['t30'] } }), 'a', 'le reste n est plus gagnable');
  const card = (campaign, game, percent, remainingMin) => ({ game, gameSlug: F.key(game), campaign, name: 'd', percent, remainingMin });
  assert.strictEqual(first([A, c('t', 'Tarkov', 2, [300])], { cards: [card('Ct', 'Tarkov', 70, 90)] }), 't'); assert.strictEqual(first([A, c('t', 'Tarkov', 2, [300])]), 'a');
  // Le jeu allait commencer par une campagne reservee qui a le temps : c'est celle qui ferme qui est prise, et gardee.
  const both = [A, c('d', 'Desert', 4, [60, 120, 400]), own(c('s', 'Desert', 300, [120]))];
  const b = run(both, { cur: 'a' }).urgent[0]; assert.deepStrictEqual([b.id, b.campaign, b.left, b.side], ['d', 'Cd', 60, false]);
  assert.deepStrictEqual(run(both, { cur: 'd' }).urgent, []);
  assert.deepStrictEqual(run(both, { cur: 's' }).urgent.map((x) => [x.id, x.side, x.closing]), [['d', true, true]], 'le jeu regardait celle qui a le temps');
  // Deux campagnes du meme jeu ferment : en cours ou pas, elles comptent toutes, sinon les deux jeux alterneraient.
  const M = [c('a', 'Aion', 160, [180]), own(c('m', 'Tarkov', 12, [180])), c('n', 'Tarkov', 13, [120, 400])];
  assert.strictEqual(run(M, { cur: 'a' }).urgent[0].id, 'm'); assert.deepStrictEqual(run(M, { cur: 'm' }).urgent, []);
  // Le temps des deux : la reservee passe d'abord (son streamer n'est la que quelques heures) et finit, meme si le
  // premier de la liste, lui, ferait perdre une recompense.
  const N = [A, { ...both[1], end: now + 10 * H }, both[2]];
  assert.strictEqual(run(N, { cur: 'd' }).urgent.find((x) => x.side).id, 's');
  assert.deepStrictEqual(run([{ ...A, mins: [480] }, ...N.slice(1)], { cur: 's' }).urgent, []);
  assert.deepStrictEqual([run(both, { cur: 's' }).current.ahead, run(both, { cur: 'd' }).current.ahead], [false, true], 'le popup ne le dit que de celle qui ferme');
  // Relecture du 31/12/2026. Le premier, a deux minutes de sa fin, n'est pas abandonne pour un autre qui a 20 h.
  assert.strictEqual(first([c('a', 'Aion', 62 / 60, [60]), c('t', 'Tarkov', 20, [30])]), 'a');
  assert.deepStrictEqual(run([ids(c('a', 'Aion', 119 / 60, [120, 480])), c('t', 'Tarkov', 890 / 60, [15, 30])], { cur: 'a', cards: [card('Ca', 'Aion', 75, 120)], earned: { ts: now, ids: ['a120'] } }).urgent, []);
  // Deux jeux ne se reprennent pas la place, et le choix fait au depart tient la minute suivante.
  const Y = [c('a', 'Aion', 81 / 60, [60, 120, 180]), c('t', 'Tarkov', 297 / 60, [120, 240])]; const yc = { set: { gamesOrder: 'end' }, cards: [card('Ca', 'Aion', 71, 17), card('Ca', 'Aion', 35, 78), card('Ca', 'Aion', 23, 139)] };
  assert.deepStrictEqual([run(Y, { ...yc, cur: 'a' }).urgent.length, run(Y, { ...yc, cur: 't' }).urgent.map((x) => x.id).join()], [0, 'a']);
  const Z = [c('a', 'Aion', 399 / 60, [15, 45]), c('t', 'Tarkov', 322 / 60, [300])]; const z = run(Z).next.id;
  assert.deepStrictEqual(run(Z, { cur: z }).urgent, []);
  // L'ordre des autres jeux ne depend pas de la taille de la liste, et reste rapide.
  const many = Array.from({ length: 150 }, (_, i) => c('m' + i, 'Jeu ' + i, 1 + (i % 40), steps(15, 1 + (i % 12))));
  const t0 = Date.now(); const big = F.plan({ settings: { games: many.map((x) => x.game), gamesOrder: 'manual' }, campaigns: many, farm: { cur: { key: 'jeu39', id: 'm39' } }, stats: { inProgress: [] } }, now);
  assert.ok(big.urgent.length > 0 && Date.now() - t0 < 500, 'cent cinquante jeux : ' + (Date.now() - t0) + ' ms');
}
// Compte de jeu non relie (1.24) : un drop regarde n'est pas donne, le jeu passe apres les autres.
{
  const url = 'https://jeu.example/relier'; const names = ['Aion', 'Tarkov', 'Desert'];
  const no = (x) => ({ ...x, link: url }); const ids = (x) => ({ ...x, ids: x.mins.map((m) => x.id + m) });
  const run = (l, o = {}) => F.plan({ settings: { games: names, gamesOrder: 'manual', ...o.set }, campaigns: l, farm: { cur: o.cur ? { key: F.key(l.find((x) => x.id === o.cur).game), id: o.cur } : null, ...o.farm }, stats: { inProgress: [] }, earned: o.earned }, now);
  const A = no(c('a', 'Aion', 3, [60])); const T = c('t', 'Tarkov', 143, [60]); const D = c('d', 'Desert', 5, [60]);
  for (const gamesOrder of ['manual', 'end']) assert.strictEqual(run([A, T], { set: { gamesOrder } }).next.id, 't', gamesOrder);
  const p = run([A, T, D], { cur: 'a' });
  assert.deepStrictEqual([p.urgent.map((x) => x.id), p.current.link, p.current.last], [['t', 'd'], url, true], 'en cours, il cede la place');
  assert.deepStrictEqual(run([A, T], { cur: 't' }).urgent, [], 'il ferme dans 3 h, et ne prend quand meme pas la place');
  assert.strictEqual(run([A, T], { cur: 't' }).next.id, 'a', 'il reste le suivant');
  assert.strictEqual(run([A, T], { farm: { none: { tarkov: now } } }).next.id, 'a', 'personne ailleurs : il est farme');
  assert.deepStrictEqual(run([A], { cur: 'a' }).urgent, []);
  // Entre jeux non relies, l'ordre habituel ; un jeu en partie relie garde sa place ; une etoile aussi.
  assert.strictEqual(run([no(c('a', 'Aion', 143, [240])), no(c('d', 'Desert', 3, [60]))]).next.id, 'd');
  assert.strictEqual(run([A, c('a2', 'Aion', 9, [60]), T]).next.id, 'a2');
  // En partie relie : ses drops que Twitch garderait n'en font pas perdre a un autre, et attendent les siens.
  const mix = [c('t', 'Aion', 1.6, [60]), c('d1', 'Tarkov', 100, [240]), { ...no(c('d2', 'Tarkov', 1.5, [15, 30, 45])), chans: ['x'] }];
  assert.strictEqual(run(mix).next.id, 't'); assert.strictEqual(run(mix.slice(1)).next.id, 'd1');
  assert.strictEqual(run([mix[2], { ...mix[1], end: now + H }, T.id && c('z', 'Desert', 143, [60])]).next.id, 'z', 'l autre ne peut plus etre finie');
  const own = run(mix, { cur: 'd2' }); assert.deepStrictEqual([own.current.last, own.urgent[0].id], [true, 't']);
  const star = run([A, T], { set: { gamesFirst: ['Aion'] } });
  assert.deepStrictEqual([star.next.id, star.next.last, star.next.link], ['a', false, url]);
  // Tout est regarde : signale, sauf si les objets ont bien ete recus.
  const held = (claims, proof) => { const r = run([{ ...ids(A), proof }, T], { earned: { ts: now, ids: ['a60'], claims } }).rows[0]; return [r.status, r.link]; };
  const proof = { a60: { s: 1000, b: ['b1'], v: 1 } };
  assert.deepStrictEqual([held(undefined, undefined), held({ b1: 500 }, proof), held({ b1: 2000 }, proof)], [['done', url], ['done', url], ['done', '']]);
  // Objet donne aussi par un autre drop : rien n'est prouve, le jeu est signale et passe apres.
  const vague = run([{ ...ids(A), proof: { a60: { s: 1000, b: ['b1'], x: 1 } } }, T], { earned: { ts: now, ids: [], claims: { b1: 2000 } } }).rows[0];
  assert.deepStrictEqual([vague.status, vague.last, vague.link], ['open', true, url]);
  // Adresse lue sur la page : https seulement, et pas Twitch (rien a relier).
  const link = (v) => F.sanitizeCampaigns([{ id: 'a', game: 'Rust', start: 1, end: 2, drops: [[60, 0]], link: v }])[0].link;
  assert.deepStrictEqual([url, 'https://www.twitch.tv/', 'https://twitch.tv/x', 'http://jeu.example', 'javascript:alert(1)', '', null, 4, 'https://a.b/' + 'x'.repeat(500), 'https://nottwitch.tv/x'].map(link),
    [url, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'https://nottwitch.tv/x']);
}
console.log('OK farm');
