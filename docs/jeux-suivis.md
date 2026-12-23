# Jeux suivis : ce qui a été retenu (versions 1.14 et 1.15)

Choix de Valentin le 23 décembre 2026 sur maquette interactive (privée) : https://claude.ai/artifact/PLJojAJjzyhSGGbzXYECR4 (« je prends ce que tu recommandes » : variantes 1A, 1C, 1E, 2A, 5A, 6A). Écartées : la liste des jeux dans Stats, l'ouverture en fond avec notification. L'ordre à la main, écarté sur la maquette, a été demandé ensuite par Valentin le même jour, avec les jeux prioritaires : les deux ordres existent, au choix.

## Critères

- **Jeux suivis** : étant donné trois jeux avec une campagne ouverte, quand « Farmer mes jeux tout seul » est activé, alors la campagne qui finit le plus tôt est farmée, une seule chaîne est ouverte, elle s'affiche environ 5 secondes puis l'onglet d'avant revient.
- **Campagne trop courte** : étant donné une campagne qui finit dans 3 h et demande 5 h, alors le jeu est affiché « Sautée » et le suivant est pris.
- **Personne en direct** : alors rien n'est affiché à l'écran, le jeu suivant est essayé, et un nouvel essai a lieu 15 min après.
- **Jeu prioritaire** (étoile) : étant donné un farm en cours sur un autre jeu, quand la campagne d'un jeu prioritaire s'ouvre, alors il passe devant tout de suite, même si elle finit plus tard ; si personne ne la diffuse, le jeu quitté reprend et un nouvel essai a lieu une demi-heure après. Avec au moins un jeu prioritaire, la liste des campagnes est relue toutes les heures au lieu de trois, pour ne pas rater une campagne d'une nuit.
- **Ordre à la main** : quand « À la main » est choisi, alors le premier jeu farmable de la liste est pris, et des flèches déplacent chaque jeu parmi ceux de même priorité. Un changement d'ordre s'applique tout de suite, et l'ordre rangé à la main est retrouvé après un passage en automatique.
- **Campagne plus pressée** : quand une campagne qui finit plus tôt redevient possible, elle passe devant, au plus une fois par heure ; si personne ne la diffuse, le jeu quitté reprend.
- **Onglet repris par l'utilisateur** : jamais détourné ni fermé, même pendant la recherche ; rien d'autre ne s'ouvre avant 15 min.
- **Tout est obtenu** (demande du 23/12/2026) : étant donné une campagne dont toutes les récompenses sont déjà obtenues, y compris avant l'installation de la 1.14, alors aucun stream n'est ouvert pour elle, et le stream du farm est fermé s'il n'y a plus rien d'autre à gagner (après le départ de l'utilisateur s'il est dessus). Les récompenses contre abonnement ne comptent pas.
- **Recherche** (demande du 23/12/2026) : étant donné un nom incomplet tapé dans « Ajouter un jeu », quand on valide, alors rien n'est ajouté à la place de l'utilisateur : la liste montre les jeux qui correspondent (nom exact, début, mots, initiales comme « gta »), par ordre alphabétique dans chaque groupe, et on choisit. Un nom que l'extension n'a jamais vu est accepté avec un message qui demande de vérifier l'orthographe. Les trois suggestions gardent la fin la plus proche d'abord.
- **Bon jeu ouvert** : étant donné que Twitch devine un jeu quand il ne connaît pas le nom, alors l'extension compare le jeu affiché à celui demandé et n'ouvre aucune chaîne s'ils diffèrent.
- **Campagne réservée** (1.15, idée acceptée par Valentin le 23/12/2026) : étant donné une campagne qui ne se gagne que sur certaines chaînes, quand elle est choisie, alors seule une de ces chaînes en direct est ouverte ; si aucune ne l'est, aucun onglet ne s'ouvre et la campagne suivante est prise, du même jeu ou d'un autre. Une chaîne en direct sur un autre jeu est quittée sans être affichée (sauf si Twitch met plus de 30 s à écrire le jeu).
- **Streamer de retour** (demande du 23/12/2026) : étant donné une campagne ouverte à toutes les chaînes en cours, quand le streamer d'une campagne réservée du même jeu lance son direct, alors celle-ci passe devant dans le quart d'heure, si l'autre garde le temps d'être finie ensuite, avec 45 min de marge. Quand il coupe, l'autre reprend. Au plus une bascule par quart d'heure, et une par demi-heure pour une même campagne, la moins récemment essayée d'abord. L'ordre entre les jeux ne change pas : chaque jeu garde le rang de sa campagne la plus pressée.
- **L'utilisateur regarde le stream du farm** : la suite attend qu'il quitte l'onglet, aucune deuxième chaîne ne s'ouvre. « Passer ce jeu » change de chaîne tout de suite.
- **Icône** : étant donné un drop à 17 min sur un jeu regardé, alors l'icône affiche « 17m » en vert ; une alerte passe devant, en orange ; un relevé de plus de 15 min donne « on ».
- **Diagnostic** : le texte copié ne contient aucun nom de chaîne ni adresse, et rien n'est envoyé.
- **Popup** : 600 px de haut sur les cinq onglets, en-tête et onglets toujours visibles, réglages en sections ouvertes avec leur explication.

