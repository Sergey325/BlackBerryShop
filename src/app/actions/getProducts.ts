"use server";

import prisma from "@/app/lib/prisma";
import {Prisma} from "@prisma/client";
import {unstable_cache} from "next/cache";
import {isProductColorAvailable} from "@/app/utils/productColorAvailability";
import {getDefaultColorIds} from "@/app/lib/defaultProductColor";
import type {
    IHomeProduct,
    IProductCardData,
    IProductCardColor,
    IProductSearchResult,
    IProductsParams,
} from "@/app/types";

const PRODUCTS_CACHE_SECONDS = 86400;

interface IProductSearchRow extends IProductSearchResult {
    score: number;
}

function normalizeValues(values?: string[]): string[] | undefined {
    if (!values?.length) return undefined;

    const normalized: string[] = Array.from(
        new Set(values.map((value: string): string => value.trim()).filter(Boolean))
    ).sort();

    return normalized.length ? normalized : undefined;
}

function normalizePrice(value?: string): string | undefined {
    if (!value?.trim()) return undefined;

    const parsed: number = Number(value);

    return Number.isFinite(parsed) ? parsed.toString() : undefined;
}

function normalizeProductsParams(params: IProductsParams): IProductsParams {
    const sorting: IProductsParams["sorting"] = ["asc", "desc", "newest"]
        .includes(params.sorting ?? "")
        ? params.sorting
        : undefined;

    return {
        title: params.title?.trim() || undefined,
        category: params.category?.trim() || undefined,
        sorting,
        priceMin: normalizePrice(params.priceMin),
        priceMax: normalizePrice(params.priceMax),
        size: normalizeValues(params.size),
        material: normalizeValues(params.material),
        color: normalizeValues(params.color),
    };
}

