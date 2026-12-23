// Injecte dans le MONDE DE LA PAGE (world: MAIN). Deux roles :
// 1) Faire croire a Twitch que l'onglet est toujours visible -> les Drops progressent en fond.
// 2) Empecher la mise en PAUSE des videos quand l'onglet est reellement en arriere-plan
//    (Twitch/Chrome mettent en pause au changement d'onglet -> on neutralise ca pour farmer).
// Nos autres modules tournent dans le monde ISOLE et voient la VRAIE visibilite (cet override
// ne s'applique qu'au monde de la page) -> mute / qualite / anti-pause restent corrects.
// Actif des le chargement (Twitch lit la visibilite tout de suite), puis pilote par content.js,
// qui connait les reglages, par des evenements DOM sans donnees :
//  - 'ta-spoof-visible-on' / '-off' : interrupteur general ;
//  - 'ta-spoof-pause-on' / '-off'   : interrupteur general ET reglage Anti-pause.
(function () {
  try {
    var fakeVisible = true;
    var blockPause = true;
    document.addEventListener('ta-spoof-visible-on', function () { fakeVisible = true; });
    document.addEventListener('ta-spoof-visible-off', function () { fakeVisible = false; });
    document.addEventListener('ta-spoof-pause-on', function () { blockPause = true; });
    document.addEventListener('ta-spoof-pause-off', function () { blockPause = false; });
    var HIDDEN = function () { return fakeVisible ? false : realHidden(); };
    var STATE = function () { return fakeVisible || !realHidden() ? 'visible' : 'hidden'; };

    // Recupere le VRAI etat de visibilite (getter natif du prototype) avant de masquer document.hidden,
    // pour ne neutraliser la pause QUE lorsque l'onglet est reellement cache.
    var realHiddenGet = null;
    try {
      var d = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      if (d && d.get) realHiddenGet = d.get;
    } catch (e) { /* ignore */ }
    function realHidden() {
      try { return realHiddenGet ? !!realHiddenGet.call(document) : false; } catch (e) { return false; }
    }

    Object.defineProperty(document, 'hidden', { get: HIDDEN, configurable: true });
    Object.defineProperty(document, 'webkitHidden', { get: HIDDEN, configurable: true });
    Object.defineProperty(document, 'visibilityState', { get: STATE, configurable: true });
    Object.defineProperty(document, 'webkitVisibilityState', { get: STATE, configurable: true });
    document.hasFocus = function () { return fakeVisible || Document.prototype.hasFocus.call(document); };

    // Neutralise pause() sur les onglets en arriere-plan (laisse passer au premier plan).
    if (window.HTMLMediaElement && HTMLMediaElement.prototype && !HTMLMediaElement.prototype.__taNoPause) {
      var origPause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.pause = function () {
        if (blockPause && realHidden()) return undefined;   // onglet cache -> on ignore la pause (farm continu)
        return origPause.apply(this, arguments);
      };
      HTMLMediaElement.prototype.__taNoPause = true;
    }
  } catch (e) { /* noop */ }
})();
