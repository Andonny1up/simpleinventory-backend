# 📚 SimpleInventory Backend — Centro de Documentación Técnica

Bienvenido a la documentación técnica del backend de **SimpleInventory v2.0**. Este repositorio es el corazón y la única fuente de verdad contable y de datos para:
1. **SimpleInventory Desktop** (aplicación de escritorio con sincronización en la nube).
2. **SimpleInventory Web App** (aplicación web y móvil para captura rápida de compras, consumos en cocina y relevamiento de precios en la calle).

---

## 🧭 Índice de Documentos

1. [**Arquitectura del Sistema (`docs/ARCHITECTURE.md`)**](file:///home/andoni/Laboratorio/simpleinventory-backend/docs/ARCHITECTURE.md)
   - Patrón de capas Clean Architecture (Domain, Services, Infrastructure, Presentation).
   - Controladores y routers modulares desacoplados.
   - Seguridad JWT de doble alcance (`platform` y `tenant`) y RBAC con catálogo de permisos.
   - Aislamiento multi-tenant por `tenant_id`.

2. [**Modelo de Datos y Base de Datos (`docs/DATA_MODEL.md`)**](file:///home/andoni/Laboratorio/simpleinventory-backend/docs/DATA_MODEL.md)
   - Diagrama Entidad-Relación (ERD) en Mermaid.
   - Modelos de catálogo e inventario (`Product`, `ProductPackage`, `Supplier`, `ProductSupplier`, `InventoryMovement`).
   - Aislamiento estricto de tablas de inventario vs. tablas del comparador callejero (`PriceScoutPlace`, `PriceScoutNote`).
   - Convenciones de índices y claves compuestas para MySQL.

3. [**Reglas de Negocio y Algoritmos Contables (`docs/BUSINESS_RULES.md`)**](file:///home/andoni/Laboratorio/simpleinventory-backend/docs/BUSINESS_RULES.md)
   - Flujo "Proveedor Primero": alta rápida de compras en una sola transacción atómica.
   - Multi-empaque y algoritmo de conversión automática (ej: 24 cajas x 10 unidades = 240 unidades a $200 c/u).
   - Fórmula matemática demostrada de **Costo Promedio Ponderado (CPP)**.
   - Consumo interno de cocina (`grossProfit = 0.00` y descuento a costo promedio actual).
   - Relación N:M y regla del proveedor principal único (`isPrimary: true`).
   - Módulo móvil de notas rápidas de precios con soporte de cantidades fraccionarias (ej: 0.5 kg).

4. [**Especificación de Endpoints REST (`docs/API_SPECIFICATION.md`)**](file:///home/andoni/Laboratorio/simpleinventory-backend/docs/API_SPECIFICATION.md)
   - Catálogo de endpoints organizados por módulo.
   - Headers, query parameters, bodies JSON requeridos y ejemplos de respuestas 200/201.

5. [**Guía de Despliegue en Hostinger LiteSpeed (`docs/DEPLOYMENT_HOSTINGER.md`)**](file:///home/andoni/Laboratorio/simpleinventory-backend/docs/DEPLOYMENT_HOSTINGER.md)
   - Configuración de la aplicación Node.js en hPanel.
   - Creación de base de datos MySQL en Hostinger y variables de entorno `.env`.
   - Compilación con `npm run build` y arranque con `index.js`.
   - Troubleshooting de errores comunes de LiteSpeed (`lsnode`).
