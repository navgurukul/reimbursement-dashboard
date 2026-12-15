alter table public.expense_new
  add column if not exists tds_section text,
  add column if not exists tds_new_code number;
