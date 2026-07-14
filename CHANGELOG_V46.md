# V46 — Connecteur ArcGIS EDF SEI

- Connexion automatique au WebMap ArcGIS EDF SEI `897f5f20fed7477b881653ac31b98520`.
- Découverte dynamique des couches publiques du WebMap.
- Requête des objets réseau autour du GPS du technicien.
- Détection de l'objet réseau le plus proche et affichage de sa distance.
- Récupération et affichage des attributs publics disponibles : numéro de poste, repère, type, commune, code GDO lorsqu'ils existent dans les couches.
- Préremplissage facultatif de l'affaire à partir des attributs ArcGIS.
- Affichage des objets ArcGIS sur la carte intégrée avec fenêtres d'information.
- Conservation des données ArcGIS dans l'affaire et dans le rapport.
- Proxy Electron ajouté pour éviter les restrictions CORS côté logiciel bureau.
- Le cadastre IGN, les numéros de parcelles et l'implantation restent inchangés.

> Le connecteur n'invente aucune donnée absente : si une couche publique ne publie pas un numéro de poste ou un code GDO, le logiciel affiche « Non publié ».
