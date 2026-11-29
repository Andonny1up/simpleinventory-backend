-- CreateTable
CREATE TABLE `platform_settings` (
    `id` VARCHAR(36) NOT NULL DEFAULT 'global',
    `maintenance_mode` BOOLEAN NOT NULL DEFAULT false,
    `maintenance_message` VARCHAR(255) NULL,
    `updated_by_email` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

