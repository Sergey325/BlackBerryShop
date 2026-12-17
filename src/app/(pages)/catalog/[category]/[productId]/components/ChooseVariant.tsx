"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type {IProductDetailColor, IProductWithRelated} from "@/app/types";
import {calculatePriceWithDiscount} from "@/app/utils/getTotalPrice";
import Counter from "@/app/components/reusable/Counter";
import Button from "@/app/components/reusable/Button";
import useCartModal from "@/app/hooks/useCartModal";
import {createProductSelection, useCartStore} from "@/app/hooks/useCartStore";
import useSizesModal from "@/app/hooks/useSizesModal";
import toast from "react-hot-toast";
import {optimizeCloudinaryUrl} from "@/app/utils/optimizeCloudinaryImage";
import CheckBox from "@/app/components/reusable/CheckBox";
import {trackMetaEvent} from "@/app/lib/analytics/meta";
import {FaFire} from "react-icons/fa";
import {isProductSizeAvailable, sortColorsByAvailability} from "@/app/utils/productColorAvailability";
import ToolTip from "@/app/components/reusable/ToolTip";
import {BsQuestionCircle} from "react-icons/bs";
import {buildCatalogItemId} from "@/app/lib/catalogItemId";

type Props = {
    product: IProductWithRelated;
    selectedProductColor: IProductDetailColor;
    hasLining: boolean;
    isAvailable: boolean;
    liningPrice: number;
};

