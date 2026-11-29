import {invalidateByTag} from "@vercel/functions";
import {revalidateTag} from "next/cache";
import prisma from "@/app/lib/prisma";

export const LOW_STOCK_LIMIT = 10;

type CatalogProduct = {id: number; category: {slug: string} | null};

async function refreshProductPages(products: CatalogProduct[], extraTags: string[] = []) {
    if (!products.length) return false;
    const tags = new Set(extraTags);
    for (const product of products) {
        tags.add(`storefront-product-${product.id}`);
        if (product.category) tags.add(`storefront-category-${product.category.slug}`);
    }
    revalidateTag("products", {expire: 0});
    await invalidateByTag([...tags]);
    return true;
}

export async function refreshStockPages(changedSizeIds: number[]) {
    const products = await prisma.product.findMany({
        where: {colors: {some: {sizes: {some: {
            id: {in: changedSizeIds},
            quantity: {lte: LOW_STOCK_LIMIT},
        }}}}},
        select: {id: true, category: {select: {slug: true}}},
    });
    return refreshProductPages(products);
}

export async function refreshEditedProduct(productId: number) {
    const product = await prisma.product.findUnique({
        where: {id: productId},
        select: {
            id: true,
            category: {select: {slug: true}},
            relatedFrom: {select: {fromProductId: true}},
        },
    });
    if (!product) return false;
    const tags = product.relatedFrom.map(({fromProductId}) => `storefront-product-${fromProductId}`);
    return refreshProductPages([product], tags);
}
