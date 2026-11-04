import { prisma } from "../infrastructure/database/prisma-client";
import { Prisma } from "@prisma/client";
import {
  normalizeScoutProductKey as normalizeKey,
  calculateScoutNormalizedUnitPrice,
} from "../domain/scout-rules";

export interface CreateScoutPlaceDTO {
  tenantId: string;
  name: string;
  address?: string;
  notes?: string;
}

export interface UpdateScoutPlaceDTO {
  name?: string;
  address?: string;
  notes?: string;
  isActive?: boolean;
}

export interface CreateScoutNoteDTO {
  tenantId: string;
  placeId: string;
  userId?: string;
  productName: string;
  price: number;
  presentation: string;
  quantity?: number;
  observations?: string;
}

export interface UpdateScoutNoteDTO {
  productName?: string;
  price?: number;
  presentation?: string;
  quantity?: number;
  observations?: string;
}

export class ScoutService {
  /**
   * Crear lugar / tienda de relevamiento en calle
   */
  static async createPlace(dto: CreateScoutPlaceDTO) {
    return await prisma.priceScoutPlace.create({
      data: {
        tenantId: dto.tenantId,
        name: dto.name.trim(),
        address: dto.address?.trim() || null,
        notes: dto.notes?.trim() || null,
      },
    });
  }

