import type Stripe from "stripe";
import type { StripeEnv } from "@/lib/stripe.server";
import { STUDIO_CLIENT } from "@/lib/studio-checkout.server";

type Ref = string | { id: string } | null | undefined;
const idOf = (ref: Ref): string | null => (!ref ? null : typeof ref === "string" ? ref : ref.id);

/**
 * The studio_memberships row for a Design Studio subscription. Studio subscriptions
 * have no Bee user, so they are kept in their own table, keyed by the Stripe subscription.
 */
export function studioMembershipRow(
  subscription: Stripe.Subscription,
  env: StripeEnv,
  now = new Date(),
) {
  const item = subscription.items?.data?.[0];
  // Period end sits on the item in current API versions, on the subscription in older ones.
  const legacy = subscription as unknown as { current_period_end?: number };
  const periodEnd = item?.current_period_end ?? legacy.current_period_end;
  return {
    stripe_subscription_id: subscription.id,
    stripe_customer_id: idOf(subscription.customer as Ref) ?? "",
    client: STUDIO_CLIENT,
    price_id: item?.price?.lookup_key || item?.price?.id || null,
    status: subscription.status,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancel_at_period_end: subscription.cancel_at_period_end || false,
    environment: env,
    updated_at: now.toISOString(),
  };
}
