ALTER TABLE `chat_messages` ADD `parts` text;--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `turn_id` text;--> statement-breakpoint
CREATE TABLE `chat_history_state` (
	`user_id` text PRIMARY KEY NOT NULL,
	`generation` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `chat_history_state_generation_idx` ON `chat_history_state` (`generation`);
