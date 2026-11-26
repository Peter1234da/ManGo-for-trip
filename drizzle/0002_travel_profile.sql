CREATE TABLE `travel_profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`entries` text NOT NULL,
	`revision` integer NOT NULL,
	`updated_at` text NOT NULL
);
