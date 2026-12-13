-- CreateTable
CREATE TABLE `hero_slides` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `headlineBn` VARCHAR(200) NOT NULL,
    `headlineEn` VARCHAR(200) NOT NULL,
    `subtitleBn` VARCHAR(300) NULL,
    `subtitleEn` VARCHAR(300) NULL,
    `ctaLabelBn` VARCHAR(60) NULL,
    `ctaLabelEn` VARCHAR(60) NULL,
    `linkUrl` VARCHAR(500) NULL,
    `desktopImagePath` VARCHAR(255) NOT NULL,
    `mobileImagePath` VARCHAR(255) NOT NULL,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hero_slides_isActive_sortOrder_idx`(`isActive`, `sortOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `home_sections` (
    `key` ENUM('HERO', 'TRUST_STRIP', 'CATEGORIES', 'FLASH_SALE', 'BEST_SELLERS', 'BRAND_BANNER', 'COMBO_OFFERS', 'JUST_FOR_YOU', 'TESTIMONIALS') NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `sortOrder` INTEGER NOT NULL,
    `settings` JSON NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `announcement_bar` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `textBn` VARCHAR(300) NULL,
    `textEn` VARCHAR(300) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_info` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `taglineBn` VARCHAR(300) NULL,
    `taglineEn` VARCHAR(300) NULL,
    `hotline` VARCHAR(30) NULL,
    `whatsapp` VARCHAR(30) NULL,
    `email` VARCHAR(120) NULL,
    `addressBn` VARCHAR(300) NULL,
    `addressEn` VARCHAR(300) NULL,
    `socialLinks` JSON NULL,
    `footerColumns` JSON NULL,
    `deliveryHighlights` JSON NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `flash_sales` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `titleBn` VARCHAR(120) NULL,
    `titleEn` VARCHAR(120) NULL,
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `flash_sales_isActive_startsAt_endsAt_idx`(`isActive`, `startsAt`, `endsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `flash_sale_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `flashSaleId` INTEGER NOT NULL,
    `variantId` INTEGER NOT NULL,
    `salePrice` INTEGER NOT NULL,
    `quantityLimit` INTEGER NOT NULL,
    `soldCount` INTEGER NOT NULL DEFAULT 0,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,

    INDEX `flash_sale_items_variantId_idx`(`variantId`),
    UNIQUE INDEX `flash_sale_items_flashSaleId_variantId_key`(`flashSaleId`, `variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `testimonials` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `quoteBn` VARCHAR(500) NOT NULL,
    `quoteEn` VARCHAR(500) NULL,
    `authorName` VARCHAR(100) NOT NULL,
    `locationBn` VARCHAR(100) NULL,
    `locationEn` VARCHAR(100) NULL,
    `rating` TINYINT NOT NULL DEFAULT 5,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `testimonials_isActive_sortOrder_idx`(`isActive`, `sortOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `flash_sale_items` ADD CONSTRAINT `flash_sale_items_flashSaleId_fkey` FOREIGN KEY (`flashSaleId`) REFERENCES `flash_sales`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `flash_sale_items` ADD CONSTRAINT `flash_sale_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


-- Rows the site always needs (also on the server, where sample data is not loaded).
-- The 9 home page sections in the order of PDF 20, all enabled (the admin can switch any off).
INSERT INTO `home_sections` (`key`, `enabled`, `sortOrder`, `updatedAt`) VALUES
    ('HERO',          true, 1, CURRENT_TIMESTAMP(3)),
    ('TRUST_STRIP',   true, 2, CURRENT_TIMESTAMP(3)),
    ('CATEGORIES',    true, 3, CURRENT_TIMESTAMP(3)),
    ('FLASH_SALE',    true, 4, CURRENT_TIMESTAMP(3)),
    ('BEST_SELLERS',  true, 5, CURRENT_TIMESTAMP(3)),
    ('BRAND_BANNER',  true, 6, CURRENT_TIMESTAMP(3)),
    ('COMBO_OFFERS',  true, 7, CURRENT_TIMESTAMP(3)),
    ('JUST_FOR_YOU',  true, 8, CURRENT_TIMESTAMP(3)),
    ('TESTIMONIALS',  true, 9, CURRENT_TIMESTAMP(3));

-- Single-row tables: the row always exists (id = 1); the admin only updates it.
INSERT INTO `announcement_bar` (`id`, `isActive`, `updatedAt`) VALUES (1, true, CURRENT_TIMESTAMP(3));
INSERT INTO `store_info` (`id`, `updatedAt`) VALUES (1, CURRENT_TIMESTAMP(3));

-- Data rules MySQL enforces itself (Prisma cannot express CHECK constraints).
ALTER TABLE `announcement_bar` ADD CONSTRAINT `announcement_bar_single_row` CHECK (`id` = 1);
ALTER TABLE `store_info` ADD CONSTRAINT `store_info_single_row` CHECK (`id` = 1);
ALTER TABLE `hero_slides` ADD CONSTRAINT `hero_slides_schedule_order` CHECK (`startsAt` IS NULL OR `endsAt` IS NULL OR `endsAt` > `startsAt`);
ALTER TABLE `flash_sales` ADD CONSTRAINT `flash_sales_schedule_order` CHECK (`endsAt` > `startsAt`);
ALTER TABLE `flash_sale_items`
    ADD CONSTRAINT `flash_sale_items_sale_price_non_negative` CHECK (`salePrice` >= 0),
    ADD CONSTRAINT `flash_sale_items_quantity_positive` CHECK (`quantityLimit` > 0),
    ADD CONSTRAINT `flash_sale_items_sold_non_negative` CHECK (`soldCount` >= 0);
ALTER TABLE `testimonials` ADD CONSTRAINT `testimonials_rating_range` CHECK (`rating` BETWEEN 1 AND 5);