async function queryProducts(
    params: IProductsParams,
    bestSellersOnly: boolean
): Promise<IProductCardData[]> {
        const {title, category, sorting, priceMin, priceMax, size, material, color} = params;

        const where: Prisma.ProductWhereInput = {};

        const searchedProducts = title ? await prisma.$queryRaw<{ id: number; score: number }[]>`
            SELECT
                id,
                GREATEST(
                    similarity(name, ${title}),
                    CASE
                        WHEN name ILIKE ${"%" + title + "%"} THEN 1
                        ELSE 0
                    END
                ) AS score
            FROM "Product"
            WHERE
                name ILIKE ${"%" + title + "%"}
                OR similarity(name, ${title}) > 0.15
            ORDER BY score DESC
            LIMIT 100
        ` : null;

        if (material?.length) {
            where.material = {
                name: {
                    in: material,
                },
            };
        }

        if (size?.length || color?.length) {
            where.colors = {
                some: {
                    ...(color?.length && {
                        filterColors: {
                            some: {
                                catalogColor: {
                                    code: {
                                        in: color,
                                    },
                                },
                            },
                        },
                    }),
                    ...(size?.length && {
                        sizes: {
                            some: {
                                size: {
                                    in: size,
                                },
                                available: true,
                            },
                        },
                    }),
                },
            };
        }

        if (bestSellersOnly) {
            where.colors = {
                some: {
                    isBestSeller: true,
                },
            };
        }

        if (category) {
            where.category = {
                slug: category,
            };
        }

        if (priceMin || priceMax) {
            where.price = {
                ...(priceMin && { gte: Number(priceMin) }),
                ...(priceMax && { lte: Number(priceMax) }),
            };
        }

        let orderBy: Prisma.ProductOrderByWithRelationInput | Prisma.ProductOrderByWithRelationInput[] | undefined = [
            {position: "asc"},
            {id: "asc"},
        ];

        if (searchedProducts) {
            where.id = {
                in: searchedProducts.map(p => p.id),
            };
        }

        switch (sorting) {
            case "asc":
                orderBy = { price: "asc" };
                break;

            case "desc":
                orderBy = { price: "desc" };
                break;

            case "newest":
                orderBy = { createdAt: "desc" };
                break;

            default:
                orderBy = searchedProducts
                    ? undefined
                    : [{ position: "asc" }, { id: "asc" }];
        }

        const products = await prisma.product.findMany({
            where,
            orderBy,
            select: {
                id: true,
                name: true,
                slug: true,
                price: true,
                discount: true,
                colors: {
                    ...(bestSellersOnly && {where: {isBestSeller: true}}),
                    orderBy: [{position: "asc"}, {id: "asc"}],
                    select: {
                        id: true,
                        color: true,
                        colorName: true,
                        isBestSeller: true,
                        filterColors: {
                            select: {
                                catalogColor: {
                                    select: {code: true, name: true, hex: true},
                                },
                            },
                        },
                        images: {
                            orderBy: {order: "asc"},
                            take: 1,
                            select: {url: true},
                        },
                        sizes: {
                            select: {
                                id: true,
                                size: true,
                                quantity: true,
                                available: true,
                                productColorId: true,
                            },
                        },
                    },
                },
                material: {select: {name: true}},
                category: {
                    select: {slug: true, season: true, isDecoration: true},
                },
                _count: {
                    select: {
                        relatedTo: true,
                        colors: true,
                    },
                },
            },
        });

        const bestSellerRankByProductId: Map<number, {
            bestSellerColorCount: number;
            colorCount: number;
        }> = new Map(
            products.map((product) => [
                product.id,
                {
                    bestSellerColorCount: product.colors.filter(
                        (productColor): boolean => productColor.isBestSeller
                    ).length,
                    colorCount: product._count.colors,
                },
            ])
        );

        const productsWithRelationFlags = products.map((product) => {
            const {_count, ...productData} = product;

            return {
                ...productData,
                hasRelatedProducts: _count.relatedTo > 0,
                // Unfiltered colors are ordered by position, so colors[0] is the product page default.
                defaultColorId: bestSellersOnly ? undefined : productData.colors[0]?.id,
            };
        });

        if (title && !sorting) {
            const orderMap = new Map(
                searchedProducts!.map((item, index) => [
                    item.id,
                    index
                ])
            );

            productsWithRelationFlags.sort(
                (a, b) =>
                    (orderMap.get(a.id) ?? 999) -
                    (orderMap.get(b.id) ?? 999)
            );
        }

        else if (!sorting) {
            const defaultOrderByProductId: Map<number, number> = new Map(
                productsWithRelationFlags.map((product, index): [number, number] => [
                    product.id,
                    index,
                ])
            );

            productsWithRelationFlags.sort((a, b): number => {
                const aRank = bestSellerRankByProductId.get(a.id)!;
                const bRank = bestSellerRankByProductId.get(b.id)!;
                const percentageComparison: number =
                    bRank.bestSellerColorCount * aRank.colorCount -
                    aRank.bestSellerColorCount * bRank.colorCount;

                if (percentageComparison !== 0) return percentageComparison;

                const countComparison: number =
                    bRank.bestSellerColorCount - aRank.bestSellerColorCount;

                if (countComparison !== 0) return countComparison;

                return defaultOrderByProductId.get(a.id)! - defaultOrderByProductId.get(b.id)!;
            });
        }

        return productsWithRelationFlags.sort((a, b) =>
            Number(b.colors.some(isProductColorAvailable)) -
            Number(a.colors.some(isProductColorAvailable))
        );
}

const getCachedProducts = unstable_cache(
    queryProducts,
    ["storefront-products-v5"],
    {
        revalidate: PRODUCTS_CACHE_SECONDS,
        tags: ["products"],
    }
);

const homeBestSellerProductSelect = {
    id: true,
    name: true,
    slug: true,
    price: true,
    discount: true,
    category: {
        select: {
            slug: true,
            season: true,
            isDecoration: true,
        },
    },
    colors: {
        where: {
            isBestSeller: true,
        },
        orderBy: [{position: "asc"}, {id: "asc"}],
        select: {
            id: true,
            color: true,
            colorName: true,
            isBestSeller: true,
            images: {
                orderBy: {
                    order: "asc",
                },
                take: 1,
                select: {
                    url: true,
                },
            },
            sizes: {
                select: {
                    id: true,
                    size: true,
                    quantity: true,
                    available: true,
                    productColorId: true,
                },
            },
        },
    },
    _count: {
        select: {
            relatedTo: true,
            colors: true,
        },
    },
} satisfies Prisma.ProductSelect;

type HomeBestSellerProductRow = Prisma.ProductGetPayload<{
    select: typeof homeBestSellerProductSelect;
}>;

