CREATE TABLE `organizations` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `legacyOwnerId` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `organization_members` (
    `organizationId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `role` ENUM('OWNER', 'MANAGER', 'FINANCE', 'MARKETING') NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `addedById` VARCHAR(191) NULL,

    PRIMARY KEY (`organizationId`, `userId`),
    INDEX `organization_members_userId_idx` (`userId`),
    INDEX `organization_members_addedById_idx` (`addedById`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `events` ADD COLUMN `organizationId` VARCHAR(191) NULL;

-- Giữ ánh xạ theo ID người tạo để xử lý cả các tài khoản trùng tên.
INSERT INTO `organizations` (`id`, `name`, `updatedAt`, `legacyOwnerId`)
SELECT UUID(), LEFT(u.`fullName`, 120), CURRENT_TIMESTAMP(3), u.`id`
FROM `users` u
WHERE u.`role` = 'ORGANIZER'
   OR EXISTS (SELECT 1 FROM `events` e WHERE e.`organizerId` = u.`id`);

INSERT INTO `organization_members` (`organizationId`, `userId`, `role`)
SELECT `id`, `legacyOwnerId`, 'OWNER' FROM `organizations`;

UPDATE `events` e
JOIN `organization_members` m ON e.`organizerId` = m.`userId`
SET e.`organizationId` = m.`organizationId`;

ALTER TABLE `organizations` DROP COLUMN `legacyOwnerId`;
ALTER TABLE `events` MODIFY COLUMN `organizationId` VARCHAR(191) NOT NULL;
CREATE INDEX `events_organizationId_idx` ON `events` (`organizationId`);

ALTER TABLE `organization_members` ADD CONSTRAINT `organization_members_organizationId_fkey`
    FOREIGN KEY (`organizationId`) REFERENCES `organizations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `organization_members` ADD CONSTRAINT `organization_members_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `organization_members` ADD CONSTRAINT `organization_members_addedById_fkey`
    FOREIGN KEY (`addedById`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `events` ADD CONSTRAINT `events_organizationId_fkey`
    FOREIGN KEY (`organizationId`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
