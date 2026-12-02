create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  role text not null check (role in ('portaria', 'morador', 'visitante')),
  access_level text not null default '' check (access_level in ('', 'admin', 'operator')),
  name text not null check (char_length(name) between 1 and 100),
  unit text not null default '' check (char_length(unit) <= 60),
  created_at timestamptz not null default now(),
  check ((role = 'portaria' and access_level in ('admin', 'operator')) or (role <> 'portaria' and access_level = ''))
);

create table public.organization_invites (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  resident_invite_code text not null unique,
  staff_invite_code text not null unique
);

create table public.passes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^V[A-Z0-9]{4}$'),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  resident_id uuid not null references public.profiles(id) on delete cascade,
  resident_name text not null,
  resident_unit text not null default '',
  visitor_id uuid unique references public.profiles(id) on delete set null,
  name text not null check (char_length(name) between 1 and 100),
  document text not null default '' check (char_length(document) <= 40),
  plate text not null default '' check (char_length(plate) <= 12),
  status text not null default 'ativo' check (status in ('ativo', 'dentro', 'saiu', 'revogado')),
  entered_at timestamptz,
  exited_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  resident_id uuid not null references public.profiles(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_role text not null check (sender_role in ('morador', 'portaria')),
  sender_name text not null check (char_length(sender_name) between 1 and 100),
  resident_name text not null,
  resident_unit text not null default '',
  text text not null check (char_length(text) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index messages_conversation_idx on public.messages (organization_id, resident_id, created_at desc);
create index passes_organization_status_idx on public.passes (organization_id, status, created_at desc);

create table public.calls (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  resident_id uuid not null references public.profiles(id) on delete cascade,
  operator_id uuid references public.profiles(id) on delete set null,
  resident_name text not null,
  resident_unit text not null default '',
  status text not null default 'ringing' check (status in ('ringing', 'accepted', 'declined', 'ended', 'timeout')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index calls_incoming_idx on public.calls (organization_id, status, created_at desc);

create or replace function private.generate_access_code(prefix text)
returns text
language plpgsql
volatile
security definer
set search_path = public, private, extensions
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  result text;
  attempt integer;
  character_index integer;
begin
  for attempt in 1..100 loop
    result := prefix;
    for character_index in 1..4 loop
      result := result || substr(alphabet, (get_byte(gen_random_bytes(1), 0) % length(alphabet)) + 1, 1);
    end loop;
    if not exists (
      select 1 from public.organization_invites i
      where i.resident_invite_code = result or i.staff_invite_code = result
    ) and not exists (select 1 from public.passes p where p.code = result) then
      return result;
    end if;
  end loop;
  raise exception 'Não foi possível gerar um código de acesso exclusivo.';
end;
$$;

revoke all on function private.generate_access_code(text) from public, anon, authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, private, auth, extensions
as $$
declare
  user_role text := new.raw_user_meta_data ->> 'role';
  access_level_value text := coalesce(new.raw_user_meta_data ->> 'access_level', '');
  user_name text := btrim(coalesce(new.raw_user_meta_data ->> 'name', ''));
  organization_value public.organizations%rowtype;
  pass_value public.passes%rowtype;
  invite_value text := upper(btrim(coalesce(new.raw_user_meta_data ->> 'invite_code', '')));
  pass_code_value text := upper(btrim(coalesce(new.raw_user_meta_data ->> 'pass_code', '')));
  organization_name_value text := btrim(coalesce(new.raw_user_meta_data ->> 'organization_name', ''));
begin
  if user_role <> 'visitante' and char_length(user_name) not between 1 and 100 then
    raise exception 'Informe um nome com até 100 caracteres.';
  end if;

  if user_role = 'portaria' and access_level_value = 'admin' then
    if char_length(organization_name_value) not between 1 and 100 then
      raise exception 'Informe o nome do condomínio.';
    end if;
    insert into public.organizations (name)
    values (organization_name_value)
    returning * into organization_value;
    insert into public.organization_invites (organization_id, resident_invite_code, staff_invite_code)
    values (
      organization_value.id,
      private.generate_access_code('M'),
      private.generate_access_code('P')
    );
    insert into public.profiles (id, organization_id, role, access_level, name)
    values (new.id, organization_value.id, 'portaria', 'admin', user_name);
    return new;
  end if;

  if user_role = 'portaria' and access_level_value = 'operator' then
    select o.* into organization_value
    from public.organizations o
    join public.organization_invites i on i.organization_id = o.id
    where i.staff_invite_code = invite_value;
    if not found then raise exception 'Código de equipe da portaria inválido.'; end if;
    insert into public.profiles (id, organization_id, role, access_level, name)
    values (new.id, organization_value.id, 'portaria', 'operator', user_name);
    return new;
  end if;

  if user_role = 'morador' then
    select o.* into organization_value
    from public.organizations o
    join public.organization_invites i on i.organization_id = o.id
    where i.resident_invite_code = invite_value;
    if not found then raise exception 'Código do condomínio inválido.'; end if;
    insert into public.profiles (id, organization_id, role, name, unit)
    values (
      new.id,
      organization_value.id,
      'morador',
      user_name,
      btrim(coalesce(new.raw_user_meta_data ->> 'unit', ''))
    );
    if char_length(btrim(coalesce(new.raw_user_meta_data ->> 'unit', ''))) > 60 then
      raise exception 'Bloco e unidade devem ter até 60 caracteres.';
    end if;
    return new;
  end if;

  if user_role = 'visitante' then
    select * into pass_value from public.passes
    where code = pass_code_value and status = 'ativo' and visitor_id is null
    for update;
    if not found then raise exception 'Passe inválido, expirado ou já utilizado.'; end if;
    user_name := pass_value.name;
    insert into public.profiles (id, organization_id, role, name)
    values (new.id, pass_value.organization_id, 'visitante', pass_value.name);
    update public.passes set visitor_id = new.id
    where id = pass_value.id and visitor_id is null and status = 'ativo';
    if not found then raise exception 'Este passe já foi vinculado a outra conta.'; end if;
    return new;
  end if;

  raise exception 'Perfil de cadastro inválido.';
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create or replace function public.populate_message_resident()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select p.name into new.sender_name
  from public.profiles p
  where p.id = new.sender_id
    and p.organization_id = new.organization_id
    and p.role = new.sender_role;
  if not found then raise exception 'Remetente inválido para esta conversa.'; end if;
  select p.name, p.unit into new.resident_name, new.resident_unit
  from public.profiles p
  where p.id = new.resident_id
    and p.organization_id = new.organization_id
    and p.role = 'morador';
  if not found then raise exception 'Conversa de morador inválida.'; end if;
  return new;
end;
$$;

create trigger populate_message_resident_before_insert
  before insert on public.messages
  for each row execute procedure public.populate_message_resident();

create or replace function public.create_pass(p_name text, p_document text default '', p_plate text default '')
returns text
language plpgsql
security definer
set search_path = public, private, auth
as $$
declare
  current_profile public.profiles%rowtype;
  new_code text;
begin
  select * into current_profile from public.profiles where id = auth.uid();
  if not found or current_profile.role <> 'morador' then
    raise exception 'Somente moradores podem criar passes.';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 100
     or char_length(coalesce(p_document, '')) > 40
     or char_length(coalesce(p_plate, '')) > 12 then
    raise exception 'Dados do visitante inválidos.';
  end if;
  new_code := private.generate_access_code('V');
  insert into public.passes (
    code, organization_id, resident_id, resident_name, resident_unit, name, document, plate
  )
  values (
    new_code,
    current_profile.organization_id,
    current_profile.id,
    current_profile.name,
    current_profile.unit,
    btrim(p_name),
    btrim(coalesce(p_document, '')),
    upper(btrim(coalesce(p_plate, '')))
  );
  return new_code;
end;
$$;

create or replace function public.update_pass_status(p_code text, p_status text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_profile public.profiles%rowtype;
  pass_status text;
begin
  select * into current_profile from public.profiles where id = auth.uid();
  if not found or current_profile.role <> 'portaria' then
    raise exception 'Somente a portaria pode atualizar o status do passe.';
  end if;
  if p_status not in ('dentro', 'saiu', 'revogado') then
    raise exception 'Status do passe inválido.';
  end if;
  select status into pass_status from public.passes
  where code = upper(btrim(p_code)) and organization_id = current_profile.organization_id
  for update;
  if not found then raise exception 'Passe não encontrado neste condomínio.'; end if;
  if (p_status = 'dentro' and pass_status <> 'ativo')
    or (p_status = 'saiu' and pass_status <> 'dentro')
    or (p_status = 'revogado' and pass_status not in ('ativo', 'dentro')) then
    raise exception 'Essa transição de status não é permitida.';
  end if;
  update public.passes
  set status = p_status,
      entered_at = case when p_status = 'dentro' then now() else entered_at end,
      exited_at = case when p_status = 'saiu' then now() else exited_at end
  where code = upper(btrim(p_code)) and organization_id = current_profile.organization_id;
end;
$$;

revoke all on function public.create_pass(text, text, text) from public, anon;
revoke all on function public.update_pass_status(text, text) from public, anon;

create or replace function public.start_call()
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_profile public.profiles%rowtype;
  call_id uuid;
begin
  select * into current_profile from public.profiles where id = auth.uid();
  if not found or current_profile.role <> 'morador' then
    raise exception 'Somente moradores podem iniciar uma ligação.';
  end if;
  update public.calls
  set status = 'timeout', updated_at = now()
  where resident_id = current_profile.id
    and status = 'ringing'
    and created_at < now() - interval '90 seconds';
  update public.calls
  set status = 'ended', updated_at = now()
  where resident_id = current_profile.id
    and status = 'accepted'
    and updated_at < now() - interval '12 hours';
  if exists (
    select 1 from public.calls
    where resident_id = current_profile.id and status in ('ringing', 'accepted')
  ) then raise exception 'Você já possui uma ligação ativa.'; end if;
  insert into public.calls (organization_id, resident_id, resident_name, resident_unit)
  values (current_profile.organization_id, current_profile.id, current_profile.name, current_profile.unit)
  returning id into call_id;
  return call_id;
end;
$$;

revoke all on function public.start_call() from public, anon;

create or replace function public.answer_call(p_call_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_profile public.profiles%rowtype;
begin
  select * into current_profile from public.profiles where id = auth.uid();
  if not found or current_profile.role <> 'portaria' then
    raise exception 'Somente a portaria pode atender chamadas.';
  end if;
  update public.calls
  set operator_id = current_profile.id, status = 'accepted', updated_at = now()
  where id = p_call_id and organization_id = current_profile.organization_id
    and status = 'ringing' and created_at >= now() - interval '90 seconds';
  if not found then raise exception 'Essa chamada não está mais disponível.'; end if;
end;
$$;

revoke all on function public.answer_call(uuid) from public, anon;

create or replace function public.finish_call(p_call_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_profile public.profiles%rowtype;
begin
  select * into current_profile from public.profiles where id = auth.uid();
  if not found or p_status not in ('declined', 'ended', 'timeout') then
    raise exception 'Solicitação inválida.';
  end if;
  update public.calls
  set status = p_status, updated_at = now()
  where id = p_call_id
    and organization_id = current_profile.organization_id
    and status in ('ringing', 'accepted')
    and (
      resident_id = current_profile.id
      or operator_id = current_profile.id
      or (
        p_status = 'declined'
        and current_profile.role = 'portaria'
        and status = 'ringing'
      )
    );
  if not found then raise exception 'Essa chamada não está mais ativa.'; end if;
end;
$$;

revoke all on function public.finish_call(uuid, text) from public, anon;

alter table public.organizations enable row level security;
alter table public.organization_invites enable row level security;
alter table public.profiles enable row level security;
alter table public.passes enable row level security;
alter table public.messages enable row level security;
alter table public.calls enable row level security;

create policy "Organization members can read their organization"
  on public.organizations for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.organization_id = organizations.id
  ));

create policy "Users can read their own profile"
  on public.profiles for select to authenticated
  using (id = auth.uid());

create policy "Organization admins can read invite codes"
  on public.organization_invites for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'portaria' and p.access_level = 'admin'
      and p.organization_id = organization_invites.organization_id
  ));

create policy "Residents and staff can read organization passes"
  on public.passes for select to authenticated
  using (
    visitor_id = auth.uid()
    or resident_id = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'portaria'
        and p.organization_id = passes.organization_id
    )
  );

create policy "Conversation participants can read messages"
  on public.messages for select to authenticated
  using (
    resident_id = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'portaria'
        and p.organization_id = messages.organization_id
    )
  );

create policy "Residents or staff can send messages to their conversation"
  on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.profiles sender
      where sender.id = auth.uid()
        and sender.organization_id = messages.organization_id
        and sender.role = messages.sender_role
        and sender.role in ('morador', 'portaria')
    )
    and (
      (sender_role = 'morador' and resident_id = auth.uid())
      or (
        sender_role = 'portaria'
        and exists (
          select 1 from public.profiles resident
          where resident.id = messages.resident_id
            and resident.organization_id = messages.organization_id
            and resident.role = 'morador'
        )
      )
    )
  );

