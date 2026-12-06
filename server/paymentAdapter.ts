import crypto from "crypto";
import {
  POWERUP_MAP,
  STAMP_CHARITY_PENCE,
  STAMP_PRICE_PENCE,
  type PowerUpDef,
} from "../shared/strata";

export type PurchasableItemId = PowerUpDef["id"] | "stamp";

export interface PaymentIntentInput {
  roundId: number;
  deviceId: string;
  powerupId: PurchasableItemId;
}

export interface PaymentResult {
  ok: boolean;
  provider: "demo" | "stripe";
  providerRef: string;
  paidPence: number;
  charityPence: number;
  isDemo: boolean;
}

export interface PaymentAdapter {
  readonly mode: "demo" | "live";
  charge(input: PaymentIntentInput): Promise<PaymentResult>;
}

/**
 * Demo payment adapter: records no real charge while computing exact GBP charity splits.
 * Replace this implementation with a Stripe/Adyen adapter when moving beyond demo mode.
 */
class DemoPaymentAdapter implements PaymentAdapter {
  readonly mode = "demo" as const;

  async charge(input: PaymentIntentInput): Promise<PaymentResult> {
    if (input.powerupId === "stamp") {
      return {
        ok: true,
        provider: "demo",
        providerRef: `demo_${crypto.randomBytes(6).toString("hex")}`,
        paidPence: STAMP_PRICE_PENCE,
        charityPence: STAMP_CHARITY_PENCE,
        isDemo: true,
      };
    }
    const def = POWERUP_MAP[input.powerupId];
    return {
      ok: true,
      provider: "demo",
      providerRef: `demo_${crypto.randomBytes(6).toString("hex")}`,
      paidPence: def.pricePence,
      charityPence: def.charityPence,
      isDemo: true,
    };
  }
}

export const paymentAdapter: PaymentAdapter = new DemoPaymentAdapter();
