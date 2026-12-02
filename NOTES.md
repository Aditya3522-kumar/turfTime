What is the difference between app.js and server.js?
What is Docker doing for me here?
What is the .env file for, and why is it in .gitignore?

## Phase 0, part 2: database and routes

- A migration is a numbered SQL file that builds or changes the database tables. I use it instead of creating tables by hand, so every change is saved in a file, can be repeated on any computer, and is tracked in the schema_migrations table so it never runs twice.
- A connection pool is a small group of database connections that are opened once and reused. It's faster than opening a new connection for every request.
- I store all times in UTC (the Z at the end) because the same moment then means the same thing everywhere. I only convert to local time when showing it on screen. TIMESTAMPTZ in PostgreSQL does the conversion for me.
- A router is a group of related routes. app.js sends each address (like /turfs) to the right router.
- Known problems for later: no input checking (Phase 1), no login (Phase 2), and two people can book the same turf at the same time (Phase 3).