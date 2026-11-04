/**
 * Regla de Dominio: Normaliza el nombre de un insumo para agrupar cotizaciones en el Comparador (Scout)
 * eliminando acentos, espacios duplicados y diferencias de mayúsculas/minúsculas.
 */
export function normalizeScoutProductKey(str: string): string {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Regla de Dominio: Calcula el precio unitario normalizado para comparar ofertas de distinta cantidad.
 */
export function calculateScoutNormalizedUnitPrice(price: number, quantity?: number): {
  finalQuantity: number;
  normalizedUnitPrice: number;
} {
  const finalQuantity = Number(quantity) > 0 ? Number(quantity) : 1;
  const normalizedUnitPrice = Number(price) / finalQuantity;
  return { finalQuantity, normalizedUnitPrice };
}

