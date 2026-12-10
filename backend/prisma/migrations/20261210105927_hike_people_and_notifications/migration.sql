-- CreateEnum
CREATE TYPE "hike_notification_stage" AS ENUM ('overdue_2_hours', 'overdue_3_hours', 'overdue_4_hours', 'overdue_5_hours', 'overdue_6_hours', 'returned');

-- AlterTable
ALTER TABLE "hike" ADD COLUMN     "party_size" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "hike_people" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "surname" TEXT NOT NULL,
    "phone" TEXT,
    "hike_id" UUID NOT NULL,

    CONSTRAINT "hike_people_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hike_notification" (
    "notification_id" UUID NOT NULL,
    "stage" "hike_notification_stage" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "email_sent_at" TIMESTAMPTZ(6),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "hike_id" UUID NOT NULL,

    CONSTRAINT "hike_notification_pkey" PRIMARY KEY ("notification_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hike_notification_hike_id_stage_key" ON "hike_notification"("hike_id", "stage");

-- AddForeignKey
ALTER TABLE "hike_people" ADD CONSTRAINT "hike_people_hike_id_fkey" FOREIGN KEY ("hike_id") REFERENCES "hike"("hike_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hike_notification" ADD CONSTRAINT "hike_notification_hike_id_fkey" FOREIGN KEY ("hike_id") REFERENCES "hike"("hike_id") ON DELETE CASCADE ON UPDATE CASCADE;
