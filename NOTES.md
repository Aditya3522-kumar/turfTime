What is the difference between app.js and server.js?
What is Docker doing for me here?
What is the .env file for, and why is it in .gitignore?

## Phase 0, part 2: database and routes

- A migration is a numbered SQL file that builds or changes the database tables. I use it instead of creating tables by hand, so every change is saved in a file, can be repeated on any computer, and is tracked in the schema_migrations table so it never runs twice.
- A connection pool is a small group of database connections that are opened once and reused. It's faster than opening a new connection for every request.
- I store all times in UTC (the Z at the end) because the same moment then means the same thing everywhere. I only convert to local time when showing it on screen. TIMESTAMPTZ in PostgreSQL does the conversion for me.
- A router is a group of related routes. app.js sends each address (like /turfs) to the right router.
- Known problems for later: no input checking (Phase 1), no login (Phase 2), and two people can book the same turf at the same time (Phase 3).

## Phase 1: Validation and error handling

- Validation means checking incoming data before using it. I use Zod schemas to describe what valid data looks like, and a validate middleware stops bad requests with a 400.
- A middleware is a function that runs before the route. It either stops the request or passes it on with next().
- Status codes: 400 means the client sent something wrong, 404 means not found, 409 means it already exists, 500 means a bug on our side.
- The error handler is one place at the bottom of app.js that turns every error into a clean JSON answer. It logs the details in the server terminal and hides them from the user, so nobody can learn how my database is built.
- Rules in the code (Zod) and rules in the database (CHECK, foreign keys, UNIQUE) both matter. The code gives friendly messages, and the database is the last safety net.
- My mistake to remember: I ran npm install in the wrong folder.

## Phase 1: Validation and error handling

- Validation means checking incoming data before using it. I use Zod schemas to describe what valid data looks like, and a validate middleware stops bad requests with a 400.
- A middleware is a function that runs before the route. It either stops the request or passes it on with next().
- Status codes: 400 means the client sent something wrong, 404 means not found, 409 means it already exists, 500 means a bug on our side.
- The error handler is one place at the bottom of app.js that turns every error into a clean JSON answer. It logs the details in the server terminal and hides them from the user, so nobody can learn how my database is built.
- Rules in the code (Zod) and rules in the database (CHECK, foreign keys, UNIQUE) both matter. The code gives friendly messages, and the database is the last safety net.
- My mistake to remember: I ran npm install in the wrong folder. Before any npm or file command, check that the prompt ends with \backend>. Before any npm or file command, check that the prompt ends with \backend>.


## Phase 2: Authentication and roles

- I never store passwords. I store a bcrypt hash, which is a one-way scramble with a random salt, so two users with the same password get different hashes. The cost of 12 makes guessing slower.
- After login the server gives two JWT tokens in httpOnly cookies. The access token lives 15 minutes and is sent on every request. The refresh token lives 7 days and is only sent to /auth.
- httpOnly means JavaScript can't read the cookie, so injected scripts can't steal it. sameSite lax limits cross-site requests. secure sends it over HTTPS only in production.
- Refresh tokens are rotated: each one works once. I store only its hash in the database. If an old one is used again, I treat it as stolen and cancel all tokens of that user.
- 401 means I don't know who you are (not logged in). 403 means I know who you are but you are not allowed.
- The user id for a booking comes from the token, never from the request body, so nobody can book as someone else.
- Login gives the same error for a wrong email and a wrong password, so attackers can't find out which emails exist.
- Limit I know about: an access token can't be cancelled before it expires, which is why it only lives 15 minutes.


## Phase 3: Overlap and race condition

