# Connexion Google Drive SECAB
1. Créer un dossier central dans le Drive partagé SECAB et copier son ID depuis l’URL.
2. Ouvrir script.google.com, créer un projet et coller `Code.gs`.
3. Dans **Paramètres du projet > Propriétés du script**, créer `SECAB_SECRET` avec une clé longue et privée.
4. Déployer > Nouveau déploiement > Application Web : exécuter en tant que vous, accès aux utilisateurs autorisés de l’organisation (ou selon votre politique Google Workspace).
5. Copier l’URL `/exec` dans le logiciel, avec l’ID du dossier et la même clé.

Chaque affaire est enregistrée sous `<UUID>.secabpkg`. Si l’UUID existe déjà, le fichier est mis à jour. `SECAB_index.json` contient une ligne logique par affaire. Les doublons historiques portant le même nom sont placés dans la corbeille.
