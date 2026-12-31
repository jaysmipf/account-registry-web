# Account Registry on the Web

A browser version of Account Registry. Sign in with the Apple Account the app's iCloud Sync uses,
and the site reads the household straight from iCloud (CloudKit JS): the owner's private database
(including the separate zone a household moves to once it's shared), or the shared database for a
household shared with you. Everything the pages show can be added and changed here. Nothing but
display choices is saved in the browser.

Hosted on GitHub Pages at https://money.fastnotes.info. Plain HTML, CSS, and JavaScript with no
build step: edit the files and push.

## Plan

1. **Done: Dashboard and registers.** Net Worth (with the 12-month chart), This Month, Account
   Balances (tiles, or every account when expanded, with Hide $0 Credit Cards), Heads Up for
   cash accounts projected to go negative, Recurring for the next three weeks, and Upcoming
   Events. All Transactions and each account's register with running balances, search, and
   the cleared filter; investments and loans show their balance updates.
2. **Done: Recurring and Balance Forecast.** Recurring's summary (monthly income, bills, left
   over, due in 30 days, the four-week bill strip, subscriptions), Upcoming by week, and All
   Items by type with collapsible sections. Balance Forecast for Checking, Savings, or Credit
   Cards over 4–13 weeks: each account's today and lowest, the week-by-week calendar (click a
   day for its transactions) on wide screens, and the chart and day list on narrow ones.
3. **Done: Insights and Trends.** Insights with the app's filters (period, accounts, category
   groups, vendor, transfers, pending): cash flow, spending by group (donut), change from the
   period before, top vendors and categories, income, and the Cash Out and Cash In tables.
   Trends for all spending, a vendor, or a category group over 12, 24, or 36 months, with the
   average, trend line, highest and lowest months, and each month's change.
4. **Done: Liabilities and Payoff Plan.** Every card and loan with usage, APR, interest and
   escrow, payment, typical spending, the balance after a payment, and payoff (a table on wide
   screens, cards on narrow ones), with the 3/6/9/12-month spending average and Hide $0 Cards.
   Each debt's payment methods compared (view only: the method is chosen in the app). The
   Payoff Plan with Avalanche or Snowball, an extra amount, and Include Mortgage.
5. **Done: Upcoming Events.** The next event large (days to go, how many in the next 30 days),
   then every event by how soon it comes, with age or years together and a no-reminder bell,
   and a search by name. The Dashboard's Upcoming Events card's See All opens it.
6. **Done: Plan and Reports in the sidebar, like the app,** with each account group's total and
   sections that collapse (remembered in this browser). **Savings Goals:** totals across active
   goals, a card per goal (ring, date, status, what to set aside each month), and archived goals.
7. **Done: Business Expense.** The home-office share of the shared bills plus business expenses
   and income for a tax year: the summary, the month table with a column per bill (cards on
   narrow screens), and Export CSV.
8. **Done: Budget.** Budget versus actual by category for any period, cleared only or with
   pending, filtered to all categories, those with a budget or activity, or those over budget:
   the summary with a gauge, then a card per group (A to Z) and income last. The Dashboard's
   This Month card links to Insights and its budget bar to Budget.

9. **Editing transactions**, in steps. Tested against the app on Dec 30, 2026: it accepts records
   added, changed, and deleted on the web when they're in Core Data's format.
   - **Done: mark cleared and verified** from a register, with Undo until the page closes. Clearing
     also verifies, on both sides of a transfer, like the app.
   - **Done: add a transaction,** with the app's vendor suggestions, category filtering, and
     matching type and direction. Trying again after a dropped connection can't add it twice.
   - **Done: edit and delete ordinary transactions,** by clicking a row. Only the changed fields are
     saved, except that emptying a field (category to None) replaces the whole record, the way Apple
     documents. Undo adds a deleted transaction back under a new record name.
   - **Done: transfers, card payments, and splits.** Both sides of a transfer, or a transaction and
     its parts, are saved in one all-or-nothing step, with the app's categories and To/From names.
     Deleting a transfer asks about the other side, like the app.
   - Editing, deleting, and Undo read the latest version from iCloud right before saving. The app
     replaces a split's parts without changing the transaction's own record, so change tags alone
     miss it; parts that weren't there before count as a change.
   - When iCloud is busy with another change (“Op-Lock failed”), a save waits and is sent again, up
     to three more times. Messages never show iCloud's technical wording; that's in the console.

   Every save is all or nothing and carries each record's change tag, so iCloud refuses it if
   another device changed the record first. Web changes don't appear in the app's Recent Changes.

10. **Done: Settings.** Style, Amounts, which sidebar items show, closed accounts, start screen, the
    transactions export, and the changes made on this website, each with Undo. They're shared with
    the app through iCloud (item 12). Until the app has synced its choices, gradients
    and a subtle Card Tint start on here, the way the site already looked.
    Hide Balances replaces amounts with “$•••” everywhere except the transaction form.

11. **Done: accounts, categories and budgets, and balance updates** (the app's Manage section, and
    Update Balance on accounts tracked by hand). Saved in iCloud, so shared with the app, on the
    same terms as transactions, with Undo.
    - Deleting a category also clears it from everything that uses it, in the same all-or-nothing
      save. iCloud takes at most 200 records at once, so a category used more than that can only be
      hidden here, or deleted in the app.
    - An amount for a single month is its own record, and the app expects one per month, so months
      added in the app since the form opened count as a change.
    - Undoing a new account or category is refused once something uses it.
    - Accounts are closed here but deleted only in the app, which makes a safety backup first.
