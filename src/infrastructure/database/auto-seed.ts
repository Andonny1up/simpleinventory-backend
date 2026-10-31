import bcrypt from "bcryptjs";
import { prisma } from "./prisma-client";
import { DEFAULT_PERMISSIONS } from "../../domain/permissions";

export async function autoSeedSystem(): Promise<void> {
  try {
    // 1. Garantizar catálogo de permisos global
    for (const p of DEFAULT_PERMISSIONS) {
      await prisma.permission.upsert({
        where: { tag: p.tag },
        update: { name: p.name, module: p.module, description: p.description },
        create: { tag: p.tag, name: p.name, module: p.module, description: p.description },
      });
    }

    // 2. Garantizar SuperAdmin de Plataforma
    const superAdminEmail = process.env.PLATFORM_ADMIN_EMAIL || "superadmin@simpleinventory.com";
    const superAdminPassword = process.env.PLATFORM_ADMIN_PASSWORD || "SuperAdmin123*!";

    const existingAdmin = await prisma.platformAdmin.findUnique({
      where: { email: superAdminEmail },
    });

    if (!existingAdmin) {
      const passwordHash = await bcrypt.hash(superAdminPassword, 10);
      await prisma.platformAdmin.create({
        data: {
          email: superAdminEmail,
          passwordHash,
          isActive: true,
        },
      });
      console.log(`🌱 [AutoSeed] SuperAdmin de Plataforma creado exitosamente: ${superAdminEmail}`);
    }

    console.log(`🌱 [AutoSeed] Catálogo de permisos (${DEFAULT_PERMISSIONS.length}) y SuperAdmin sincronizados.`);
  } catch (err: any) {
    console.error("⚠️ [AutoSeed] Advertencia durante la sincronización inicial:", err?.message || err);
  }
}
