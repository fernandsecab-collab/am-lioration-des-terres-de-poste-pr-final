# V40.1 — Packaging Windows corrigé

- Installateur NSIS et EXE portable générés séparément.
- Noms distincts pour éviter l'écrasement entre les deux cibles Electron Builder.
- Le dossier `win-unpacked` n'est plus publié dans les artifacts utilisateur.
- Vérification automatique de la présence des deux exécutables dans GitHub Actions.
- Artifacts séparés `SETUP` et `PORTABLE`.
- Guide d'installation Windows ajouté.
