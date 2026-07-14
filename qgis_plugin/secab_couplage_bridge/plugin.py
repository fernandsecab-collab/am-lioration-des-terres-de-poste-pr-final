from pathlib import Path
from qgis.PyQt.QtWidgets import QAction, QFileDialog, QMessageBox
from qgis.core import QgsProject, QgsVectorLayer

class SecabCouplageBridge:
    def __init__(self, iface):
        self.iface = iface
        self.action = None

    def initGui(self):
        self.action = QAction('Importer un dossier SECAB Couplage', self.iface.mainWindow())
        self.action.triggered.connect(self.import_folder)
        self.iface.addPluginToMenu('&SECAB Couplage', self.action)
        self.iface.addToolBarIcon(self.action)

    def unload(self):
        if self.action:
            self.iface.removePluginMenu('&SECAB Couplage', self.action)
            self.iface.removeToolBarIcon(self.action)

    def import_folder(self):
        folder = QFileDialog.getExistingDirectory(self.iface.mainWindow(), 'Choisir le dossier SECAB décompressé')
        if not folder:
            return
        root = Path(folder)
        files = [
            ('01_affaire.geojson', 'SECAB — Affaire'),
            ('02_implantation.geojson', 'SECAB — Implantation proposée'),
            ('03_parcelles_traversees.geojson', 'SECAB — Parcelles traversées'),
            ('04_photos.geojson', 'SECAB — Photos'),
            ('05_cadastre_source.geojson', 'Cadastre source'),
            ('06_contraintes.geojson', 'Contraintes / réseaux'),
        ]
        group = QgsProject.instance().layerTreeRoot().addGroup(f'SECAB — {root.name}')
        loaded = 0
        for filename, label in files:
            path = root / filename
            if not path.exists():
                continue
            layer = QgsVectorLayer(str(path), label, 'ogr')
            if layer.isValid():
                QgsProject.instance().addMapLayer(layer, False)
                group.addLayer(layer)
                loaded += 1
        if loaded:
            self.iface.mapCanvas().zoomToFullExtent()
            QMessageBox.information(self.iface.mainWindow(), 'SECAB Couplage', f'{loaded} couche(s) importée(s).')
        else:
            QMessageBox.warning(self.iface.mainWindow(), 'SECAB Couplage', 'Aucune couche SECAB compatible trouvée.')
