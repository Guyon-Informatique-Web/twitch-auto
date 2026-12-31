# Twitch Auto

**Francais** - [English](README.en.md)

Extension Chrome (Manifest V3) qui automatise Twitch : auto-claim des **points de chaine** et des **drops**, **farming multi-onglets** en arriere-plan, reload auto du player, et de nombreuses aides AFK. Le tout dans un popup clair a 5 onglets.

> Usage **personnel**. Extension chargee en mode developpeur (non publiee sur le Chrome Web Store).

![Apercu du popup Twitch Auto](assets/popup.png)

## Fonctionnalites

- **Points de chaine** : reclame les coffres bonus automatiquement (le gain reel est comptabilise).
- **Jeux suivis** (onglet "Jeux") : tu donnes ta liste de jeux, l'extension choisit la campagne qui finit le plus tot (ou suit ton ordre a la main, et une etoile met un jeu en priorite, meme en plein farm), ouvre une chaine en direct qui y participe et passe a la suivante quand c'est fini. Un jeu dont le compte n'est pas relie a Twitch passe apres les autres, avec un bouton pour le relier. Quand une campagne ne se gagne que sur certaines chaines, seules celles-la sont ouvertes ; si aucune n'est en direct, la campagne suivante est prise sans rien ouvrir, et l'extension y revient des qu'un de ses streamers lance son direct, si la campagne en cours du meme jeu peut attendre. Une campagne qui ferme trop tot pour tout gagner est regardee jusqu'a sa prochaine recompense encore possible, ou sautee s'il n'y en a pas ; personne en direct : nouvel essai 15 min apres, ou plus tard si beaucoup de jeux sont hors ligne ; aucun drop n'avance sur deux chaines de suite : le jeu est mis de cote 12 h, moins si un drop commence serait perdu (bouton "Reprendre"). Une fin de direct, un raid ou un streamer qui change de jeu ne compte pas comme un echec : l'extension prend une autre chaine. Une campagne plus pressee redevenue possible passe devant, au plus une fois par heure. Une campagne qui ferme sous 24 h passe devant un jeu qui peut attendre, meme plus haut dans ta liste, si elle y perdait une recompense ; quand plusieurs ferment, l'extension prend l'ordre qui en gagne le plus (les etoiles restent premieres). La chaine s'affiche environ 5 s, son coupe, puis ta page revient : Chrome ne lance pas la video d'un onglet jamais affiche. Rien ne s'affiche si la fenetre est reduite ou en plein ecran. Le nombre de jeux n'est pas limite : "Tout ajouter" prend tous ceux qui ont une campagne ouverte, et une option ajoute les nouveaux tout seuls, sauf ceux que tu as bloques. Un onglet que tu fermes ou que tu utilises n'est ni rouvert avant 15 min, ni detourne. La liste des campagnes est lue sur ta page `twitch.tv/drops/campaigns` (compte connecte), dans un onglet de fond referme aussitot (les cartes de tes jeux y sont depliees pour lire leurs chaines), au plus toutes les 3 h, ou quand tu ajoutes un jeu (toutes les heures avec un jeu prioritaire). Quand toutes les recompenses d'une campagne sont deja obtenues (lu dans ton inventaire), aucun stream n'est ouvert pour elle ; quand il n'y a plus rien a gagner, le stream est ferme. Les recompenses contre abonnement sont ignorees. Coupe par defaut.
- **Drops** : reclamation auto via l'inventaire ET via le bandeau qui apparait sur un stream. Un drop que Twitch refuse (compte de jeu a lier) n'est ni compte ni reclique en boucle, pas plus qu'un drop dont la recuperation echoue : aucun drop en erreur n'entre dans les compteurs ni dans l'historique (un bouton toujours affiche 12 s apres le clic vaut erreur, quelle que soit la langue de Twitch), et il n'est pas reessaye avant 60 min (reglage "Drop en erreur : nouvel essai apres (min)", de 1 a 1440 ; delai commun a tous les onglets Twitch ; la remise a zero l'efface). Une notification dit de lier le compte de jeu.
- **Farming multi-onglets** : les onglets en arriere-plan continuent de jouer et de compter comme visibles, sans se mettre en pause. C'est Twitch qui decide combien de chaines font avancer une campagne en meme temps : l'avancee reelle est celle de l'inventaire.
- **Reload auto** du player en cas d'erreur, et d'un onglet de fond dont l'image n'avance plus depuis 10 min, meme si la video n'est pas en pause (avec garde anti-boucle). Une video qui avance n'est jamais rechargee, une pause faite a la main est respectee.
- **Qualite mini** (160p) sur les onglets en arriere-plan, meme pour un stream deja lance (bascule a chaud du lecteur), et ta qualite revient quand tu reviens sur l'onglet, y compris pour un onglet recharge ou ouvert en fond entre-temps (une video que tu mets en pause n'est jamais relancee) ; **mute** des onglets en arriere-plan (un onglet coupe a la main le reste), **anti-AFK** (gates "toujours la" / contenu sensible), **anti-pause**. Extension coupee, plus rien n'agit dans les pages Twitch (sauf le bouton "chaine participante", que tu cliques toi-meme).
- **Alerte drop bloque** : si un drop n'avance plus depuis 30 min alors que tu regardes une chaine de SON jeu (chaine qui ne participe pas a la campagne, raid), alerte dans Stats (comptee dans la pastille d'en-tete) et notification. Une campagne laissee de cote, dont tu ne regardes pas le jeu, n'est jamais signalee.
- **Chaines participantes** : un bouton par campagne ouvre une chaine en direct qui a les drops actives pour ce jeu (meme extension coupee) ; en option ("Chaine a drops auto"), l'extension en ouvre une toute seule quand un drop est bloque (en arriere-plan, avec une notification : Chrome ne lance la video qu'une fois l'onglet affiche).
- **Fin de campagne** : quand l'inventaire donne la date de fin, chaque campagne affiche le temps qui reste, compare au temps de visionnage encore necessaire ("trop juste" en orange).
- **Icone utile** : le temps avant le prochain drop en vert (`17m`, `1h18`), le nombre d'alertes en orange quand un onglet ou un drop est bloque, `on` si rien n'avance, `off` si l'extension est coupee.
- **Suivi** : temps de visionnage, drops en cours avec % et **temps restant estime (ETA)**, stats par chaine, historique. L'onglet Stats met en avant le **prochain drop** (celui qui tombera en premier).
- **Range par jeu et par campagne** : les drops en cours sont groupes par jeu puis par campagne. L'**historique** est range **par jour** (Aujourd'hui, Hier...) avec l'heure exacte, et le jeu et la campagne de chaque drop en entier sur une deuxieme ligne.
- **Onglet "En direct"** : une carte par onglet Twitch ouvert, avec son etat reel (en direct / en pause / fige / hors-ligne / a recharger / endormi par Chrome / inventaire), la qualite reellement decodee (160p, 720p...), le mute et le temps passe sur la chaine. Boutons **Aller a l'onglet**, **Recharger** (si le lecteur est fige, si Chrome a endormi l'onglet, ou si l'onglet est "a recharger" parce que l'extension a ete rechargee depuis son ouverture) et **Fermer** ; **Tout recharger** quand plusieurs onglets sont a recharger. Apres une mise a jour, les onglets Twitch en arriere-plan sont recharges tout seuls (option "Recharge apres MAJ" ; jamais l'onglet que tu regardes, ni un onglet de fond que tu ecoutes, ni une page ou tu pourrais etre en train de saisir quelque chose : reglages, abonnement, paiement, connexion, messages). Une pastille dans l'en-tete indique le nombre d'onglets qui farment, ou le nombre d'alertes (onglets en defaut et drops bloques).
- **Notifications**, **sauvegarde** (export/import des reglages, compteurs et historique ; le fichier est filtre a l'import), **auto-MAJ**, **inventaire auto**, **auto-switch** vers une liste ordonnee de chaines de repli (5 au plus : on part sur la suivante si elle est hors ligne, jamais de retour au debut de la liste).
- **Interface bilingue (FR / EN)** : selecteur de langue a drapeaux dans l'onglet Reglages ; le popup et les notifications desktop suivent ton choix (auto-detecte depuis ton navigateur par defaut).

## Installation

1. Telecharger la derniere version : [Releases](https://github.com/Guyon-Informatique-Web/twitch-auto/releases/latest) (decompresser le ZIP), ou cloner ce depot.
2. Ouvrir `chrome://extensions`.
3. Activer le **Mode developpeur** (en haut a droite).
4. Cliquer **"Charger l'extension non empaquetee"** et selectionner le dossier de l'extension.
5. Epingler l'icone, ouvrir Twitch : c'est actif.

## Utilisation

- Clic sur l'icone -> popup a 5 onglets : **Stats** (prochain drop, compteurs, top chaines), **En direct** (etat de chaque onglet Twitch ouvert), **Jeux** (jeux suivis), **Historique**, **Reglages** (active/desactive chaque fonction, langue, sauvegarde).
- **Pour farmer les drops sans rien faire** : garde un onglet ouvert sur `twitch.tv/drops/inventory` **en arriere-plan**. L'extension le rafraichit toute seule et reclame les drops termines. (Ou active l'option "Inventaire auto" : elle ouvre l'onglet, le rouvre s'il est ferme et le reveille si Chrome l'a endormi.)
- Tes onglets de stream en arriere-plan continuent de jouer. Pour voir ce qui avance vraiment, regarde l'inventaire (ou l'onglet Stats, qui le lit).

## Mises a jour

L'extension verifie automatiquement s'il existe une version plus recente et l'affiche dans le popup (banniere + bouton "Telecharger la MAJ"). Pour mettre a jour : telecharger la derniere release et remplacer le contenu du dossier. L'extension voit ses nouveaux fichiers et se relance seule en deux minutes environ, a partir de la v1.16 ; depuis une version plus ancienne, cliquer une derniere fois sur "Recharger" dans `chrome://extensions`.

Grace a la cle d'ID epinglee dans le manifest, le stockage (compteurs, historique) est conserve d'une mise a jour a l'autre.

## Developpement et maintenance

- **Sans build** : HTML/CSS/JS vanilla, chargeable tel quel.
- **Tous les selecteurs Twitch** sont centralises dans `src/content/selectors.js` : c'est le premier fichier a corriger quand Twitch change son interface. Trois exceptions : la qualite a chaud passe par l'API interne du lecteur (`src/content/player.js`), la liste des campagnes est lue dans les donnees de la page (`src/content/campaigns.js`), et les textes de refus d'un drop sont dans `src/shared/util.js`.
- **Tous les textes d'interface** sont centralises dans `src/shared/i18n.js` (dictionnaire FR / EN) : seul fichier a editer pour ajuster ou ajouter une traduction.
- **Diagnostic** : le bouton "Tester les selecteurs" (onglet Reglages), lance sur une page Twitch, indique ce que l'extension trouve. "Copier le diagnostic" met dans le presse-papiers un resume a coller sur Discord (version, reglages, etat des onglets, derniere erreur) ; les noms de chaines y sont masques et rien n'est envoye.
- **Jeux suivis** : regles de choix dans `src/shared/farm.js`, onglets dans `src/background/farm.js`, criteres retenus dans [docs/jeux-suivis.md](docs/jeux-suivis.md).
- **Publication** : une version par jour au plus, a 19 h (heure de Paris), par `.github/workflows/publication.yml`, lance a l'heure par un serveur ; l'horaire de GitHub, souvent en retard de plusieurs heures, sert de secours. Chaque version a ses notes dans `docs/notes/<version>.md` ; celles sorties depuis la derniere publication sont reunies. Tout de suite, ou pour un essai : onglet Actions, "Publication du soir", "Run workflow". Pour suspendre : `gh workflow disable publication.yml`.
- **Tests** (16 suites Node, sans dependance) : `node --test test/*.test.js`. GitHub les lance a chaque push (`.github/workflows/tests.yml`).
- **Permissions** : stockage, notifications, alarmes, telechargements (sauvegarde et mise a jour) et l'acces a `www.twitch.tv`. Rien d'autre : ni la liste de tes autres onglets, ni un autre site.
- **Verification dans le vrai Chrome** (sans dependance, Google Chrome stable requis) : `node tools/verifier.js` rend chaque onglet du popup en FR et EN et cherche les debordements et erreurs ; `--live` lance un vrai stream twitch.tv (lecture, mise en sourdine en arriere-plan, chaine hors ligne) ; `--popup-reel` ouvre le vrai popup de la barre d'outils. Captures et rapport dans `tools/verif/<date>/` (non versionne). GitHub la lance aussi a chaque push (captures dans l'execution, 7 jours).

## Licence

Usage **personnel et gratuit** autorise. Il est **interdit** de modifier, redistribuer, heberger ailleurs ou revendre ce logiciel sans accord ecrit de l'auteur. Voir [LICENSE](LICENSE). Tous droits reserves - Valentin Guyon (Guyon Informatique & Web).

## Credits

Icones : [Lucide](https://lucide.dev) / [Feather](https://feathericons.com) (licences ISC / MIT).

## Soutenir le projet

Twitch Auto est gratuit. Si l'extension t'est utile, tu peux soutenir son developpement sur Ko-fi : **[ko-fi.com/vguyondev](https://ko-fi.com/vguyondev)** &#10084;

## Avertissement

L'automatisation de Twitch (auto-claim de points/drops) est dans une zone grise des conditions d'utilisation de Twitch. Cet outil reclame par simulation de clics dans la page, sans appeler l'API de Twitch. Elle lit le nom du compte Twitch connecte, pour garder ses recompenses obtenues a part ; il reste dans Chrome. Sur la page Inventaire, elle charge la suite des objets obtenus comme le fait le bouton « Suite ». Seule requete directe : la miniature publique des chaines d'une campagne reservee, sans cookie, pour savoir lesquelles sont en direct. Il modifie aussi le comportement de la page : il la declare toujours visible, ignore les mises en pause en arriere-plan et pilote la qualite par l'API interne du lecteur. Aucune garantie. Utilisation a vos propres risques.

---

Historique des versions : [CHANGELOG.md](CHANGELOG.md)
