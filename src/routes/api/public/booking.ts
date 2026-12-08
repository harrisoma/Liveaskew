import { createFileRoute } from "@tanstack/react-router";
import {
  bookingPayload,
  deliveryUpdate,
  forwardBooking,
  inquiryRow,
  isSpam,
  parseBooking,
  sendBookingAlert,
} from "@/lib/booking.server";

import type { TablesInsert } from "@/integrations/supabase/types";

type InquiryInsert = TablesInsert<"personal_styling_inquiries">;

// Small per-IP budget so the public form can't be used to flood the inbox.
const windows = new Map<string, { count: number; end: number }>();
function allowed(ip: string, now = Date.now()) {
  for (const [key, value] of windows) if (value.end <= now) windows.delete(key);
  const window = windows.get(ip) ?? { count: 0, end: now + 3_600_000 };
  if (window.count >= 5 || windows.size >= 5000) return false;
  window.count++;
  windows.set(ip, window);
  return true;
}

/** Stores the inquiry and returns its id, or null when it could not be stored. */
async function recordInquiry(row: InquiryInsert): Promise<string | null> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("personal_styling_inquiries")
      .insert(row)
      .select("id")
      .single();
    return error ? null : (data?.id ?? null);
  } catch {
    return null;
  }
}

/** Keeps the delivery state on the stored inquiry so a failed send is retried by the cron. */
async function recordDelivery(id: string, update: ReturnType<typeof deliveryUpdate>) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("personal_styling_inquiries")
      .update(update)
      .eq("id", id);
    if (error) console.error("[booking] delivery state not saved", error.message);
  } catch (error) {
    console.error("[booking] delivery state not saved", error);
  }
}

/** Consultation requests from the public site: stored, then sent on to the booking webhook. */
export const Route = createFileRoute("/api/public/booking")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const origin = request.headers.get("origin");
        if (origin !== new URL(request.url).origin)
          return Response.json({ error: "invalid_origin" }, { status: 403 });
        const raw = await request.text();
        if (raw.length > 12_000) return Response.json({ error: "too_large" }, { status: 413 });
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          return Response.json({ error: "invalid_body" }, { status: 400 });
        }
        // Pretend success to bots so they don't retry.
        if (isSpam(body)) return Response.json({ ok: true });
        const parsed = parseBooking(body);
        if (!parsed.ok)
          return Response.json({ error: "invalid_fields", fields: parsed.fields }, { status: 400 });

        const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ?? "local";
        if (!allowed(ip))
          return Response.json(
            { error: "rate_limited" },
            { status: 429, headers: { "Retry-After": "3600" } },
          );

        // Store first, with the exact payload, so a failed webhook can be retried later.
        const payload = bookingPayload(parsed.value, new URL(request.url).origin);
        const inquiryId = await recordInquiry({
          ...inquiryRow(parsed.value),
          service_id: parsed.value.service,
          payload,
          delivery_status: "pending",
        });
        const forwarded = await forwardBooking(payload, {
          url: process.env.BOOKING_WEBHOOK_URL,
          secret: process.env.BOOKING_WEBHOOK_SECRET,
        });
        if (forwarded === "failed") console.error("[booking] webhook delivery failed");
        if (inquiryId) await recordDelivery(inquiryId, deliveryUpdate(forwarded, 0));
        // Email the studio right away. A failure here does not change what the visitor sees.
        const alert = await sendBookingAlert(payload, {
          apiKey: process.env.RESEND_API_KEY,
          to: process.env.BOOKING_ALERT_TO,
          from: process.env.BOOKING_ALERT_FROM,
        });
        if (alert === "failed") console.error("[booking] alert email failed");
        // Only refuse the visitor when nothing was kept and nothing was delivered.
        if (!inquiryId && forwarded !== "sent")
          return Response.json({ error: "unavailable" }, { status: 503 });
        return Response.json({ ok: true });
      },
    },
  },
});