  /**
   * Listar lugares relevados del tenant
   */
  static async listPlaces(tenantId: string, search?: string) {
    const places = await prisma.priceScoutPlace.findMany({
      where: {
        tenantId,
        isActive: true,
      },
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: { notesList: true },
        },
      },
    });

    if (!search || !search.trim()) return places;
    const q = search.trim().toLowerCase();
    return places.filter((p) => p.name.toLowerCase().includes(q));
  }

  /**
   * Obtener detalle del lugar y sus notas de precios
   */
  static async getPlaceById(tenantId: string, id: string) {
    const place = await prisma.priceScoutPlace.findFirst({
      where: { id, tenantId },
      include: {
        notesList: {
          orderBy: { createdAt: "desc" },
        },
      },
    });
    if (!place) {
      throw new Error("Lugar de relevamiento no encontrado");
    }
    return place;
  }

  /**
   * Actualizar lugar
   */
  static async updatePlace(tenantId: string, id: string, dto: UpdateScoutPlaceDTO) {
    return await prisma.priceScoutPlace.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.address !== undefined ? { address: dto.address.trim() || null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  /**
   * Eliminar lugar (baja física o eliminación)
   */
  static async deletePlace(tenantId: string, id: string) {
    const place = await prisma.priceScoutPlace.findFirst({
      where: { id, tenantId },
    });
    if (!place) {
      throw new Error("Lugar no encontrado o no pertenece a este negocio");
    }
    return await prisma.priceScoutPlace.delete({
      where: { id },
    });
  }

  /**
   * Crear nota rápida de precio tomada con el móvil
   * Calcula normalizedUnitPrice = price / (quantity || 1)
   */
  static async createNote(dto: CreateScoutNoteDTO) {
    const place = await prisma.priceScoutPlace.findFirst({
      where: { id: dto.placeId, tenantId: dto.tenantId },
    });
    if (!place) {
      throw new Error("Lugar de relevamiento no encontrado");
    }

    const price = Number(dto.price);
    const { finalQuantity: qty, normalizedUnitPrice } = calculateScoutNormalizedUnitPrice(
      price,
      dto.quantity
    );
    const productKey = normalizeKey(dto.productName);

    // Si ya existe alguna nota con este producto en el tenant, reutilizamos su nombre canónico
    const existing = await prisma.priceScoutNote.findFirst({
      where: { tenantId: dto.tenantId, productKey },
      select: { productName: true },
    });
    const canonicalName = existing ? existing.productName : dto.productName.trim();

    return await prisma.priceScoutNote.create({
      data: {
        tenantId: dto.tenantId,
        placeId: place.id,
        userId: dto.userId || null,
        productName: canonicalName,
        productKey,
        presentation: dto.presentation.trim(),
        quantity: new Prisma.Decimal(qty),
        price: new Prisma.Decimal(price),
        normalizedUnitPrice: new Prisma.Decimal(normalizedUnitPrice),
        observations: dto.observations?.trim() || null,
      },
      include: {
        place: { select: { id: true, name: true } },
      },
    });
  }

  /**
   * Listar productos previamente cotizados para sugerencia / autocompletado en el móvil.
   * Evita que se creen nombres duplicados o con faltas ortográficas.
   */
  static async listSurveyedProducts(tenantId: string, search?: string) {
    const cleanSearch = search ? normalizeKey(search) : undefined;
    const notes = await prisma.priceScoutNote.findMany({
      where: {
        tenantId,
      },
      select: {
        productName: true,
        productKey: true,
        presentation: true,
        price: true,
        normalizedUnitPrice: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const filtered = cleanSearch
      ? notes.filter(
          (n) =>
            n.productKey.includes(cleanSearch) ||
            normalizeKey(n.productName).includes(cleanSearch)
        )
      : notes;

    const map = new Map<
      string,
      {
        productKey: string;
        productName: string;
        suggestedPresentation: string;
        lastPrice: number;
        lastUnitPrice: number;
        quotesCount: number;
      }
    >();

    for (const n of filtered) {
      if (!map.has(n.productKey)) {
        map.set(n.productKey, {
          productKey: n.productKey,
          productName: n.productName,
          suggestedPresentation: n.presentation,
          lastPrice: Number(n.price),
          lastUnitPrice: Number(n.normalizedUnitPrice),
          quotesCount: 1,
        });
      } else {
        map.get(n.productKey)!.quotesCount++;
      }
    }

    return Array.from(map.values());
  }

  /**
   * Actualizar nota rápida de precio
   */
  static async updateNote(tenantId: string, id: string, dto: UpdateScoutNoteDTO) {
    const note = await prisma.priceScoutNote.findFirst({
      where: { id, tenantId },
    });
    if (!note) {
      throw new Error("Nota de precio no encontrada");
    }

    const price = dto.price !== undefined ? Number(dto.price) : Number(note.price);
    const qty = dto.quantity !== undefined ? Number(dto.quantity) : Number(note.quantity);
    const finalQty = qty > 0 ? qty : 1;
    const normalizedUnitPrice = price / finalQty;
    const productKey = dto.productName ? normalizeKey(dto.productName) : undefined;

    return await prisma.priceScoutNote.update({
      where: { id },
      data: {
        ...(dto.productName ? { productName: dto.productName.trim() } : {}),
        ...(productKey ? { productKey } : {}),
        ...(dto.presentation ? { presentation: dto.presentation.trim() } : {}),
        ...(dto.price !== undefined ? { price: new Prisma.Decimal(price) } : {}),
        ...(dto.quantity !== undefined ? { quantity: new Prisma.Decimal(finalQty) } : {}),
        normalizedUnitPrice: new Prisma.Decimal(normalizedUnitPrice),
        ...(dto.observations !== undefined ? { observations: dto.observations.trim() || null } : {}),
      },
      include: {
        place: { select: { id: true, name: true } },
      },
    });
  }

  /**
   * Eliminar nota rápida
   */
  static async deleteNote(tenantId: string, id: string) {
    const note = await prisma.priceScoutNote.findFirst({
      where: { id, tenantId },
    });
    if (!note) {
      throw new Error("Nota de precio no encontrada o no pertenece a este negocio");
    }
    return await prisma.priceScoutNote.delete({
      where: { id },
    });
  }

  /**
   * Comparativa de precios por producto
   * Ordena por normalizedUnitPrice ASC (más barato primero)
   */
  static async getComparison(tenantId: string, productQuery?: string) {
    const cleanKey = productQuery ? normalizeKey(productQuery) : undefined;

    const notes = await prisma.priceScoutNote.findMany({
      where: {
        tenantId,
      },
      orderBy: { normalizedUnitPrice: "asc" },
      include: {
        place: { select: { id: true, name: true, address: true } },
        user: { select: { id: true, name: true, username: true } },
      },
    });

    const filtered = cleanKey
      ? notes.filter(
          (n) =>
            n.productKey.includes(cleanKey) ||
            normalizeKey(n.productName).includes(cleanKey)
        )
      : notes;

    const comparisons = filtered.map((n) => ({
      noteId: n.id,
      placeId: n.place.id,
      placeName: n.place.name,
      placeAddress: n.place.address,
      productName: n.productName,
      productKey: n.productKey,
      presentation: n.presentation,
      quantity: Number(n.quantity),
      price: Number(n.price),
      normalizedUnitPrice: Number(n.normalizedUnitPrice),
      observations: n.observations,
      recordedBy: n.user?.name || null,
      recordedAt: n.createdAt,
    }));

    const bestDeal = comparisons.length > 0 ? comparisons[0] : null;

    return {
      query: productQuery || null,
      totalQuotes: comparisons.length,
      bestDeal: bestDeal
        ? {
            placeName: bestDeal.placeName,
            price: bestDeal.price,
            presentation: bestDeal.presentation,
            normalizedUnitPrice: bestDeal.normalizedUnitPrice,
          }
        : null,
      comparisons,
    };
  }
}
