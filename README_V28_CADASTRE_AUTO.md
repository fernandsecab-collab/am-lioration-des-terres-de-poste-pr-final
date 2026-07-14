# Fonctionnement terrain V28

Le technicien ouvre uniquement SECAB Couplage Expert.

1. L’onglet Carte déclenche la géolocalisation haute précision.
2. L’application crée une zone de recherche autour du GPS.
3. Elle interroge automatiquement l’API Carto IGN, module Cadastre, source PCI Express.
4. Les parcelles reçues sont affichées et conservées dans l’affaire.
5. Les solutions sont simulées sur les parcelles et classées automatiquement.
6. L’import QGIS/GeoJSON n’est plus requis ; il reste uniquement comme secours.

Une connexion est nécessaire lors du premier chargement cadastral. Une fois chargées, les parcelles sont conservées localement avec l’affaire.
