# V43 — Autorisations Android terrain

- Ajout du plugin natif `@capacitor/geolocation`.
- Demande explicite de la localisation précise ou approximative au premier usage.
- Message guidant l’utilisateur vers les paramètres Android si l’autorisation a été refusée.
- Utilisation du GPS natif Capacitor sur Android et maintien de la géolocalisation navigateur sur Windows/PWA.
- Permissions `ACCESS_FINE_LOCATION` et `ACCESS_COARSE_LOCATION` vérifiées pendant le build GitHub.
- Cartographie et chargement cadastral déclenchés après l’obtention effective de l’autorisation GPS.
