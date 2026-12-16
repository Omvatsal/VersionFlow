ALTER TABLE "github_installations" ADD COLUMN "owner_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "github_installations" ADD CONSTRAINT "github_installations_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "github_installation_owner_idx" ON "github_installations" USING btree ("owner_user_id");
