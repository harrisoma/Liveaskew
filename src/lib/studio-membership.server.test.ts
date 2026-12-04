import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { studioMembershipRow } from "./studio-membership.server";

const now = new Date("2026-12-02T12:00:00Z");

function subscription(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_123",
    customer: { id: "cus_9" },
    status: "active",
    cancel_at_period_end: false,
    metadata: { product: "design_studio", client: "liveaskew" },
    items: {
      data: [
        {
          current_period_end: 1767225600,
          price: { id: "price_1", lookup_key: "liveaskew_design_studio_monthly" },
        },
      ],
    },
    ...overrides,
  } as unknown as Stripe.Subscription;
}

describe("studioMembershipRow", () => {
  it("maps a studio subscription onto its own table row", () => {
    expect(studioMembershipRow(subscription(), "live", now)).toEqual({
      stripe_subscription_id: "sub_123",
      stripe_customer_id: "cus_9",
      client: "liveaskew",
      price_id: "liveaskew_design_studio_monthly",
      status: "active",
      current_period_end: "2026-01-01T00:00:00.000Z",
      cancel_at_period_end: false,
      environment: "live",
      updated_at: "2026-12-02T12:00:00.000Z",
    });
  });

  it("reads the period end from the subscription on older API versions", () => {
    const legacy = subscription({
      items: { data: [{ price: { id: "price_1", lookup_key: null } }] },
      current_period_end: 1767225600,
    });
    const row = studioMembershipRow(legacy, "sandbox", now);
    expect(row.current_period_end).toBe("2026-01-01T00:00:00.000Z");
    expect(row.price_id).toBe("price_1");
  });

  it("keeps a customer id string and a missing period end as null", () => {
    const row = studioMembershipRow(
      subscription({ customer: "cus_plain", items: { data: [] }, cancel_at_period_end: true }),
      "sandbox",
      now,
    );
    expect(row.stripe_customer_id).toBe("cus_plain");
    expect(row.current_period_end).toBeNull();
    expect(row.price_id).toBeNull();
    expect(row.cancel_at_period_end).toBe(true);
  });
});
