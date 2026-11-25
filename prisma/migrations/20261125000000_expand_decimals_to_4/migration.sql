-- Ampliar precisión numérica de costos, totales y cantidades a DECIMAL(16, 4)
-- Operación 100% segura sin pérdida de datos: solo agrega precisión decimal y mantiene 12 dígitos enteros.

ALTER TABLE `products`
  MODIFY COLUMN `cost_price` DECIMAL(16, 4) NOT NULL DEFAULT 0,
  MODIFY COLUMN `last_purchase_cost` DECIMAL(16, 4) NOT NULL DEFAULT 0,
  MODIFY COLUMN `sale_price` DECIMAL(16, 4) NOT NULL DEFAULT 0,
  MODIFY COLUMN `current_stock` DECIMAL(16, 4) NOT NULL DEFAULT 0,
  MODIFY COLUMN `min_stock_alert` DECIMAL(16, 4) NOT NULL DEFAULT 0;

ALTER TABLE `product_packages`
  MODIFY COLUMN `units_count` DECIMAL(16, 4) NOT NULL,
  MODIFY COLUMN `package_cost` DECIMAL(16, 4) NULL,
  MODIFY COLUMN `package_sale_price` DECIMAL(16, 4) NOT NULL DEFAULT 0;

ALTER TABLE `product_suppliers`
  MODIFY COLUMN `last_unit_cost` DECIMAL(16, 4) NULL;

ALTER TABLE `inventory_movements`
  MODIFY COLUMN `quantity_changed` DECIMAL(16, 4) NOT NULL,
  MODIFY COLUMN `stock_after` DECIMAL(16, 4) NOT NULL,
  MODIFY COLUMN `unit_cost` DECIMAL(16, 4) NOT NULL,
  MODIFY COLUMN `unit_price` DECIMAL(16, 4) NULL,
  MODIFY COLUMN `total_amount` DECIMAL(16, 4) NULL,
  MODIFY COLUMN `gross_profit` DECIMAL(16, 4) NULL,
  MODIFY COLUMN `units_per_package` DECIMAL(16, 4) NULL,
  MODIFY COLUMN `packages_qty` DECIMAL(16, 4) NULL,
  MODIFY COLUMN `package_cost` DECIMAL(16, 4) NULL;

ALTER TABLE `price_surveys`
  MODIFY COLUMN `sampled_quantity` DECIMAL(16, 4) NOT NULL DEFAULT 1,
  MODIFY COLUMN `price_reported` DECIMAL(16, 4) NOT NULL,
  MODIFY COLUMN `normalized_unit_price` DECIMAL(16, 4) NOT NULL;

ALTER TABLE `price_scout_notes`
  MODIFY COLUMN `quantity` DECIMAL(16, 4) NOT NULL DEFAULT 1,
  MODIFY COLUMN `price` DECIMAL(16, 4) NOT NULL,
  MODIFY COLUMN `normalized_unit_price` DECIMAL(16, 4) NOT NULL;

