import pkg from './package-store.cjs';

export const {
  DESKTOP_CORE_VERSION,
  compareSemver,
  validateManifest,
  previewPackage,
  installPackage,
  rollbackPackage,
  setPackageEnabled,
  uninstallPackage,
  listPackages,
  resolveActiveModule,
  resolveActivePortal,
  createPackageFromDir,
} = pkg;
