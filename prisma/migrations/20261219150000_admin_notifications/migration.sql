-- Notifications for the admin bell (Phase 5, AM-88).
-- CreateTable
CREATE TABLE `admin_notifications` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `type` ENUM('NEW_ORDER', 'LOW_STOCK', 'OUT_OF_STOCK', 'NEW_REVIEW') NOT NULL,
    `eventKey` VARCHAR(80) NOT NULL,
    `orderId` INTEGER NULL,
    `variantId` INTEGER NULL,
    `reviewId` INTEGER NULL,
    `stock` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `admin_notifications_eventKey_key`(`eventKey`),
    UNIQUE INDEX `admin_notifications_reviewId_key`(`reviewId`),
    INDEX `admin_notifications_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `admin_notification_reads` (
    `adminId` INTEGER NOT NULL,
    `notificationId` INTEGER NOT NULL,
    `readAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`adminId`, `notificationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `admin_notifications` ADD CONSTRAINT `admin_notifications_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `admin_notifications` ADD CONSTRAINT `admin_notifications_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `admin_notifications` ADD CONSTRAINT `admin_notifications_reviewId_fkey` FOREIGN KEY (`reviewId`) REFERENCES `reviews`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `admin_notification_reads` ADD CONSTRAINT `admin_notification_reads_adminId_fkey` FOREIGN KEY (`adminId`) REFERENCES `admin_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `admin_notification_reads` ADD CONSTRAINT `admin_notification_reads_notificationId_fkey` FOREIGN KEY (`notificationId`) REFERENCES `admin_notifications`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

