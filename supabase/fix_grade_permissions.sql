-- Run once in Supabase SQL Editor if teachers see:
-- "permission denied for table grades"
--
-- PostgREST needs table-level write privileges for this table. Row Level
-- Security remains enabled and continues to isolate every teacher's records.

begin;

alter table public.grades enable row level security;

grant select, insert, update, delete on table public.grades to authenticated;

drop policy if exists grades_select_allowed on public.grades;
create policy grades_select_allowed
on public.grades
for select
to authenticated
using (
  public.is_admin()
  or (public.current_role() = 'teacher' and teacher_id = auth.uid())
  or (public.current_role() = 'student' and student_id = auth.uid() and status = 'published')
);

drop policy if exists grades_teacher_insert on public.grades;
create policy grades_teacher_insert
on public.grades
for insert
to authenticated
with check (
  (
    public.current_role() = 'teacher'
    and teacher_id = auth.uid()
    and public.teacher_owns_assignment(assignment_id)
  )
  or public.is_admin()
);

drop policy if exists grades_teacher_update on public.grades;
create policy grades_teacher_update
on public.grades
for update
to authenticated
using (
  (public.current_role() = 'teacher' and teacher_id = auth.uid())
  or public.is_admin()
)
with check (
  (public.current_role() = 'teacher' and teacher_id = auth.uid())
  or public.is_admin()
);

drop policy if exists grades_teacher_delete on public.grades;
create policy grades_teacher_delete
on public.grades
for delete
to authenticated
using (
  (public.current_role() = 'teacher' and teacher_id = auth.uid())
  or public.is_admin()
);

commit;

select 'Grade permissions are ready.' as result;
