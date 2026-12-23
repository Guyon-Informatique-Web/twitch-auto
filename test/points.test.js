// Tests du module points : on charge le VRAI src/content/modules/points.js dans un DOM simule.
// Deux regles : un coffre n'est clique et compte qu'une fois, meme si son bouton reste dans le
// DOM pendant l'animation ; le gain n'est mesure que sur un solde EXACT (jamais sur "12,3 k",
// jamais sur le solde de Bits voisin), sinon on garde le repli de 50.
const assert = require('assert');
const path = require('path');

const MOD = path.join(__dirname, '../src/content/modules/points.js');
const BITS = '[data-test-selector="bits-balance-string"]';

// stays : le bouton reste affiche apres le clic (coffre non obtenu).
function load({ balances = [], stays = false } = {}) {
  let clock = 1000000;
  let timers = [];
  const clicks = [];
  const reports = [];
  let tickFn = null;
  let channel = 'chan';
  let button = { id: 1, isConnected: true };
  // balances : file de lectures successives du solde, chacune = liste d'elements trouves.
  let reads = balances.slice();
  let current = reads.length ? reads[0] : [];

  global.window = global;
  global.Date.now = () => clock;
  global.setTimeout = (fn, ms) => { timers.push({ fn, due: clock + (ms || 0) }); return timers.length; };
  global.TAUtil = require('../src/shared/util.js');
  global.document = {
    querySelectorAll: (sel) => (sel === 'BAL' ? current : [])
  };
  global.TA = {
    selectors: { pointsClaim: ['CLAIM'], pointsBalance: ['BAL'], bitsBalance: [BITS] },
    log: { info() {}, warn() {}, error() {} },
    report: (kind, payload) => reports.push({ kind, ...payload }),
    dom: {
      subscribe: (cb) => { tickFn = cb; return () => { tickFn = null; }; },
      findFirst: () => button,
      isClickable: (el) => !!el,
      click: (el) => { clicks.push(el); if (!stays) el.isConnected = false; return true; },
      currentChannel: () => channel
    }
  };
  delete require.cache[require.resolve(MOD)];
  require(MOD);
  const mod = global.TA.modules.points;
  return {
    mod,
    tick: () => tickFn(),
    advance(ms) {
      const end = clock + ms;
      for (;;) {
        const x = timers.filter((q) => q.due <= end).sort((p, q) => p.due - q.due)[0];
        if (!x) break;
        timers.splice(timers.indexOf(x), 1);
        clock = x.due;
        if (reads.length > 1) { reads.shift(); current = reads[0]; }
        x.fn();
      }
      clock = end;
    },
    newButton() { button = { id: button.id + 1, isConnected: true }; },
    clicks, reports,
    setChannel: (c) => { channel = c; }
  };
}
// Element de solde : texte + appartenance eventuelle au bloc Bits.
const el = (text, inBits) => ({ textContent: text, closest: (sel) => (inBits && sel === BITS ? {} : null) });

// --- Cas 1 (anti double-claim) : bouton encore present 150 ms apres le clic -> un seul clic ---
{
  const d = load({ balances: [[el('1 234')], [el('1 284')]] });
  d.mod.start();
  d.tick();
  d.advance(150);
  d.tick();                     // le bouton est toujours la (animation de retrait)
  d.advance(2000);
  assert.strictEqual(d.clicks.length, 1, 'un meme coffre ne doit etre clique qu une fois');
  assert.strictEqual(d.reports.length, 1, 'et compte une seule fois');
  assert.strictEqual(d.reports[0].amount, 50, 'gain mesure sur un solde exact : 1 284 - 1 234');
  d.mod.stop();
}

// --- Cas 2 : coffre suivant (nouveau bouton, 15 min plus tard) -> bien reclame ---
{
  const d = load();
  d.mod.start();
  d.tick();
  d.advance(15 * 60 * 1000);
  d.newButton();
  d.tick();
  assert.strictEqual(d.clicks.length, 2, 'le coffre suivant est reclame normalement');
  d.mod.stop();
}

// --- Cas 3 : multiplicateur d'abonne -> le vrai gain est remonte ---
{
  const d = load({ balances: [[el('2 000')], [el('2 060')]] });
  d.mod.start();
  d.tick();
  d.advance(1600);
  assert.strictEqual(d.reports[0].amount, 60);
  d.mod.stop();
}

// --- Cas 4 : solde abrege "12,3 k" -> pas de mesure possible, repli sur 50 (jamais 1 point) ---
{
  const d = load({ balances: [[el('12,3 k')], [el('12,4 k')]] });
  d.mod.start();
  d.tick();
  d.advance(1600);
  assert.strictEqual(d.reports[0].amount, 50, 'un solde abrege ne donne jamais un gain de 1 ou de 100');
  d.mod.stop();
}

// --- Cas 5 : le solde de Bits voisin est ignore, le solde de points est lu ---
{
  const d = load({ balances: [[el('0', true), el('3 100')], [el('0', true), el('3 150')]] });
  d.mod.start();
  d.tick();
  d.advance(1600);
  assert.strictEqual(d.reports[0].amount, 50, 'le gain vient du solde de points, pas des Bits');
  d.mod.stop();
}

// --- Cas 6 : seul le solde de Bits est present (page non connectee) -> repli sur 50 ---
{
  const d = load({ balances: [[el('0', true)], [el('0', true)]] });
  d.mod.start();
  d.tick();
  d.advance(1600);
  assert.strictEqual(d.reports[0].amount, 50);
  d.mod.stop();
}

// --- Cas 7 (REGRESSION 23/12/2026) : bouton toujours la, solde immobile -> rien de compte ---
{
  const d = load({ balances: [[el('1 250')]], stays: true });
  d.mod.start();
  d.tick();
  d.advance(7000);
  assert.strictEqual(d.reports.length, 0, 'un coffre non obtenu ne doit pas etre compte');
  d.mod.stop();
}

// --- Cas 8 : le solde bouge tard (4 s) -> gain reel, pas le repli de 50 ---
{
  const same = [el('1 000')];
  const d = load({ balances: [same, same, same, same, same, same, same, same, [el('1 060')]] });
  d.mod.start();
  d.tick();
  d.advance(7000);
  assert.deepStrictEqual(d.reports.map((r) => r.amount), [60]);
  d.mod.stop();
}

// --- Cas 9 : coffre disparu, solde exact jamais mis a jour -> repli de 50, une seule fois ---
{
  const d = load({ balances: [[el('1 000')]] });
  d.mod.start();
  d.tick();
  d.advance(20000);
  assert.deepStrictEqual(d.reports.map((r) => r.amount), [50]);
  d.mod.stop();
}

// --- Cas 10 : le solde defile (1 000, 1 018, 1 050) -> on attend qu'il s'arrete ---
{
  const d = load({ balances: [[el('1 000')], [el('1 018')], [el('1 050')]] });
  d.mod.start(); d.tick(); d.advance(7000);
  assert.deepStrictEqual(d.reports.map((r) => r.amount), [50]);
  d.mod.stop();
}

// --- Cas 11 : raid pendant la verification -> l'ecart entre deux chaines n'est pas un gain ---
{
  const d = load({ balances: [[el('1 200')], [el('1 200')], [el('8 500')]] });
  d.mod.start(); d.tick(); d.advance(600); d.setChannel('raid'); d.advance(7000);
  assert.deepStrictEqual(d.reports.map((r) => [r.amount, r.channel]), [[50, 'chan']]);
  d.mod.stop();
}

console.log('OK points');
