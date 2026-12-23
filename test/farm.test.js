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
assert.strictEqual(F.sanitizeGames(Array.from({ length: 50 }, (_, i) => 'jeu' + i)).length, F.MAX_GAMES);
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
// Reglages abimes, et priorite d'un jeu retire de la liste.
assert.deepStrictEqual(F.sanitizeFarm({ games: ['Rust'], gamesFirst: ['Palia', 'rust'], gamesOrder: 'x' }), { games: ['Rust'], gamesFirst: ['Rust'], gamesOrder: 'end' });
assert.deepStrictEqual(F.sanitizeFarm(null), { games: [], gamesFirst: [], gamesOrder: 'end' });
// Deplacer : parmi les jeux de meme priorite seulement ; en bout de liste, rien ne bouge.
assert.deepStrictEqual(F.moveGame({ games: G }, 'palia', -1), ['Palia', 'Rust', 'constructor']);
assert.deepStrictEqual(F.moveGame({ games: G }, 'rust', -1), G); assert.deepStrictEqual(F.moveGame({ games: G }, 'absent', 1), G);
assert.deepStrictEqual(F.moveGame({ games: G, gamesFirst: ['Palia'] }, 'rust', 1), ['constructor', 'Palia', 'Rust']);
assert.deepStrictEqual(F.moveGame({ games: G, gamesFirst: ['Palia'] }, 'palia', 1), G);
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
assert.deepStrictEqual([won('d2').status, won('d2').left], ['open', 60]); assert.strictEqual(won('autre').left, 240);
assert.strictEqual(F.plan({ settings: { games: ['Rust'] }, campaigns: [list[0]], earned: { ts: now, ids: ['d1'] } }, now).rows[0].status, 'open', 'identifiants inconnus');
const raw = (drops) => F.sanitizeCampaigns([{ id: 'x', name: 'N', game: 'Rust', start: 1, end: 2, drops }])[0];
assert.deepStrictEqual(raw([[60, 0, 'd1'], [0, 1, 'abo'], [120, 0, 'd3']]).ids, ['d1', 'd3']); assert.strictEqual(raw([[60, 0, 'd1'], [120, 0]]).ids, undefined);
assert.deepStrictEqual(F.sanitizeIds(['a-1', 'a-1', 5, '<b>', '']), ['a-1']); assert.deepStrictEqual(F.sanitizeIds('x'), []);
console.log('OK farm');
