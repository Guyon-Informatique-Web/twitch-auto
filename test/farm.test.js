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
const st = (o, t = now) => F.plan({ games: ['Rust', 'Palia', 'Rocket League', 'Chess', 'constructor'], campaigns: list, ...o }, t);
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
const drops = (campaign) => ({ inProgress: [{ gameSlug: 'rust', campaign, remainingMin: 10 }] });
assert.strictEqual(F.dropsOf(two[0], two, drops('NOËL')).length, 1);
assert.strictEqual(F.dropsOf(two[1], two, drops('Noël')).length, 0);
assert.strictEqual(F.dropsOf(two[1], two, drops('')).length, 1);
assert.strictEqual(F.plan({ games: ['Rust'], campaigns: null, farm: null, stats: null }, now).next, null);
assert.strictEqual(F.searchUrl("Garry's Mod", '', ['a', 'b']), "https://www.twitch.tv/directory/game/Garry's%20Mod?filter=drops&tawatch=1&taskip=a,b");
console.log('OK farm');
