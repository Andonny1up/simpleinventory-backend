import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/infrastructure/database/prisma-client";
import { TenantService } from "../src/services/tenant-service";
import { AuthService } from "../src/services/auth-service";
import { UserService } from "../src/services/user-service";
import { RoleService } from "../src/services/role-service";

describe("Backend Módulo: Seguridad, Acceso, Roles, Permisos Directos y Contraseñas", () => {
  const ts = Date.now();
  let tenantId = "";
  let ownerId = "";
  let ownerEmail = `owner_${ts}@seguridadtest.com`;
  let secondaryUserId = "";
  let secondaryEmail = `cajero_${ts}@seguridadtest.com`;
  let customRoleId = "";

  after(async () => {
    if (tenantId) {
      await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {});
    }
  });

  it("1. Al crear un Tenant desde Plataforma, el usuario dueño nace con mustChangePassword = true", async () => {
    const res = await TenantService.createTenantWithAdmin({
      name: `Restaurante Seguridad ${ts}`,
      slug: `rest-seguridad-${ts}`,
      businessProfile: "RESTAURANT",
      ownerName: "Admin Principal",
      ownerEmail,
      ownerPassword: "TempPassword123!",
    });

    tenantId = res.tenant.id;
    ownerId = res.owner.id;

    const loginRes = await AuthService.loginTenantUser({
      email: ownerEmail,
      password: "TempPassword123!",
    });

    assert.equal(loginRes.user.mustChangePassword, true);
  });

  it("2. Al cambiar la contraseña obligatoria del primer inicio, mustChangePassword pasa a false", async () => {
    const changeRes = await AuthService.changeFirstPassword(ownerId, "MiClavePersonal2026!");
    assert.equal(changeRes.mustChangePassword, false);

    const loginRes = await AuthService.loginTenantUser({
      email: ownerEmail,
      password: "MiClavePersonal2026!",
    });
    assert.equal(loginRes.user.mustChangePassword, false);
  });

  it("3. Bloquea que el Administrador cambie su propia contraseña desde el módulo de Usuarios (sin verificar su clave actual)", async () => {
    await assert.rejects(
      async () => {
        await UserService.updateTenantUser(
          tenantId,
          ownerId,
          { password: "HackSelfPassword123" },
          ownerId // Editándose a sí mismo
        );
      },
      /no puedes cambiar tu propia contraseña desde el módulo de usuarios/i
    );
  });

  it("4. Permite al usuario cambiar su propia contraseña desde el menú de perfil verificando la clave actual", async () => {
    // Falla si la clave actual es incorrecta
    await assert.rejects(
      async () => {
        await AuthService.changeOwnPassword(ownerId, "ClaveIncorrecta", "NuevaClavePropia2026!");
      },
      /contraseña actual es incorrecta/i
    );

    // Pasa con la clave actual correcta
    await AuthService.changeOwnPassword(
      ownerId,
      "MiClavePersonal2026!",
      "NuevaClavePropia2026!"
    );

    const loginRes = await AuthService.loginTenantUser({
      email: ownerEmail,
      password: "NuevaClavePropia2026!",
    });
    assert.equal(loginRes.user.id, ownerId);
  });

  it("5. Crea Roles personalizados, asigna Permisos Directos adicionales a un usuario y permite al Admin resetear la contraseña de otros usuarios", async () => {
    // Crear Rol con solo 2 permisos
    const role = await RoleService.createRole(tenantId, {
      name: "Cajero Básico",
      description: "Solo lectura de inventario",
      permissionTags: ["nav_inventory", "read_inventory"],
    });
    customRoleId = role.id;
    assert.equal(role.permissionCount, 2);

    // Crear usuario secundario con ese rol -> nace con mustChangePassword = true
    const createdUser = await UserService.createTenantUser({
      tenantId,
      name: "Carlos Cajero",
      email: secondaryEmail,
      password: "InicialCajero123",
      roleId: customRoleId,
    });
    secondaryUserId = createdUser.id;
    assert.equal(createdUser.mustChangePassword, true);

    // Otorgarle un permiso directo especial (read_suppliers) por fuera de su rol
    await UserService.setUserDirectPermissions(
      tenantId,
      secondaryUserId,
      ["read_suppliers"],
      ownerId,
      true
    );

    const loginCajero = await AuthService.loginTenantUser({
      email: secondaryEmail,
      password: "InicialCajero123",
    });
    assert.equal(loginCajero.user.permissions.includes("read_inventory"), true);
    assert.equal(loginCajero.user.permissions.includes("read_suppliers"), true);

    // Si el Admin le cambia la contraseña desde la tabla de Usuarios a este otro usuario, sí se permite y activa mustChangePassword = true
    await AuthService.changeFirstPassword(secondaryUserId, "ClaveCajeroPersonal1");
    const updatedByAdmin = await UserService.updateTenantUser(
      tenantId,
      secondaryUserId,
      { password: "ResetPorAdmin999" },
      ownerId // Admin editando a OTRO usuario
    );
    assert.equal(updatedByAdmin.mustChangePassword, true);
  });
});

