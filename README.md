# Family Planner

A shared week planner for busy families. Fill in work, school and childcare, and it shows you the gaps: every time a child has nobody looking after them.

![Two views of the planner on a phone, showing gaps in cover and each person's day](docs/planner.png)

## What it does

- **Finds the gaps.** It checks every quarter of an hour, every day, for each child.
- **Fills in the boring bits.** Give it working hours, travel, school times and childcare, and it fills the week.
- **Has two weeks:** one for term time and one for the holidays, with your holiday dates deciding which applies.
- **Shows up in your calendar.** Each person gets a link for Apple or Google Calendar, so each can have their own colour.
- **Is shared.** Everyone sees the same plan. If two people change it at once, the second is told instead of overwriting the first.
- **Keeps earlier versions**, so you can go back if something goes wrong.
- **Is private.** Only the email addresses you choose can open it. It runs in your own Cloudflare account, and nobody else holds your data.

### What it doesn't do

- It's built for **two adults** and up to 12 children. With one adult, mark the second as at work all week, or they'll count as being around. More adults means changing the code.
- It plans a **usual** week. Put one-off changes, like a swapped pick-up, in your ordinary calendar.
- Calendar links go one way. Changing an event in your calendar doesn't change the plan.
- Times are UK times, and the wording is British.

## Set it up

You need a free [GitHub](https://github.com) account and a free [Cloudflare](https://dash.cloudflare.com) account. Your own domain is optional. Cloudflare moves its menus around, so names may differ slightly.

### 1. Copy this repo

Select **Fork**. The copy will be public, which is fine: your plan is never kept in it. Don't add anything private to it.

### 2. Put it on Cloudflare

1. Go to **Workers & Pages > Create > Import a repository** and pick your copy.
2. Name the Worker `family-planner`. If you choose another name, change `"name"` in `wrangler.jsonc` to match.
3. Leave the build command empty. The deploy command is `npx wrangler deploy`.
4. Deploy. Cloudflare makes the database for you the first time.

Your planner is now at `https://family-planner.<your-subdomain>.workers.dev`. It says **Nearly there**, because it's locked to everyone until you finish step 3.

To use your own domain, add it under the Worker's **Settings > Domains & Routes > Add > Custom domain**. Do this before step 3.

### 3. Choose who can open it

This uses Cloudflare Access, which is free for small groups.

1. Open **Zero Trust**. The first time, choose a team name and the Free plan. Your team domain is `<team name>.cloudflareaccess.com`.
2. Under **Integrations > Identity providers**, add **Passkeys**, so people can sign in with their face, fingerprint or phone lock. Or use **One-time PIN**, which emails a code each time.
3. Go to **Access controls > Applications > Create new application > Self-hosted and private**.
4. Add a public hostname: your planner's address, with the path `planner`.
5. Add a second one: the same address, with the path `planner/*`.
6. Create a policy with the action **Allow**. Under **Include**, choose **Emails** and add each person's address. Don't use "Emails ending in".
7. Create the application, then open it again and copy its **Application Audience (AUD) Tag**.

**Only lock those two paths.** If you lock the whole address, or use the Worker's own **Enable Access** button, calendar links will stop working, because calendar apps can't sign in.

### 4. Connect the two

In the Worker's **Settings > Variables and Secrets**, add two plain text variables, then deploy:

| Name | Value |
| --- | --- |
| `ACCESS_TEAM_DOMAIN` | `<team name>.cloudflareaccess.com` |
| `ACCESS_AUD` | the AUD tag you copied |

Open your planner's address and sign in. In a private window, check that it asks you to sign in.

### 5. Fill in your week

The planner opens on **Set up**. Work down the page: names, holiday dates, work, school, then **Fill in parenting**. Then look at the gaps.

On a phone, open it in your browser and use **Add to Home Screen**.

## If something isn't right

| What you see | Likely cause |
| --- | --- |
| **Nearly there** | One of the variables in step 4 is missing, or it hasn't been deployed since you added them |
| **It's locked**, after signing in | The team domain or AUD tag is mistyped |
| **It's locked**, without being asked to sign in | That address and path aren't covered in step 3 |
| No sign-in email arrives | That address isn't in the policy |
| "The planner's storage isn't connected yet" | The database wasn't made. Run `npx wrangler d1 create family-planner` and add the `database_id` it gives you to `wrangler.jsonc` |
| A calendar link won't load | The whole address is locked, not just the two paths in step 3 |

## Make it yours

| What | Where |
| --- | --- |
| School holidays, for an **Add school dates** button | `public/planner/holidays.js` |
| Colours, light and dark | the top of `public/styles/site.css` |
| Activities, their colours and the usual times | the top of `public/planner/plan.js` |
| The title | `public/planner.html` |

## Privacy and security

- Everything under `/planner` needs a sign-in, which the Worker checks itself on every request. Until Access is connected, nobody gets in.
- **Calendar links work without a sign-in.** Each has a long random code in it, and anyone who has one can see the week. All your links share the same code, so keep them in the family. **Set up > In your calendar** can replace or switch them off. They use initials unless you choose full names.
- The page loads nothing from other companies and has no tracking.
- The plan is kept in a D1 database in your Cloudflare account. For a copy, use **Set up > Copies**, or run `npx wrangler d1 export family-planner --remote --output planner.sql`.

Found a security problem? Please report it privately, using **Security > Report a vulnerability** on this repo.

## How it works

One Cloudflare Worker and a few plain files, with no build step.

| File | What it does |
| --- | --- |
| `src/worker/index.js` | Decides what each request gets |
| `src/worker/lock.js` | Checks the sign-in |
| `src/worker/planner.js` | Saves the plan, its earlier versions and the calendar code |
| `src/worker/calendar.js` | Turns the plan into a calendar |
| `public/planner/plan.js` | The rules, such as what counts as a gap |
| `public/planner/planner.js` | The page |

It needs Node 22.13 or newer. Run `npm install`, then `npm test`. `npm run dev` runs it on your computer, but only shows the locked page, as there's no sign-in there.

## Licence

Family Planner is released under the [PolyForm Noncommercial License 1.0.0](LICENSE). In plain English: you're free to use, copy and change it for yourself, your family and friends, for study, and in charities, schools and public bodies, but not for anything commercial. The full terms in `LICENSE` are what count.

The fonts, [Corben](public/fonts/OFL-Corben.txt) and [Andika](public/fonts/OFL-Andika.txt), have their own licence, the SIL Open Font License.
