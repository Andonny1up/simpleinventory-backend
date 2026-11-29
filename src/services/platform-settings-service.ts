import { prisma } from "../infrastructure/database/prisma-client";

export interface PlatformSettingsState {
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  updatedByEmail: string | null;
  updatedAt: Date;
}

const GLOBAL_SETTINGS_ID = "global";
const CACHE_TTL_MS = 5000;

let cachedSettings: PlatformSettingsState | null = null;
let cacheExpiresAt = 0;

export class PlatformSettingsService {
  static async getSettings(forceRefresh = false): Promise<PlatformSettingsState> {
    const now = Date.now();
    if (!forceRefresh && cachedSettings && now < cacheExpiresAt) {
      return cachedSettings;
    }

    const row = await prisma.platformSetting.upsert({
      where: { id: GLOBAL_SETTINGS_ID },
      update: {},
      create: {
        id: GLOBAL_SETTINGS_ID,
        maintenanceMode: false,
        maintenanceMessage: null,
      },
    });

    const state: PlatformSettingsState = {
      maintenanceMode: Boolean(row.maintenanceMode),
      maintenanceMessage: row.maintenanceMessage || null,
      updatedByEmail: row.updatedByEmail || null,
      updatedAt: row.updatedAt,
    };

    cachedSettings = state;
    cacheExpiresAt = now + CACHE_TTL_MS;
    return state;
  }

  static async updateSettings(params: {
    maintenanceMode: boolean;
    maintenanceMessage?: string | null;
    updatedByEmail?: string | null;
  }): Promise<PlatformSettingsState> {
    const cleanMsg =
      params.maintenanceMessage !== undefined
        ? params.maintenanceMessage && params.maintenanceMessage.trim()
          ? params.maintenanceMessage.trim().substring(0, 250)
          : null
        : undefined;

    const updated = await prisma.platformSetting.upsert({
      where: { id: GLOBAL_SETTINGS_ID },
      update: {
        maintenanceMode: Boolean(params.maintenanceMode),
        ...(cleanMsg !== undefined ? { maintenanceMessage: cleanMsg } : {}),
        ...(params.updatedByEmail !== undefined
          ? { updatedByEmail: params.updatedByEmail || null }
          : {}),
      },
      create: {
        id: GLOBAL_SETTINGS_ID,
        maintenanceMode: Boolean(params.maintenanceMode),
        maintenanceMessage: cleanMsg ?? null,
        updatedByEmail: params.updatedByEmail || null,
      },
    });

    const state: PlatformSettingsState = {
      maintenanceMode: Boolean(updated.maintenanceMode),
      maintenanceMessage: updated.maintenanceMessage || null,
      updatedByEmail: updated.updatedByEmail || null,
      updatedAt: updated.updatedAt,
    };

    // Actualizar caché de inmediato para que el bloqueo/desbloqueo sea instantáneo
    cachedSettings = state;
    cacheExpiresAt = Date.now() + CACHE_TTL_MS;
    return state;
  }
}

