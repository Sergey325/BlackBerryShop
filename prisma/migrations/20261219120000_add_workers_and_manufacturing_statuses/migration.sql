-- Rename instead of drop/recreate so existing PROCESSING orders become MANUFACTURING.
ALTER TYPE "OrderStatus" RENAME VALUE 'PROCESSING' TO 'MANUFACTURING';
ALTER TYPE "OrderStatus" ADD VALUE 'PACKED' AFTER 'MANUFACTURING';

-- CreateTable
CREATE TABLE "Worker" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Worker_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Product" ADD COLUMN "manufacturingPrice" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN "manufacturingPrice" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "workerId" INTEGER,
ADD COLUMN "workerAssignedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Order_workerId_idx" ON "Order"("workerId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE SET NULL ON UPDATE CASCADE;
