# V44.1 - Pipeline Android renforcé

- URL interne du paquet `@capacitor/geolocation` supprimée du `package-lock.json`.
- Dépendance GPS figée en version `6.1.0`.
- Registre npm public forcé.
- Cache npm activé dans GitHub Actions.
- Délais et tentatives réseau renforcés.
- Trois tentatives automatiques pour `npm ci`.
- Vérification explicite des plugins Capacitor avant compilation.
- Journaux npm et Gradle conservés en cas d'échec.
