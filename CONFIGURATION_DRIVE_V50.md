# Configuration Google Drive V50

## Téléphone — une seule fois
1. Installer Google Drive et connecter le compte professionnel du technicien.
2. Partager avec ce compte uniquement son dossier `A_importer/Technicien_X`.
3. Au premier lancement de SECAB Couplage Expert, choisir ce dossier.
4. Le test d’écriture crée `SECAB_test_synchronisation.json`.

## Bureau — une seule fois
1. Installer Google Drive pour ordinateur et conserver le mode « Accéder en ligne aux fichiers ».
2. Rendre le dossier `mesure & amélioration 26` disponible hors connexion.
3. Dans Registre EDF / DOE, cliquer « Choisir / changer A_importer ».
4. Sélectionner le dossier local Google Drive `Synchronisation/A_importer` ou son dossier parent regroupant les techniciens.

## Utilisation
- Le technicien clôture une affaire : sauvegarde locale, verrouillage, puis dépôt du package.
- Windows contrôle le dossier toutes les 10 secondes, importe par UUID, met le reporting à jour et déplace le fichier dans `Traites`.
- En cas d’échec, le package reste sur le téléphone et peut être renvoyé ; l’affaire locale n’est jamais supprimée.
