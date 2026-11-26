CREATE TABLE `trip_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`item_id` text NOT NULL,
	`author` text NOT NULL,
	`author_label` text NOT NULL,
	`content` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`trip_revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`withdrawn_at` text,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `trip_comments_trip_created` ON `trip_comments` (`trip_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `trip_votes` (
	`trip_id` text NOT NULL,
	`item_id` text NOT NULL,
	`user_id` text NOT NULL,
	`selected` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`trip_id`, `item_id`, `user_id`),
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE no action
);
