# V44.2 — Correctif AndroidManifest

- Correction de l’injection des permissions Android après la vraie balise `<manifest>`.
- Vérification et ajout automatique du namespace `xmlns:android`.
- Permissions ajoutées : GPS précis, GPS approximatif, Internet, état réseau et caméra.
- Le workflow Android conserve les retries npm, le cache et les diagnostics de build.
