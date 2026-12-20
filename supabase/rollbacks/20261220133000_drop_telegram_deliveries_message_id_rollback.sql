alter table public.telegram_deliveries
  add column if not exists message_id uuid;
