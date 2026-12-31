create table if not exists gemini_budget (
  day_key text primary key,
  used integer not null default 0
);
