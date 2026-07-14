# V26 — Liaison QGIS bidirectionnelle

## Côté SECAB Couplage Expert

1. Importer depuis QGIS un GeoJSON cadastral en EPSG:4326.
2. Importer si besoin une couche GeoJSON de contraintes ou réseaux.
3. Capturer ou saisir la position du poste.
4. Choisir « Aucune intervention » lorsque les mesures sont conformes, ou sélectionner une solution technique.
5. Régler l’orientation et contrôler les parcelles traversées.
6. Cliquer sur **Exporter le projet QGIS complet**.

Le ZIP produit contient :

- un projet QGIS `.qgs` ;
- le point de l’affaire ;
- l’implantation proposée ;
- les parcelles traversées ;
- les points photos ;
- le cadastre et les contraintes importés ;
- les photos originales ;
- un manifeste SECAB.

## Côté QGIS

Décompresser le bundle puis ouvrir directement le fichier `.qgs`.

Un plugin facultatif est fourni dans `qgis_plugin/secab_couplage_bridge`. Il permet d’importer un dossier SECAB depuis le menu QGIS **SECAB Couplage**.

## Précision

Le bundle utilise EPSG:4326 pour l’échange. Pour les calculs métriques avancés, reprojeter dans QGIS vers le SCR local adapté à La Réunion. La qualité finale dépend du GPS, du fond cadastral et des couches réseaux utilisées.
