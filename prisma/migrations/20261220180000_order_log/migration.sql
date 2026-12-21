-- What staff did on the order page (PDF 14): notes, call attempts, refunds. Only STATUS rows are timeline steps.
ALTER TABLE `order_status_history`
    ADD COLUMN `kind` ENUM('STATUS', 'NOTE', 'CALL', 'REFUND', 'REFUND_FAILED', 'RESTOCK') NOT NULL DEFAULT 'STATUS',
    ADD COLUMN `callResult` ENUM('NO_ANSWER', 'CALL_LATER', 'CONFIRMED') NULL;
UPDATE `order_status_history` SET `kind` = 'NOTE' WHERE `isInternal` = true;

-- The refund at the payment gateway.
ALTER TABLE `payments` ADD COLUMN `refundId` VARCHAR(255) NULL;
