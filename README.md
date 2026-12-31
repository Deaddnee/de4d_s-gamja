# de4d's gamja changes

A patch for [gamja](https://codeberg.org/emersion/gamja), the IRC web client, for use with the
[soju](https://codeberg.org/emersion/soju) bouncer.

![Networks page, plain-English errors and the menu for a person](preview.png)
![Sortable channel list](preview-channels.png)
![On a phone: login, chats, a channel and the settings](preview-phone.png)

- `/net`: every network's status, with reconnect, login and nickname forms
- `/list [word]`: channels in a table you can sort and search
- `/fix`, `/login`, `/find`, `/bs`, `/ns`, `/cs`
- Up and down arrows bring back what you sent before. Passwords are never kept
- Click a name in a channel for details and op tools
- Common errors explained in plain English
- Mistyped commands are blocked, and passwords sent to services are hidden
- Phone layout: slide-out chats and people, bigger buttons, and Send, up and tab buttons by the message box
- On a phone, swipe right for chats and left for people
- Comes back quickly after the phone closed the connection in the background
- Home screen icon, and an About section in the settings and a credit on the login page

## Installing

- `de4d/` holds nearly everything: `de4d.js`, `de4d.css`, two fonts and two icons. Copy it into gamja's source as is.
- `hooks.patch` holds the few lines that connect it to gamja's own files.

The patch was made against Libera's April 2024 copy (github.com/Libera-Chat/gamja,
commit 0f273b9), which is older than the version in use. Expect to place some hooks by hand.

It was tested in Chrome with a real Ergo server and a stand-in for soju, not a real soju.
The phone layout was tested in Chrome at iPhone size, not in Safari or on a real iPhone.

What each hook does:

| File | Hook |
| --- | --- |
| components/app.js | adds the slash commands (`addCommands` takes a Map or an object) |
| components/app.js | `handleMessage`: collects channel list replies, before `routeMessage` |
| components/app.js | `prepareChatMessage`: hides passwords sent to services |
| components/app.js | `handleNickClick`: opens the person menu in channels |
| components/app.js | `handleComposerSubmit`: blocks mistyped commands |
| components/app.js | `render`: draws the two new dialogs, and passes `onCommand` to the header |
| components/app.js | constructor: `setupPhone(this)` after `setupKeybindings(this)` |
| components/app.js | `handleComposerSubmit`: `straighten` undoes smart quotes and dashes, before the mistyped command check |
| components/app.js | `render`: passes `app` to the header |
| components/composer.js | up and down arrow history |
| components/composer.js | `composerButtons` after the input |
| components/help.js | lists the up arrow in `/help` |
| components/buffer.js | explains error lines |
| components/buffer-header.js | adds the Reconnect, Login and Networks buttons |
| components/buffer-header.js | `phoneBar` before the title |
| components/settings-form.js | `about` after the last button |
| components/connect-form.js | `credit` at the bottom of the form |
| lib/client.js | ignores an old connection once a new one replaced it. The quick reconnect needs this |
| manifest.json | colors and icons |
| index.html | loads the stylesheet, after gamja's own, and sets up the home screen icon and full-screen view |

## License

gamja is AGPLv3, and so are these changes. The fonts, DM Mono and Bruno Ace, are under the
SIL Open Font License. If other people use the site, give them a
way to get the modified source.
