-- When the shop received the order (card orders: when it was paid). NULL = a card order never paid.
ALTER TABLE `orders` ADD COLUMN `receivedAt` DATETIME(3) NULL;
UPDATE `orders` `o`
    SET `o`.`receivedAt` = (SELECT MIN(`h`.`createdAt`) FROM `order_status_history` `h`
            WHERE `h`.`orderId` = `o`.`id` AND `h`.`status` = 'PENDING'),
        `o`.`updatedAt` = `o`.`updatedAt`;
-- Paid only after it was cancelled: staff must see it, to refund it.
UPDATE `orders` SET `receivedAt` = `createdAt`, `updatedAt` = `updatedAt`
    WHERE `receivedAt` IS NULL AND `paymentStatus` IN ('PAID', 'REFUNDED');
CREATE INDEX `orders_receivedAt_idx` ON `orders`(`receivedAt`);
CREATE INDEX `orders_status_receivedAt_idx` ON `orders`(`status`, `receivedAt`);

-- Which staff member changed the status. NULL = the customer or the system.
ALTER TABLE `order_status_history` ADD COLUMN `adminUserId` INTEGER NULL;
CREATE INDEX `order_status_history_status_createdAt_idx` ON `order_status_history`(`status`, `createdAt`);
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_adminUserId_fkey`
    FOREIGN KEY (`adminUserId`) REFERENCES `admin_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
