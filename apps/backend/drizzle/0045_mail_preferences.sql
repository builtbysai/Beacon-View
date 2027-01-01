ALTER TABLE "users" ADD COLUMN "camera_added_mail" boolean;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "camera_removed_mail" boolean;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "member_removed_mail" boolean;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "guest_link_mail" boolean;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "drive_reminders" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "drive_restored" boolean DEFAULT true NOT NULL;