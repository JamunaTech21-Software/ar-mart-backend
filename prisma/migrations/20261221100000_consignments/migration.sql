-- The courier parcel of an order (PDF 14). Older orders keep their courier name and code; their courierCode stays empty.
ALTER TABLE `orders`
    ADD COLUMN `courierCode` VARCHAR(20) NULL,
    ADD COLUMN `codAmount` INTEGER NULL;
-- One tracking code belongs to one order.
CREATE UNIQUE INDEX `orders_courierCode_trackingCode_key` ON `orders`(`courierCode`, `trackingCode`);

-- A corrected courier, code or COD amount.
ALTER TABLE `order_status_history`
    MODIFY `kind` ENUM('STATUS', 'NOTE', 'CALL', 'REFUND', 'REFUND_FAILED', 'RESTOCK', 'COURIER') NOT NULL DEFAULT 'STATUS';
