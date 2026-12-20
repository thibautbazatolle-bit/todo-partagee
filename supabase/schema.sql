-- Schéma Supabase de "À deux" (projet Supabase dédié : todo-partagee).
-- À coller une fois dans Supabase > SQL Editor si la base doit être recréée.

-- 1. Les personnes autorisées (choisies par un·e admin dans l'app)
create table if not exists public.todo_membres (
  email     text primary key check (email = lower(email)),
  prenom    text not null default '',
  couleur   text not null default '#7c5cff',
  admin     boolean not null default false,
  ajoute_le timestamptz not null default now()
);

create or replace function public.todo_mon_email() returns text
language sql stable set search_path = '' as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.todo_est_membre() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.todo_membres m where m.email = public.todo_mon_email()) $$;

create or replace function public.todo_est_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.todo_membres m where m.email = public.todo_mon_email() and m.admin) $$;

-- 2. Tâches
create table if not exists public.todo_taches (
  id        uuid primary key,
  titre     text not null,
  echeance  date,
  acteur    text,                       -- e-mail d'un membre, ou null = tout le monde
  fait      boolean not null default false,
  fait_le   timestamptz,
  fait_par  text,                       -- e-mail de la personne qui a coché
  range     boolean not null default false, -- rangée dans l'historique (masquée de la liste)
  cree_par  text not null default public.todo_mon_email(),
  cree_le   timestamptz not null default now(),
  maj_le    timestamptz not null default now(),
  supprime  boolean not null default false
);

-- 3. Agenda
create table if not exists public.todo_evenements (
  id        uuid primary key,
  titre     text not null,
  date      date not null,
  heure     text,                       -- "14:30" ou null (journée)
  couleur   text not null default '#7c5cff',
  note      text,
  cree_par  text not null default public.todo_mon_email(),
  cree_le   timestamptz not null default now(),
  maj_le    timestamptz not null default now(),
  supprime  boolean not null default false
);

-- maj_le posé par le serveur : sert à la synchronisation incrémentale
create or replace function public.todo_touch() returns trigger
language plpgsql set search_path = '' as $$ begin new.maj_le := clock_timestamp(); return new; end $$;
drop trigger if exists todo_taches_touch on public.todo_taches;
create trigger todo_taches_touch before insert or update on public.todo_taches for each row execute function public.todo_touch();
drop trigger if exists todo_evenements_touch on public.todo_evenements;
create trigger todo_evenements_touch before insert or update on public.todo_evenements for each row execute function public.todo_touch();
create index if not exists todo_taches_maj on public.todo_taches (maj_le);
create index if not exists todo_evenements_maj on public.todo_evenements (maj_le);

-- 4. Sécurité : seuls les membres voient et modifient ; seuls les admins gèrent les membres
alter table public.todo_membres enable row level security;
alter table public.todo_taches enable row level security;
alter table public.todo_evenements enable row level security;

drop policy if exists "membres lisent" on public.todo_membres;
create policy "membres lisent" on public.todo_membres for select using ((select public.todo_est_membre()));
drop policy if exists "admins gerent" on public.todo_membres;
create policy "admins gerent" on public.todo_membres for all using ((select public.todo_est_admin())) with check ((select public.todo_est_admin()));

drop policy if exists "membres taches" on public.todo_taches;
create policy "membres taches" on public.todo_taches for all using ((select public.todo_est_membre())) with check ((select public.todo_est_membre()));
drop policy if exists "membres evenements" on public.todo_evenements;
create policy "membres evenements" on public.todo_evenements for all using ((select public.todo_est_membre())) with check ((select public.todo_est_membre()));

-- Chaque membre peut changer son prénom et sa couleur (pas son statut admin)
create or replace function public.todo_mon_profil(p_prenom text, p_couleur text) returns void
language sql security definer set search_path = '' as $$
  update public.todo_membres set prenom = left(p_prenom, 40), couleur = left(p_couleur, 9) where email = public.todo_mon_email() $$;

revoke execute on function public.todo_mon_profil(text, text) from anon, public;
grant execute on function public.todo_mon_profil(text, text) to authenticated;
revoke execute on function public.todo_est_membre() from anon, public;
revoke execute on function public.todo_est_admin() from anon, public;
grant execute on function public.todo_est_membre() to authenticated;
grant execute on function public.todo_est_admin() to authenticated;

-- 5. Premier admin : remplacer l'adresse d'exemple par la vôtre avant d'exécuter
insert into public.todo_membres (email, prenom, couleur, admin)
values ('votre.email@exemple.fr', 'Prénom', '#ff6b4a', true)
on conflict (email) do nothing;

-- 6. Idées cadeaux : privées, chacun ne voit QUE les siennes (même l'autre membre ne peut pas les lire)
create table if not exists public.todo_cadeaux (
  id        uuid primary key,
  idee      text not null,
  pour      text,                       -- à qui l'offrir (texte libre, facultatif)
  cree_par  text not null default public.todo_mon_email(),
  cree_le   timestamptz not null default now(),
  maj_le    timestamptz not null default now(),
  supprime  boolean not null default false
);
drop trigger if exists todo_cadeaux_touch on public.todo_cadeaux;
create trigger todo_cadeaux_touch before insert or update on public.todo_cadeaux for each row execute function public.todo_touch();
create index if not exists todo_cadeaux_maj on public.todo_cadeaux (cree_par, maj_le);
alter table public.todo_cadeaux enable row level security;
drop policy if exists "mes cadeaux seulement" on public.todo_cadeaux;
create policy "mes cadeaux seulement" on public.todo_cadeaux for all to authenticated
  using (cree_par = (select public.todo_mon_email()) and (select public.todo_est_membre()))
  with check (cree_par = (select public.todo_mon_email()) and (select public.todo_est_membre()));
revoke all on public.todo_cadeaux from anon;