const ChooseVariant = ({ product, selectedProductColor, hasLining, isAvailable, liningPrice }: Props) => {
    const params = useSearchParams();

    const sizesModal = useSizesModal()

    const includeLining: boolean = hasLining && params.get("lining") === "true";

    const basePrice: number = product.price + (includeLining ? liningPrice : 0);
    const discountedPrice: number = calculatePriceWithDiscount(basePrice, product.discount ?? 0, includeLining ? liningPrice : 0);

    // Размер зависит от выбранного цвета
    const selectedSize = params.get("size") ?? "";
    const needsSizeSelection = !selectedSize && selectedProductColor.sizes.length > 1;
    const colorIdFromUrl = params.get("colorId");
    const searchParamsString = params.toString();

    const cartModal = useCartModal();
    const cart = useCartStore();
    const [count, setCount] = useState(1);

    const selectedSizeObj = selectedProductColor.sizes.find(
        (s) => s.size === selectedSize
    ) ?? (selectedProductColor.sizes.length === 1 ? selectedProductColor.sizes[0] : undefined);
    const effectiveSelectedSize: string = selectedSizeObj?.size ?? selectedSize;
    const selectedSizeAvailable: boolean = selectedSizeObj
        ? isProductSizeAvailable(selectedSizeObj)
        : false;
    const existingCartQuantity: number = useMemo((): number => {
        return cart.items
            .filter(item =>
                item.productColorId === selectedProductColor.id
                && item.size === effectiveSelectedSize
            )
            .reduce((total: number, item): number => total + item.quantity, 0);
    }, [cart.items, effectiveSelectedSize, selectedProductColor.id]);
    const maximumToAdd: number | null | undefined = selectedSizeObj?.quantity === null
        ? null
        : selectedSizeObj?.quantity === undefined
            ? undefined
            : Math.max(0, selectedSizeObj.quantity - existingCartQuantity);

    const sortedColors: IProductDetailColor[] = useMemo(
        (): IProductDetailColor[] => sortColorsByAvailability(product.colors),
        [product.colors],
    );

    useEffect(() => {
        // product.colors[0] is the canonical default (see getProductById); product
        // cards link to it without a colorId for a clean URL, so a missing colorId
        // that already resolves to the default color needs no correction here.
        const isCleanDefaultUrl = colorIdFromUrl === null && selectedProductColor.id === product.colors[0]?.id;
        if ((isCleanDefaultUrl || colorIdFromUrl === String(selectedProductColor.id)) && !params.has("color")) return;

        const qs = new URLSearchParams(window.location.search);
        qs.set("colorId", String(selectedProductColor.id));
        qs.delete("color");
        // Selection is computed on the client from product.colors; no RSC navigation is needed.
        window.history.replaceState(null, "", `?${qs.toString()}${window.location.hash}`);
    }, [colorIdFromUrl, params, searchParamsString, selectedProductColor.id, product.colors]);

    const handleColorChange = (colorItem: IProductDetailColor) => {
        setCount(1);
        const qs = new URLSearchParams(window.location.search);
        qs.set("colorId", String(colorItem.id));
        qs.delete("color");
        qs.delete("size");
        window.history.replaceState(null, "", `?${qs.toString()}${window.location.hash}`);
    };

    const handleSizeChange = (size: string) => {
        setCount(1);
        const qs = new URLSearchParams(window.location.search);
        qs.set("size", size);
        window.history.replaceState(null, "", `?${qs.toString()}${window.location.hash}`);
    };

    const handleLiningChange = (checked: boolean) => {
        const qs = new URLSearchParams(window.location.search);
        if (checked) qs.set("lining", "true");
        else qs.delete("lining");
        window.history.replaceState(null, "", `?${qs.toString()}${window.location.hash}`);
    };

    const showSizeSelectionToast = () => {
        toast("Спочатку виберіть розмір", {
            icon: "⚠️",
            id: "select-product-size",
        });
    };

    const handleAddToCart = () => {
        if (needsSizeSelection) {
            showSizeSelectionToast();
            return
        }
        else if (!selectedSizeObj || !selectedSizeAvailable) {
            toast.error("Цього варіанта вже немає в наявності");
            return;
        }
        else if (maximumToAdd !== null && maximumToAdd !== undefined && count > maximumToAdd) {
            setCount(Math.max(1, maximumToAdd));
            toast.error("Обрана кількість недоступна. Кількість скориговано");
            return;
        }

        cart.addItem({
            ...createProductSelection(
                product,
                product.colors.findIndex(
                    c => c.id === selectedProductColor.id
                )
            ),
            productName: includeLining ? `${product.name} з підкладкою` : product.name,
            price: basePrice,
            liningPrice: includeLining ? liningPrice : 0,
            quantity: count,
            size: !selectedSize && selectedProductColor.sizes.length === 1 ? selectedProductColor.sizes[0].size : selectedSize,
            isDecoration: product.category?.isDecoration || false,
            lining: includeLining,
        });
        cartModal.onOpen();

        trackMetaEvent("AddToCart", {
            content_ids: [buildCatalogItemId(product.id, selectedProductColor.id, selectedSizeObj.id)],
            content_name: product.name,
            content_type: "product",
            value: discountedPrice,
            currency: "UAH",
            color: selectedProductColor.colorName,
            size: effectiveSelectedSize,
        });
    }

    return (
        <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="text-zinc-600">Виберіть колір:</span>
                <span className="font-semibold text-zinc-900">
                    {selectedProductColor.colorName}
                </span>
                {selectedProductColor.isBestSeller && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 text-xs font-medium text-orange-700 ring-1 ring-inset ring-orange-200">
                        <FaFire
                            aria-hidden="true"
                            className="size-3 text-orange-500 motion-safe:animate-pulse"
                        />
                        Хіт продажу
                    </span>
                )}
            </div>

            <div className="flex mt-2 gap-4">
                <div className="flex flex-wrap gap-1.5">
                    {sortedColors.map((c) => (
                        <div
                            key={c.id}
                            onClick={() => handleColorChange(c)}
                            className="border rounded-xl overflow-hidden cursor-pointer relative size-18"
                            style={{
                                borderWidth: selectedProductColor.id === c.id ? "2px" : "1px",
                                borderColor: selectedProductColor.id === c.id ? "#823D9A" : "#000000",
                            }}>
                            {c.isBestSeller && (
                                <span
                                    title="Бестселер"
                                    aria-label="Бестселер"
                                    className="pointer-events-none absolute right-0.5 top-0.5 z-10 flex size-6 items-center justify-center rounded-full bg-white/90 shadow-md border border-orange-200"
                                >
                                    <FaFire className="size-4 text-orange-500 drop-shadow-[0_1px_1px_rgba(220,38,38,0.35)] motion-safe:animate-pulse" />
                                </span>
                            )}
                            <span
                                aria-hidden="true"
                                className="absolute inset-0 bg-cover bg-center transition hover:scale-110"
                                style={{backgroundImage: `url("${optimizeCloudinaryUrl(c.images[0].url, 140)}")`}}
                            />
                        </div>
                    ))}
                </div>
            </div>

            {
                selectedProductColor.sizes.length > 1 &&
                <div className="mt-auto">
                    <div className="flex justify-between text-sm font-medium text-zinc-600 mt-6">
                        <p>Виберіть розмір:</p>
                        {
                            product.category?.sizeGuideImage &&
                            <button
                                title={"Розмірна сітка"}
                                className="text-sm text-primary font-medium underline decoration-[1.5px] cursor-pointer"
                                onClick={() => sizesModal.onOpen(product.category?.sizeGuideImage || "")}
                            >
                                Розмірна сітка
                            </button>
                        }
                    </div>

                    <div className="flex gap-2 mt-2 flex-wrap">
                        {selectedProductColor.sizes.map((s) => (
                            <div
                                key={s.id}
                                style={{
                                    borderColor: "#454649",
                                    color: selectedSize === s.size ? "#823D9A" : "#454649",
                                    opacity: isProductSizeAvailable(s) ? 1 : 0.4,
                                    cursor: isProductSizeAvailable(s) ? "pointer" : "not-allowed",
                                }}
                                className="
                                    relative rounded-lg border
                                    py-0.5 px-4 font-medium select-none
                                    text-sm sm:text-base
                                    transition-[color,opacity] duration-200
                                "
                                onClick={() =>
                                    isProductSizeAvailable(s) && handleSizeChange(s.size)
                                }
                            >
                                <span
                                    aria-hidden
                                    className={`
                                        pointer-events-none absolute inset-[-1px]
                                        rounded-lg border-2 border-[#823D9A]
                                        transition-opacity duration-200 ease-out
                                        ${selectedSize === s.size ? "opacity-100" : "opacity-0"}
                                    `}
                                />
                                {s.size}
                            </div>
                        ))}
                    </div>
                </div>
            }
            {
                hasLining &&
                <div className="mt-5">
                    <div className="flex gap-2 mb-3 items-center">
                        <CheckBox
                            label="Додати підкладку"
                            colorOnChecked={"text-primary"}
                            checked={includeLining}
                            onChange={handleLiningChange}
                        />
                        <ToolTip label="М’яка підкладка з мікрофлісу добре зігріває в холодну погоду. Вона легка, ніжна до шкіри та допомагає зберігати тепло, не обтяжуючи виріб.">
                            <BsQuestionCircle  className="size-5 text-neutral-700 cursor-pointer hover:text-primary transition-colors"/>
                        </ToolTip>
                    </div>
                    <hr className="text-gray-300 -mx-4 mt-2"/>
                </div>
            }

            <div
                style={{
                    marginTop:
                        !hasLining && selectedProductColor.sizes.length <= 1
                            ? "auto"
                            : selectedProductColor.sizes.length > 1
                                ? "8px"
                                : "24px",
                }}
                className="flex min-w-0 flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between sm:justify-normal gap-2 sm:gap-5">

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <div className="flex gap-1.5 items-center whitespace-nowrap">
                            <span className="text-2xl lg:text-[36px] font-medium">
                                {discountedPrice}
                            </span>
                            <span className="text-[13px] lg:text-base lg:pt-1 self-start font-medium">грн</span>
                        </div>
                        {product.discount > 0 && (
                            <div className="flex flex-col items-start whitespace-nowrap">
                                <span className="text-lg md:text-xl text-red-500 font-semibold">-{product.discount}%</span>
                                <span className="text-sm md:text-base text-gray-400 line-through">
                                    {basePrice} грн
                                </span>
                            </div>
                        )}
                    </div>
                    <div className="shrink-0">
                        <Counter
                            initialNumber={count}
                            max={maximumToAdd === 0 ? 1 : maximumToAdd}
                            disabled={!selectedSizeAvailable || maximumToAdd === 0}
                            onDisabledClick={needsSizeSelection ? showSizeSelectionToast : undefined}
                            onChange={setCount}
                            onMaxReached={() => toast.error("Більше товару зараз немає в наявності")}
                        />
                    </div>
                </div>
                <div className="flex w-full">
                    <Button
                        label="Додати до кошика"
                        disabled={!isAvailable || maximumToAdd === 0}
                        onClick={() => handleAddToCart()}
                    />
                </div>
            </div>
        </>
    );
};

export default ChooseVariant;
