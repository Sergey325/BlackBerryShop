ALTER TABLE "Order" ADD COLUMN "prepaymentAmount" DOUBLE PRECISION;

-- Storefront COD orders have always stored the prepayment in "totalAmount".
UPDATE "Order"
SET "prepaymentAmount" = "totalAmount"
WHERE "paymentMethod" = 'CASH_ON_DELIVERY';
