-- @migration 535_notification_receipts.sql
-- @domain    notification
-- @purpose   Accusés de réception WhatsApp : reçu, lu ou échec, tels que le prestataire les renvoie. L'envoi (`status`) ne change pas.
ALTER TABLE public.notification_log
  ADD COLUMN IF NOT EXISTS receipt_status text,
  ADD COLUMN IF NOT EXISTS receipt_at     timestamptz;
ALTER TABLE public.notification_log DROP CONSTRAINT IF EXISTS notification_log_receipt_status_check;
ALTER TABLE public.notification_log ADD CONSTRAINT notification_log_receipt_status_check CHECK (receipt_status IN ('delivered','read','failed'));
CREATE INDEX IF NOT EXISTS notification_log_provider_message_idx ON public.notification_log ((detail->>'messageId')) WHERE detail ? 'messageId';
