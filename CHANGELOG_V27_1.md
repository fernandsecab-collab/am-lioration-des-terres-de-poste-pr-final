# V27.1 — Correction GitHub Actions

- Le workflow Windows fonctionne avec ou sans `package-lock.json`.
- Si le lockfile est présent, `npm ci` est utilisé.
- Si le lockfile n'a pas été importé par GitHub Web, le workflow bascule automatiquement sur `npm install`.
- Registre npm public forcé.
- Vérification de Vite et electron-builder avant compilation.
- Même robustesse ajoutée aux workflows Android et PWA.
- Archive aplatie : les fichiers GitHub sont directement à la racine du ZIP.
