-- ==============================================================================
-- Migration: Device-Bound Welcome Credits & Anti-Abuse Tracking
-- Enforces: 2 free welcome credits per physical device across Guest & Auth accounts
-- ==============================================================================

-- 1. Create public.device_welcome_claims table
create table if not exists public.device_welcome_claims (
    device_id text primary key,
    user_id uuid references auth.users(id) on delete set null,
    credits_remaining int default 2 not null check (credits_remaining >= 0),
    claimed_at timestamptz default now() not null
);

-- Enable RLS
alter table public.device_welcome_claims enable row level security;

-- Policies for device_welcome_claims
drop policy if exists "Device claims viewable by everyone" on public.device_welcome_claims;
create policy "Device claims viewable by everyone"
on public.device_welcome_claims for select
using (true);

drop policy if exists "Authenticated users can insert device claims" on public.device_welcome_claims;
create policy "Authenticated users can insert device claims"
on public.device_welcome_claims for insert
with check (true);

-- 2. Add device_id to public.profiles if not exists
alter table public.profiles
add column if not exists device_id text;

-- 3. Atomic RPC to claim or synchronize device welcome credits
create or replace function public.claim_or_sync_device_credits(
    p_device_id text,
    p_user_id uuid,
    p_local_credits int default 2
)
returns int as $$
declare
    v_existing_claim public.device_welcome_claims%rowtype;
    v_profile_balance int;
    v_final_credits int;
begin
    if p_device_id is null or p_device_id = '' then
        -- If no device id provided, fallback to current user profile balance
        select credits_balance into v_final_credits from public.profiles where id = p_user_id;
        return coalesce(v_final_credits, 2);
    end if;

    -- Lock or check existing device claim
    select * into v_existing_claim from public.device_welcome_claims where device_id = p_device_id for update;
    
    -- Check user's current profile balance
    select credits_balance into v_profile_balance from public.profiles where id = p_user_id for update;

    if not found then
        -- First time this device is registered!
        -- Cap starting credits at min(p_local_credits, 2)
        v_final_credits := greatest(0, least(coalesce(p_local_credits, 2), 2));
        
        insert into public.device_welcome_claims (device_id, user_id, credits_remaining)
        values (p_device_id, p_user_id, v_final_credits)
        on conflict (device_id) do update
        set credits_remaining = excluded.credits_remaining;

        -- Update user's profile
        update public.profiles
        set credits_balance = v_final_credits,
            device_id = p_device_id
        where id = p_user_id;

        return v_final_credits;
    else
        -- Device has ALREADY claimed welcome credits before (e.g. as guest or previous account)!
        -- If user has purchased credits (> 2), preserve their purchased balance.
        -- Otherwise, set their balance to min(profile_balance, device_claim.credits_remaining).
        if v_profile_balance > 2 then
            v_final_credits := v_profile_balance;
        else
            v_final_credits := greatest(0, least(coalesce(p_local_credits, 2), v_existing_claim.credits_remaining));
        end if;

        -- Update device claim to current user
        update public.device_welcome_claims
        set user_id = p_user_id,
            credits_remaining = least(v_existing_claim.credits_remaining, v_final_credits)
        where device_id = p_device_id;

        -- Update user's profile with carried-over balance
        update public.profiles
        set credits_balance = v_final_credits,
            device_id = p_device_id
        where id = p_user_id;

        return v_final_credits;
    end if;
end;
$$ language plpgsql security definer;

-- 4. Deduct film credit also updates device_welcome_claims if device_id is linked
create or replace function public.deduct_film_credit(p_user_id uuid)
returns boolean as $$
declare
  v_balance int;
  v_device_id text;
begin
  select credits_balance, device_id into v_balance, v_device_id
  from public.profiles where id = p_user_id for update;

  if v_balance is null or v_balance < 1 then
    return false;
  end if;

  update public.profiles
  set credits_balance = credits_balance - 1
  where id = p_user_id;

  if v_device_id is not null and v_device_id <> '' then
    update public.device_welcome_claims
    set credits_remaining = greatest(0, credits_remaining - 1)
    where device_id = v_device_id;
  end if;

  return true;
end;
$$ language plpgsql security definer;
