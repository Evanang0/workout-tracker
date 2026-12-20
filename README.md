# Workout Tracker (personal PWA)

An offline workout logger for iPhone. It is plain HTML, CSS and JavaScript with no build step.
All data is stored in IndexedDB on the phone. The hosting only serves the app files. Your data stays on the phone unless you switch on the
Google Sheet upload in Settings, which sends finished workouts to a sheet in your own Google account.

## Files
```
index.html             app shell + iOS home-screen meta tags
manifest.webmanifest   name, icons, standalone display
sw.js                  offline cache – bump VERSION on every deploy
css/app.css            dark, large touch targets
js/app.js              screens: Today, logging, History, Week, Program, Settings
js/db.js               IndexedDB wrapper
js/seed.js             the starting Quad / Engine / Hinge (+ Combined) program
js/progression.js      double progression, number parsing ("69,5"), HR zones
js/export.js           "Copy log" and "Copy week" text
js/sync.js             optional upload of finished workouts to your own Google Sheet
google/                the Google script and its setup guide (SETUP.md)
js/timer.js            rest timer, beeps, bike-interval schedule
js/util.js             date helpers
tests/logic.test.js    `npm test` (Node) – progression + export format
```

## Run it on your PC
```powershell
cd C:\evan_dev\workout-tracker
python -m http.server 8000
```
Open http://localhost:8000. Use the browser's phone view (F12, then the device toolbar) to see the iPhone layout.

## Deploy to GitHub Pages (one time)
1. Create a free account at github.com if you don't have one.
2. Click **+ → New repository**, name it `workout-tracker`, set it to **Public**, and leave all the "initialize" boxes unticked. Click **Create repository**.
   Free GitHub Pages needs a public repository. That's fine: the repository holds only code, never your workouts.
3. In PowerShell on your PC (replace `YOUR-USER`):
   ```powershell
   cd C:\evan_dev\workout-tracker
   git init -b main
   git add .
   git commit -m "Workout tracker v1"
   git remote add origin https://github.com/YOUR-USER/workout-tracker.git
   git push -u origin main
   ```
   The first push opens a browser window so you can sign in to GitHub.
4. On GitHub, open the repository's **Settings → Pages**. Under *Build and deployment*, set **Source: Deploy from a branch**, then **Branch: main / (root)**, and click **Save**.
5. Wait 1–2 minutes. The page will show your URL: `https://YOUR-USER.github.io/workout-tracker/`.

## Install on the iPhone
1. Open the URL in **Safari**. It has to be Safari, not Chrome.
2. Tap **Share** (the square with an arrow), scroll down, and tap **Add to Home Screen**. Make sure **Open as Web App** is on, then tap **Add**.
3. Always open the app from the home-screen icon. The icon version keeps its own storage, separate from the Safari tab.
4. Open the app once while you have internet. After that it works fully offline, in airplane mode or a gym basement.
5. Do a test backup right away: **Settings → Export backup → Save to Files → iCloud Drive**.

## Backups
- Safari can delete a web app's data if you don't open it for a few weeks, and "Clear History and Website Data" also deletes it. The app reminds you when your last backup is more than 14 days old.
- **Export:** Settings → Export backup opens the share sheet. Save the file to iCloud Drive.
- **Restore:** Settings → Restore from backup… → pick the JSON file. This replaces everything on the phone.

## Updating the app later
1. Edit the files.
2. Change `VERSION` in `sw.js` (for example `'v1'` to `'v2'`). Without this the phone keeps the old cached copy.
3. Run `git add . ; git commit -m "..." ; git push`.
4. On the phone, open the app. When it shows "App updated", tap **Reload**. If it doesn't show, close the app and open it again.
Your data is not affected by updates.

## How progression works
- The working weight is the weight of your first completed set.
- If every target set reached the top of the rep range, the next session gets **+ increment**.
- If any set fell below the bottom of the range, the next session drops about 10 % in whole increments (92 kg with 5 kg steps becomes 82 kg).
- Otherwise the weight stays the same, and your reps are prefilled with last session's reps so you know what to beat.
- Increments, rep ranges and start weights are editable in **Program**. An exercise used in several workouts (calf raise) has one shared history.
- Only sets you tick ✓ count. Unticked sets are ignored.

## Known iPhone limits
- When the silent switch is on, iOS mutes web-app sounds, so watch the screen for the rest timer. iPhones also don't vibrate for web apps.
- The app keeps the screen awake while you log (iOS 16.4 or newer). If the phone locks anyway, the timers are still correct when you unlock it.
