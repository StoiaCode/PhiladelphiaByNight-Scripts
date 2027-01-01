# PhiladelphiaByNight Userscripts

Userscripts for the [Philadelphia by Night](https://philadelphiabynight.net/)
web client. They only run on `https://philadelphiabynight.net/*` and need no
account or server.

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
  - [Recommended: PbN Toolkit (everything in one)](#recommended-pbn-toolkit-everything-in-one)
  - [The separate scripts](#the-separate-scripts)
- [PbN Command Buttons](#pbn-command-buttons)
  - [Editing the buttons](#editing-the-buttons)
  - [General and per-character buttons](#general-and-per-character-buttons)
- [PbN Typing Indicator De-Shift](#pbn-typing-indicator-de-shift)
- [PbN Layout Lock](#pbn-layout-lock)
- [PbN Chat Log](#pbn-chat-log)
  - [Search](#search)
  - [Hide](#hide)
  - [Newest messages (toolkit only)](#newest-messages-toolkit-only)
  - [Word filter (toolkit only)](#word-filter-toolkit-only)
- [PbN Chat Timestamps](#pbn-chat-timestamps)
- [PbN Compass Tools](#pbn-compass-tools)
- [Compact Side Panel (toolkit only, off by default)](#compact-side-panel-toolkit-only-off-by-default)
- [PbN Character Cards](#pbn-character-cards)
- [PbN Description Presets](#pbn-description-presets)
- [PbN Language Switcher](#pbn-language-switcher)
- [Personal Names, Notes & Dossiers (toolkit only)](#personal-names-notes--dossiers-toolkit-only)
  - [Dossiers](#dossiers)
  - [Right-click menu](#right-click-menu)
  - [The name editor](#the-name-editor)
  - [Screenshot mode](#screenshot-mode)
- [Who's Here (toolkit only)](#whos-here-toolkit-only)
- [Word Highlights (toolkit only)](#word-highlights-toolkit-only)
- [Night Touches (toolkit only)](#night-touches-toolkit-only)
- [Moon Phase (toolkit only)](#moon-phase-toolkit-only)
- [Ambiance Mix (toolkit only)](#ambiance-mix-toolkit-only)
- [Type Anywhere (toolkit only, off by default)](#type-anywhere-toolkit-only-off-by-default)
- [Retainer Line (toolkit only)](#retainer-line-toolkit-only)
- [Playtime (toolkit only)](#playtime-toolkit-only)
- [Timers & Stats (toolkit only)](#timers--stats-toolkit-only)
- [Year in Recap (toolkit only)](#year-in-recap-toolkit-only)
- [Roll Log (toolkit only)](#roll-log-toolkit-only)
- [Reminders (toolkit only)](#reminders-toolkit-only)
- [24-Hour Clock & Celsius (toolkit only, off by default)](#24-hour-clock--celsius-toolkit-only-off-by-default)
- [Updating](#updating)

## Requirements

A userscript manager:

- [**Violentmonkey**](https://violentmonkey.github.io/) (recommended, free, open source)
- [**Tampermonkey**](https://www.tampermonkey.net/)

**Greasemonkey isn't supported.** It keeps scripts away from the game's own
data, so features like [Who's Here](#whos-here-toolkit-only) and the weather
don't work there. On Firefox, use one of the two above. Your settings, names
and presets stay when you switch; just remove the scripts from Greasemonkey so
they don't run twice.

## Installation

Click an install link below; your userscript manager shows an install screen.
Check it and click **Install**.

### Recommended: PbN Toolkit (everything in one)

**[`pbn-toolkit.user.js`](https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-toolkit.user.js)**
has every feature below in one install. You switch each one on or off and
change its settings in one panel: on the play page, open the in-game
**Settings** tab and click **Open PbN Toolkit**, or press **Alt+Shift+T**
anywhere on the site.

- **Already using the separate scripts?** Install the toolkit next to them.
  Each separate script steps aside for a feature the toolkit runs, and your
  saved settings carry over. The panel tells you which ones you can uninstall.
- **Panel changes** apply after a reload; the panel offers **Reload now**.
- **Export / Import** in the panel backs up everything the toolkit saves.
  It lives in this browser's site storage, so clearing the site's data wipes it.

New features only go into the toolkit. The sections marked *toolkit only*
below exist nowhere else.

### The separate scripts

These still work but get no new features. Each one steps aside on its own if
the toolkit runs that feature.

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

Your manager updates them automatically. After installing, reload any open
Philadelphia by Night tab.

---

## PbN Command Buttons

A row of buttons for your usual commands (LOOC, Say, Emote, Roll…) above the
command box. A button does one of three things:

- **Paste** (default): puts the command into the box, e.g. `/say `, for you to
  finish. Text you already typed stays, and another paste button swaps the
  command (`/say hello` → **Emote** → `/emote hello`).
- **Send**: sends the command right away (Hide, Roll, Char).
- **Ask, then send**: opens a small field for the rest (`/look` + what), and
  Enter sends it.

A sending button can have one follow-up command, sent 3 seconds later. The
button counts down meanwhile; click it again to cancel. In the toolkit,
sending buttons leave whatever you're typing alone, so you can check your
inventory mid-pose.

### Editing the buttons

**In the toolkit**, click **✎** at the end of the bar (or **Edit buttons…** in
the panel). Each button is a row: label, command, what it does, and the
optional follow-up. Drag rows by ⠿ or use ▲ / ▼, ✕ deletes, **+ Add a button**
adds one. The preview at the top shows the bar as it will look. **Edit as
JSON** switches to the raw list for copying lists around.

**In the separate script**, pick **Edit command buttons** from your manager's
menu and edit the JSON:

```json
[
  { "label": "Say",    "cmd": "/say" },
  { "label": "Hide",   "cmd": "/hide", "submit": true },
  { "label": "Look",   "cmd": "/look", "expand": true },
  { "label": "Vanish", "cmd": "/obfuscate mask", "submit": true, "then": "/obfuscate vanish" }
]
```

`submit` sends right away, `expand` asks first (use one or neither), `then` is
the follow-up. A broken list is refused with an error, so a typo can't break
the bar. **Reset to defaults** loads the built-in list.

### General and per-character buttons

In the toolkit the bar shows the **general buttons** every character gets,
then a thin divider and the current character's **own buttons**. Pick the tab
in the editor: **General buttons** or ***Name*'s own**. If an own button runs
the same command as a general one, only the general one shows. The bar
switches by itself when you play someone else.

The separate script keeps the old way: a character has either the shared list
or a list of their own. Its two settings sit at the top of the script:
`INPUT_SELECTOR` (leave `''` unless it finds the wrong box) and
`SWAP_LEADING_COMMAND` (the swapping above; a switch in the toolkit panel).

---

## PbN Typing Indicator De-Shift

Stops the "X is typing…" line from pushing the command box around. It floats
just above the box instead, or hides completely. In the toolkit that's a
setting in the panel; in the separate script, `HIDE_ENTIRELY` and `GAP` at the
top of the script.

---

## PbN Layout Lock

Fits the play page to the window, so there's no page scrollbar. The chat takes
the space that's left and scrolls on its own, and so does the right-hand panel
when a room description runs long.

---

## PbN Chat Log

**Save Log** in the chat tab bar downloads the RP chat as a `.txt` file
(`pbn-log-YYYY-MM-DD-HHMMSS.txt`).

- It only has what the RP tab shows, not the Activity tab.
- It records from the game's own message list, not the screen, so it keeps up
  however long or busy the session gets.
- Each line has the server's time where the game gives one, and reads cleanly
  (`[The Assembly Hall] Jane Doe says, "…"`).
- Reconnecting doesn't log the game's replay twice, and nothing you missed
  while away is lost.

The separate script keeps the log in memory until the tab closes. **The
toolkit keeps it through reloads.** Coming back within 3 hours continues the
same session; after a longer break a new one starts. **▾** next to Save Log
lists the sessions of the last 14 days to download again or delete.

### Search

**Search** highlights every match in the chat and scrolls to the newest.
**Enter** goes to the next older one, **Shift+Enter** to the next newer one,
**Esc** closes it. Case and spacing don't matter. It covers the messages on the
page (the game keeps the last 500) and skips hidden ones.

### Hide

**Hide** takes messages out of the chat for a while, for clean screenshots or
easier backreading:

- **Whispers**, **System messages**, **OOC & LOOC**: tick to hide all of that
  kind, including new ones.
- **Pick messages to hide…**: click messages to hide them, **Done** or Esc to
  finish.
- **Show all hidden** brings everything back.

Nothing is saved: a reload brings it all back, and Save Log still has every
line.

**Always hide** (toolkit only) is the permanent version. **Always hide messages
like…** lets you click a message; replace the part that changes with `*` (any
text) and save. `[SYSTEM] * has entered torpor.` hides that line for anyone. The
whole message has to match, so a rule never catches a longer line that merely
contains it. A real asterisk, like the one in front of emotes, is written `\*`
(filled in for you). **Always hidden (N) ▸** lists your rules to change or
delete. Rules match the game's own text and never touch Save Log.

### Newest messages (toolkit only)

Scroll up and a **↓ Newest messages** button appears to take you back down. If
messages arrive meanwhile, it turns gold and counts them.

### Word filter (toolkit only)

Words you'd rather not read show as `a******b`. List them under Chat Log in the
panel, separated by commas. Only whole words match; end one with `*` to catch
longer forms (`word*` also hides *words*). It works in the chat and in dossier
looks, display only: Save Log keeps the real text.

---

## PbN Chat Timestamps

An `HH:MM` time in front of every chat message, in the chat's own style.
Messages already on screen when the page loads get the load time, since their
real time isn't known. Save Log doesn't copy these stamps; it has its own.

---

## PbN Compass Tools

- **Room names**: hover an open compass direction to see where it leads.
- **Walk / Look / Search** above the compass: in Look or Search mode a
  direction sends `/look <direction>` or `/search <direction>` instead of
  walking. It goes back to Walk on reload.
- **The dot in the middle** always sends a plain `/look`, in every mode
  (toolkit only).
- **↑ Up / ↓ Down** sits right under the compass and is always there (the
  game's own buttons vanish when there's no vertical exit). In Walk mode a
  missing exit is greyed out, and locked, broken and flight exits keep the
  game's colours.

---

## Compact Side Panel (toolkit only, off by default)

Makes room in the side panel. The area map and the compass become one, the room
picture sits next to it at the same height, and *Info / Actions / Settings*
move up into the space that frees.

- The small button in the top left corner of the side panel swaps between this
  and the normal layout, without a reload. Your last choice is remembered.
- A room the map shows but you can't walk to has a dashed border.
- **Room names** can be written in the compass where the column is wide enough
  (a switch in the panel, off by default), for the directions you can take.
- Click the room picture to see it in full; click again or press Escape to
  close it.
- Where it's too dark to see the map, the text about it runs over the picture.

---

## PbN Character Cards

On **My Characters**: ▲ / ▼ on each card to change the order, a +/− above the
grid for cards per row, and an **Options ▾** menu that holds Delete, Request a
recast and Take Leave, so they no longer take up rows of their own. The menu
uses the site's own buttons, confirmations included. Order and row count are
remembered; new characters join the end.

In the toolkit, the page is also tidied up: the playable roster rules move to
the bottom (unless the game marks them urgent), and the long applications link
just reads **Applications** (the full text is its tooltip). Long character
names shrink to fit on one line, so one long name no longer makes its whole row
of cards taller.

---

## PbN Description Presets

Save your `/setdesc` looks and switch with one click: hood up and down, in and
out of costume. A preset holds any of the four fields (short and full
description, arrive and depart message) and only changes those, so "Hood up"
can leave your entrance line alone. Each character has their own presets.

**Saving:** set the fields in `/setdesc`, then **Save current as preset…** in
the **Presets** row at the top. Name it and untick fields it shouldn't change.
Clicking a preset there fills the fields for you to check and save; **×**
deletes it.

**Switching:** the **masks icon** next to the mood icon at the end of the
command box lists your looks. Pick one and it's applied out of sight, with the
game's usual confirmation; whatever you were typing stays. The last one used
has a ✓. If the game refuses (a short desc too long, say), the dialog opens so
you can see why.

**Pieces (toolkit only):** text that many presets share, like the paragraph
about your looks or an outfit. Change a piece once and every preset that uses
it changes with it, so a new scar doesn't mean re-saving twenty presets.

- **Making one:** in `/setdesc`, select the text in a field and click **New
  piece from the selected text…** in the **Pieces** row. Name it. Every saved
  preset that has that text word for word starts using the piece; the form
  tells you which before you confirm.
- **Changing one:** click its chip (the number is how many presets use it),
  edit, **Save changes**. If the old text is in the open window too, it's
  swapped there as well, so you can Save and wear it at once. The form also
  lists presets that *don't* use the piece, which is how you spot one with an
  older copy of the text.
- **Building a look from pieces:** click a piece, then **Insert into
  description** puts its text where your cursor was. When you save a preset,
  the toolkit spots pieces in the text and links them (you can untick any).
- **Deleting a piece** leaves its text in the presets; they just stop changing
  with it.

A gold piece chip means that piece is in the description below. The game only
ever sees finished text.

---

## PbN Language Switcher

A **translate icon** at the end of the command box. It turns gold with a badge
(`LAT`) while you speak anything but English. Its menu:

- **English and your languages**: click one to `/speak` it.
- **1×** next to a language: tags only the line you're typing
  (`/say hello` → `/say [spanish] hello`).
- **Manage languages…**: tick what this character knows.

The game has no command that lists your languages, so you tick them once.
After that it keeps up by itself from the game's "You have learned X.", "You
will now speak in X." and "You go back to speaking plain English." lines. Only
the game's own lines count, not someone quoting them.

---

## Personal Names, Notes & Dossiers (toolkit only)

Give people your own names. Someone you only know as *"a man in a grey coat"*
introduces himself as John: click his short desc, then **Name · link…** in his
dossier, type the name, and he shows up as **John** wherever the game names
him.

It only touches places where the game puts a name, never what people say: the
speaker of says and emotes, roll cards, **You see:** lists, **You look at…**,
"Among them, …" when peering into a room, the "X is typing" line, and
`[SYSTEM]` lines about someone ("X arrives…", "X looks at Y.", "X hands
something to Y."). In `[SYSTEM]` lines it recognises anyone in the room, seen
this session, or saved.

- **Exact matches.** A name sticks to the exact name or desc the game shows. If
  someone turns up with a new desc or their real name, link it to them with
  **Same person as…**.
- **Per character.** Your Camarilla character doesn't know the people your
  Sabbat character met.
- **Visible.** Your names get a dotted gold underline and a ✦; hover for what
  the game shows. People you only took notes on get a grey underline.

### Dossiers

**Clicking a name** opens that person's dossier, a window with a tab per
person:

- what you call them, their other appearances, and a green **here** while
  they're in the room;
- **Look** and **Follow** (sent right away), **Whisper** (started in the
  command box, with whatever you'd typed as the message) and **Colour**. They
  use the name or desc you last saw them under, so they keep working after a
  reintroduction;
- your notes, editable right there;
- **their look**: your last `/look` at them, with the date. Links in it open in
  a new tab.

When you `/look` at someone, the look is saved and their dossier opens. In the
chat it folds into one line (**You look at Jane Doe · Dossier · Show here**).
`/look me` gets your own dossier.

The window can be moved, resized, collapsed and closed; **A− / A+** and **Aa**
change text size and font. Each character keeps the looks of their last 200
people.

**Docked.** The panel icon in the title bar turns the window into a tab in the
side panel: *Info | Dossier | Actions | Settings*. Clicking a name or a `/look`
switches to it, closing the last person goes back to Info, and the icon with
the arrow makes it a window again. In a browser window narrower than 1024
pixels it floats either way.

**Pictures.** If a look has a link in it, **Show picture** puts the picture
on the right, under the buttons, and the text runs around it. It takes half the
width at most, is never cropped, and never taller than 400 pixels (changeable in
the panel); click it for full size. In a narrow dossier it sits above the text. Loading a picture
tells the site it's on your IP address and when you looked, so nothing loads by
itself unless you tick **Always show from …** for that site. If a link isn't a
picture, no longer works or takes longer than 10 seconds, the dossier says so.
Imgur pages with a single picture work; albums (`imgur.com/a/…`) don't, use the
picture's own link (`i.imgur.com/…`).

**Linking by itself.** When the game shows a look as *You look at Jane Doe (a
woman in a long red coat…)*, or someone you know by name is in the room with
their desc, a desc you'd already saved joins the name. And when a new look
shares several word-for-word lines with someone else's, the dossier asks
*Same person as …?*: **Same person** links them, **Not them** stops asking.

Dossiers on click, opening on `/look` and folding in the chat each have a
switch in the panel.

### Right-click menu

Right-click a name for **Look**, **Whisper**, **Follow**, **Colour ▸**,
**Dossier** and **Name, link, notes…**. Colour sends the game's `/color` with
one of its 19 colours (only for people you've been introduced to) and only
changes your own view.

### The name editor

Opened with **Name · link…** in a dossier, **Name, link, notes…** in the
right-click menu, or Shift/Alt-click on a name:

- **Name this person**: type and press Enter; clear it to remove the name.
- **Notes**, with Markdown (`**bold**`, `*italic*`, `- lists`, `# headings`,
  `[links](https://…)`), saved as you type.
- **Same person as…**: link this appearance to someone you know. The list
  includes people you haven't named, with whoever's in the room first. Names
  and notes merge.
- **Also seen as**: their other appearances; **✕** splits one off.
- **↺ Back to "…"**, **Show the game's text for them** and **Forget this
  person**.

The toolkit's part of the in-game **Settings** tab has **Show game's text /
Show my names** to flip everything at once, and **People & notes** to look
anyone up by name, desc or note text.

### Screenshot mode

**Screenshot mode** (in the Settings tab, or **Alt+Shift+S**) anonymises the
page for sharing:

- Everyone becomes a colour, written in that colour: **Red**, **Blue**,
  **Yellow**… The same person keeps their colour under any linked name,
  you included.
- Room tags and `[LOCATION]` lines read **Location censored**, and the room
  panel is blurred.
- Names inside what people say are replaced too, for the people who are
  there: in the room, or speaking in the chat on screen. That covers every
  name you're known by (alias and Mask of a Thousand Faces included). People
  who aren't there stay readable.
- Your journal title, dossiers and reminder banners are hidden, and
  [Who's Here](#whos-here-toolkit-only) shows colours.

Nicknames and people the toolkit never saw can slip through, so check the
picture before sharing. To leave, click **Location censored** over the room
panel or press Alt+Shift+S again.

**Save Log** writes the game's text by default; switch *Save Log writes* in the
panel to get your names instead. Names, notes and looks are part of Export.

---

## Who's Here (toolkit only)

The game's line above the chat only says *You are not alone here.* Who's Here
puts the people in it:

- The same people `/look` shows, kept current by the game. Anyone hidden stays
  hidden.
- Arrivals glow gold for a moment; people who leave fade out.
- Strangers show their short desc in italics, people you know their name (or
  yours for them).
- Click someone for their dossier, right-click for the menu.
- **N here ▾** folds the list away; folded, it glows when someone arrives.
- Two rows, then it scrolls (changeable in the panel). Long names are cut with
  "…"; hover for all of it.

A new desc or name counts as someone leaving and someone else arriving, as it
would for your character.

---

## Word Highlights (toolkit only)

The game marks your name in the chat. Word Highlights does the same for words
you choose, in another colour: *garlic* or *cross* for a flaw, a nickname, your
haven's street.

- In-game **Settings** tab → **Word highlights**. Separate words with commas;
  they're marked while you type.
- Six colours, so different lists stay apart. Each list is for one character or
  all of them.
- It looks at what others say and do, `/look` results, dossiers and the room
  description. Your own lines and people's names in front of a line are left
  out.
- Whole words only, in any case: *cross* leaves *crosses* and *across* alone.
  A `*` stands for more letters, so `cross*` finds *cross*, *crosses* and
  *crossing*.
- The whole message gets a tint too; the panel can switch that off. A message
  that mentions your name keeps the game's colour.

Your lists are part of Export. The words themselves need a current browser
(Firefox 140 or newer); older ones only get the tint.

---

## Night Touches (toolkit only)

Small things, for the atmosphere:

- **A bat** crosses the screen at midnight game time.
- **A botch** in your roll makes the chat flinch. **Three or more 10s** run
  blood down it.
- **Dawn**: the screen edges warm up over the last 10 game minutes before
  6 AM (20 real ones). When the sun rises, the page burns for a few seconds.
- **Weather**: the room's weather plays out behind the page. You see it in the
  gaps between the panels, faintly through header and footer, and in the room
  picture, which becomes a window outside. Rain, storms with lightning, snow,
  fog and wind. Indoors only a little gets through, in a sealed haven none.
- **Snow on the panels**: while it snows where you are, indoors or out, snow
  piles up on the tab bar, the chat, the command bar, the room picture and the
  map, hanging over their corners. It melts above +1 °C, and the dawn fire
  burns it away.
- **A broom** leans in the snow on the room picture. Click it and it follows
  your pointer, brushing off the snow wherever you pass. The page works as
  usual meanwhile. Click its spot again or press Escape to put it back. While
  it keeps snowing, swept spots fill up again.

Each has a switch in the panel, and the faint ▸ at its end shows it. The roll
effects need the [Roll Log](#roll-log-toolkit-only). With "reduce motion" set
in your system, only the dawn glow shows.

---

## Moon Phase (toolkit only)

The game follows the real moon, which matters for the Lunacy flaw and a few
powers, but doesn't show it while you play. A small moon now sits next to the
weather in the room panel, indoors too:

- Hover it for the phase and the days to the next new and full moon.
- Click it for the dates.
- **Ask the game** in there shows the phase the game itself gives on its
  homepage. It's only asked when you click.
- For the **Lunacy** flaw, a switch in the panel (off by default) puts the
  frenzy difficulty under the moon, and in its window when it changes next:

| Phase | Lunacy |
| --- | --- |
| New moon | +0 |
| Waxing or waning crescent | +1 |
| First or last quarter (half moon) | +2 |
| Waxing or waning gibbous | +2 |
| Full moon | +3 |

The phase is worked out from the date, so around a change it can be a day off
from the game's. If it has to be exact, ask the game.

---

## Ambiance Mix (toolkit only)

The game's Ambiance plays everything at one volume. Ambiance Mix gives each
part its own, on top of the game's slider:

| Setting | Covers |
| --- | --- |
| Room sound indoors | the music or voices of the room |
| Room sound outdoors | the street noise |
| Weather | rain, storm, wind, snow |
| Occasional sounds | sirens and the like |

100% plays it as the game does, 0% silences it. Set indoors to 0 to lose the
music and keep the rain, without touching anything as you walk in and out. The
ping isn't affected, and the game's Ambiance switch has to stay on.

---

## Type Anywhere (toolkit only, off by default)

Start typing anywhere on the play page and it goes into the command box, first
letter included, as long as no other text field is selected. Shortcuts with
Ctrl, Alt or Cmd, the arrow keys, Space, Enter and Esc keep doing what they
did, and nothing is typed into the box behind an open dialog. Switch it on in
the toolkit panel.

---

## Retainer Line (toolkit only)

A second line above the command box for playing your retainer, so you don't
type `/retainer <name> …` every time. Open the game's `/retainer` window
once and it learns your retainers' names from it (again whenever you open it,
so new hires and dismissals carry over). It never asks the server anything
itself.

- Type and press Enter to pose them: `checks the lock` sends
  `/retainer Marisol pose checks the lock`.
- The buttons send **heel**, **follow** and **home**. `tend` has no button,
  since it costs blood, Willpower or money: type `/tend`.
- Start with `/` for any other order: `/tend`, `/guard`, `/watch`,
  `/errand silver stock 3`, `/introduce tall man`.
- **household** opens the game's `/retainer` window.
- With more than one retainer, pick who the line speaks for. A ● marks the ones
  with you.

It opens by itself when one of your retainers shows up among the people in the
room, and folds into a small tab on the command box's edge when none is. The
tab shows who the line speaks for, with a ● when they're here; click it to open
the line anyway, for example to call someone with **heel**. Players without
retainers never see it.

---

## Playtime (toolkit only)

Counts your time on the play page, per character. Only clicks, typing,
scrolling and touch count as being there. A quiet stretch counts if you're
back within 30 minutes; longer than that, none of it does.

It shows in the toolkit's part of the **Settings** tab (*Playtime: Jane Doe
12h 04m · all characters 40h 17m*); hover for every character. **Reset
playtime…** is in the panel. It only counts from when you installed it.

---

## Timers & Stats (toolkit only)

**Timers & stats** in the toolkit's part of the **Settings** tab.

**Timers**, for the character you're playing:

| Section | Shows |
| --- | --- |
| Money | your next weekly income and how long until then |
| Experience | **XP from playing** (used of the weekly cap, and when you can earn more) and **Login XP** (whether you've had it, and when the next comes), straight from the game |
| Disciplines | when you last learned and taught, and when you can again (assumed 7 days) |
| Blood bonds | each bond's step, and how long since you last drank |

**XP**: an XP tracker. The game turns every 100 AP (activity points) into
1 XP, but only allows 100 AP in any 24 hours and 500 in any 7 days, and it
never says when room comes back. The toolkit records each AP award your
character gets while the play page is open and shows:

- how much AP you can earn right now, and how full both limits are
- when your next XP can come at the earliest, and when all 100 AP are free again
- when room comes back over the next 24 hours, piece by piece

It only listens to what the game already sends; nothing is asked of the
server for it. Until it has recorded a full week, the 7-day numbers are
incomplete. To fill in the past week at once, use **Import data export…**
with the JSON file from the game's "download your data" on your
[account page](https://philadelphiabynight.net/account). The file is read
in your browser, and only award times and amounts are kept. AP earned on
another device shows up as one lump the next time you play here, with a
guessed time.

**How XP works**: the rules in plain words. There's also a printable
handout: [How XP works (PDF)](docs/how-xp-works.pdf).

**Stats**: playtime and roll count per character, plus the total.

It shows nothing the game keeps vague on purpose, and never pops up by itself.

---

## Year in Recap (toolkit only)

A year-end review: your year in the city in numbers, made from the game's
"download your data" export, which you get on your
[account page](https://philadelphiabynight.net/account). It's only there in December and January: open
**Year in recap** in the toolkit's part of the **Settings** tab and choose
the JSON file. In December it shows the year so far, in January the year
just ended, up to 31 December (anything newer in the file is left out).
Things that only exist as they are now, like recipes known, havens and the
most experienced characters, are marked "now". You get cards for:

- nights you rose, your longest run of nights in a row, and your first night
- the hours and weekdays you played most, as small charts
- XP earned and spent (and on what), your characters and the most experienced ones
- words, lines and rolls in scenes (the game only keeps the last couple of months of chat)
- letters, pager messages and zines; money in and out
- crafting, recipes, scavenging, influence, ways discovered, havens, boons, journal notes

The file is read in your browser and nothing from it is kept. Only numbers
are shown, plus your own characters' names: none of your writing, and no
one else's names, so it's safe to screenshot.

---

## Roll Log (toolkit only)

Statistics on your own rolls, per character, with no dates or single dice
kept. Each kind of roll (*Dexterity + Firearms, 12 dice, difficulty 6*) counts
rolls, successes, botches, failures, 1s and 10s, next to the exact V20 odds.
A number turns red or green once it's clearly off after 10+ rolls.

Open it with **Roll log** in the toolkit's part of the **Settings** tab. Only
rolls made while the page is open count; others' rolls don't. The odds assume
no specialty and no Willpower.

---

## Reminders (toolkit only)

For what the game won't remind you of, like feeding a ghoul. Open them with
**Reminders** in the toolkit's part of the **Settings** tab.

- **Once, in** so many hours or days.
- **At a time of day**, once or daily, in your time or game time (6 PM to
  6 AM).
- **Every … since last done**, e.g. every 7 days. **Done now** restarts the
  count.

A reminder belongs to a character but goes off whoever you're playing. When
it's due, a banner offers **Done** and **Snooze 1h**, and the tab title gets a
⏰. They only go off while a PbN page is open; anything due meanwhile shows
when you open one.

Game time: a night (6 PM to 6 AM) runs over one real day at half speed. The
toolkit learns when it starts from the room panel's **Local Time**.

---

## 24-Hour Clock & Celsius (toolkit only, off by default)

Shows the game's **Local Time** in 24-hour time (8:10 PM → 20:10) and
temperatures in °C (54°F → 12°C), in the room panel and in the replies to
`/time` and `/weather`. Each has its own switch. What people write stays as
written.

---

## Updating

Your userscript manager checks for updates on its own. To update right away,
use **Check for updates** in its dashboard, or reinstall from the links above.

## License

See the repository for license details.
