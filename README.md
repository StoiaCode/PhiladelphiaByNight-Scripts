# PhiladelphiaByNight Userscripts

A small collection of userscripts that improve the [Philadelphia by Night](https://philadelphiabynight.net/)
web client. All scripts only run on `https://philadelphiabynight.net/*` and
require no account or server-side setup.

## Contents

- [Installation](#installation)
  - [Recommended: PbN Toolkit (everything in one)](#recommended-pbn-toolkit-everything-in-one)
  - [The separate scripts](#the-separate-scripts)
- [PbN Command Buttons](#pbn-command-buttons)
  - [Using the buttons](#using-the-buttons)
  - [Editing the command list (no script editing)](#editing-the-command-list-no-script-editing)
  - [General and per-character buttons](#general-and-per-character-buttons)
  - [Advanced (in-script) options](#advanced-in-script-options)
- [PbN Typing Indicator De-Shift](#pbn-typing-indicator-de-shift)
- [PbN Layout Lock](#pbn-layout-lock)
- [PbN Chat Log](#pbn-chat-log)
  - [Search](#search)
  - [Hide](#hide)
  - [Newest messages (toolkit only)](#newest-messages-toolkit-only)
  - [Word filter (toolkit only)](#word-filter-toolkit-only)
- [PbN Chat Timestamps](#pbn-chat-timestamps)
- [PbN Compass Tools](#pbn-compass-tools)
  - [Destination tooltips](#destination-tooltips)
  - [Mode toggle](#mode-toggle)
  - [Up / Down](#up--down)
- [PbN Character Cards](#pbn-character-cards)
- [PbN Description Presets](#pbn-description-presets)
  - [Saving a preset](#saving-a-preset)
  - [Switching in one click](#switching-in-one-click)
- [PbN Language Switcher](#pbn-language-switcher)
  - [Why you have to tell it your languages](#why-you-have-to-tell-it-your-languages)
- [Personal Names, Notes & Dossiers (toolkit only)](#personal-names-notes--dossiers-toolkit-only)
  - [Dossiers](#dossiers)
  - [Right-click menu](#right-click-menu)
  - [The name editor](#the-name-editor)
  - [Screenshot mode](#screenshot-mode)
- [Who's Here (toolkit only)](#whos-here-toolkit-only)
- [Night Touches (toolkit only)](#night-touches-toolkit-only)
- [Ambiance Mix (toolkit only)](#ambiance-mix-toolkit-only)
- [Playtime (toolkit only)](#playtime-toolkit-only)
- [Timers & Stats (toolkit only)](#timers--stats-toolkit-only)
- [Roll Log (toolkit only)](#roll-log-toolkit-only)
- [Reminders (toolkit only)](#reminders-toolkit-only)
- [24-Hour Clock & Celsius (toolkit only, off by default)](#24-hour-clock--celsius-toolkit-only-off-by-default)
- [Updating](#updating)

## Requirements

A userscript manager browser extension:

- [**Violentmonkey**](https://violentmonkey.github.io/) (recommended, free, open source)
- [**Tampermonkey**](https://www.tampermonkey.net/)
- Greasemonkey (Firefox) should also work

## Installation

With a userscript manager installed, click a raw link below. The manager
will open an install screen — review it and click **Install**.

### Recommended: PbN Toolkit (everything in one)

**[`pbn-toolkit.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-toolkit.user.js)**
contains every feature described below in a single install. Each feature can
be switched on or off, and their settings live in one panel: on the play
page open the in-game **Settings** tab and click **Open PbN Toolkit** (or
press **Alt+Shift+T** anywhere on the site).

- **Already using the separate scripts?** Install the toolkit alongside them.
  For every feature the toolkit has switched on, the separate script steps
  aside automatically, so nothing shows up twice. Your saved settings carry
  over (button lists, description presets, languages, card order); the
  toolkit's panel tells you which separate scripts you can now uninstall.
- **Changes in the panel** (switching features, their settings) apply after
  a page reload; the panel offers a **Reload now** button.
- **Export / Import** in the panel backs up or moves everything the toolkit
  stores — useful because it's kept in this browser's site storage, which
  clearing the site's data would wipe.

New features only go into the toolkit, and several exist only there:
[Personal Names, Notes & Dossiers](#personal-names-notes--dossiers-toolkit-only),
[Who's Here](#whos-here-toolkit-only), [Night Touches](#night-touches-toolkit-only), [Ambiance Mix](#ambiance-mix-toolkit-only), [Playtime](#playtime-toolkit-only), [Timers & Stats](#timers--stats-toolkit-only), [Roll Log](#roll-log-toolkit-only), [Reminders](#reminders-toolkit-only),
[24-Hour Clock & Celsius](#24-hour-clock--celsius-toolkit-only-off-by-default),
and parts of the others (marked *toolkit only* below).

### The separate scripts

These still work, but they no longer get new features; use the toolkit for
those. Each one stands down by itself if the toolkit is installed with that
feature switched on.

| Script | Install |
| ------ | ------- |
| Command Buttons | [`pbn-command-buttons.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-command-buttons.user.js) |
| Typing Indicator De-Shift | [`pbn-typing-indicator-deshift.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-typing-indicator-deshift.user.js) |
| Layout Lock | [`pbn-layout-lock.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-layout-lock.user.js) |
| Chat Log | [`pbn-chat-log.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-chat-log.user.js) |
| Chat Timestamps | [`pbn-chat-timestamps.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-chat-timestamps.user.js) |
| Compass Tools | [`pbn-compass-tools.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-compass-tools.user.js) |
| Character Cards | [`pbn-character-cards.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-character-cards.user.js) |
| Description Presets | [`pbn-desc-presets.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-desc-presets.user.js) |
| Language Switcher | [`pbn-speak.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-speak.user.js) |

Each script declares `@updateURL`/`@downloadURL`, so your manager will pull
updates automatically when this repo changes. After installing, reload any
open Philadelphia by Night tab.

---

## PbN Command Buttons

Adds a row of quick-command buttons (OOC, Say, Emote, Roll, …) just above the
MUSH command input, so common commands are one click away instead of a typed
prefix.

### Using the buttons

Buttons behave in one of three ways, depending on how each command is configured:

- **Paste** (default) — clicking inserts the command (e.g. `/say `) into the
  input with a trailing space, ready for you to type the rest, then press Enter
  yourself. If you already typed something, it's kept; switching from one
  paste-command to another swaps the leading command instead of stacking them
  (e.g. `/say hello` → click **Emote** → `/emote hello`).
- **Submit** — clicking sends the command immediately, no typing needed (used
  for things like **Hide**, **Roll**, **Char**).
- **Expand** — the first click opens a small inline text field; type your
  argument and press Enter (or click the button again) to send `cmd + text`.
  Press Escape or click elsewhere to cancel.

### Editing the command list (no script editing)

You can change which buttons appear — and what they do — entirely in the
browser. Edits are saved permanently and survive reloads and browser restarts.

**In the toolkit**, click the **✎** at the end of the button bar (or
**Edit buttons…** under Command Buttons in the toolkit panel). Each button is
a row: its label, its command, what it does (*Paste into the box*, *Send
right away* or *Ask for text, then send*) and, for the sending kinds, an
optional follow-up command sent 3 seconds later. Drag rows by ⠿ or use ▲ / ▼
to reorder, ✕ to delete, **+ Add a button** for a new one. A preview at the
top shows the bar as it will look; click a button there to jump to its row.
**Save** applies it, **Cancel** or Esc asks before throwing changes away.
**Edit as JSON** switches to the raw list described below, for copying
lists around.

**With the separate script**, click your userscript manager's toolbar icon,
choose **"Edit command buttons"** from the script's menu, adjust the JSON
and click **Save**. The button bar updates instantly.

Each entry is an object with these fields:

| Field | Required | Meaning |
| ----- | -------- | ------- |
| `label` | yes | The text shown on the button. |
| `cmd` | yes | The command pasted/sent (e.g. `/say`). |
| `submit` | no | `true` = send immediately on click. |
| `expand` | no | `true` = open an input field for an argument first. |
| `then` | no | One more command, sent 3 seconds after the first (needs `submit` or `expand`). |

`submit` and `expand` are mutually exclusive — set at most one. Omit both for a
plain paste button.

In the toolkit, buttons that send (`submit`, `expand`) send just their own
command and leave whatever you were typing in the box, so you can check your
inventory mid-pose. Plain paste buttons (Say, Emote...) still wrap your text.

`then` chains exactly one follow-up; it's a single command, not a list. While it
waits, the button counts down, and clicking it again cancels the follow-up.
Anything you typed into the box in the meantime is put back after it's sent.

Example:

```json
[
  { "label": "LOOC",  "cmd": "/looc" },
  { "label": "Say",   "cmd": "/say" },
  { "label": "Hide",  "cmd": "/hide", "submit": true },
  { "label": "Look",  "cmd": "/look", "expand": true },
  { "label": "Vanish", "cmd": "/obfuscate mask", "submit": true, "then": "/obfuscate vanish" }
]
```

The editor checks the list before saving and shows an error if anything is
malformed, so a typo won't break the bar. **Reset to defaults** reloads the
built-in list into the editor (click **Save** to apply it). **Cancel**,
Escape, or clicking outside the panel discards changes (the toolkit asks
first).

### General and per-character buttons

In the toolkit, the bar shows the **general buttons** every character sees,
then a thin divider and that character's **own buttons**, if it has any. Add
a button to every character in one place, and give one character extras
without copying the whole list.

Open the editor while playing a character and pick a tab: **General
buttons** or ***Name*'s own**. The own tab's preview shows the general
buttons faded in front of that character's, as on the bar. The own list can
be empty (**Clear all**, then **Save**). If a character's own button runs the
same command as a general one, only the general one shows.

Upgrading from the older setup, where a character's own list *replaced* the
shared one, is automatic: each old own list is checked once, buttons the
general list already has (same command and mode, whatever the label) are
dropped, and the rest become that character's own buttons. That character
now sees the general buttons too.

The bar switches automatically when you play a different character. The
character is read from the journal sidebar's title; if the editor is opened
somewhere it can't see one, it edits the general buttons.

The standalone script keeps the older behaviour: a character uses either the
shared list or its own.

> Note: settings are stored per browser/device, so if you play on more than one
> machine you'll configure each once.

### Advanced (in-script) options

In the toolkit, the swapping below is a switch in the panel. The separate
script keeps a couple of settings at the top of the script for power users:

- `INPUT_SELECTOR` — leave `''` for auto-detection of the command box. If
  auto-detect picks the wrong field, set a CSS selector here (e.g.
  `'textarea[aria-label="Command"]'`).
- `SWAP_LEADING_COMMAND` — `true` (default) makes switching paste-commands
  replace the leading command instead of stacking.

---

## PbN Typing Indicator De-Shift

Stops the "X is typing…" indicator from pushing the command input around. By
default the indicator is floated just above the input box so it no longer
shifts your layout while you type.

This script has no in-page UI; behavior is controlled by two constants at the
top of the script:

- `HIDE_ENTIRELY` — `false` (default) floats the indicator above the input so
  it never moves the box. Set `true` to hide the indicator completely (zero
  shift, but you lose the visual cue).
- `GAP` — gap in pixels between the indicator and the top of the input
  (default `4`).

To change these, edit the script in your userscript manager's dashboard. In
the toolkit both are settings in the panel instead.

---

## PbN Layout Lock

Locks the play page to exactly the height of your browser window so there is
never a page-level scrollbar. The chat log shrinks to fill whatever space is
left after the command bar and tab controls, and scrolls internally. The right
info panel (room description, map, etc.) scrolls independently — if a room
description is long enough to force a scroll, it only scrolls that panel, not
the whole page.

This script has no configurable options.

---

## PbN Chat Log

Adds a **Save Log** button to the chat tab bar. Messages are captured to memory as they arrive, and clicking the button downloads the full session as a plain `.txt` file named `pbn-log-YYYY-MM-DD-HHMMSS.txt`.

- **RP tab only.** The log matches what the RP tab shows; anything the game routes to the Activity tab is left out.
- **Recorded from the game's own message list, not the screen**, so it keeps going no matter how long the session runs or how busy the room gets. (Versions before 1.1.0 read the chat on screen and could silently stop partway through a session.)
- **Server timestamps** where the game provides them; otherwise the time the message arrived.
- **Readable lines** — names, "says,"/"exclaims,", emotes and room tags are properly spaced (`[The Assembly Hall] Jane Doe says, "…"`).
- **No duplicates after reconnecting** — the game's "recent activity" replay is skipped for lines already logged, but anything you missed while disconnected is kept.

Nothing is written to browser storage — the log lives in memory only and is gone when the tab closes. Messages already in the chat when the script loads are included too.

**In the toolkit, the log survives reloads.** It's saved in the browser (IndexedDB) as it's recorded. Reloading, or closing the tab and coming back within 3 hours, carries on the same session, and lines the game replays after the reload aren't logged twice. After a longer break a new session starts. The **▾** next to Save Log lists earlier sessions from the last 14 days, to download again or delete (✕). Older ones are cleared automatically. Like everything else the toolkit saves, the log stays in that one browser.

### Search

A **Search** button sits next to **Save Log**. Type to search the chat: the newest match scrolls to the middle of the chat, gets outlined, and every match is highlighted.

- **Enter** — next older match · **Shift+Enter** — next newer match (or use ▲ / ▼). The counter reads e.g. `2 / 7`, counted from the newest.
- **Esc** (or ✕) closes the search and clears the highlights.
- Case and spacing don't matter, so `jane says` finds lines where the game runs the name and "says," together.

Search covers the messages currently in the chat. The game only keeps the last 500 on the page; anything older is still in your **Save Log** file. Messages you've hidden (below) are skipped.

### Hide

**Hide** temporarily removes messages from the chat, for clean screenshots or for backreading without a wall of whispers. Click it for:

- **Whispers**, **System messages**, **OOC & LOOC** — tick to hide every message of that kind, including ones that arrive while it's on. "Whispers" covers whispers to you, overheard whispers, and the "X whispers to Y" / "A whisper brushes…" notices.
- **Pick messages to hide…** — click messages to hide them. While picking, hidden messages stay faintly visible and struck through so you can click them back; press **Done** (or Esc) to finish. The button then shows how many you've hidden (`Hide · 3`).
- **Show all hidden** — brings everything back and turns the filters off.

It's display-only and deliberately temporary: nothing is saved, a reload or switching chat tabs brings everything back, and your **Save Log** file still contains every message.

**Always hide** (toolkit only) is the permanent version, for lines you never want to read again:

- **Always hide messages like…** — click a message. Its full text opens in a small editor; replace any part that changes with `*`, which stands for any text, and click **Always hide**. `[SYSTEM] * has entered torpor.` hides that line for everyone, while `[SYSTEM] * has left torpor.` still shows. A live count says how many messages in the chat it matches. A real asterisk (like the one in front of emotes) is written `\*`; the editor does that for you when it fills in a message.
- **Always hidden (N) ▸** lists your rules with how many messages each is hiding right now. Click one to change or delete it; **+ Write a rule…** starts one from scratch.

The whole message has to match, from its first character to its last, so a rule never hides a longer line that merely contains it. Rules are kept in this browser across reloads (and in the toolkit's Export), match the game's own text (your names for people and the word filter don't matter), and never touch **Save Log**. While **Pick messages to hide…** is on, rule-hidden messages show faded.

### Newest messages (toolkit only)

Scroll up in the chat and a **↓ Newest messages** button appears at the bottom of it; click it to jump back down. If messages arrive while you're up there, it turns gold and counts them (**↓ 3 new messages**). It can be switched off under Chat Log in the toolkit panel.

### Word filter (toolkit only)

Words you'd rather not read can be censored: they show with only their first and last letter, the rest starred (`a******b`). List them under Chat Log in the toolkit panel, separated by commas, then reload. Only whole words match, ignoring capitals. End a word with `*` to also catch longer forms: `word*` covers *words* and *wordy* too.

It applies to the chat and to the looks shown in dossiers. It's display only: saved looks keep the real text, so taking a word off the list brings it back, and **Save Log** writes the game's text unchanged.

The separate script has no configurable options. In the toolkit, Search, Hide and the Newest messages button can each be switched off in the panel, and the word filter is set there.

---

## PbN Chat Timestamps

Shows an `HH:MM` timestamp in front of every chat message, styled to blend in with the chat's own font rather than looking like an add-on.

Messages already on screen when the script loads are stamped with the time you loaded the page (their real arrival time isn't known), same trade-off [PbN Chat Log](#pbn-chat-log) makes for its own backfill.

The timestamp is rendered as generated content, not real text, so it never shows up duplicated inside a [PbN Chat Log](#pbn-chat-log) export — the exported file's own `[YYYY-MM-DD HH:MM:SS]` prefix is unaffected either way.

This script has no configurable options.

---

## PbN Compass Tools

Shows the destination room name when you hover over an open compass direction, and adds a **Walk / Look / Search** mode toggle above the compass.

### Destination tooltips

Open compass directions (those that lead somewhere) show a tooltip with the room name on hover — extracted from the button's `aria-label` (`"Go north to Walk-In Freezer"` → tooltip `"Walk-In Freezer"`).

### Mode toggle

Three pill buttons appear above the compass:

- **Walk** (default) — compass clicks navigate normally, exactly as before.
- **Look** — clicking a direction sends `/look <direction>` to the command input instead of walking.
- **Search** — clicking a direction sends `/search <direction>` instead of walking.

The active mode is highlighted. The toggle persists for the session (resets to Walk on page reload). It works on every compass instance and survives SPA navigation.

### Up / Down

The game's own Up/Down exit buttons normally sit below the whole map area and vanish entirely when a room has no vertical exit. They're replaced by an **↑ Up / ↓ Down** bar directly under the compass that's always there:

- In **Walk** mode they move you up or down, and are greyed out when that exit doesn't exist. Locked and broken exits and flight exits you can use keep the game's colour coding; a flight exit you can't use looks exactly like no exit. Hovering shows the destination.
- In **Look** / **Search** mode both are always clickable and send `/look up`, `/search down`, etc.

This script has no configurable options.

---

## PbN Character Cards

Lets you reorder your character cards on the **My Characters** page, choose
how many appear per row, and tidies the per-card actions.

- **Reordering** — every card gets ▲ / ▼ buttons next to its View/Make
  Active/Options actions; click to move it earlier or later in the grid.
- **Cards per row** — a small +/- stepper appears above the grid to control
  how many cards fit across a row.
- **Options menu** — the **Delete** button is replaced by **Options ▾**, a
  dropdown holding Delete plus the card's **Request a recast** and **Take
  Leave** buttons (only the ones that card actually has). Those used to sit
  in their own rows above the actions; now they're out of the way. Each menu
  entry triggers the site's original button, so any confirmation dialogs work
  exactly as before.

Both the order and the per-row count are remembered per browser and
re-applied automatically the next time you open the page. If you create or
delete a character, new cards join the end of your saved order and removed
ones are quietly dropped from it — nothing to fix up by hand.

This script has no configurable options.

---

## PbN Description Presets

Save your `/setdesc` looks as named presets and swap between them in one click: hooded and revealed, disguised and not, in and out of costume.

A preset can include any mix of the four description fields: **short description**, **full description**, **arrive message** and **depart message**. Applying it only changes the fields it includes, so a "Hood up" preset can swap the descriptions while leaving your entrance and exit lines alone.

Presets are kept **per character**, so each of your characters has their own list.

### Saving a preset

1. Open `/setdesc` and set the fields the way you want this look to be.
2. In the **Presets** row at the top of the dialog, click **Save current as preset…**.
3. Name it, untick any fields this look shouldn't change, and click **Save preset**. Saving under an existing name asks before replacing it.

Clicking a preset in that row fills the dialog's fields; check them and press the dialog's own **Save**. The preset matching what's currently in the fields is highlighted. **×** deletes a preset (your actual description isn't touched).

### Switching in one click

A **masks icon** sits next to the mood icon at the right end of the command box. Click it and pick a look: the script opens `/setdesc` out of sight, fills it in and saves it, and the game confirms with its usual "description(s) have been updated" line. Whatever you were halfway through typing in the command box is put back. The look you last applied has a ✓.

If the game rejects the change (for example, a short description over its length limit), the dialog is shown so you can see why.

Presets are stored per browser/device, like the other scripts' settings. This script has no configurable options.

---

## PbN Language Switcher

Switch which language you `/speak` in with a click, and see at a glance which one you're currently using.

A **translate icon** sits with the other icons at the right end of the command box. While you're speaking anything other than English it turns gold and shows a short badge (e.g. `LAT`). Click it for a menu:

- **English and your known languages** — click one to send `/speak <language>`. The current one has a ✓.
- **1×** next to each language — "next line only": adds `[language]` to the line you're typing without changing your default (`/say hello` → `/say [spanish] hello`; an empty box starts a `/say [spanish] `).
- **Manage languages…** — tick which languages this character knows.

### Why you have to tell it your languages

The game has no command that lists which languages a character has claimed. So the script keeps that list itself, **per character**: tick your languages once under **Manage languages…**. After that it mostly maintains itself:

- When the game says **"You have learned X."** (after `/speak learn x`), X is added automatically.
- When the game says **"You will now speak in X."**, X is marked current (and added if it wasn't listed).
- **"You go back to speaking plain English."** switches the badge back.

The current language only changes when the game confirms it, so if a switch is refused the badge stays truthful. Only the game's own system lines count; another player quoting those phrases in chat doesn't affect anything.

The list is stored per browser/device. This script has no configurable options.

---

## Personal Names, Notes & Dossiers (toolkit only)

Give people your own names. Someone you only know as *"a man in a grey coat"* introduces himself as John: click his short desc in the chat, click **Name · link…** in his dossier (or right-click him and pick **Name, link, notes…**), type the name, and from then on he shows up as **John** wherever the game names him. If he re-introduces himself as "the Count" next week, rename him the same way.

- **Where it applies** — only where the game puts a name, never in what people say:
  - the speaker of says and emotes
  - roll cards
  - the **You see:** list
  - **You look at …**
  - "Among them, …" when peering into a room
  - `[SYSTEM]` lines about someone (arrivals, departures, "X looks around.", "X looks at Y.", "X whispers to Y.", "X hands something to Y."). The game doesn't mark where a name ends there, so this works for anyone in the room with you, anyone already seen speaking, emoting or in a **You see:** list this session, plus anyone you've named, noted or looked at
  - the "X is typing" indicator

  Coloured short descs work too (`a <tall figure> in a <long coat>`); switching back to the game's text restores the colours.
- **Exact matches.** A name is tied to the exact name or short desc the game shows (capitals don't matter). If someone turns up with a new short desc, or the game starts showing their real name, attach that to them with **Same person as…** (below).
- **Per character.** Each of your characters has their own names, so your Camarilla character doesn't recognise the people your Sabbat character met.
- **You can tell it's yours.** Your names have a dotted gold underline and a small ✦. Hover one to see what the game actually shows. People you've only taken notes on (no name) get a grey dotted underline.

### Dossiers

**Clicking a name** in the chat opens that person's **dossier**: a window that floats over the page with one tab per person you've opened. A tab shows:

- your name for them and their other appearances (with a **Name · link…** button for renaming and "Same person as…"), and a green **here** badge while they're in the room with you. Their short desc underneath is the one they're wearing right now if they're here, otherwise the one from your last look,
- **Colour** sets the colour of their name in your chat with the game's `/color` (see the right-click menu below),
- **Look** sends `/look` at them right away (the new look replaces the saved one), **Follow** sends `/follow` at them right away, and **Whisper** starts `/whisper <them> ` in the command box for you to finish. A line you had already typed (not a command) becomes the whisper's message. All three use the name or desc you last clicked or looked at for that person (anyone in the room can be named by their description), so after a reintroduction, clicking their new name switches the buttons over,
- your notes on them, editable right there,
- **their look**: the last `/look` you did on them, with the time you saw it. Links in it (people often put image links in their descs) are clickable and open in a new tab.

**Your own dossier.** `/look me` ("You look at yourself.") gets a dossier too, headed with your character's name and "yourself" underneath. Its Look and Whisper buttons use `me`, and it's never suggested as the same person as anyone else.

When you `/look` at someone, the look is saved (replacing the previous one for that person) and their dossier opens. In the chat the whole description folds into one line, **You look at Jane Doe · Dossier · Show here**, so it doesn't bury the scene; **Show here** unfolds that one. NPCs get dossiers too.

The window can be dragged by its **Dossiers** title bar, resized from the bottom-right corner, collapsed (▾, or double-click the header) and closed (✕). **A− / A+** change the text size and **Aa** switches between a plain sans-serif and a serif font. Position, size, font and text size are remembered. Each of your characters keeps their own saved looks (the last 200 people).

**Introduced people link themselves.** Once you know someone's name, the game shows their look as *You look at Jane Doe (a woman in a long red coat…)*. If that short desc is someone you've already looked at, named or noted, the two are joined without asking (and the same the other way round). The dossier then heads them with their name and shows the short desc once underneath. The same happens when someone you know by name is in the room with you: the game knows them by that name and that desc, so a desc you'd saved joins the name.

**"Same person?"** When a look comes in, it's compared with the looks you've saved of everyone else. If at least 2 of its lines are word-for-word identical to someone else's, making up 30% or more of the shorter look, the dossier asks *Same person as …?* That covers someone who changed their short desc or outfit, or whom the game now shows by their real name. **Same person** links the two (keeping your name and notes); **Not them** stops asking about that pair. Lines are line breaks and sentences of 30+ characters; the game's own lines (court standing, gear, the italic state lines like "Color sits warm in their skin…") and any line found in three or more people's looks don't count, so two strangers with the same merits don't get matched.

All three behaviours can be switched off in the toolkit panel: dossiers on click, opening on `/look`, and folding looks in the chat.

### Right-click menu

**Right-click** a name in the chat for a short menu:

- **Look**, **Whisper** and **Follow**, as in the dossier. On your own name Look and Whisper use `me`, and Follow isn't offered.
- **Colour ▸** opens the game's name colours: 16 palette colours plus warm gold, silver and pale white. Clicking one sends `/color <name> <colour>` (or `/color self …` on your own name); **Reset to default** sends `/color reset <name>`. The colours only change your own view. The game only accepts names of people you've been introduced to, so it's greyed out on short descs.
- **Dossier** opens their dossier.
- **Name, link, notes…** opens the full editor below in the same menu.

### The name editor

**Name, link, notes…** in the right-click menu, **Name · link…** in a dossier, or Shift/Alt-clicking a name opens the editor. It's also what clicking opens when dossiers are switched off:

- **Name this person / You call them** — type the name and press Enter. Clearing the field and saving removes the name (notes stay).
- **Notes** — your own notes on this person, with Markdown: `# heading`, `**bold**`, `*italic*`, `- lists`, `> quotes`, `[links](https://…)`. Click **Write notes…** (or click existing notes) to edit. Notes are saved as you type, so closing the menu or pressing Esc never loses anything; **Done** (or Ctrl+Enter) shows them formatted again.
- **Same person as…** — for when someone you know turns up under a new desc or name (they "introduce themselves as the Count"): click the new one, pick who it is from your searchable list, and it joins them. The list also has people you haven't named yet: anyone in the room, anyone you've looked at, or seen in the chat this session, so two unnamed descs can be linked too. Whoever is in the room right now comes first, marked **● here**. From then on both show your name for them and share the notes. If the new one already had its own name or notes, they're merged in: notes are appended below a divider, the other name goes into **↺ Back to**.
- **Also seen as** — the person's other appearances. **✕** splits one off again (or **Not them** for the one you clicked), e.g. when two people turn out to share a generic short desc. Splitting doesn't undo a merge's notes; those stay with the person.
- **↺ Back to "…"** — the last few names you gave this person, one click to switch back.
- **Show the game's text for them** — turns your name off for just this person without forgetting it.
- **Forget this person** — deletes the name and notes (asks first if there are notes).

The toolkit's section in the in-game **Settings** tab has two buttons for this:

- **Show game's text / Show my names** flips *everything* between your names and the game's text, which is handy right before a screenshot.
- **People & notes** looks people up (picking someone opens their dossier): everyone you've named or taken notes on for this character, with a search box that matches names, short descs and note text. Press Enter to open the first match. It's also under **People & notes…** in the toolkit panel.

### Screenshot mode

**Screenshot mode** in the toolkit's section of the in-game **Settings** tab (or **Alt+Shift+S** on the play page) anonymises the chat for sharing:

- Everyone becomes a colour, written in that colour: **Red**, **Blue**, **Yellow**… The same person is always the same colour, under any name or desc you've linked to them, and that includes you. Colours go in reading order; after twelve people they repeat with a number (*Blue 2*).
- Room tags in the chat read **[Location censored]**, so do `[LOCATION] You are in …` lines, and the room panel on the right is blurred with *Location censored* over it.
- Names inside what people say and emote are replaced too, with that person's colour: yours, and the names of the people who are there: everyone in the room, and everyone speaking in the chat on screen (someone who has left still has their lines in the picture), under any name you know them by. Someone who isn't there stays readable when mentioned. Your own covers every name the game knows you by: your character's name, the alias you introduce yourself with and the face you wear under Mask of a Thousand Faces (the game tells the page whenever a mask goes on or off), plus the journal's name and the one in "To others, you are still …". While masked, your own lines get your colour too. Each name matches in full and by its parts (first name, surname) as whole, capitalised words, so a *York* in someone's name doesn't black out a lowercase *york*; titles like *Lord* or *Sister* and words like *You* or *New* don't match on their own. Short descs aren't matched inside text. A name that's also an ordinary word (*Rose*, *Will*) still gets censored where it's capitalised, e.g. at the start of a sentence.
- The journal title (your character's name), dossier windows and reminder banners are hidden. The [Who's Here](#whos-here-toolkit-only) list shows colours instead of names and descs.

It covers every place Personal Names puts a name (see the list above). Everyone in the room is known from the start, even before they've said anything. In `[SYSTEM]` lines it also catches people nobody has seen yet, by the usual verbs (*arrives*, *leaves*, *looks at*, *whispers to*…). Someone who has already left and was never seen where the toolkit can see it (in the room, as a speaker, in **You see:** or a look) isn't known and stays visible, as do nicknames, so check the picture before sharing it. To turn it off, click the **Location censored** label over the room panel (that panel, with the Settings tab, can't be used while it's blurred), press Alt+Shift+S again, or reload. Where there's no room panel, an **Exit screenshot mode** button sits in the bottom-right corner instead.

**Chat Log:** Search finds people under either name. **Save Log** writes the game's text by default; switch *Save Log writes* to *my names* in the toolkit panel to get your names in the file instead.

Names, notes and saved looks are stored per browser/device and included in the toolkit's Export/Import, which is worth doing now and then since clearing the site's data wipes them.

---

## Who's Here (toolkit only)

The game's line above the chat only says *You are not alone here.* Who's Here adds the people to it, as a row of names:

- **The same people `/look` lists**, kept current by the game itself without you typing anything. Anyone hidden from you stays hidden. You aren't in it.
- **Arrivals light up** in gold for a few seconds. **People who leave** stay a moment, faded and struck through, then disappear. When you walk into a room, whoever is already there just appears.
- **Names you know** show as names. **Strangers** show their short desc in italics. Hover someone for their short desc (and what the game shows, if you've named them).
- **Your own names** from [Personal Names](#personal-names-notes--dossiers-toolkit-only) are used, with the ✦. **Click** someone for their dossier, **right-click** for Look, Whisper, Follow and Colour.
- **N here ▾** folds the list away and opens it again (remembered). While it's folded, the button glows when someone arrives.
- **Crowds stay small.** The list shows two rows and scrolls after that (*Rows shown before the list scrolls* in the toolkit panel changes it). With more than ten people the names get a bit smaller. Long names and aliases are cut off with "…"; hover for the whole thing.

A new short desc or a new name counts as someone leaving and someone else arriving, the same as it would for your character. In screenshot mode the list shows everyone's colour instead.

---

## Night Touches (toolkit only)

A few small things, just for the look of it:

- **A bat** flaps across the chat when the game clock strikes midnight.
- **A botch** in one of your rolls makes the chat flinch.
- **Three or more 10s** in one of your rolls run a few drops of blood down the chat.
- **Dawn:** in the last 10 game minutes before 6 AM (20 real minutes), the edges of the screen glow warmer and warmer. When the sun comes up, the page burns for a moment: a glowing edge eats in from the borders, flames and sparks rise off it, and the char crumbles away again after about three seconds.
- **Weather:** the room's weather plays out behind the page, so the panels stay clean and you see it in the gaps between them, faintly through the header and footer, and in the room picture, which becomes a window outside. Rain (denser the harder it rains), storms with lightning that lights up the gaps, snow, fog that thickens the worse the visibility, and wind with blown leaves and gusts. Indoors only a little gets through, a sealed haven none, and the picture of a room stays dry.

Each has its own switch in the toolkit panel; the faint ▸ at the end of a switch's line shows you what it looks like. The roll effects need the [Roll Log](#roll-log-toolkit-only) switched on. If your system is set to reduce motion, only the dawn glow shows.

---

## Ambiance Mix (toolkit only)

The game's Ambiance switch plays everything at one volume: music or voices inside, street noise outside, the weather, and the occasional siren. Ambiance Mix gives each its own volume in the toolkit panel, on top of the game's Ambiance slider:

| Setting | What it covers |
| --- | --- |
| Room sound indoors | the music or voices of the room you're in |
| Room sound outdoors | the street noise outside |
| Weather | rain, storm, wind, snow (indoors the game already plays it quieter) |
| Occasional sounds | sirens and the like |

100% plays a sound as the game does, 0% silences it. Set indoors to 0 to keep the rain and lose the music, without switching anything as you walk in and out. A track keeps the setting of the place it started in, so music fading out as you step outside stays silent. The ping isn't touched. The game's own Ambiance switch has to be on, and changes apply after a reload.

---

## Playtime (toolkit only)

Counts how long you've played, per character. It only counts while the play page is open, and only up to the last time you touched it (clicking, typing, scrolling or touch; just moving the mouse doesn't count, nor does the chat scrolling by itself). A quiet stretch counts once you touch the page again within 30 minutes, since you were probably reading along. If you're gone longer than that, the whole stretch counts as nothing, not even its first 30 minutes.

It shows as a line in the toolkit's section of the in-game **Settings** tab: *Playtime: Jane Doe 12h 04m · all characters 40h 17m*. Hover it for every character. **Reset playtime…** in the toolkit panel sets everything back to zero. Only time from now on counts; there's no way to know how long you played before installing it.

---

## Timers & Stats (toolkit only)

**Timers & stats** in the toolkit's section of the in-game **Settings** tab opens a window with two tabs.

**Timers**, for the character you're playing:

| Section | What it shows |
| --- | --- |
| Money | When your next weekly income comes (7 days after the last one), and how long until then |
| Experience | **XP from playing**: how much of the weekly cap you've used (e.g. 4.2 of 5) and when you can earn more. **Login XP**: the small amount for logging in (the character sheet calls it "Nightly XP"), whether you've had it and when the next one comes. These come straight from the game: while the window is open it asks the game for them, the same way your character sheet does |
| Disciplines | When you last learned from someone and last taught someone, and when you can again (assumed to be 7 days) |
| Blood bonds | Each bond with its step, and how long since you last drank from them (days, weeks, months, years) |

**Stats**: playtime (from [Playtime](#playtime-toolkit-only)) and the number of your own rolls (from the [Roll Log](#roll-log-toolkit-only)) for each of your characters, the current one highlighted, plus the total.

It shows nothing the game keeps vague on purpose, and it never pops up by itself.

---

## Roll Log (toolkit only)

Keeps running statistics of your own rolls, per character, without storing dates or individual dice. Every roll you make (private or public) is added to a line for what you rolled, e.g. *Dexterity + Firearms, 12 dice, difficulty 6*, which counts the rolls, successes, botches, failures and the 1s and 10s among the dice.

Open it with **Roll log** in the toolkit's section of the in-game **Settings** tab (or *Open roll log…* in the toolkit panel). Each line shows your numbers next to the exact V20 odds for that pool and difficulty, in brackets; a value turns red or green once it's clearly worse or better than that over 10+ rolls. **Reset this character** clears that character's log.

Only rolls made while the page is open count, so reloading or reconnecting doesn't count old rolls twice. Other players' rolls are ignored. The expected values assume no specialty and no Willpower.

---

## Reminders (toolkit only)

Reminders for things the game won't remind you of, like feeding a ghoul. Open them with **Reminders** in the toolkit's section of the in-game **Settings** tab (or *Open reminders…* in the toolkit panel).

Each reminder belongs to a character, but goes off **whoever you're playing**, so nothing is missed because you're logged in as someone else. Three kinds:

- **Once, in…** so many hours or days from now.
- **At a time of day**, once or every day, in **your time** or **game time**. Game time only offers 6:00 PM to 6:00 AM, since the game skips daytime.
- **Every … since last done**, e.g. every 7 days, optionally at a time of day. **Done now** restarts the count from that moment; when adding one you can say when it was last done ("2 days ago").

The window shows the game time now, and every reminder's next time in both clocks ("Fri 06:00 your time · 1:00 AM game · in 10h").

When one comes due, a banner appears at the top of the page with **Done** (or **Done now**) and **Snooze 1h**, and the tab title gets a ⏰. Reminders only go off while a PbN page is open; anything that came due while it was closed shows up as soon as you open one. They're stored in this browser only.

How game time is worked out: one game night, 6:00 PM to 6:00 AM, runs over one real day at half speed. When the night starts is taken from the game itself: the room panel's **Local Time** is fresh each time it changes (on connecting or moving), and that moment sets the clock, to within a few real minutes. Until it has seen one, the toolkit assumes 16:00 CET. Times are shown in your own time zone.

---

## 24-Hour Clock & Celsius (toolkit only, off by default)

Switch it on in the toolkit panel to see the room info panel's **Local Time** in 24-hour time (8:10 PM → 20:10, 12:05 AM → 00:05) and its weather temperatures in °C (54°F → 12°C). The game's replies to `/time` and `/weather` in the chat are converted too. Each conversion has its own toggle. Only those are touched; what people write and room descriptions stay as written.

---

## Updating

Userscript managers check `@updateURL` periodically and offer updates
automatically. To update immediately, open your manager's dashboard, find the
script, and use its **Check for updates** action — or simply reinstall from the
links above.

## License

See the repository for license details.