## Comment ça marche

- `src/shared/farm.js` : règles pures (choix du jeu, états affichés). Le popup et le service worker appellent la même fonction `plan`.
- `src/background/farm.js` : onglets et suivi, une passe par minute. État dans `chrome.storage.local`, clé `farm` ; liste des campagnes dans `campaigns`.
- Extension relancée sans redémarrage de Chrome (mise à jour) : l'onglet noté existe toujours et il est sur la chaîne ou l'annuaire du farm, donc le suivi continue sans rien ouvrir. S'il ne répond plus (scripts d'avant la mise à jour), il est rechargé au bout de 3 min.
- Redémarrage de Chrome (reconnu à la mémoire de session vide) : 30 s après, l'onglet rouvert par Chrome est repris (marque `ta_farm` dans la mémoire de l'onglet et dernière chaîne, ou adresse avec `tawatch=1`) au lieu d'en ouvrir un de plus. Un onglet de l'utilisateur sur la même chaîne n'a pas la marque : il n'est pas touché.
- Chrome ne donne l'adresse que des pages Twitch (l'extension n'a pas la permission « tabs ») : un onglet du farm sans adresse et visité par l'utilisateur est considéré comme repris.
- Chaque recherche porte un numéro (`tatok`), rendu avec la réponse : une page qui répond en retard n'est pas crue pour le jeu suivant.
- `src/content/campaigns.js` : lecture de la page Campagnes, dans la prop React `campaigns`. Mesure du 23/12/2026 sur un compte connecté : 176 campagnes sur 132 jeux, avec date de fin exacte et minutes à regarder. Le DOM seul ne donne que le jeu et deux dates.
- Chaînes réservées : la liste n'est chargée qu'au clic sur la carte du jeu. Dans une page Campagnes en arrière-plan seulement, jamais sous les yeux de l'utilisateur, l'extension déplie les cartes des jeux suivis, lit la prop React `channels` (un parent porte `dropID`, l'identifiant de la campagne) puis referme. Liste vide : toutes les chaînes du jeu. Mesure du 23/12/2026 : 8 jeux lus sur 8, environ une demi-seconde par carte ; avec 30 jeux et des réveils espacés d'une seconde, comme dans un onglet caché, 48 campagnes lues sur 48 en 32 s ; World of Tanks a 14 campagnes ouvertes, dont 12 réservées à un seul streamer chacune. Rangées dans `chans` ; absent veut dire « pas encore lu », et la page est relue avant d'ouvrir un stream, au plus toutes les 3 h.
- Chaîne en direct : la miniature publique `static-cdn.jtvnw.net/previews-ttv/live_user_<chaîne>-80x45.jpg` répond 200 pour un direct et redirige sinon. Lue par le service worker, sans cookie ni nouvelle permission. L'annuaire filtré sur les drops tranche ensuite : la chaîne y est, donc elle joue au bon jeu.
- Recherche : `searchGames` dans `shared/farm.js`. Les noms viennent des campagnes ouvertes, plus ceux déjà vus sur la page Campagnes (clé `gamesSeen`, 600 au plus) : un jeu sans campagne ce jour-là se retrouve quand même.
- Mesure du 23/12/2026 : `/directory/game/CS2` mène à « Carrot Slime 2 », « GTA » à « Grand Theft Auto », « League » à « League of Legends ».
- Récompenses obtenues : prop React `earnedDropRewards` de la page Inventaire (réclamées ou à réclamer, dans les deux cas il n'y a plus rien à regarder). `group.id` y est l'identifiant du drop dans la page Campagnes : mesuré le 23/12/2026 sur un compte connecté, 78 correspondances sur 78 pour les campagnes ouvertes. Rangées dans `earned` (`{ ts, ids }`) ; `toEarn` dans `shared/farm.js` compare.
- `src/content/modules/participate.js` : choix de la chaîne dans l'annuaire filtré sur les drops. La page Campagnes ne donne pas l'adresse du jeu : l'extension passe par `/directory/game/<nom>`, que Twitch redirige en perdant le filtre, puis le remet.

## Limites connues

- Chaînes d'une campagne illisibles (page changée, page trop lente) : l'extension prend une chaîne de l'annuaire, en essaie une deuxième, puis met le jeu de côté 12 h.
- Trois chaînes de suite d'une campagne réservée en direct sur un autre jeu : la campagne attend une heure, puis les suivantes de sa liste sont essayées.
- La miniature d'une chaîne peut rester servie quelques minutes après la fin du direct : la chaîne est alors ouverte, puis quittée.
- « Terminé » vient de l'inventaire, relu toutes les 3 min. Si Twitch change sa page et que cette lecture ne marche plus, l'extension le déduit : drops vus en cours, puis inventaire vide 10 min ; revérifié après 12 h, ou tout de suite avec « Reprendre ».
- À la toute première activation, l'extension attend la lecture de l'inventaire avant d'ouvrir un stream, 90 s au plus.
- Un compte de jeu non lié n'est pas détecté d'avance : c'est l'alerte « drop refusé » qui le dit.
