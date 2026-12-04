import { describe, expect, it } from "vitest";
import type { BookingPayload } from "./booking.server";
import { MAX_DELIVERY_ATTEMPTS, deliveryUpdate, sendBookingAlert } from "./booking.server";

const now = new Date("2026-12-02T12:00:00Z");

describe("deliveryUpdate", () => {
  it("marks a delivered inquiry as sent and counts the attempt", () => {
    expect(deliveryUpdate("sent", 0, now)).toEqual({
      delivery_status: "sent",
      delivery_attempts: 1,
      delivered_at: "2026-12-02T12:00:00.000Z",
      last_delivery_error: null,
    });
  });

  it("keeps a failed delivery retryable and records why", () => {
    expect(deliveryUpdate("failed", 2, now)).toMatchObject({
      delivery_status: "failed",
      delivery_attempts: 3,
      last_delivery_error: "webhook_failed",
    });
  });

  it("leaves an unconfigured webhook pending without using up an attempt", () => {
    expect(deliveryUpdate("not_configured", 0, now)).toEqual({
      delivery_status: "pending",
      delivery_attempts: 0,
      delivered_at: null,
      last_delivery_error: null,
    });
  });

  it("caps retries at a fixed number of attempts", () => {
    expect(MAX_DELIVERY_ATTEMPTS).toBeGreaterThan(1);
  });
});

describe("sendBookingAlert", () => {
  const payload = {
    type: "consultation_request",
    version: 1,
    client: "liveaskew",
    source: "liveaskew.com",
    submittedAt: "2026-12-03T12:00:00.000Z",
    service: { id: "personal-styling", label: "Personal styling" },
    contact: {
      name: "Ada Test",
      email: "ada@example.com",
      phone: "5550100",
      preferredContact: "email",
      bestTime: null,
      city: null,
    },
    message: "Hello",
  } as unknown as BookingPayload;

  it("is skipped until the API key, recipient and sender are all set", async () => {
    const fetcher = (() => {
      throw new Error("should not be called");
    }) as unknown as typeof fetch;
    expect(
      await sendBookingAlert(payload, { apiKey: "re_x", to: "sales@liveaskew.com" }, fetcher),
    ).toBe("not_configured");
  });

  it("sends the request details to the sales address via Resend", async () => {
    let body: Record<string, unknown> = {};
    const fetcher = (async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const result = await sendBookingAlert(
      payload,
      { apiKey: "re_x", to: "sales@liveaskew.com", from: "LiveAskew <bookings@liveaskew.com>" },
      fetcher,
    );
    expect(result).toBe("sent");
    expect(body.to).toEqual(["sales@liveaskew.com"]);
    expect(body.reply_to).toBe("ada@example.com");
    expect(String(body.text)).toContain("Personal styling");
  });

  it("reports a failed send without throwing", async () => {
    const fetcher = (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    expect(
      await sendBookingAlert(
        payload,
        { apiKey: "re_x", to: "sales@liveaskew.com", from: "bookings@liveaskew.com" },
        fetcher,
      ),
    ).toBe("failed");
  });
});
