# Send workouts to a Google Sheet

Do this once, on the PC. It takes about 5 minutes. Use the Google account that is connected to Claude.

## 1. Create the sheet and add the script
1. Open https://sheets.new and name the sheet `Workout Log`.
2. Menu **Extensions → Apps Script**. A code editor opens.
3. Delete what is there, paste everything from [Code.gs](Code.gs), and click the **Save** icon.

## 2. Publish it
1. Top right: **Deploy → New deployment**.
2. Click the gear icon next to "Select type" and choose **Web app**.
3. Set **Execute as: Me** and **Who has access: Anyone**. ("Anyone with Google account" does not work.)
4. Click **Deploy**, then **Authorize access**, and choose your account.
   Google warns that it hasn't verified the app, because it is your own private script.
   Click **Advanced → Go to … (unsafe)**. It should only ask for access to this one spreadsheet
   ("the spreadsheets that this application has been installed in"). Allow it.
5. Copy the **Web app URL**. It ends with `/exec`.

Check: open the URL in a browser. It should say "Workout upload is running."

## 3. Connect the app
1. Get the address onto the iPhone privately, for example in an Apple Note or an email to yourself.
2. In the app: **Settings → Google Sheet upload**, paste it, tap **Connect**.
3. It sends all finished workouts and then shows "✓ In your Google Sheet".

From then on every finished workout is sent automatically. Without internet it waits and goes out the next
time the app is open and online. Editing or deleting a workout updates the sheet too.

## 4. Optional: Apple Watch heart rate (Health Auto Export, Premium)
In Health Auto Export create an automation: destination **REST API**, format **JSON**, URL = the same `/exec` address.
Data type **Workouts**, **Include Workout Metrics on**, time grouping **Minutes**, **Include Route Data off**, version **v2**,
date range **Default**. The workouts appear in the tab `Watch`, one row each, with the average heart rate per minute.

## Good to know
- **The address is the key.** Whoever has it can add, change or delete workouts in this sheet (but not read them).
  Never commit it or post it. If it leaks: **Deploy → Manage deployments → Archive**, then make a new deployment.
- App backups contain the address too, so keep them private.
- The sheet is a copy for Claude. The app never reads it back: for restoring, use the JSON backup.
- Don't edit the `Sessions`, `Sets` and `Watch` tabs by hand. Use other tabs for your own notes.
- If Code.gs changes later: paste the new version, then **Deploy → Manage deployments → pencil → Version: New version → Deploy**.
  This keeps the same address.
