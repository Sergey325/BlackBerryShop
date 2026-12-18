import { NextResponse } from "next/server";
import prisma from "@/app/lib/prisma";
import {createTTN} from "@/app/lib/novaposhta";
import {notifyTelegramAdmins} from "@/app/lib/telegram";
import {hashSha256} from "@/app/lib/fbHash";
import * as Sentry from "@sentry/nextjs";
import {LOW_STOCK_LIMIT, refreshStockPages} from "@/app/lib/catalogRevalidation";
import {buildCatalogItemId} from "@/app/lib/catalogItemId";
import {fiscalizeInitialOrder} from "@/app/lib/orderFiscalization";
import {closeCheckboxShiftAfterLateReceipt, getCheckboxPaymentReceiptUrl} from "@/app/lib/checkbox";
import {verifyMonobankWebhook} from "@/app/lib/monobankWebhook";
import type {OrderStatus} from "@prisma/client";

export const runtime = "nodejs";

export async function POST(request: Request) {
    let orderId: number | undefined;
    let invoiceId: string | undefined;

    try {
        const rawBody: Buffer = Buffer.from(await request.arrayBuffer());
        if (!await verifyMonobankWebhook(rawBody, request.headers.get("x-sign"))) {
            return NextResponse.json({error: "Invalid webhook signature"}, {status: 401});
        }

        let body: unknown;
        try {
            body = JSON.parse(rawBody.toString("utf8"));
        } catch {
            return NextResponse.json({error: "Invalid JSON body"}, {status: 400});
        }

        if (!body || typeof body !== "object"
            || !("status" in body) || typeof body.status !== "string"
            || !("invoiceId" in body) || typeof body.invoiceId !== "string" || !body.invoiceId) {
            return NextResponse.json({error: "Invalid webhook body"}, {status: 400});
        }

        const { status } = body;

        invoiceId = body.invoiceId;

        // Маппинг статусов Monobank → наши статусы
        const statusMap: Partial<Record<string, OrderStatus>> = {
            success: "PAID",
            failure: "FAILED",
            reversed: "REFUNDED",
        };

        const newStatus = statusMap[status];
        if (!newStatus) {
            // console.log("Unknown status, skipping:", status);
            return NextResponse.json(null, { status: 200 });
        }



        const transactionResult = await prisma.$transaction(async (tx) => {
            const existingOrder = await tx.order.findUniqueOrThrow({
                where: {invoiceId},
                select: {
                    id: true,
                    promoCodeId: true,
                    isWholesale: true,
                    items: {
                        select: {
                            id: true,
                            productSizeId: true,
                            productId: true,
                            color: true,
                            colorCode: true,
                            colorName:true,
                            size: true,
                            quantity: true,
                        },
                    },
                },
            });
            let shouldCountPromoCode = false;
            const lowStockSizeIds: number[] = [];

            if (newStatus === "PAID") {
                const paidTransition = await tx.order.updateMany({
                    where: {
                        id: existingOrder.id,
                        paidAt: null,
                    },
                    data: {
                        status: "PAID",
                        paidAt: new Date(),
                    },
                });

                shouldCountPromoCode = paidTransition.count === 1;
                const requestedByProductSizeId = new Map<number, number>();

                for (const item of existingOrder.items) {
                    let productSizeId: number | null = item.productSizeId;

                    if (productSizeId === null && item.productId && item.color) {
                        const legacyMatches = await tx.productSize.findMany({
                            where: {
                                productColor: {
                                    productId: item.productId,
                                    color: item.color,
                                },
                                ...(item.size ? {size: item.size} : {}),
                            },
                            select: {id: true},
                            take: 2,
                        });

                        if (legacyMatches.length !== 1) {
                            throw new Error(`Order ${existingOrder.id} item has no resolvable productSizeId`);
                        }

                        productSizeId = legacyMatches[0].id;

                        await tx.orderItem.update({
                            where: {id: item.id},
                            data: {productSizeId},
                        });
                    }

                    if (shouldCountPromoCode && productSizeId) {
                        requestedByProductSizeId.set(
                            productSizeId,
                            (requestedByProductSizeId.get(productSizeId) ?? 0) + item.quantity
                        );
                    }
                }

                if (shouldCountPromoCode) {
                    for (const [productSizeId, requestedQuantity] of requestedByProductSizeId) {
                        const updated = await tx.$queryRaw<{quantity: number | null}[]>`
                            UPDATE "ProductSize"
                            SET
                                "quantity" = CASE
                                    WHEN "quantity" IS NULL THEN NULL
                                    ELSE "quantity" - ${requestedQuantity}
                                END,
                                "available" = CASE
                                    WHEN "quantity" IS NULL THEN "available"
                                    WHEN "quantity" - ${requestedQuantity} <= 0 THEN FALSE
                                    ELSE "available"
                                END
                            WHERE
                                "id" = ${productSizeId}
                                AND "available" = TRUE
                                AND ("quantity" IS NULL OR "quantity" >= ${requestedQuantity})
                            RETURNING "quantity"
                        `;

                        if (updated.length !== 1) {
                            throw new Error(
                                `Insufficient stock for productSize ${productSizeId} in paid order ${existingOrder.id}`
                            );
                        }
                        const remainingQuantity = updated[0].quantity;
                        if (requestedQuantity > 0 && remainingQuantity !== null && remainingQuantity <= LOW_STOCK_LIMIT) {
                            lowStockSizeIds.push(productSizeId);
                        }
                    }
                }

                if (!shouldCountPromoCode) {
                    await tx.order.update({
                        where: {id: existingOrder.id},
                        data: {status: "PAID"},
                    });
                }
            } else {
                await tx.order.update({
                    where: {id: existingOrder.id},
                    data: {status: newStatus},
                });
            }

            if (shouldCountPromoCode && existingOrder.promoCodeId !== null) {
                await tx.$executeRaw`
                    UPDATE "PromoCode"
                    SET
                        "usedCount" = "usedCount" + 1,
                        "isActive" = CASE
                            WHEN "maxUses" IS NOT NULL AND "usedCount" + 1 >= "maxUses" THEN FALSE
                            ELSE "isActive"
                        END,
                        "updatedAt" = NOW()
                    WHERE "id" = ${existingOrder.promoCodeId}
                `;
            }

            const order = await tx.order.findUniqueOrThrow({
                where: {id: existingOrder.id},
                include: {
                    items: {
                        include: {
                            productSize: {
                                select: {
                                    id: true,
                                    productColorId: true,
                                },
                            },
                        },
                    },
                },
            });

            return {
                order,
                firstPaidTransition: shouldCountPromoCode,
                lowStockSizeIds,
            };
        });

        type WebhookOrder = typeof transactionResult.order;
        type WebhookOrderItem = WebhookOrder["items"][number];
        type CompleteStorefrontOrderItem = Omit<
            WebhookOrderItem,
            "productId" | "color" | "imageUrl" | "productSize"
        > & {
            productId: number;
            color: string;
            imageUrl: string;
            productSize: {
                id: number;
                productColorId: number;
            };
        };
        type CompleteStorefrontOrder = Omit<
            WebhookOrder,
            | "firstName"
            | "lastName"
            | "phone"
            | "area"
            | "city"
            | "cityRef"
            | "warehouse"
            | "warehouseNumber"
            | "warehouseRef"
            | "items"
        > & {
            firstName: string;
            lastName: string;
            phone: string;
            area: string;
            city: string;
            cityRef: string;
            warehouse: string;
            warehouseNumber: number;
            warehouseRef: string;
            items: CompleteStorefrontOrderItem[];
        };

        function assertCompleteStorefrontOrder(
            storefrontOrder: WebhookOrder
        ): asserts storefrontOrder is CompleteStorefrontOrder {
            const requiredFields: Array<string | number | null> = [
                storefrontOrder.firstName,
                storefrontOrder.lastName,
                storefrontOrder.phone,
                storefrontOrder.area,
                storefrontOrder.city,
                storefrontOrder.cityRef,
                storefrontOrder.warehouse,
                storefrontOrder.warehouseNumber,
                storefrontOrder.warehouseRef,
            ];

            if (requiredFields.some((value: string | number | null): boolean => value === null)) {
                throw new Error(
                    `Storefront order ${storefrontOrder.id} has incomplete customer or delivery data`
                );
            }

            const invalidItem: WebhookOrderItem | undefined = storefrontOrder.items.find(
                (item: WebhookOrderItem): boolean =>
                    item.productId === null
                    || item.color === null
                    || item.imageUrl === null
                    || item.productSize === null
            );

            if (invalidItem) {
                throw new Error(
                    `Storefront order ${storefrontOrder.id}, item ${invalidItem.id} has incomplete product data`
                );
            }
        }

        const initialOrder = transactionResult.order;
        assertCompleteStorefrontOrder(initialOrder);

        let order: CompleteStorefrontOrder = initialOrder;

        if (transactionResult.lowStockSizeIds.length > 0) {
            try {
                await refreshStockPages(transactionResult.lowStockSizeIds);
            } catch (cacheError: unknown) {
                console.error("Failed to invalidate product cache", cacheError);

                Sentry.withScope((scope) => {
                    scope.setContext("order", {
                        orderId: order.id,
                        invoiceId,
                    });
                    scope.setTag("error_type", "product_cache_invalidation_failed");
                    Sentry.captureException(cacheError);
                });
            }
        }

        orderId = order.id;

        const prepaidAmount = order.totalAmount;

        const itemsTotal = order.items.reduce(
            (acc, item) => acc + item.price * item.quantity,
            0
        );

        const codAmount = Math.max(0, Math.round((itemsTotal - prepaidAmount) * 100) / 100);


        // Создаём ТТН только при успешной оплате
        if (newStatus === "PAID" && !order.ttnNumber) {
            try {
                const { ttnNumber, ttnRef } = await createTTN({
                    recipientFirstName:order.firstName,
                    recipientLastName: order.lastName,
                    recipientPhone: order.phone,
                    recipientCityRef: order.cityRef,
                    recipientWarehouseRef: order.warehouseRef,
                    serviceType: order.warehouse.includes("Відділення") ? "WarehouseWarehouse" : "WarehousePostomat",
                    cost: itemsTotal,
                    codAmount: order.paymentMethod === "MONOBANK" ? 0 : codAmount,
                    description: order.items.map(i => i.name).join(", "),
                });

                await prisma.order.update({
                    where: { id: order.id },
                    data: { ttnNumber, ttnRef },
                });

                order = {
                    ...order,
                    ttnNumber,
                    ttnRef,
                };

            } catch (ttnError) {
                console.error("Failed to create TTN for order", order.id, ttnError);

                Sentry.withScope((scope) => {
                    scope.setContext("order", {
                        orderId: order.id,
                        invoiceId: order.invoiceId,
                        status: order.status,
                    });

                    scope.setTag("error_type", "ttn_creation_failed");

                    Sentry.captureException(
                        new Error(`TTN creation failed for order ${order.id}`, { cause: ttnError }),
                    );
                });
            }
        }

        if (newStatus === "PAID" && transactionResult.firstPaidTransition && order.trafficSource === "FACEBOOK" && process.env.NEXT_PUBLIC_APP_ENV === "production") {
            // Purchase is sent server-side through Meta Conversions API.
            try {
                const purchaseContents: Array<{id: string; quantity: number}> = order.items.map((item) => {
                    return {
                        id: buildCatalogItemId(
                            item.productId,
                            item.productSize.productColorId,
                            item.productSize.id,
                        ),
                        quantity: item.quantity,
                    };
                });

                const fbResponse = await fetch(`https://graph.facebook.com/v20.0/${process.env.PIXEL_ID}/events`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        data: [{
                            event_name: 'Purchase',
                            event_time: Math.floor(Date.now() / 1000),
                            event_id: order.id,
                            action_source: 'website',
                            user_data: {
                                em: hashSha256(order.email),
                                ph: hashSha256(order.phone),
                                client_ip_address: order.clientIp ?? undefined,
                                client_user_agent: order.userAgent ?? undefined,
                                fbc: order.fbc ?? undefined,
                                fbp: order.fbp ?? undefined,
                            },
                            custom_data: {
                                currency: 'UAH',
                                value: itemsTotal,
                                content_ids: purchaseContents.map((item): string => item.id),
                                contents: purchaseContents,
                                content_type: 'product',
                            },
                        }],
                        access_token: process.env.FB_CAPI_ACCESS_TOKEN,
                    }),
                });

                const fbResponseBody: unknown = await fbResponse.json().catch(() => null);
                const fbResult = fbResponseBody && typeof fbResponseBody === "object"
                    ? fbResponseBody as Record<string, unknown>
                    : null;

                if (!fbResponse.ok || fbResult?.events_received !== 1) {
                    const fbApiError = fbResult?.error && typeof fbResult.error === "object"
                        ? fbResult.error as Record<string, unknown>
                        : null;
                    const details = [
                        `HTTP ${fbResponse.status}`,
                        typeof fbResult?.events_received === "number"
                            ? `events_received=${fbResult.events_received}` : null,
                        typeof fbApiError?.code === "number" ? `code=${fbApiError.code}` : null,
                        typeof fbApiError?.message === "string" ? fbApiError.message : null,
                        typeof fbApiError?.fbtrace_id === "string"
                            ? `fbtrace_id=${fbApiError.fbtrace_id}`
                            : typeof fbResult?.fbtrace_id === "string"
                                ? `fbtrace_id=${fbResult.fbtrace_id}` : null,
                    ].filter(Boolean).join(", ");

                    throw new Error(`Meta CAPI Purchase failed: ${details}`);
                }
            } catch (fbError) {
                Sentry.withScope((scope) => {
                    scope.setContext("order", {
                        orderId: order.id,
                    });

                    scope.setTag("error_type", "facebook_capi_failed");

                    Sentry.captureException(fbError);
                });
            }
        }

        if (newStatus === "PAID" && transactionResult.firstPaidTransition) {
            if (order.email !== process.env.EMAIL && order.email !== process.env.EMAIL2 && process.env.NEXT_PUBLIC_APP_ENV === "production") {
                try {
                    await notifyTelegramAdmins(
                        order,
                        getCheckboxPaymentReceiptUrl(order.publicToken),
                    );
                } catch (telegramError) {
                    Sentry.withScope((scope) => {
                        scope.setContext("order", {
                            orderId: order.id,
                        });

                        scope.setTag("error_type", "telegram_notification_failed");

                        Sentry.captureException(telegramError);
                    });
                }
            }
        }

        if (newStatus === "PAID") {
            try {
                const result = await fiscalizeInitialOrder(order.id);

                try {
                    await closeCheckboxShiftAfterLateReceipt(result);
                } catch (error: unknown) {
                    Sentry.captureException(error, {
                        tags: {error_type: "checkbox_shift_close_failed"},
                        extra: {orderId: order.id, receiptId: result.receiptId},
                    });
                }
            } catch (checkboxError: unknown) {
                Sentry.withScope((scope) => {
                    scope.setContext("order", {
                        orderId: order.id,
                        invoiceId: order.invoiceId,
                        paymentMethod: order.paymentMethod,
                        ttnNumber: order.ttnNumber,
                    });
                    scope.setTag("error_type", "checkbox_fiscalization_failed");
                    Sentry.captureException(checkboxError);
                });

                throw checkboxError;
            }
        }


        // console.log("Order updated:", updated.id, newStatus);

        return NextResponse.json(null, { status: 200 });
    } catch (error) {
        console.error(error);

        Sentry.withScope((scope) => {
            scope.setContext("webhook", {
                invoiceId,
                orderId,
            });

            Sentry.captureException(error);
        });

        return NextResponse.json(
            { error: "Server error" },
            { status: 500 }
        );
    }
}
