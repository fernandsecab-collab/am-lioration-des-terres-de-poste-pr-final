# V48 — Transfert Drive simplifié sans API Google

- choix unique du dossier Google Drive via Android Storage Access Framework ;
- autorisation persistante après fermeture ;
- dépôt automatique dans `Synchronisation/A_importer` ;
- nom stable `GDO_UUID.secabpkg` ;
- mise à jour du même fichier si l'UUID est identique ;
- sauvegarde locale avant tout transfert ;
- repli vers le menu Partager si le fournisseur Drive refuse l'écriture ;
- aucune API Google Cloud, aucun OAuth et aucun SHA-1 requis.
