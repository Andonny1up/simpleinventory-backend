-- Add batch & per-item discount columns to inventory_movements (4-decimal precision, non-destructive)
ALTER TABLE `inventory_movements`
  ADD COLUMN `discount_amount` DECIMAL(16, 4) NOT NULL DEFAULT 0.0000 AFTER `total_amount`,
  ADD COLUMN `batch_discount_total` DECIMAL(16, 4) NOT NULL DEFAULT 0.0000 AFTER `discount_amount`;

