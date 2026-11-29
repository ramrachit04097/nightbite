# NightBite Supabase Backend Setup

## 1. Environment Variables
Set these public client variables in your `.env` (or AI Studio Secrets):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

Never expose `SUPABASE_SERVICE_ROLE_KEY` in frontend `VITE_*` variables.

## 2. Run Database Migration
Execute `supabase/migrations/001_nightbite_schema.sql` in the **Supabase SQL Editor**.
This provisions:
- Tables: `users`, `admins`, `products`, `orders`, `order_items`, `daily_order_tracking`
- Strict IST (`Asia/Kolkata`) unique constraint `(user_id, order_date)` on `daily_order_tracking`
- Row Level Security (RLS) policies on all tables
- Atomic RPC functions for order placement, acceptance, collection, cancellation, expiration, stock updates, and customer blocking
- Storage bucket `product-images` and admin upload policies
- Realtime publication for `products`, `orders`, `users`, and `daily_order_tracking`
- `pg_cron` job `nightbite_expire_orders` (every minute)

## 3. Enable Anonymous Sign-Ins
In **Supabase Dashboard -> Authentication -> Providers / Settings**, enable **Allow anonymous sign-ins** so students can tap **CONTINUE AS GUEST**.

## 4. Create Your First Admin Account
1. In **Supabase Dashboard -> Authentication -> Users**, create a user with Email + Password.
2. Copy the user's UUID and run in the SQL Editor:
   ```sql
   INSERT INTO public.admins (auth_user_id) VALUES ('<ADMIN_AUTH_USER_UUID>');
   ```
3. Visit `/admin/login` in the app to sign in.

## 5. Optional Edge Function for Scheduled Expiration
If `pg_cron` is disabled on your Supabase plan, deploy `supabase/functions/expire-orders/index.ts` and invoke it every minute via Supabase Scheduled Functions / external cron.
