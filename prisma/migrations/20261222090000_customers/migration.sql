-- Customers in the admin (PDF 18, 8A): who blocked an account, and every "Send SMS".
-- AlterTable
ALTER TABLE `customers` ADD COLUMN `statusChangedAt` DATETIME(3) NULL,
    ADD COLUMN `statusChangedById` INTEGER NULL;

-- CreateTable
CREATE TABLE `customer_sms_sends` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `adminUserId` INTEGER NULL,
    `text` VARCHAR(480) NOT NULL,
    `recipients` INTEGER NOT NULL,
    `sent` INTEGER NOT NULL,
    `failed` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_sms_sends_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `customers` ADD CONSTRAINT `customers_statusChangedById_fkey` FOREIGN KEY (`statusChangedById`) REFERENCES `admin_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_sms_sends` ADD CONSTRAINT `customer_sms_sends_adminUserId_fkey` FOREIGN KEY (`adminUserId`) REFERENCES `admin_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

