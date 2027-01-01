# Privacy Policy — New Tab

_Last updated: 1 January 2027 (your own photos as wallpapers; where gallery pictures come from)_

New Tab is a browser extension that replaces your browser's new tab page.
This policy explains what it stores, what leaves your device, and why.

**Short version:** New Tab has no analytics and no tracking. If you use the
free version, everything you set up stays in your browser and there is no
account. If you buy **New Tab Premium** and sign in, a copy of your New Tab
settings, Quick Links, notes and background is stored on our server so it can
sync to your other devices — nothing else. The only other things that reach
other websites are the searches you type and the pictures (icons and
backgrounds) the page needs to show. You can download or delete all of your
data at any time in **Settings → Privacy & Data**.

## What New Tab stores, and where

All of it is stored by your browser, on your device. Unless you sign in to
Premium (below), the developer never receives any of it.

| What                                                                                                                                                      | Where it is kept                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings: which widgets are on, search engine, theme, Quick Links and their layout                                                                        | `chrome.storage.sync`. If you have turned on your browser's own sync, your browser copies these to your other devices through your browser account. New Tab has no sync service of its own. |
| Quick Notes text                                                                                                                                          | `chrome.storage.local` (this device only)                                                                                                                                                   |
| Background you choose (an image link, a colour or a gradient) and your recent background links                                                            | `chrome.storage.local` (this device only)                                                                                                                                                   |
| Photos you upload as wallpapers, the cutout made from each, and the cutout model (below)                                                                  | the page's `IndexedDB` (this device only; never synced)                                                                                                                                     |
| Small caches that make the page open faster (current background, last search engine, hints you have dismissed)                                            | the page's `localStorage` (this device only)                                                                                                                                                |
| Feed: what it has learned (a weight per topic), articles you opened, liked, saved or hid, and the last copy of the feed and of up to 30 articles you read | `chrome.storage.local` (this device only)                                                                                                                                                   |

**To download everything**, open Settings → Privacy & Data → Download my data.
You get one JSON file with all of the above, except the photos you uploaded
(keep your originals) and the Premium sign-in session, which is a
password-like secret, not your data.

**To delete everything**, open Settings → Privacy & Data → Delete all data, or
remove the extension: the browser then deletes all of the above. Notes and
Quick Links can also be cleared one by one on the page, and uploaded photos
one by one in the wallpaper gallery.

## What leaves your device

New Tab itself sends nothing to the developer or to any analytics, advertising
or tracking service. The page contacts other websites only in these cases:

1. **Searches.** When you search, the page opens your query on the search
   engine or AI assistant you picked (for example Google, Bing, DuckDuckGo,
   ChatGPT, Claude, Gemini, Grok, Perplexity or Copilot). That website then
   handles your query under its own privacy policy.
2. **AI assistants.** For the AI assistants listed above, New Tab opens the
   assistant's site in a new tab and types your query into its message box
   for you. This is why the extension asks for access to those six sites
   and for the `scripting` permission. It does this only when you search
   with one of them, only in the tab it opened, and it does not read
   anything else on those sites.
3. **Quick Link icons.** To show an icon for a Quick Link, the page loads the
   icon from that site itself (for example `https://github.com/favicon.ico`),
   the same site the link opens. No icon service or other third party is
   involved. If the site has no icon, the first letter of the name is shown.
4. **Background images from a link.** If you set a background by entering an
   image link, your browser downloads the image from that address.
5. **Wallpaper gallery.** The list of online wallpapers and their pictures come
   from the project's public website (`new-tab-app.github.io`, hosted by GitHub
   Pages). If that list can't be reached, the pictures load directly from
   Wikimedia Commons. The list is the same file for everyone and is downloaded
   at most once a day; a picture is downloaded when the gallery shows it or
   when it is your wallpaper. The list is
   requested without cookies. Like any web server, GitHub or Wikimedia sees
   your IP address and which picture was requested. The extension saves the wallpaper you chose and your rotation
   preference, and your browser may cache the pictures. Gallery search runs on
   your device.
   **Your own photos** are never sent anywhere. When you upload one, its
   subject is cut out on your device so the clock can stand behind it. The
   first time, the page downloads the model that does this, one public file
   (about 2 MB) from the same website, the same for everyone. It is requested without
   cookies, and the request says nothing about your photo.
6. **Opening a Quick Link.** Clicking a Quick Link opens that website, like
   any bookmark. Preloading is off by default. If you turn it on in
   Settings, hovering a link asks the browser to preload that page, and
   clicking into the search box opens a connection to your search engine
   ahead of time (no query is sent until you search).

7. **Feed.** When the feed is on, the page downloads one public file listing
   the day's articles (`feed.json`) — the same file for everyone — at most
   every 30 minutes, and an article's text when you open it, from the
   project's public website (`new-tab-app.github.io`, hosted by GitHub
   Pages). These requests carry no account, cookie or identifier, so they
   don't say who you are or what you like; like any web server, GitHub sees
   your IP address.
   Ranking and everything the feed learns happen on your device and are never
   sent anywhere. Story pictures are loaded from where they're hosted: free
   photo libraries (Wikimedia Commons, Openverse's sources such as Flickr,
   Pexels), NASA, or the project's own website. They're loaded without
   telling that site which page you were on; like any image on the web, the
   site sees your IP address. "Read the original" opens the publisher's page.

