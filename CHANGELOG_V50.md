# V50 — Synchronisation Drive simple de production

- Assistant Android au premier lancement pour choisir une seule fois le dossier Drive partagé du technicien.
- Test d’écriture du dossier avant utilisation.
- Dépôt automatique d’un fichier stable `<GDO>_<UUID>.secabpkg` lors de la clôture.
- Remplacement du même fichier lors d’un nouvel envoi : aucun doublon par affaire.
- Sauvegarde locale et verrouillage avant toute tentative d’envoi.
- Repli vers le partage Android si le fournisseur Drive refuse temporairement l’écriture.
- Windows surveille A_importer toutes les 10 secondes, fusionne par UUID et déplace les transferts dans Traites.
- Tableau d’état des imports, erreurs et conflits côté bureau.
- Imports manuels `.secabpkg` / `.secabday` conservés comme solution de secours.
- Synchronisation API Google masquée dans les options avancées et non requise.
