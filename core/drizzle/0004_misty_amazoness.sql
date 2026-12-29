ALTER TABLE `financial_accounts` ADD `balance_units` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `transactions` ADD `kind` text DEFAULT 'regular' NOT NULL;--> statement-breakpoint
ALTER TABLE `transactions` ADD `amount_units` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `transactions` SET `amount_units` = CAST(ROUND(CAST(`amount` AS REAL) * 10000) AS INTEGER);--> statement-breakpoint
UPDATE `financial_accounts` SET `balance_units` = CAST(ROUND(CAST(`balance` AS REAL) * 10000) AS INTEGER);--> statement-breakpoint
UPDATE `transactions` SET `kind` = 'transfer' WHERE `category_id` IN (SELECT `id` FROM `categories` WHERE `name` = 'transfer') AND (`description` LIKE 'Transfer to %' OR `description` LIKE 'Transfer from %');--> statement-breakpoint
CREATE INDEX `transactions_user_kind_idx` ON `transactions` (`user_id`, `kind`);
