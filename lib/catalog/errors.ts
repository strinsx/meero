import { catalogErrors, type CatalogErrorCode } from "./contract";

export class CatalogError extends Error {
  constructor(readonly code: CatalogErrorCode) {
    super(catalogErrors[code].message);
  }
}
