-- Run once in Supabase SQL Editor if the Teacher Portal shows:
-- permission denied for table student_enrollments
-- when a teacher clicks Remove.
--
-- Remove is intentionally a safe removal from the teacher-owned section.
-- It sets active=false and does not erase the student's account or grades.

begin;

alter table public.student_enrollments enable row level security;

grant select on table public.student_enrollments to authenticated;
grant update (active) on table public.student_enrollments to authenticated;

drop policy if exists enrollments_teacher_update on public.student_enrollments;
create policy enrollments_teacher_update
on public.student_enrollments
for update
to authenticated
using (
  public.is_admin()
  or (public.current_role() = 'teacher' and public.teacher_owns_section(section_id))
)
with check (
  public.is_admin()
  or (public.current_role() = 'teacher' and public.teacher_owns_section(section_id))
);

commit;

select 'Student removal is ready.' as result;
