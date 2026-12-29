# Game Grid: a board game night planner

Plan board game nights with your friends: you propose the dates, they say when they can come and vote for the games to play.

From a slightly geeky board game lover to board game lovers: an open, free project, built with free tools. It is the companion of [Board Game Wall](https://github.com/fflaminio/board-game-catalog), the online catalog of your collection, where it finds the games to vote for.

The interface is in Italian. All names and dates in the images are made up.

![The login page, with two light cycles racing on a neon grid](docs/images/home-desktop.jpg)

## What you get

- **A calendar for the whole group**: every session shows its time, who is coming and how many games are suggested. One tap to say yes, one more to say no.
- **Votes for the games**: for each date, players pick from your shortlist or from your whole collection. The ranking is a race between light cycles.
- **Confirmed sessions**: choose the final session and its place; it turns orange for everybody.
- **Organizer area**:
  - add dates with ready-made time slots, notes and titles, and publish them when they are ready;
  - choose the games to propose, starting from the favorites of your Board Game Wall;
  - see every player's dates and votes;
  - download the calendar as an image, ready for the group chat.
- **Player accounts**: nickname and password, with email confirmation and password recovery.
- **Always in line with your collection**: new games, titles and covers arrive from your Board Game Wall by themselves.
- **Free to host**: GitHub, Cloudflare and Gmail free plans, no server to manage.

![The calendar: confirmed session in orange, chosen dates in blue](docs/images/calendar-desktop.jpg)

![The ranking of the suggested games](docs/images/ranking-desktop.jpg)

![The organizer area](docs/images/organizer-desktop.jpg)

![The calendar image to share with the group](docs/images/calendar-export.jpg)

![On mobile: login, dates, suggested games and votes](docs/images/mobile.jpg)

## Contents

- [How it works](#how-it-works)
- [Make your own Game Grid](#make-your-own-game-grid)
  - [Step 1. Choose the collection](#step-1-choose-the-collection)
  - [Step 2. Prepare the emails](#step-2-prepare-the-emails)
  - [Step 3. Put the site online: choose A or B](#step-3-put-the-site-online-choose-a-or-b)
  - [Step 4. Make it yours](#step-4-make-it-yours)
  - [Step 5. Plan the first game night](#step-5-plan-the-first-game-night)
- [Troubleshooting](#troubleshooting)
- [For developers](#for-developers)
- [Privacy and security](#privacy-and-security)
- [Credits](#credits)
- [License](#license)

## How it works

```
Board Game Wall ──(titles, covers, favorites)──> Game Grid <──> Cloudflare database
                                                    │            (dates, players, votes)
                                                    ▼
                                    Google Apps Script ──> emails from your Gmail
```

- **Cloudflare** hosts the site and its database. Every change in your GitHub repository is published in 1–2 minutes.
- **Your Board Game Wall** provides the games. Game Grid only reads its public catalog.
- **A small script in your Google account** sends the emails: address confirmation, password recovery and a notice to you when a player joins.

## Make your own Game Grid

**What you need:** a computer with a web browser and three free accounts: [GitHub](https://github.com/signup), [Cloudflare](https://dash.cloudflare.com/sign-up) and [Google](https://accounts.google.com/signup). No programming and no software to install.

### Step 1. Choose the collection

Game Grid proposes the games of a Board Game Wall:

- **Your games:** follow the guide of [Board Game Wall](https://github.com/fflaminio/board-game-catalog) and note the address of your site, ending in `.workers.dev`.
- **Just trying:** use the address of the live example at the top of that guide.

### Step 2. Prepare the emails

New players confirm their address by email, so nobody can register without this step.

1. Open https://script.google.com and create a **New project**.
2. Replace the sample code with the text of [`mail/Codice.gs`](mail/Codice.gs) and save.
3. Choose the function `configura`, click **Run** and authorize the script with your Google account.
4. The log shows `MAIL_KEY:` followed by a long code. Note the code.
5. Click **Deploy → New deployment**, choose the type **Web app** and set:
   - **Execute as**: Me;
   - **Who has access**: Anyone. The script sends only the requests that carry your key.
6. Click **Deploy** and note the web app address, ending with `/exec`. This is your `MAIL_URL`.

The site sends at most 90 emails a day, to stay within the Gmail limit.

### Step 3. Put the site online: choose A or B

You need these values:

| Name | Value |
|---|---|
| `ADMIN_PASSWORD` | Your organizer password: long, and not used elsewhere |
| `ORGANIZER_EMAIL` | The address that receives a message when a player joins |
| `MAIL_URL` | The web app address from step 2 |
| `MAIL_KEY` | The code from step 2 |
| `WALL_URL` | The address of your Board Game Wall, starting with `https://` and without a final slash |

#### Option A. Automatic: fewer steps, for beginners

1. Click this button:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/fflaminio/board-game-night-planner)

2. Log in to Cloudflare and allow it to access your GitHub. It creates your own copy of the project.
3. Fill in the values of the table and keep the other settings as they are.
4. Click **Deploy**. After 2–3 minutes Cloudflare shows the address of your site, ending in `.workers.dev`.

#### Option B. Manual: more steps, more control

1. On this page click **Fork**, then **Create fork**.
2. In Cloudflare open **Storage & databases → D1 SQLite Database → Create**, name it `game-grid-db` and copy its **Database ID**.
3. In your fork edit `wrangler.jsonc`: put your Database ID in `database_id` and your Board Game Wall address in `WALL_URL`. Commit the changes.
4. In Cloudflare open **Workers & Pages → Create application → Import a repository** and select your fork:
   - **Project name**: `game-grid`;
   - **Build command**: empty;
   - **Deploy command**: `npm run deploy`. It also creates the tables.
5. In your Worker open **Settings → Variables and Secrets** and add the other four values of the table as **Secret**, then deploy.

### Step 4. Make it yours

Edit these files in your repository on GitHub:

| What | Where |
|---|---|
| Site name, description and address in shared links | the `<title>` and `<meta>` lines of `public/index.html`: replace `your-site.workers.dev` |
| Image of shared links | `public/og.png`, 1200 × 630 pixels |
| Sender name of the emails | `mail/Codice.gs`, in your Google project |
| Colors | the first lines of `public/style.css` |
| A Board Game Wall with its own domain | add the domain next to `img-src` in `public/_headers`, or its covers do not appear |

### Step 5. Plan the first game night

1. Open your site and add `#admin` to the address. Enter your organizer password.
2. **Incontri** (sessions): tap the days, choose the time slots, then **Pubblica il calendario**.
3. **Giochi** (games): tap the covers to propose.
4. Send the address of the site to your friends. They register, choose the dates and vote.
5. When a date works, click **Conferma** and write where you meet.

Confirming a session deletes the other sessions of the same day, with their answers and votes.

## Troubleshooting

| What you see | What to do |
|---|---|
| *Manca la password admin nelle impostazioni di Cloudflare* | The `ADMIN_PASSWORD` secret is missing: add it in **Settings → Variables and Secrets**. |
| *Non riusciamo a mandarti la mail* | Check `MAIL_URL` and `MAIL_KEY`, and that the web app is open to **Anyone**. The daily limit may also be reached. |
| *Il Board Game Wall non risponde* | Open the address in `WALL_URL`: the catalog must be online. |
| Games appear without covers | Your Board Game Wall has its own domain: see `public/_headers` in step 4. |
| *Troppi tentativi* | Too many attempts: wait 15 minutes. |

## For developers

The site is plain HTML, CSS and JavaScript, with no framework, no build step and no dependencies. The API is a Cloudflare Worker with a D1 database.

| Path | Content |
|---|---|
| `public/` | the page: `index.html`, `app.js`, `style.css` |
| `src/worker.js` | the API, under `/api/` |
| `migrations/` | D1 tables |
| `mail/Codice.gs` | Google Apps Script that sends the emails |
| `dev/` | local server, made-up collection and tests |
| `wrangler.jsonc`, `.dev.vars.example` | Cloudflare configuration; list of the secrets |

Run it locally with Node.js 22.5 or later. The database is in memory and starts empty; emails are printed in the terminal.

```
git clone https://github.com/fflaminio/board-game-night-planner.git
cd board-game-night-planner
npm run dev
npm test
```

The site opens at http://localhost:8791, the organizer area at http://localhost:8791/#admin with password `griglia`. The local site and the tests use a small made-up collection.

## Privacy and security

- Passwords never leave the browser: the server receives a derived key and stores only its salted hash.
- Emails are visible only to the organizer.
- The nicknames of the players appear in the login menu, so anyone with the address of your site can read them.
- Anyone with the address and a valid email can register. The organizer can remove a player at any time.

## Credits

- **Games and covers**: they come from the connected Board Game Wall. Game data is from [BoardGameGeek](https://boardgamegeek.com); covers belong to their publishers and appear in the images above only as an example.
- **Fonts**: Michroma and Saira, from Google Fonts, under the SIL Open Font License.

## License

The code is released under the MIT License (see `LICENSE`). Covers, game data and fonts keep their own terms.

Made with the help of Claude (Anthropic).