- A race condition is a bug that depends on timing. My first booking code checked "is the slot free?" and then saved. Two requests at the same moment both saw "free" and both saved, so one slot was booked twice (check-then-act).
- Two bookings overlap if A.start < B.end AND B.start < A.end. Back-to-back (7-8 and 8-9) is fine.
- A transaction groups steps so they all succeed or all roll back. It must use one connection (pool.connect), and I must always release it in finally.
- SELECT ... FOR UPDATE on the turf row is a row lock: other bookings for the same turf wait in line, others turfs are not blocked. It lives in the database, so it works with many servers (an in-memory mutex would not).
- An exclusion constraint (EXCLUDE USING gist with tstzrange) makes the database itself refuse overlapping bookings, even if the code has a bug or someone inserts by hand. Error code 23P01 becomes a 409.
- Layers: code check (friendly message), row lock (orderly queue), constraint (final guarantee). I proved it by removing the lock and the constraint still gave exactly 1 booking.
- A fix for a race must be tested under parallel load many times, not once. tests/race.js does this.

## Phase 4: Slot hold with Redis

- A hold reserves a slot for 5 minutes while the user pays. It must free itself if the user disappears, and two people clicking at once must not both get it.
- Redis keeps data in memory and supports TTL (a key deletes itself after N seconds). SET key value NX PX ms sets a key only if it doesn't exist and expires it, atomically. That is the building block of a distributed lock.
- An in-memory mutex only works inside one Node process. A Redis lock is shared by all servers, so it still works when I run several.
- Lock rules: always a TTL (so a crash can't hold it forever), a random token per lock, release only if the token is mine (done in a Lua script so it's atomic), and retry for a short time then return 503.
- Creating a hold = take a short lock per turf, check booked slots in Postgres and active holds in Redis, then save. Without the lock, 30 parallel requests created several holds (I saw it fail).
- Postgres is still the source of truth for real bookings (row lock + exclusion constraint from Phase 3). Confirming a hold calls the same createBooking.
- Status codes: 409 slot taken or held, 410 hold expired, 403 hold belongs to someone else, 503 server busy.


## Phase 5: Idempotency

- A retry is the same request arriving twice: a double click, a lost response, an automatic retry. Idempotent means doing it twice has the same effect and the same answer as doing it once.
- Before this phase a retry got 409 "already booked" even though the first request worked, so the user thought it failed. For payments a retry could charge twice.
- The client sends an Idempotency-Key header (a random id, one per user action). The server saves the answer under that key and replays it on a retry without running the code again.
- Keys are stored in Redis as idem:userId:method:url:key, so one user can never receive another user's answer. The body is hashed (fingerprint): the same key with a different body gives 422.
- SET NX claims the key atomically, so two identical requests at the same instant run the code once and the other gets 409 "still being processed". The processing marker expires after 60 seconds so a crash can't block a key. Finished answers are kept 24 hours.
- Only 2xx answers are saved. A failed request deletes the key so the client can fix it and retry.
- The header is optional for now. In Phase 7 payments will require it.
- Idempotency (same answer on retry) and the database constraint (no double booking) solve different problems, and I need both.

## Phase 6: Security hardening and audit log

- Threats I handled: brute force (rate limits), flooding (global limit), injection (validation and parameterized queries), XSS (JSON-only answers, nosniff, frontend must escape), CORS, IDOR, huge bodies, vulnerable libraries, leaked secrets, and no accountability.
- Rate limiting counts requests per visitor in a time window in Redis (INCR plus EXPIRE in one Lua script). Too many gives 429 with a Retry-After header. Login is limited per email (5 per 15 min) and per IP. Limits live in Redis so all servers share them. If Redis is down it fails open.
- Helmet sets safe browser headers. CORS lets only my frontend origin call the API with cookies. CORS protects browser users, not the API itself.
- IDOR means changing an id in the URL to reach someone else's data. Every object access checks ownership, and returns 404 instead of 403 so ids can't be probed.
- Cancel is a soft delete: the row stays, status becomes CANCELLED, and the exclusion constraint ignores it so the slot is free again.
- The audit log records who did what, when, from which IP. A trigger makes it append-only. Booking audit rows are written in the same transaction as the booking, so there is no booking without a record. Passwords are never logged.
- Security is layers: the app can have a bug, so the database also enforces rules.
- npm audit fix (never --force), Dependabot for weekly updates, and I checked .env was never committed.