# V28.1 — GitHub Actions stabilisé

- installation npm reproductible avec npm 10.9.2 ;
- téléchargement binaire Electron désactivé pendant `npm ci` pour éviter les plantages de post-installation ;
- vérification directe des exécutables locaux Vite et electron-builder ;
- téléchargement Electron réactivé uniquement pendant le packaging Windows ;
- mêmes protections sur les workflows Android et PWA ;
- GPS et cadastre automatique IGN de la V28 conservés.
