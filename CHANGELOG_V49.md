# V49 — Synchronisation simple Google Drive

- Android : sélection unique du dossier Google Drive `Synchronisation/A_importer` via SAF.
- Chaque affaire clôturée est sauvegardée localement, verrouillée puis écrite sous forme `.secabpkg` dans le dossier autorisé.
- Windows : sélection unique du dossier local `A_importer` synchronisé par Google Drive pour ordinateur.
- Surveillance automatique toutes les 10 secondes et bouton d’import immédiat.
- Fusion par UUID et date de mise à jour : aucune duplication dans le registre ou le reporting.
- Packages traités déplacés automatiquement vers le dossier frère `Traites`.
- Aucun OAuth, aucune API Google Cloud et aucun abonnement requis.
