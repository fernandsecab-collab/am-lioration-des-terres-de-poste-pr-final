# Correctif GitHub V30.4

Cette version n'utilise volontairement pas `package-lock.json` car le fichier précédent était refusé par `npm ci` après import GitHub.

Les workflows utilisent directement `npm install` avec :
- registre public npm forcé ;
- aucun cache npm ;
- aucun lockfile ;
- dépendances de développement incluses ;
- scripts d'installation Electron ignorés pendant l'installation.

## Builds
- **Windows Electron Build** : installateur NSIS + version portable.
- **Android APK Build** : `app-debug.apk`.
- **Web Build Check** : vérification Vite.
