-- Units really taken from stock per order line, so a cancelled order gives back exactly that.
ALTER TABLE `order_items` ADD COLUMN `stockTaken` INTEGER NOT NULL DEFAULT 0;

-- Existing orders: normal lines took their full quantity. For pre-order lines it is not known (left at 0).
UPDATE `order_items` SET `stockTaken` = `quantity` WHERE `isPreorder` = false;
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_stock_taken_range` CHECK (`stockTaken` BETWEEN 0 AND `quantity`);
