# Utilisation QGIS — V25

1. Dans QGIS, chargez la couche cadastrale contenant les numéros de parcelles.
2. Exportez la zone utile en **GeoJSON**, système de coordonnées **EPSG:4326 (WGS84)**.
3. Dans SECAB Couplage Expert : **Implantation / parcelles** → **Importer GeoJSON QGIS**.
4. Capturez le GPS du poste dans l’onglet Terrain ou saisissez les coordonnées du centre.
5. Choisissez une solution, réglez l’orientation, puis renseignez la nature foncière des parcelles.
6. Le logiciel liste les parcelles traversées et indique si une convention ou une autorisation doit être vérifiée.
7. Exportez le résultat en **GeoJSON** pour le rouvrir dans QGIS ou en **SVG** pour le DOE.

La précision de ±2 m n’est atteignable que si la couche cadastrale et le positionnement GPS sont eux-mêmes suffisamment précis. Un smartphone standard peut varier selon le ciel, le relief et le bâti ; pour les implantations sensibles, utiliser un récepteur GNSS adapté.
