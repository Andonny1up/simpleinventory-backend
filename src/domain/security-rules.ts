/**
 * Regla de Dominio: Combina los permisos del Rol con los Permisos Directos individuales del usuario.
 */
export function mergeUserEffectivePermissions(
  rolePermissionTags: string[],
  directPermissionTags: string[]
): string[] {
  return Array.from(new Set([...rolePermissionTags, ...directPermissionTags]));
}

/**
 * Regla de Dominio: Valida que un usuario en sesión no pueda auto-desactivarse ni cambiar su propia
 * contraseña desde el mantenedor general de usuarios (obligándolo a usar el flujo de perfil con clave actual).
 */
export function assertSafeUserUpdate(params: {
  targetUserId: string;
  currentUserId?: string;
  isTargetTenantOwner: boolean;
  requestedIsActive?: boolean;
  requestedPassword?: string;
}): void {
  const {
    targetUserId,
    currentUserId,
    isTargetTenantOwner,
    requestedIsActive,
    requestedPassword,
  } = params;

  const isEditingSelf = Boolean(currentUserId && targetUserId === currentUserId);

  if (isTargetTenantOwner && requestedIsActive === false) {
    throw new Error("No se puede desactivar al usuario dueño principal del negocio");
  }

  if (isEditingSelf && requestedIsActive === false) {
    throw new Error("No puedes desactivar tu propia cuenta en sesión");
  }

  if (isEditingSelf && requestedPassword && requestedPassword.trim()) {
    throw new Error(
      "Por seguridad, no puedes cambiar tu propia contraseña desde el módulo de usuarios. Usa la opción 'Cambiar Contraseña' en tu perfil de la barra superior."
    );
  }

  if (requestedPassword && requestedPassword.trim() && requestedPassword.trim().length < 6) {
    throw new Error("La nueva contraseña debe tener al menos 6 caracteres");
  }
}

