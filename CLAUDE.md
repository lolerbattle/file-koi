# File Master

## Stack
- Next.js (App Router) + TypeScript + Tailwind
- Supabase (Postgres + Auth) for database and login
- Stripe for subscriptions
- Hosted on Vercel

## Security rules (non-negotiable)
- Never put secret keys (Stripe sk_, Supabase service role) in client code or NEXT_PUBLIC_ variables
- All secrets live in .env.local, which is never committed
- Row-level security enabled on every Supabase table
- Always use parameterised queries / the Supabase client, never string-built SQL
- Verify Stripe webhook signatures; subscription status is only ever set by verified webhooks
- Validate all user input on the server

## Working style
- Plan before writing code for anything non-trivial, and wait for approval
- Explain what you changed and why
- Keep changes small and focused so they're easy to review

## Ownership
- Only edit files in the folders for the current task
- Ask before changing shared files (app/layout.tsx, components/, package.json)

## Git rules
- Never commit or push directly to main
- Stay on the current branch; don't switch or create branches unless asked
- Only push the current branch, and only when asked
- Before committing, show which branch you're on