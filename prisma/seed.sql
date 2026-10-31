-- =============================================================
-- SCRIPT DE INICIALIZACIÓN MANUAL PARA PHPMYADMIN / MYSQL
-- =============================================================
-- Puedes copiar y pegar todo este contenido en la pestaña "SQL"
-- de phpMyAdmin en Hostinger y hacer clic en "Continuar".
-- =============================================================

-- 1. CATÁLOGO MAESTRO DE 33 PERMISOS (Compatibles con SimpleInventory Desktop y Web)
INSERT INTO `permissions` (`id`, `tag`, `name`, `module`, `description`) VALUES
(UUID(), 'nav_users', 'Navegar Usuarios', 'users', 'Permite visualizar la sección de Usuarios en el menú de navegación'),
(UUID(), 'read_users', 'Ver Usuarios', 'users', 'Permite listar y consultar el detalle de registros de Usuarios'),
(UUID(), 'create_users', 'Crear Usuarios', 'users', 'Permite dar de alta nuevos registros de Usuarios'),
(UUID(), 'edit_users', 'Editar Usuarios', 'users', 'Permite modificar registros existentes de Usuarios'),
(UUID(), 'delete_users', 'Eliminar Usuarios', 'users', 'Permite dar de baja o eliminar registros de Usuarios'),
(UUID(), 'nav_roles', 'Navegar Roles y Seguridad', 'roles', 'Permite visualizar la sección de Roles y Seguridad en el menú de navegación'),
(UUID(), 'read_roles', 'Ver Roles y Seguridad', 'roles', 'Permite listar y consultar el detalle de registros de Roles y Seguridad'),
(UUID(), 'create_roles', 'Crear Roles y Seguridad', 'roles', 'Permite dar de alta nuevos registros de Roles y Seguridad'),
(UUID(), 'edit_roles', 'Editar Roles y Seguridad', 'roles', 'Permite modificar registros existentes de Roles y Seguridad'),
(UUID(), 'delete_roles', 'Eliminar Roles y Seguridad', 'roles', 'Permite dar de baja o eliminar registros de Roles y Seguridad'),
(UUID(), 'nav_inventory', 'Navegar Inventario', 'inventory', 'Permite visualizar la sección de Inventario en el menú de navegación'),
(UUID(), 'read_inventory', 'Ver Inventario', 'inventory', 'Permite listar y consultar el detalle de registros de Inventario'),
(UUID(), 'create_inventory', 'Crear Inventario', 'inventory', 'Permite dar de alta nuevos registros de Inventario'),
(UUID(), 'edit_inventory', 'Editar Inventario', 'inventory', 'Permite modificar registros existentes de Inventario'),
(UUID(), 'delete_inventory', 'Eliminar Inventario', 'inventory', 'Permite dar de baja o eliminar registros de Inventario'),
(UUID(), 'adjust_stock_inventory', 'Ajustar Stock y Mermas', 'inventory', 'Permite registrar mermas, consumos internos y ajustes manuales en el Kardex'),
(UUID(), 'nav_suppliers', 'Navegar Proveedores', 'suppliers', 'Permite visualizar la sección de Proveedores en el menú de navegación'),
(UUID(), 'read_suppliers', 'Ver Proveedores', 'suppliers', 'Permite listar y consultar el detalle de registros de Proveedores'),
(UUID(), 'create_suppliers', 'Crear Proveedores', 'suppliers', 'Permite dar de alta nuevos registros de Proveedores'),
(UUID(), 'edit_suppliers', 'Editar Proveedores', 'suppliers', 'Permite modificar registros existentes de Proveedores'),
(UUID(), 'delete_suppliers', 'Eliminar Proveedores', 'suppliers', 'Permite dar de baja o eliminar registros de Proveedores'),
(UUID(), 'nav_reports', 'Navegar Reportes', 'reports', 'Permite visualizar la sección de Reportes'),
(UUID(), 'read_reports', 'Ver y Generar Reportes', 'reports', 'Permite consultar y exportar reportes de Kardex, consumos y ventas'),
(UUID(), 'nav_price_survey', 'Navegar Comparador de Precios', 'price_survey', 'Permite visualizar la sección de Comparador de Precios en el menú de navegación'),
(UUID(), 'read_price_survey', 'Ver Comparador de Precios', 'price_survey', 'Permite listar y consultar el detalle de registros de Comparador de Precios'),
(UUID(), 'create_price_survey', 'Crear Comparador de Precios', 'price_survey', 'Permite dar de alta nuevos registros de Comparador de Precios'),
(UUID(), 'edit_price_survey', 'Editar Comparador de Precios', 'price_survey', 'Permite modificar registros existentes de Comparador de Precios'),
(UUID(), 'delete_price_survey', 'Eliminar Comparador de Precios', 'price_survey', 'Permite dar de baja o eliminar registros de Comparador de Precios'),
(UUID(), 'nav_audit_logs', 'Navegar Auditoría', 'audit_logs', 'Permite visualizar la sección de Auditoría en el menú de navegación'),
(UUID(), 'read_audit_logs', 'Ver Auditoría', 'audit_logs', 'Permite listar y consultar el detalle de registros de Auditoría'),
(UUID(), 'create_audit_logs', 'Crear Auditoría', 'audit_logs', 'Permite dar de alta nuevos registros de Auditoría'),
(UUID(), 'edit_audit_logs', 'Editar Auditoría', 'audit_logs', 'Permite modificar registros existentes de Auditoría'),
(UUID(), 'delete_audit_logs', 'Eliminar Auditoría', 'audit_logs', 'Permite dar de baja o eliminar registros de Auditoría')
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `description` = VALUES(`description`);

-- 2. USUARIO SUPERADMIN DE PLATAFORMA (SaaS)
-- Credenciales por defecto:
-- Email: superadmin@simpleinventory.com
-- Contraseña: SuperAdmin123*!
INSERT INTO `platform_admins` (`id`, `email`, `password_hash`, `is_active`, `created_at`, `updated_at`)
VALUES (
  UUID(),
  'superadmin@simpleinventory.com',
  '$2b$10$Lx6SqNyInWnmP.zilppsiOwrSsKyue2Ao6.DHdP6BfsQPid6YPVTi',
  1,
  NOW(),
  NOW()
)
ON DUPLICATE KEY UPDATE `is_active` = 1;
