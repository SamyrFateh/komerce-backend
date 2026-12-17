-- Additive identity enum only. No account, grant or writer.
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'support';
