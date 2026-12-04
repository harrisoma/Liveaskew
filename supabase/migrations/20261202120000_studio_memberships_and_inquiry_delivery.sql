-- Design Studio memberships are sold to businesses, not Bee accounts, so they cannot live in
-- public.subscriptions (user_id is NOT NULL). Kept server-only: the payments webhook writes it.
CREATE TABLE IF NOT EXISTS public.studio_memberships (
  stripe_subscription_id text PRIMARY KEY,
  stripe_customer_id text NOT NULL,
  client text NOT NULL DEFAULT 'liveaskew',
  price_id text,
  status text NOT NULL,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  environment text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.studio_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_memberships FROM anon, authenticated;
GRANT ALL ON public.studio_memberships TO service_role;

-- Consultation requests: keep the exact payload so a failed webhook can be retried later
-- without rebuilding it from columns.
ALTER TABLE public.personal_styling_inquiries
  ADD COLUMN IF NOT EXISTS service_id text,
  ADD COLUMN IF NOT EXISTS payload jsonb,
  ADD COLUMN IF NOT EXISTS delivery_status text
    CHECK (delivery_status IN ('pending', 'sent', 'failed')),
  ADD COLUMN IF NOT EXISTS delivery_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_delivery_error text;

CREATE INDEX IF NOT EXISTS personal_styling_inquiries_undelivered_idx
  ON public.personal_styling_inquiries (created_at)
  WHERE delivery_status IN ('pending', 'failed');
