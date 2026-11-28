export interface PermissionDraft {
  tag: string;
  name: string;
  module: string;
  description: string;
}

function capitalize(str: string): string {
  if (!str) return "";
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function generatePermissions(module: string, displayName?: string): PermissionDraft[] {
  const cleanModule = module.trim().toLowerCase();
  const name = displayName || capitalize(cleanModule);

  return [
    {
      tag: `nav_${cleanModule}`,
      name: `Navegar ${name}`,
      module: cleanModule,
      description: `Permite visualizar la sección de ${name} en el menú de navegación`,
    },
    {
      tag: `read_${cleanModule}`,
      name: `Ver ${name}`,
      module: cleanModule,
      description: `Permite listar y consultar el detalle de registros de ${name}`,
    },
    {
      tag: `create_${cleanModule}`,
      name: `Crear ${name}`,
      module: cleanModule,
      description: `Permite dar de alta nuevos registros de ${name}`,
    },
    {
      tag: `edit_${cleanModule}`,
      name: `Editar ${name}`,
      module: cleanModule,
      description: `Permite modificar registros existentes de ${name}`,
    },
    {
      tag: `delete_${cleanModule}`,
      name: `Eliminar ${name}`,
      module: cleanModule,
      description: `Permite dar de baja o eliminar registros de ${name}`,
    },
  ];
}

export const DEFAULT_PERMISSIONS: PermissionDraft[] = [
  ...generatePermissions("users", "Usuarios"),
  ...generatePermissions("roles", "Roles y Seguridad"),
  ...generatePermissions("inventory", "Inventario"),
  {
    tag: "adjust_stock_inventory",
    name: "Ajustar Stock y Mermas",
    module: "inventory",
    description: "Permite registrar mermas, consumos internos y ajustes manuales en el Kardex",
  },
  ...generatePermissions("suppliers", "Proveedores"),
  ...generatePermissions("events", "Eventos"),
  {
    tag: "nav_reports",
    name: "Navegar Reportes",
    module: "reports",
    description: "Permite visualizar la sección de Reportes",
  },
  {
    tag: "read_reports",
    name: "Ver y Generar Reportes",
    module: "reports",
    description: "Permite consultar y exportar reportes de Kardex, consumos y ventas",
  },
  ...generatePermissions("price_survey", "Comparador de Precios"),
  ...generatePermissions("audit_logs", "Auditoría"),
];
