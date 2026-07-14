# SECAB Couplage Expert Premium V37

Projet GitHub unique pour :
- application terrain Android (Capacitor) ;
- logiciel bureau Windows (Electron).

## Fonctions V37
- parcours terrain guidé ;
- verrouillage terrain / modification libre au bureau ;
- déverrouillage ciblé par affaire ;
- calcul EDF B13-23 `Rc = (RM + RNi - RMN) / 2` et `c = Rc / RM` ;
- diagnostic d’amélioration du coefficient ;
- alertes de distance entre terres ;
- photos obligatoires par mesure ;
- quantités prévisionnelles et finales séparées ;
- rapports PDF, Portfolio et Word ;
- synchronisation Google Drive sans doublon par UUID.

## GitHub Actions
- **Windows Electron Build** : installateur/portable Windows ;
- **Android APK Build** : APK Android terrain ;
- **PWA Build Check** : contrôle du build web.

## Connecteur ArcGIS EDF SEI — V46

À la capture GPS, le logiciel interroge automatiquement le WebMap public EDF SEI référencé par l'identifiant `897f5f20fed7477b881653ac31b98520`. Les couches publiques sont découvertes dynamiquement et interrogées dans un rayon autour de la position. Les objets disponibles sont affichés sur la carte et enregistrés dans l'affaire. Aucun compte ArcGIS n'est requis pour les couches réellement partagées publiquement ; les couches protégées restent inaccessibles et sont simplement ignorées avec un message d'état.