Engine logos, fonts, and the built-in wallpapers are bundled inside the extension and are not
downloaded.

## New Tab Premium (optional, paid)

Premium is a one-time purchase that syncs your New Tab across devices and
browsers. Nothing here applies unless you sign in.

**What is stored on our server**, and only while you have an account:

| What                                                                                                                                                      | Why                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Your email address                                                                                                                                        | To sign you in with an emailed code.      |
| Your New Tab settings, Quick Links, Quick Notes text and background link (for a photo you uploaded, only a short code that refers to it, never the photo) | To sync them to your other devices.       |
| Whether you bought Premium, and the order number                                                                                                          | To unlock sync.                           |
| When your data last changed                                                                                                                               | To know which device has the newest copy. |

**Who handles it:**

- **Supabase** (database and sign-in) stores the items above. Your data can
  be read only by your signed-in account; this is enforced by the database
  itself.
- **Lemon Squeezy** handles the payment as the seller of record. You give
  your payment details to them, not to New Tab; we receive only the order
  number, the product and that it was paid, plus the email you gave them.
- The sign-in email is sent through our email provider.

We never see your card details, and we don't use this data for anything
other than signing you in and syncing.

**On your device**, the signed-in session is kept in `chrome.storage.local`
(this device only). When you sign in on a device that already has New Tab
set up, the account's data replaces it; the device's previous data is kept
in a local backup on that device.

**Deleting your data:** Settings → Premium → Delete account deletes your
account and everything synced to it from our server immediately. Signing out
removes the session from that device. The data on each device stays there
until you remove it. A Premium purchase belongs to the account it was bought
with and can't be moved after the account is deleted.

## Your rights (GDPR and similar laws)

**Who is responsible.** The developer of New Tab, Saurav Sharan, is the data
controller for the Premium data described above. Contact:
contact@sauravsharan.com. For the free version there is no data for us to
control: it never leaves your browser.

**Why we may use it (legal basis).**

| Use                                                          | Legal basis (GDPR Art. 6)                                                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Keeping your settings, Quick Links and notes in your browser | Not processing by us: the data stays on your device.                                                     |
| Premium sign-in and sync                                     | Performance of the contract you enter when you buy Premium (Art. 6(1)(b)).                               |
| Keeping the order record                                     | Legal obligations for tax and accounting (Art. 6(1)(c)); Lemon Squeezy keeps it as the seller of record. |
| Preloading pages (off by default)                            | Your choice when you turn it on in Settings (Art. 6(1)(a)); turn it off at any time.                     |

**Your rights.** You can, at any time and free of charge:

- **See and get a copy** of your data (access and portability): Settings →
  Privacy & Data → Download my data. For Premium data on our server, email us
  and we will send it within one month.
- **Correct** it: edit it on the page; Premium sync copies the change.
- **Delete** it (erasure): Settings → Privacy & Data → Delete all data on each
  device, and Settings → Premium → Delete account for the server copy.
- **Object to or restrict** a use, or **withdraw** a choice you made (such as
  preloading), without affecting what happened before.
- **Complain** to your data protection authority (in the EU/EEA, the one where
  you live or work; in the UK, the ICO). We'd appreciate the chance to fix it
  first: contact@sauravsharan.com.

**How long we keep it.** Data on your device stays until you delete it or
remove the extension. Premium data on our server stays while you have an
account and is deleted immediately when you delete the account. Order records
are kept by Lemon Squeezy for as long as tax law requires.

**International transfers.** Supabase and Lemon Squeezy may process Premium
data outside your country, including in the United States. Where data leaves
the EU/EEA or UK, these providers rely on the European Commission's Standard
Contractual Clauses (and the UK addendum) or an adequacy decision.

**No automated decisions.** New Tab makes no automated decisions or profiles
about you.

**Security.** Premium data is sent only over encrypted connections (HTTPS),
and the database lets each account read only its own row.

## What New Tab does not do

- No account is needed. Sign-in exists only for Premium sync.
- No analytics, telemetry, crash reporting or advertising.
- No reading of your browsing history, bookmarks, open tabs or the pages you
  visit.
- No selling of your data, and no sharing of it with anyone except the
  services that run Premium for you (above).
- No remote code: all code ships inside the extension package. The cutout model
  is data (numbers), not code.

## Permissions

| Permission                                                                                                      | Why it is needed                                                |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `storage`                                                                                                       | To save your settings, Quick Links, notes and background.       |
| `scripting`                                                                                                     | To type your query into the AI assistant you searched with.     |
| Access to `chatgpt.com`, `claude.ai`, `grok.com`, `perplexity.ai`, `gemini.google.com`, `copilot.microsoft.com` | The only sites where `scripting` is used, for the reason above. |

New Tab also replaces the new tab page, which needs no permission. Premium
sync needs no extra permission.

## Children

New Tab is a general-purpose tool and does not knowingly collect any
information from anyone, including children. The free version collects
nothing. Premium accounts are for people aged 16 or over (or the age of
digital consent where you live, if lower); if you believe a child has created
an account, contact us and we will delete it.

## Changes

If this policy changes, the new version will be published at this address
with a new "Last updated" date. If a future version needs to handle data in
a new way, that will be stated here before the release that does it.

## Terms

Use of New Tab is also covered by the [Terms of Use](terms.html).

## Contact

Questions or concerns: contact@sauravsharan.com.
