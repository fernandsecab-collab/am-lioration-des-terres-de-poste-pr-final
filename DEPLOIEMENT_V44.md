# Déploiement V44

## Windows
Utiliser l'artifact `SECAB-Couplage-Expert-V44-Windows-SETUP`. Le portable est réservé aux tests.

## Android
L'artifact Debug est installable en interne. Pour une version Release durable, créer une clé Android unique et la conserver dans les secrets GitHub. Ne jamais régénérer une nouvelle clé à chaque version, sinon Android refusera les mises à jour.

## Signature
La signature Windows nécessite un certificat de signature de code SECAB. La signature Android nécessite un keystore SECAB et ses mots de passe. Ces secrets ne sont volontairement pas inclus dans le ZIP.

## Données bureau
Les affaires, sauvegardes et journaux sont conservés dans le dossier `SECAB-Couplage-Expert` du profil applicatif Windows. Les 30 dernières sauvegardes automatiques sont conservées.
