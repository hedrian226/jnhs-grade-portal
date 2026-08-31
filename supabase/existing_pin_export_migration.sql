-- Run once in Supabase SQL Editor before deploying the existing-PIN export update.
--
-- New and reset PINs are stored twice:
-- 1. as a one-way hash for student sign-in; and
-- 2. as AES-256-GCM encrypted text for creator-teacher export.
--
-- Existing PINs created before this migration cannot be recovered. Reset each
-- old PIN once; the replacement can then be exported later without changing it.

begin;

alter table public.profiles
  add column if not exists student_pin_ciphertext text;

do $$ begin
  alter table public.profiles
    add constraint profiles_student_pin_ciphertext_length_check
    check (student_pin_ciphertext is null or char_length(student_pin_ciphertext) between 30 and 512);
exception when duplicate_object then null;
end $$;

-- Never expose encrypted PIN data through the browser-facing Supabase client.
-- Only the protected Vercel teacher function uses the service role to decrypt it.
revoke select on table public.profiles from anon, authenticated;
grant select (id, created_by, role, full_name, email, student_number, active, must_change_password, created_at, updated_at)
  on table public.profiles to authenticated;
grant all privileges on table public.profiles to service_role;

commit;

notify pgrst, 'reload schema';

select 'Existing PIN export storage is ready.' as result;
