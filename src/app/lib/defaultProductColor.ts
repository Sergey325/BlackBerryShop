import prisma from "@/app/lib/prisma";

// Without ?colorId the product page opens the first color by position (see getProductById).
// Cards link that color to the clean URL so internal links match the canonical tag.
export async function getDefaultColorIds(productIds: number[]) {
    if (!productIds.length) return new Map<number, number>();

    const colors = await prisma.productColor.findMany({
        where: {productId: {in: productIds}},
        orderBy: [{productId: "asc"}, {position: "asc"}, {id: "asc"}],
        distinct: ["productId"],
        select: {id: true, productId: true},
    });

    return new Map(colors.map(color => [color.productId, color.id]));
}
