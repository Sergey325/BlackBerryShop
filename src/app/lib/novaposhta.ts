import "server-only";

const API_URL = "https://api.novaposhta.ua/v2.0/json/";
const API_KEY = process.env.NOVA_POSHTA_API_KEY!;
const MAX_DESCRIPTION_LENGTH = 100;
const RETRY_DELAYS_MS = [2000, 5000];

async function postToNovaPoshta(body: unknown) {
    for (let attempt = 0; ; attempt++) {
        try {
            const res = await fetch(API_URL, {
                method: "POST",
                body: JSON.stringify(body),
            });
            return await res.json();
        } catch (error: unknown) {
            const cause = error instanceof Error ? error.cause : undefined;
            const isConnectTimeout = !!cause && typeof cause === "object" && "code" in cause
                && cause.code === "UND_ERR_CONNECT_TIMEOUT";

            // Retry only when the connection was never established: the request did not reach
            // Nova Poshta, so a retry cannot create a duplicate TTN.
            if (!isConnectTimeout || attempt >= RETRY_DELAYS_MS.length) {
                throw error;
            }

            await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
        }
    }
}

async function getOrCreateRecipient({
    firstName,
    lastName,
    phone,
    cityRef,
}: {
    firstName: string;
    lastName: string;
    phone: string;
    cityRef: string;
}) {
    const data = await postToNovaPoshta({
        apiKey: API_KEY,
        modelName: "Counterparty",
        calledMethod: "save",
        methodProperties: {
            FirstName: firstName,
            LastName: lastName,
            Phone: phone,
            CityRef: cityRef,
            CounterpartyType: "PrivatePerson",
            CounterpartyProperty: "Recipient",
        },
    });

    if (!data.success) {
        console.error("Counterparty creation error:", data.errors);
        throw new Error(data.errors?.[0] || "Не вдалося створити отримувача");
    }

    return {
        recipientRef: data.data[0].Ref,
        contactRecipientRef: data.data[0].ContactPerson.data[0].Ref,
    };
}

export async function createTTN({
    recipientFirstName,
    recipientLastName,
    recipientPhone,
    recipientCityRef,
    recipientWarehouseRef,
    cost,
    codAmount,
    serviceType,
    description,
}: {
    recipientFirstName: string;
    recipientLastName: string;
    recipientPhone: string;
    recipientCityRef: string;
    recipientWarehouseRef: string;
    cost: number;
    codAmount: number;
    serviceType: string;
    description: string;
}) {
    // console.log("[createTTN] called with:", {
    //     recipientFirstName,
    //     recipientLastName,
    //     recipientPhone,
    //     recipientCityRef,
    //     recipientWarehouseNumber,
    //     cost,
    //     serviceType,
    //     description,
    // });

    const senderWarehouseRef: string | undefined =
        process.env.NOVA_POSHTA_SENDER_WAREHOUSE_REF;

    if (!senderWarehouseRef) {
        throw new Error("NOVA_POSHTA_SENDER_WAREHOUSE_REF is not configured");
    }
    // console.log("[createTTN] senderWarehouseRef:", senderWarehouseRef);

    // const recipientWarehouseRef = await getWarehouseRef(
    //     recipientCityRef,
    //     recipientWarehouseNumber
    // );
    // console.log("[createTTN] recipientWarehouseRef:", recipientWarehouseRef);

    const { recipientRef, contactRecipientRef } = await getOrCreateRecipient({
        firstName: recipientFirstName,
        lastName: recipientLastName,
        phone: recipientPhone,
        cityRef: recipientCityRef,
    });
    // console.log("[createTTN] recipientRef:", recipientRef, "contactRecipientRef:", contactRecipientRef);

    const fullDescription = Array.from(`Одяг: ${description}`);
    const shipmentDescription = fullDescription.length <= MAX_DESCRIPTION_LENGTH
        ? fullDescription.join("")
        : `${fullDescription.slice(0, MAX_DESCRIPTION_LENGTH - 3).join("").trimEnd().replace(/,$/, "")}...`;

    const payload = {
        apiKey: API_KEY,
        modelName: "InternetDocument",
        calledMethod: "save",
        methodProperties: {
            CitySender: process.env.NOVA_POSHTA_SENDER_CITY_REF,
            Sender: process.env.NOVA_POSHTA_SENDER_REF,
            SenderAddress: senderWarehouseRef,
            ContactSender: process.env.NOVA_POSHTA_CONTACT_SENDER_REF,
            SendersPhone: process.env.NOVA_POSHTA_SENDER_PHONE,

            CityRecipient: recipientCityRef,
            Recipient: recipientRef,
            RecipientAddress: recipientWarehouseRef,
            ContactRecipient: contactRecipientRef,
            RecipientsPhone: recipientPhone,

            PayerType: "Recipient",
            PaymentMethod: "Cash",
            CargoType: "Parcel",
            Weight: 2,
            ServiceType: serviceType,
            SeatsAmount: "1",
            OptionsSeat: [
                {
                    weight: 2,
                    volumetricWidth: 20,
                    volumetricLength: 20,
                    volumetricHeight: 10,
                    volumetricVolume: 0.002
                }
            ],
            Description: shipmentDescription,
            Cost: cost,
            AfterpaymentOnGoodsCost: codAmount > 0 ? String(codAmount) : undefined,
        },
    };
    // console.log("[createTTN] InternetDocument payload methodProperties:", JSON.stringify(payload.methodProperties, null, 2));

    const data = await postToNovaPoshta(payload);
    // console.log("[createTTN] InternetDocument response:", JSON.stringify(data, null, 2));

    if (!data.success) {
        console.error("NP TTN creation error:", data.errors);
        throw new Error(data.errors?.[0] || "Не вдалося створити ТТН");
    }

    return {
        ttnNumber: data.data[0].IntDocNumber,
        ttnRef: data.data[0].Ref,
    };
}
