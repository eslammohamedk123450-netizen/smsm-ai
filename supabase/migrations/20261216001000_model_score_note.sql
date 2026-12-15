-- suly_model_score.note: the row's own account of how the number was produced.
-- A score cannot otherwise say that luna's chat and factual cells came from a retry after an
-- HTTP 429, or that deepseek's zero on factual is a fabricated exchange rate rather than a weak
-- answer. A number whose provenance is missing is a number nobody can audit.
alter table public.suly_model_score add column if not exists note text;
