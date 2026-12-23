# TermMaa

A game top-up web application built as a group project for a university database course (SIIT, Thammasat University). The code was developed with AI assistance. This is a course project, not a production system, and the payment is simulated.

## Features
- Browse and search games, and add top-up packages to a single cart
- Top up by game UID, or by game ID and password
- Purchase history, automatic refunds for failed top-ups and total savings
- Three roles: player, administrator and developer (admins manage orders, developers also manage packages and prices)

## Security features
- Website passwords hashed with bcrypt, with a password policy checked on the server
- Game passwords encrypted with AES-256-GCM
- Parameterized SQL queries (placeholders on every query)
- Separate database accounts by role
- Secrets kept in environment variables, not in the code

## Tech stack
Node.js, Express, MySQL, HTML/CSS/JavaScript

## How it works
The browser code in `public/` sends requests to the Express server. The server code (`routes`, `controllers`, `middleware`, `utils`) checks the login and permissions, then runs SQL queries on the MySQL database.

## Run locally
1. Install Node.js and MySQL.
2. Create an empty database called `termmaa` and import `hosted_import.sql` into it.
3. Run `npm install`.
4. Copy `.env.example` to `.env` and fill in your own values (see below). To use one MySQL account for everything, add `DB_USER=` and `DB_PASSWORD=` lines with your MySQL account details.
5. Run `npm start` and open http://localhost:3000.

## Environment variables
Never commit your `.env` file.

- `SESSION_SECRET`: one secret for the whole server. It signs the login session cookie so users can't forge one. Use any long random string.
- `GAME_PASS_KEY`: the AES-256-GCM key, exactly 64 hex characters, used to encrypt and decrypt saved game passwords. If it is lost or changed, saved game passwords can't be recovered. Generate one with `npm run genkey`.
- `DB_*` values: your MySQL connection details.

## Demo accounts
Demo logins are shown on the login page. They are for demonstration only.

## Known limitations
- No limit on repeated login attempts
- The payment is a demo, not a real payment gateway
- Front-end styling was generated with AI
