// Publication du soir (.github/workflows/publication.yml) : faut-il publier, et avec quel texte ?
// Usage : node tools/publication.js <derniere version publiee, v1.20.0> <fichier de notes a ecrire>
// Ecrit la version a publier sur la sortie, ou rien si elle l'est deja. Les notes de toutes les versions
// sorties depuis la derniere publication sont reunies, la plus recente d'abord (docs/notes/<version>.md).
const fs = require('fs');
const path = require('path');

const UPDATE = '**Mettre à jour** : remplace le contenu du dossier de l’extension par celui du zip. Depuis la 1.16.0, elle se relance seule en deux minutes environ ; sinon, clique sur « Recharger » dans `chrome://extensions`.';

function compare(a, b) {
  const [x, y] = [a, b].map((v) => v.replace(/^v/, '').split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

// notes : { '1.21.0': texte }. null : rien a publier. Une version sans notes est une erreur, pas un texte vide.
function prepare(version, last, notes) {
  if (!/^v?\d+\.\d+\.\d+$/.test(last)) throw new Error('derniere version publiee illisible : ' + last);
  if (compare(version, last) <= 0) return null;
  if (!notes[version]) throw new Error('notes manquantes : docs/notes/' + version + '.md');
  const since = Object.keys(notes).filter((v) => compare(v, last) > 0 && compare(v, version) <= 0).sort((a, b) => compare(b, a));
  return since.map((v) => notes[v].trim()).join('\n\n') + '\n\n' + UPDATE + '\n';
}

function readNotes(dir) {
  const out = {};
  fs.readdirSync(dir).forEach((f) => { const m = /^(\d+\.\d+\.\d+)\.md$/.exec(f); if (m) out[m[1]] = fs.readFileSync(path.join(dir, f), 'utf8'); });
  return out;
}

module.exports = { compare, prepare, readNotes };

if (require.main === module) {
  const [last, file] = process.argv.slice(2);
  const root = path.join(__dirname, '..');
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const text = prepare(version, last || '', readNotes(path.join(root, 'docs/notes')));
  if (text) { fs.writeFileSync(file, text); console.log(version); }
}