async function queryHomeBestSellerProducts(): Promise<IHomeProduct[]> {
    const rows: HomeBestSellerProductRow[] = await prisma.product.findMany({
        where: {
            colors: {
                some: {
                    isBestSeller: true,
                },
            },
        },
        orderBy: [{position: "asc"}, {id: "asc"}],
        select: homeBestSellerProductSelect,
    });

    // Best-seller cards show only best-seller colors, so the default color is loaded separately.
    const defaultColorIds = await getDefaultColorIds(rows.map(row => row.id));
    const defaultOrderByProductId: Map<number, number> = new Map(
        rows.map((row: HomeBestSellerProductRow, index: number): [number, number] => [
            row.id,
            index,
        ])
    );
    const rankByProductId: Map<number, {
        bestSellerColorCount: number;
        colorCount: number;
    }> = new Map(
        rows.map((row: HomeBestSellerProductRow) => [
            row.id,
            {
                bestSellerColorCount: row.colors.length,
                colorCount: row._count.colors,
            },
        ])
    );
    const products: IHomeProduct[] = rows.map((row: HomeBestSellerProductRow): IHomeProduct => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        price: row.price,
        discount: row.discount,
        hasRelatedProducts: row._count.relatedTo > 0,
        material: null,
        category: row.category,
        colors: row.colors.map((color): IProductCardColor => ({
            ...color,
            filterColors: [],
        })),
        defaultColorId: defaultColorIds.get(row.id),
    }));

    return products.sort((a: IHomeProduct, b: IHomeProduct): number => {
        const availabilityComparison =
            Number(b.colors.some(isProductColorAvailable)) -
            Number(a.colors.some(isProductColorAvailable));

        if (availabilityComparison !== 0) return availabilityComparison;

        const aRank = rankByProductId.get(a.id)!;
        const bRank = rankByProductId.get(b.id)!;
        const percentageComparison: number =
            bRank.bestSellerColorCount * aRank.colorCount -
            aRank.bestSellerColorCount * bRank.colorCount;

        if (percentageComparison !== 0) return percentageComparison;

        const countComparison: number =
            bRank.bestSellerColorCount - aRank.bestSellerColorCount;

        if (countComparison !== 0) return countComparison;

        return defaultOrderByProductId.get(a.id)! - defaultOrderByProductId.get(b.id)!;
    });
}

const getCachedHomeBestSellerProducts = unstable_cache(
    queryHomeBestSellerProducts,
    ["storefront-home-best-sellers-v3"],
    {
        revalidate: PRODUCTS_CACHE_SECONDS,
        tags: ["products"],
    }
);

export async function getProducts(params: IProductsParams = {}): Promise<IProductCardData[] | undefined> {
    try {
        return await getCachedProducts(normalizeProductsParams(params), false);
    } catch (error) {
        console.error("Failed to get products:", error);
    }
}

export async function getBestSellerProducts(): Promise<IHomeProduct[] | undefined> {
    try {
        return await getCachedHomeBestSellerProducts();
    } catch (error) {
        console.error("Failed to get best sellers:", error);
    }
}

export async function searchProducts(title: string): Promise<IProductSearchResult[]> {
    const normalizedTitle: string = title.trim().slice(0, 100);

    if (normalizedTitle.length < 2) return [];

    const titlePattern: string = `%${normalizedTitle}%`;
    const rows: IProductSearchRow[] = await prisma.$queryRaw<IProductSearchRow[]>`
        SELECT
            product.id,
            product.name,
            product.slug,
            product.price,
            category.slug AS "categorySlug",
            (
                SELECT image.url
                FROM "ProductColor" AS product_color
                INNER JOIN "ProductImage" AS image
                    ON image."productColorId" = product_color.id
                WHERE product_color."productId" = product.id
                ORDER BY product_color.position ASC,
                         product_color.id ASC,
                         image."order" ASC,
                         image.id ASC
                LIMIT 1
            ) AS "imageUrl",
            (
                SELECT COUNT(*)::integer
                FROM "ProductColor" AS product_color
                WHERE product_color."productId" = product.id
            ) AS "colorCount",
            GREATEST(
                similarity(product.name, ${normalizedTitle}),
                CASE WHEN product.name ILIKE ${titlePattern} THEN 1 ELSE 0 END
            ) AS score
        FROM "Product" AS product
        LEFT JOIN "Category" AS category ON category.id = product."categoryId"
        WHERE product.name ILIKE ${titlePattern}
           OR similarity(product.name, ${normalizedTitle}) > 0.15
        ORDER BY score DESC, product.id ASC
        LIMIT 12
    `;

    return rows.map((row: IProductSearchRow): IProductSearchResult => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        price: row.price,
        categorySlug: row.categorySlug,
        imageUrl: row.imageUrl,
        colorCount: row.colorCount,
    }));
}
