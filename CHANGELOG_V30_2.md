# V30.2 — GitHub stable

- Correction complète du `package-lock.json` : suppression de toutes les URL vers le registre interne OpenAI.
- Toutes les dépendances pointent vers `https://registry.npmjs.org/`.
- Installation GitHub reproductible avec `npm ci`.
- Modes conservés : Android terrain guidé et Windows bureau non bloquant.
- Workflows Windows, Android et contrôle Web conservés.
- Build Vite validé après installation propre.