12. **Done: the same settings everywhere.** One `AppSettings` record named `app-settings`, in the
    default zone of the person's own private database, holds the Style, Amounts, Sidebar, and
    Display choices, each with when it was made; the latest wins. The first device to sync fills
    in everything, and the website only ever adds choices made on it. Hide Balances stays on each
    device. The record type is in the app's `CloudKitSchema.ckdb` and **must be deployed to
    Production** before TestFlight or the site without `?env=dev` can save it.
    - Staying in the app: iCloud Sync and sharing, notifications, Face ID, backups, and import.
13. **Done: recurring items, savings goals, upcoming events, and Business Expense settings,** on the
    same terms as everything above, with Undo.
    - The website never adds due payments on its own; the app does that when it opens. Add Now does
      one right away and marks it with the app's key (`recurring|<item ID>|<date>`), so the app
      won't add it again.
    - Skip deletes the next payment if it's already pending in a register (asking first), and
      otherwise moves the next date on.
    - Scheduled amounts also change payments already pending, like in the app.
    - Deleting an item unlinks the transactions it added, so one with nearly 200 of them can only be
      paused here.
    - A button such as Add Now or Mark Paid has no form to try again from. When iCloud's answer is
      lost, the website checks at once whether it was saved, so pressing it again can't do it twice.
14. **Done: a category's last 12 months** (`#/category/<id>`), from Budget or the chart button in
    Categories & Budgets, **and the Business Expense PDF,** one letter-size landscape page.

## One-time setup

1. **Web keys.** In [CloudKit Console](https://icloud.developer.apple.com), open the container
   `iCloud.com.solid.education.AccountRegistry` › Tokens & Keys › API Tokens, and make one for
   **Development** and one for **Production**: Sign-in Callback “Post Message”, Allowed Origins
   `https://money.fastnotes.info` (add `http://127.0.0.1:8765` to the Development one for
   testing on this Mac). Paste them into `config.js`.
2. **Production schema.** Deploy the schema to Production (including `CD_scheduledAmountsRaw`
   from model v9), so TestFlight data has every field.
3. **GitHub.** Make a repository (for example `account-registry-web`), push this folder, and turn
   on Pages (Settings › Pages › Deploy from branch `main`, folder `/`). Set the custom domain to
   `money.fastnotes.info` and turn on Enforce HTTPS once it's offered. Free GitHub accounts
   publish Pages from public repositories only; the code holds no data or secrets.
4. **DNS.** Where `fastnotes.info` is registered, add a CNAME record: `money` → `jaysmipf.github.io`.

## Files

- `app.js`: sign-in and sign-out, the sidebar, pages, loading, and signing out after 30
  minutes with no activity (`config.idleSignOutMinutes`).
- `cloud.js`: reading the records from iCloud (nothing cached in the browser).
- `settingsync.js`: sharing the Settings choices with the app. Its names and values must match the
  app's `SyncedSetting`.
- `settings.js`: the Settings page. `style.js`: its look and amount choices, drawn by `styles.css`.
- `write.js`: saving records in the app's format. `edits.js`: what each change does, following the
  app's `TransactionWriter`. **When its rules change in the app, change them here too.**
- `session.js`: saving one open form, and working out whether a save without an answer went through.
- `manage.js`: the Accounts and Categories & Budgets pages. `itemforms.js`: the forms for accounts,
  categories, and balance updates. `items.js`: their rules, from the app's `AccountDraft`,
  `CategoryEditorView`, `BalanceUpdateView`, and `CategoryHistory`.
- `planning.js`: what the Recurring, Savings Goals, Upcoming Events, and Business Expense pages can
  change. `planforms.js`: their forms. `planitems.js`: their rules, from the app's `RecurringDraft`,
  `RecurringScheduler`, `GoalWriter`, `EventEditorView`, and `BusinessSettingsView`.
- `category.js`: one category's last 12 months. `pdf.js`: the Business Expense PDF.
- `editor.js`: the New Transaction and Edit Transaction form. `draft.js`: its rules, from the app's `TransactionDraft`,
  `TransactionType`, `PayeeIndex`, and `CategoryPicker`.
- `records.js`: turning the app's `CD_` records into accounts, categories, transactions,
  recurring items, and events; picks the household like the app (shared first).
- `calc.js`: the app's calculations, each naming the Swift type it copies. **When a rule
  changes in the app, change it here too.**
- `dashboard.js`, `register.js`, `recurring.js`, `forecast.js`, `insights.js`, `trends.js`, `liabilities.js`, `events.js`, `goals.js`, `business.js`, `budget.js`: the pages.
- `ui.js`: elements, amounts, line icons standing in for SF Symbols, cards.
- `dates.js`: day-based dates (the app's `DayDate`).
- `sample.js`: made-up records for `?sample`.
- `app-icon.png`, `favicon-*.png`, `apple-touch-icon.png`: the app's icon, from the installed
  Mac app (`iconutil -c iconset` on its `AppIcon.icns`).
- `styles.css`: the app's Forest colors, corner sizes, and red and green, light and dark.

## Environments and testing

- The site uses **Production** (TestFlight and App Store data). Add `?env=dev` for
  **Development** (builds run from Bitrig).
- `?sample` shows made-up data with no sign-in, for checking layouts:
  `python3 -m http.server 8765 --bind 127.0.0.1`, then open http://127.0.0.1:8765/?sample.

## Releasing

Run `./bump-version.sh` before committing, so browsers fetch the new files instead of a saved
copy. A new `.js` file must also be added to the import map in `index.html`. Then `git push`.
