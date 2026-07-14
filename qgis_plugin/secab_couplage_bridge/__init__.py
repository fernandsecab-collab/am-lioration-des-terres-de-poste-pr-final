def classFactory(iface):
    from .plugin import SecabCouplageBridge
    return SecabCouplageBridge(iface)