create policy "Users can read their active calls"
  on public.calls for select to authenticated
  using (
    resident_id = auth.uid()
    or operator_id = auth.uid()
    or (
      status = 'ringing'
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'portaria'
          and p.organization_id = calls.organization_id
      )
    )
  );

grant select on public.organizations, public.organization_invites, public.profiles, public.passes, public.messages, public.calls to authenticated;
grant insert on public.messages to authenticated;
grant execute on function public.create_pass(text, text, text) to authenticated;
grant execute on function public.update_pass_status(text, text) to authenticated;
grant execute on function public.start_call() to authenticated;
grant execute on function public.answer_call(uuid) to authenticated;
grant execute on function public.finish_call(uuid, text) to authenticated;

create policy "Call participants can receive private call broadcasts"
  on realtime.messages for select to authenticated
  using (
    extension = 'broadcast'
    and exists (
      select 1 from public.calls c
      where realtime.topic() = 'call:' || c.id::text
        and (
          (c.status = 'accepted' and (c.resident_id = auth.uid() or c.operator_id = auth.uid()))
          or (c.status = 'ringing' and c.resident_id = auth.uid())
        )
    )
  );

create policy "Call participants can send private call broadcasts"
  on realtime.messages for insert to authenticated
  with check (
    extension = 'broadcast'
    and exists (
      select 1 from public.calls c
      where realtime.topic() = 'call:' || c.id::text
        and c.status = 'accepted'
        and (c.resident_id = auth.uid() or c.operator_id = auth.uid())
    )
  );

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'passes'
  ) then
    alter publication supabase_realtime add table public.passes;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'calls'
  ) then
    alter publication supabase_realtime add table public.calls;
  end if;
end;
$$;
