import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const createPaymentResponse = z.object({
  IsSuccess: z.boolean(),
  Message: z.string().optional().default(""),
  Data: z.object({
    InvoiceId: z.union([z.string(), z.number()]).transform(String),
    PaymentURL: z.string().url(),
  }),
});

const paymentDetailsResponse = z.object({
  IsSuccess: z.boolean(),
  Message: z.string().optional().default(""),
  Data: z.object({
    Invoice: z.object({
      Id: z.union([z.string(), z.number()]).transform(String),
      Status: z.string(),
    }),
    Transaction: z.object({
      Status: z.string(),
      PaymentId: z.string(),
      PaymentMethod: z.string().optional().default("UNKNOWN"),
    }),
    Amount: z.object({
      BaseCurrency: z.string(),
      ValueInBaseCurrency: z.union([z.string(), z.number()]).transform(String),
    }),
  }),
});

export const myFatoorahWebhook = z.object({
  Event: z.object({
    Code: z.number(),
    Name: z.string(),
  }),
  Data: z.object({
    Invoice: z.object({
      Id: z.union([z.string(), z.number()]).transform(String),
      Status: z.string(),
      ExternalIdentifier: z.string().nullish(),
    }),
    Transaction: z.object({
      Status: z.string(),
      PaymentId: z.string(),
    }),
  }),
});

export type MyFatoorahPaymentDetails = z.infer<
  typeof paymentDetailsResponse
>["Data"];

function configuration() {
  const token = process.env.MYFATOORAH_API_TOKEN?.trim();
  const baseUrl = process.env.MYFATOORAH_API_BASE_URL?.trim().replace(
    /\/+$/,
    "",
  );
  const appUrl = process.env.PAYMENT_APP_URL?.trim().replace(/\/+$/, "");
  const apiUrl = process.env.PAYMENT_API_URL?.trim().replace(/\/+$/, "");
  if (!token || !baseUrl || !appUrl || !apiUrl) {
    throw new Error("MyFatoorah payment configuration is incomplete");
  }
  if (
    !/^https:\/\//.test(baseUrl) ||
    !/^https:\/\//.test(appUrl) ||
    !/^https:\/\//.test(apiUrl)
  ) {
    throw new Error("MyFatoorah payment URLs must use HTTPS");
  }
  return { token, baseUrl, appUrl, apiUrl };
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const { token, baseUrl } = configuration();
  const timeout = AbortSignal.timeout(path === "/v3/payments" ? 30_000 : 8_000);
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    signal: init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const text = await readProviderBody(response);
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(
      `MyFatoorah returned an unreadable response (${response.status})`,
    );
  }
  if (!response.ok) {
    const parsedError = z
      .object({
        Message: z.string().nullish(),
        ValidationErrors: z
          .array(
            z.object({
              Name: z.string().nullish(),
              Error: z.string().nullish(),
            }),
          )
          .nullish(),
      })
      .safeParse(data);
    const validationMessage = parsedError.success
      ? parsedError.data.ValidationErrors?.map(({ Name, Error }) =>
          [Name, Error].filter(Boolean).join(": "),
        )
          .filter(Boolean)
          .join("; ")
      : "";
    const gatewayMessage = parsedError.success
      ? parsedError.data.Message || validationMessage
      : "";
    throw new Error(
      gatewayMessage
        ? `MyFatoorah: ${gatewayMessage}`
        : `MyFatoorah request failed (${response.status})`,
    );
  }
  return data;
}

async function readProviderBody(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > 256 * 1024) {
        void reader.cancel().catch(() => {});
        throw new Error("MyFatoorah response exceeds size limit");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function createMyFatoorahPayment(input: {
  amountFils: number;
  orderId: string;
  expiresAt: Date;
}): Promise<{ invoiceId: string; paymentUrl: string }> {
  const { apiUrl } = configuration();
  const raw = await request("/v3/payments", {
    method: "POST",
    headers: { "Idempotency-Key": input.orderId },
    body: JSON.stringify({
      PaymentExpiry: input.expiresAt.toISOString(),
      Order: { Amount: input.amountFils / 1_000 },
      IntegrationUrls: {
        Redirection: `${apiUrl}/api/checkout/callback`,
      },
    }),
  });
  const parsed = createPaymentResponse.parse(raw);
  if (!parsed.IsSuccess)
    throw new Error(parsed.Message || "MyFatoorah rejected the payment");
  return {
    invoiceId: parsed.Data.InvoiceId,
    paymentUrl: parsed.Data.PaymentURL,
  };
}

export async function getMyFatoorahPayment(
  paymentId: string,
  signal?: AbortSignal,
): Promise<MyFatoorahPaymentDetails> {
  const raw = await request(`/v3/payments/${encodeURIComponent(paymentId)}`, { signal });
  const parsed = paymentDetailsResponse.parse(raw);
  if (!parsed.IsSuccess)
    throw new Error(parsed.Message || "Unable to verify MyFatoorah payment");
  return parsed.Data;
}

export function kwdToFils(value: string): number | null {
  if (!/^\d+(?:\.\d{1,3})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const fils = Number(whole) * 1_000 + Number(fraction.padEnd(3, "0"));
  return Number.isSafeInteger(fils) ? fils : null;
}

export function paymentResultUrl(orderId?: string): string {
  const { appUrl } = configuration();
  return orderId
    ? `${appUrl}/payment-result?order=${encodeURIComponent(orderId)}`
    : `${appUrl}/payment-result`;
}

export function verifyMyFatoorahWebhookSignature(
  signature: string | undefined,
  payload: z.infer<typeof myFatoorahWebhook>,
): boolean {
  const signedData = [
    `Invoice.Id=${payload.Data.Invoice.Id}`,
    `Invoice.Status=${payload.Data.Invoice.Status}`,
    `Transaction.Status=${payload.Data.Transaction.Status}`,
    `Transaction.PaymentId=${payload.Data.Transaction.PaymentId}`,
    `Invoice.ExternalIdentifier=${payload.Data.Invoice.ExternalIdentifier ?? ""}`,
  ].join(",");
  return verifyMyFatoorahSignedFields(signature, signedData);
}

export function verifyMyFatoorahSignedFields(signature: string | undefined, signedData: string): boolean {
  const secret = process.env.MYFATOORAH_WEBHOOK_SECRET?.trim();
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret)
    .update(signedData, "utf8")
    .digest("base64");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

export async function findPaidInvoiceTransaction(invoiceId: string, signal?: AbortSignal): Promise<string | undefined> {
  const raw = await request("/v2/GetPaymentStatus", {
    method: "POST",
    signal,
    body: JSON.stringify({ Key: invoiceId, KeyType: "InvoiceId" }),
  });
  const reply = z.object({
    IsSuccess: z.literal(true),
    Data: z.object({
      InvoiceId: z.union([z.string(), z.number()]).transform(String),
      InvoiceStatus: z.string(),
      InvoiceTransactions: z.array(z.object({
        TransactionStatus: z.string(),
        PaymentId: z.string().trim().min(1).max(128).nullish(),
      })).nullish(),
    }),
  }).parse(raw);
  if (reply.Data.InvoiceId !== invoiceId) throw new Error("Invoice inquiry mismatch");
  if (reply.Data.InvoiceStatus.toUpperCase() !== "PAID") return undefined;
  const successful = (reply.Data.InvoiceTransactions ?? []).filter(
    (transaction) => transaction.TransactionStatus.toUpperCase() === "SUCCESS",
  );
  if (successful.length !== 1 || !successful[0].PaymentId) {
    throw new Error("Invoice inquiry did not identify one successful payment");
  }
  return successful[0].PaymentId;
}
