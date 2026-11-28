-- CreateTable: inventory_events (Eventos 1:N con lotes/movimientos)
CREATE TABLE `inventory_events` (
  `id` VARCHAR(36) NOT NULL,
  `tenant_id` VARCHAR(36) NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `event_date` DATE NULL,
  `description` TEXT NULL,
  `status` ENUM('ACTIVE', 'CLOSED') NOT NULL DEFAULT 'ACTIVE',
  `is_active` BOOLEAN NOT NULL DEFAULT true,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  INDEX `inventory_events_tenant_id_is_active_status_idx`(`tenant_id`, `is_active`, `status`),
  INDEX `inventory_events_tenant_id_created_at_idx`(`tenant_id`, `created_at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey: inventory_events -> tenants
ALTER TABLE `inventory_events`
  ADD CONSTRAINT `inventory_events_tenant_id_fkey`
  FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable: inventory_movements (event_id opcional + source_batch_code para Salida por Lote)
ALTER TABLE `inventory_movements`
  ADD COLUMN `event_id` VARCHAR(36) NULL AFTER `supplier_name_snapshot`,
  ADD COLUMN `source_batch_code` VARCHAR(100) NULL AFTER `event_id`,
  ADD INDEX `inventory_movements_tenant_id_event_id_idx`(`tenant_id`, `event_id`),
  ADD INDEX `inventory_movements_tenant_id_source_batch_code_idx`(`tenant_id`, `source_batch_code`);

-- AddForeignKey: inventory_movements -> inventory_events
ALTER TABLE `inventory_movements`
  ADD CONSTRAINT `inventory_movements_event_id_fkey`
  FOREIGN KEY (`event_id`) REFERENCES `inventory_events`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

