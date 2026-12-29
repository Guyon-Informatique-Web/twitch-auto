// Tests de tools/publication.js : quand publier, et avec quelles notes.
const assert = require('assert');
const path = require('path');
const { compare, prepare, readNotes } = require('../tools/publication.js');

assert.ok(compare('1.10.0', 'v1.9.3') > 0 && compare('1.9.0', '1.9.1') < 0 && compare('v2.0.0', '2.0.0') === 0);
const notes = { '1.2.0': 'deux\n', '1.10.0': 'dix', '1.9.0': 'neuf', '1.11.0': 'pas encore la' };
assert.strictEqual(prepare('1.10.0', 'v1.10.0', notes), null, 'deja publiee');
assert.strictEqual(prepare('1.10.0', 'v1.11.0', notes), null, 'plus ancienne que la derniere');
const text = prepare('1.10.0', 'v1.2.0', notes);
assert.ok(text.startsWith('dix\n\nneuf\n\n**Mettre à jour**'), text);
assert.throws(() => prepare('1.12.0', 'v1.10.0', notes), /notes manquantes/);
for (const last of ['', 'essai', 'v1.2']) assert.throws(() => prepare('1.10.0', last, notes), /illisible/);

// La version du manifest a toujours ses notes : sans elles, la publication du soir echouerait.
const { version } = require('../manifest.json');
assert.ok((readNotes(path.join(__dirname, '../docs/notes'))[version] || '').trim(), 'docs/notes/' + version + '.md');
console.log('OK publication');
