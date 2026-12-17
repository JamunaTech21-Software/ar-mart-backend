-- Expected delivery date (PDF 06, 07): the upper end of each zone's delivery time, copied onto the order.
ALTER TABLE `delivery_zones` ADD COLUMN `etaDays` INTEGER NOT NULL DEFAULT 3;
UPDATE `delivery_zones` SET `etaDays` = 1 WHERE `id` = 1;
UPDATE `delivery_zones` SET `etaDays` = 2 WHERE `id` = 2;
ALTER TABLE `delivery_zones` ADD CONSTRAINT `delivery_zones_eta_days_range` CHECK (`etaDays` BETWEEN 0 AND 60);

-- Courier details (PDF 07, 14).
ALTER TABLE `orders` ADD COLUMN `courierName` VARCHAR(80) NULL,
    ADD COLUMN `etaDays` INTEGER NOT NULL DEFAULT 3,
    ADD COLUMN `trackingCode` VARCHAR(60) NULL;
UPDATE `orders` `o` JOIN `delivery_zones` `z` ON `z`.`id` = `o`.`zoneId`
    SET `o`.`etaDays` = `z`.`etaDays`, `o`.`updatedAt` = `o`.`updatedAt`;
