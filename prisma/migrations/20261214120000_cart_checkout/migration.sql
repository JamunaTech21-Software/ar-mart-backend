-- CreateTable
CREATE TABLE `carts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customerId` INTEGER NULL,
    `tokenHash` CHAR(64) NULL,
    `couponId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `carts_customerId_key`(`customerId`),
    UNIQUE INDEX `carts_tokenHash_key`(`tokenHash`),
    INDEX `carts_customerId_updatedAt_idx`(`customerId`, `updatedAt`),
    INDEX `carts_updatedAt_idx`(`updatedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cart_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `cartId` INTEGER NOT NULL,
    `variantId` INTEGER NOT NULL,
    `quantity` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `cart_items_variantId_idx`(`variantId`),
    UNIQUE INDEX `cart_items_cartId_variantId_key`(`cartId`, `variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_zones` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `nameBn` VARCHAR(80) NOT NULL,
    `nameEn` VARCHAR(80) NOT NULL,
    `coversBn` VARCHAR(160) NOT NULL,
    `coversEn` VARCHAR(160) NOT NULL,
    `charge` INTEGER NOT NULL,
    `etaBn` VARCHAR(60) NOT NULL,
    `etaEn` VARCHAR(60) NOT NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_zone_areas` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `zoneId` INTEGER NOT NULL,
    `districtId` INTEGER NULL,
    `thanaId` INTEGER NULL,

    UNIQUE INDEX `delivery_zone_areas_districtId_key`(`districtId`),
    UNIQUE INDEX `delivery_zone_areas_thanaId_key`(`thanaId`),
    INDEX `delivery_zone_areas_zoneId_idx`(`zoneId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_settings` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `freeDeliveryOver` INTEGER NULL,
    `minimumOrder` INTEGER NOT NULL DEFAULT 0,
    `unpaidOrderMinutes` INTEGER NOT NULL DEFAULT 30,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_method_settings` (
    `method` ENUM('COD', 'CARD', 'BKASH', 'NAGAD') NOT NULL,
    `isEnabled` BOOLEAN NOT NULL DEFAULT false,
    `nameBn` VARCHAR(60) NOT NULL,
    `nameEn` VARCHAR(60) NOT NULL,
    `descriptionBn` VARCHAR(160) NOT NULL,
    `descriptionEn` VARCHAR(160) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`method`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `coupons` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `type` ENUM('PERCENT', 'FIXED', 'FREE_DELIVERY') NOT NULL,
    `value` INTEGER NOT NULL DEFAULT 0,
    `minOrder` INTEGER NOT NULL DEFAULT 0,
    `usageLimit` INTEGER NULL,
    `usedCount` INTEGER NOT NULL DEFAULT 0,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `scope` ENUM('ALL', 'CATEGORIES', 'PRODUCTS') NOT NULL DEFAULT 'ALL',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `coupons_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `coupon_categories` (
    `couponId` INTEGER NOT NULL,
    `categoryId` INTEGER NOT NULL,

    INDEX `coupon_categories_categoryId_idx`(`categoryId`),
    PRIMARY KEY (`couponId`, `categoryId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `coupon_products` (
    `couponId` INTEGER NOT NULL,
    `productId` INTEGER NOT NULL,

    INDEX `coupon_products_productId_idx`(`productId`),
    PRIMARY KEY (`couponId`, `productId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `coupon_redemptions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `couponId` INTEGER NOT NULL,
    `phone` VARCHAR(11) NOT NULL,
    `orderId` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `coupon_redemptions_orderId_key`(`orderId`),
    UNIQUE INDEX `coupon_redemptions_couponId_phone_key`(`couponId`, `phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `orders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `orderNo` VARCHAR(16) NULL,
    `customerId` INTEGER NULL,
    `name` VARCHAR(100) NOT NULL,
    `phone` VARCHAR(11) NOT NULL,
    `email` VARCHAR(191) NULL,
    `divisionId` INTEGER NOT NULL,
    `districtId` INTEGER NOT NULL,
    `thanaId` INTEGER NOT NULL,
    `addressLine` VARCHAR(255) NOT NULL,
    `zoneId` INTEGER NULL,
    `zoneNameBn` VARCHAR(80) NOT NULL,
    `zoneNameEn` VARCHAR(80) NOT NULL,
    `zoneEtaBn` VARCHAR(60) NOT NULL,
    `zoneEtaEn` VARCHAR(60) NOT NULL,
    `subtotal` INTEGER NOT NULL,
    `discount` INTEGER NOT NULL DEFAULT 0,
    `deliveryCharge` INTEGER NOT NULL,
    `total` INTEGER NOT NULL,
    `couponId` INTEGER NULL,
    `couponCode` VARCHAR(40) NULL,
    `paymentMethod` ENUM('COD', 'CARD', 'BKASH', 'NAGAD') NOT NULL,
    `paymentStatus` ENUM('UNPAID', 'PAID', 'FAILED', 'REFUNDED') NOT NULL DEFAULT 'UNPAID',
    `status` ENUM('AWAITING_PAYMENT', 'PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED') NOT NULL,
    `note` VARCHAR(500) NULL,
    `checkoutId` CHAR(36) NOT NULL,
    `confirmationTokenHash` CHAR(64) NOT NULL,
    `paymentDueAt` DATETIME(3) NULL,
    `ip` VARCHAR(45) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `orders_orderNo_key`(`orderNo`),
    UNIQUE INDEX `orders_checkoutId_key`(`checkoutId`),
    INDEX `orders_customerId_createdAt_idx`(`customerId`, `createdAt`),
    INDEX `orders_phone_createdAt_idx`(`phone`, `createdAt`),
    INDEX `orders_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `orders_paymentStatus_paymentDueAt_idx`(`paymentStatus`, `paymentDueAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `orderId` INTEGER NOT NULL,
    `productId` INTEGER NULL,
    `variantId` INTEGER NULL,
    `flashSaleItemId` INTEGER NULL,
    `productNameBn` VARCHAR(200) NOT NULL,
    `productNameEn` VARCHAR(200) NOT NULL,
    `variantLabelBn` VARCHAR(60) NOT NULL,
    `variantLabelEn` VARCHAR(60) NOT NULL,
    `sku` VARCHAR(64) NOT NULL,
    `imagePath` VARCHAR(255) NULL,
    `unitPrice` INTEGER NOT NULL,
    `compareAtPrice` INTEGER NULL,
    `quantity` INTEGER NOT NULL,
    `lineTotal` INTEGER NOT NULL,
    `isPreorder` BOOLEAN NOT NULL DEFAULT false,

    INDEX `order_items_orderId_idx`(`orderId`),
    INDEX `order_items_productId_idx`(`productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_status_history` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `orderId` INTEGER NOT NULL,
    `status` ENUM('AWAITING_PAYMENT', 'PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED') NOT NULL,
    `note` VARCHAR(500) NULL,
    `isInternal` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `order_status_history_orderId_createdAt_idx`(`orderId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `orderId` INTEGER NOT NULL,
    `provider` ENUM('STRIPE') NOT NULL,
    `intentId` VARCHAR(255) NOT NULL,
    `status` ENUM('UNPAID', 'PAID', 'FAILED', 'REFUNDED') NOT NULL DEFAULT 'UNPAID',
    `amount` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `payments_intentId_key`(`intentId`),
    INDEX `payments_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_events` (
    `id` VARCHAR(255) NOT NULL,
    `type` VARCHAR(100) NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `carts` ADD CONSTRAINT `carts_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `carts` ADD CONSTRAINT `carts_couponId_fkey` FOREIGN KEY (`couponId`) REFERENCES `coupons`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cart_items` ADD CONSTRAINT `cart_items_cartId_fkey` FOREIGN KEY (`cartId`) REFERENCES `carts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cart_items` ADD CONSTRAINT `cart_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_zone_areas` ADD CONSTRAINT `delivery_zone_areas_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `delivery_zones`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_zone_areas` ADD CONSTRAINT `delivery_zone_areas_districtId_fkey` FOREIGN KEY (`districtId`) REFERENCES `districts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_zone_areas` ADD CONSTRAINT `delivery_zone_areas_thanaId_fkey` FOREIGN KEY (`thanaId`) REFERENCES `thanas`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `coupon_categories` ADD CONSTRAINT `coupon_categories_couponId_fkey` FOREIGN KEY (`couponId`) REFERENCES `coupons`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `coupon_categories` ADD CONSTRAINT `coupon_categories_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `categories`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `coupon_products` ADD CONSTRAINT `coupon_products_couponId_fkey` FOREIGN KEY (`couponId`) REFERENCES `coupons`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `coupon_products` ADD CONSTRAINT `coupon_products_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `coupon_redemptions` ADD CONSTRAINT `coupon_redemptions_couponId_fkey` FOREIGN KEY (`couponId`) REFERENCES `coupons`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `coupon_redemptions` ADD CONSTRAINT `coupon_redemptions_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_divisionId_fkey` FOREIGN KEY (`divisionId`) REFERENCES `divisions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_districtId_fkey` FOREIGN KEY (`districtId`) REFERENCES `districts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_thanaId_fkey` FOREIGN KEY (`thanaId`) REFERENCES `thanas`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `delivery_zones`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_couponId_fkey` FOREIGN KEY (`couponId`) REFERENCES `coupons`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_flashSaleItemId_fkey` FOREIGN KEY (`flashSaleItemId`) REFERENCES `flash_sale_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────────────────────
-- Data rules MySQL enforces itself (Prisma cannot express CHECK constraints).
-- Columns used by foreign keys with ON UPDATE/DELETE actions cannot appear in a CHECK in MySQL,
-- so "a cart has a customer or a guest token" and "an area is a district or a thana" are kept by
-- the services instead.
ALTER TABLE `product_variants` ADD CONSTRAINT `product_variants_stock_non_negative` CHECK (`stock` >= 0);
ALTER TABLE `cart_items` ADD CONSTRAINT `cart_items_quantity_range` CHECK (`quantity` BETWEEN 1 AND 99);
ALTER TABLE `delivery_zones` ADD CONSTRAINT `delivery_zones_charge_non_negative` CHECK (`charge` >= 0);
ALTER TABLE `store_settings`
    ADD CONSTRAINT `store_settings_single_row` CHECK (`id` = 1),
    ADD CONSTRAINT `store_settings_amounts_non_negative` CHECK ((`freeDeliveryOver` IS NULL OR `freeDeliveryOver` >= 0) AND `minimumOrder` >= 0),
    ADD CONSTRAINT `store_settings_unpaid_minutes_range` CHECK (`unpaidOrderMinutes` BETWEEN 5 AND 1440);
ALTER TABLE `coupons`
    ADD CONSTRAINT `coupons_value_by_type` CHECK (
        (`type` = 'PERCENT' AND `value` BETWEEN 1 AND 100)
        OR (`type` = 'FIXED' AND `value` > 0)
        OR (`type` = 'FREE_DELIVERY' AND `value` = 0)),
    ADD CONSTRAINT `coupons_amounts_non_negative` CHECK (`minOrder` >= 0 AND `usedCount` >= 0 AND (`usageLimit` IS NULL OR `usageLimit` > 0)),
    ADD CONSTRAINT `coupons_schedule_order` CHECK (`startsAt` IS NULL OR `endsAt` IS NULL OR `endsAt` > `startsAt`),
    ADD CONSTRAINT `coupons_code_not_blank` CHECK (CHAR_LENGTH(TRIM(`code`)) > 0);
ALTER TABLE `orders`
    ADD CONSTRAINT `orders_phone_format` CHECK (`phone` REGEXP '^01[3-9][0-9]{8}$'),
    ADD CONSTRAINT `orders_money_non_negative` CHECK (`subtotal` >= 0 AND `discount` >= 0 AND `deliveryCharge` >= 0 AND `total` >= 0),
    ADD CONSTRAINT `orders_discount_within_subtotal` CHECK (`discount` <= `subtotal`),
    ADD CONSTRAINT `orders_total_adds_up` CHECK (`total` = `subtotal` - `discount` + `deliveryCharge`);
ALTER TABLE `order_items`
    ADD CONSTRAINT `order_items_quantity_positive` CHECK (`quantity` >= 1),
    ADD CONSTRAINT `order_items_prices_non_negative` CHECK (`unitPrice` >= 0 AND (`compareAtPrice` IS NULL OR `compareAtPrice` >= 0)),
    ADD CONSTRAINT `order_items_line_total` CHECK (`lineTotal` = `unitPrice` * `quantity`);
ALTER TABLE `payments` ADD CONSTRAINT `payments_amount_non_negative` CHECK (`amount` >= 0);

-- ─────────────────────────────────────────────────────────────────────────────
-- Checkout settings from PDF 21 (edited in the admin later, Phase 9). Real defaults, not sample data.
INSERT INTO `store_settings` (`id`, `freeDeliveryOver`, `minimumOrder`, `unpaidOrderMinutes`, `updatedAt`)
VALUES (1, 100000, 20000, 30, NOW(3));

INSERT INTO `payment_method_settings` (`method`, `isEnabled`, `nameBn`, `nameEn`, `descriptionBn`, `descriptionEn`, `sortOrder`, `updatedAt`) VALUES
    ('COD',   true,  'ক্যাশ অন ডেলিভারি', 'Cash on delivery', 'পণ্য হাতে পেয়ে মূল্য পরিশোধ করুন', 'Pay the rider when your order arrives', 1, NOW(3)),
    ('BKASH', false, 'বিকাশ', 'bKash', 'বিকাশে পেমেন্ট করে নিচে ট্রানজেকশন আইডি দিন', 'Pay with bKash and enter the transaction ID', 2, NOW(3)),
    ('NAGAD', false, 'নগদ', 'Nagad', 'নগদ অ্যাপ থেকে পেমেন্ট', 'Pay from the Nagad app', 3, NOW(3)),
    -- Card is offered only when the Stripe keys are set (Phase 3C).
    ('CARD',  true,  'কার্ড / অনলাইন ব্যাংকিং', 'Card / online banking', 'Visa, Mastercard — নিরাপদ পেমেন্ট গেটওয়ে', 'Visa, Mastercard — secure payment gateway', 4, NOW(3));

INSERT INTO `delivery_zones` (`id`, `nameBn`, `nameEn`, `coversBn`, `coversEn`, `charge`, `etaBn`, `etaEn`, `isDefault`, `isActive`, `sortOrder`, `createdAt`, `updatedAt`) VALUES
    (1, 'ঢাকার ভিতরে', 'Inside Dhaka', 'ঢাকা সিটি কর্পোরেশন', 'Dhaka city corporations', 6000, '২৪ ঘণ্টা', '24 hours', false, true, 1, NOW(3), NOW(3)),
    (2, 'ঢাকার আশেপাশে', 'Dhaka suburbs', 'সাভার, গাজীপুর, নারায়ণগঞ্জ', 'Savar, Gazipur, Narayanganj', 10000, '১–২ দিন', '1–2 days', false, true, 2, NOW(3), NOW(3)),
    (3, 'ঢাকার বাইরে', 'Outside Dhaka', 'অন্যান্য সব জেলা', 'All other districts', 12000, '২–৩ কার্যদিবস', '2–3 working days', true, true, 3, NOW(3), NOW(3));

-- Inside Dhaka: Dhaka's 19 metropolitan thanas.
INSERT INTO `delivery_zone_areas` (`zoneId`, `thanaId`)
SELECT 1, `id` FROM `thanas` WHERE `districtId` = 47 AND `isCityArea` = true;
-- Dhaka suburbs: Dhaka district's upazilas (Savar, Keraniganj, Dhamrai, Dohar, Nawabganj) …
INSERT INTO `delivery_zone_areas` (`zoneId`, `thanaId`)
SELECT 2, `id` FROM `thanas` WHERE `districtId` = 47 AND `isCityArea` = false;
-- … and the Gazipur (41) and Narayanganj (43) districts.
INSERT INTO `delivery_zone_areas` (`zoneId`, `districtId`) VALUES (2, 41), (2, 43);
-- Everything else falls to the default zone, Outside Dhaka.
