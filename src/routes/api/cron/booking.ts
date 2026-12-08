import { createFileRoute } from "@tanstack/react-router";
import {
  MAX_DELIVERY_ATTEMPTS,
  deliveryUpdate,
  forwardBooking,
  type BookingPayload,
} from "@/lib/booking.server";

function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get("authorization");
  if (header === `Bearer ${secret}`) return true;
  return request.headers.get("x-cron-secret") === secret;
}

/**
 * Re-sends consultation requests whose webhook delivery did not go through. Requests stay
 * stored in personal_styling_inquiries either way; this only retries the hand-off.
 */
async function retryUndelivered() {
  const url = process.env.BOOKING_WEBHOOK_URL;
  if (!url) return { skipped: "not_configured" as const };

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("personal_styling_inquiries")
    .select("id, payload, delivery_attempts")
    .in("delivery_status", ["pending", "failed"])
    .lt("delivery_attempts", MAX_DELIVERY_ATTEMPTS)
    .not("payload", "is", null)
    .order("created_at", { ascending: true })
    .limit(25);
  if (error) throw new Error(`booking retry query failed: ${error.message}`);

  const counts = { retried: 0, sent: 0, failed: 0 };
  for (const row of data ?? []) {
    const outcome = await forwardBooking(row.payload as unknown as BookingPayload, {
      url,
      secret: process.env.BOOKING_WEBHOOK_SECRET,
    });
    counts.retried++;
    if (outcome === "sent") counts.sent++;
    else counts.failed++;
    const { error: updateError } = await supabaseAdmin
      .from("personal_styling_inquiries")
      .update(deliveryUpdate(outcome, row.delivery_attempts))
      .eq("id", row.id);
    if (updateError) console.error("[booking] retry state not saved", updateError.message);
  }
  return counts;
}

async function run(request: Request): Promise<Response> {
  if (!cronAuthorized(request)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    return Response.json({ ok: true, ...(await retryUndelivered()) });
  } catch (error) {
    console.error("[booking] retry failed", error);
    return Response.json({ error: "retry_failed" }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/cron/booking")({
  server: {
    handlers: {
      GET: ({ request }) => run(request),
      POST: ({ request }) => run(request),
    },
  },
});
