# Installation Windows — SECAB Couplage Expert Premium

## Méthode recommandée

Dans **GitHub > Actions > Windows Electron Build**, télécharge l'artifact :

`SECAB-Couplage-Expert-Windows-SETUP`

1. Décompresse complètement l'artifact téléchargé.
2. Lance le fichier `SECAB-Couplage-Expert-Premium-Setup-...exe`.
3. Choisis le dossier d'installation.
4. Le raccourci Bureau et le raccourci du menu Démarrer sont créés automatiquement.

## Version portable

L'artifact `SECAB-Couplage-Expert-Windows-PORTABLE` contient un seul EXE portable.
Décompresse-le d'abord, puis lance-le. Il ne faut jamais lancer un EXE directement depuis l'aperçu d'une archive ZIP.

## Pourquoi l'erreur ffmpeg.dll apparaissait

L'ancien artifact contenait aussi le dossier technique `win-unpacked`. Lorsque l'EXE était lancé directement depuis l'archive ZIP, Windows extrayait parfois uniquement l'EXE dans un dossier temporaire, sans les DLL Electron voisines. La V40.1 ne publie plus ce dossier : uniquement le vrai Setup et le portable autonome.
