-- БАЗОВА ТЕСТОВА СХЕМА. Перед використанням у реальному середовищі
-- замініть відкриті політики на перевірку членства в іспиті та серверну авторизацію.
create table if not exists public.exams (
  code text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.exams enable row level security;

drop policy if exists "Public can read exams for prototype" on public.exams;
drop policy if exists "Public can create exams for prototype" on public.exams;
drop policy if exists "Public can update exams for prototype" on public.exams;

create policy "Public can read exams for prototype"
on public.exams for select to anon, authenticated using (true);

create policy "Public can create exams for prototype"
on public.exams for insert to anon, authenticated with check (true);

create policy "Public can update exams for prototype"
on public.exams for update to anon, authenticated using (true) with check (true);

alter publication supabase_realtime add table public.exams;
