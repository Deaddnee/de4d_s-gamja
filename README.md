# de4d's gamja changes

A patch for [gamja](https://codeberg.org/emersion/gamja), the IRC web client, for use with the
[soju](https://codeberg.org/emersion/soju) bouncer.

![Networks page, plain-English errors and the menu for a person](preview.png)
![Sortable channel list](preview-channels.png)

- `/net`: every network's status, with reconnect, login and nickname forms
- `/list [word]`: channels in a table you can sort and search
- `/fix`, `/login`, `/find`, `/bs`, `/ns`, `/cs`
- Up and down arrows bring back what you sent before. Passwords are never kept
- Click a name in a channel for details and op tools
- Common errors explained in plain English
- Mistyped commands are blocked, and passwords sent to services are hidden

## Installing

- `de4d/` holds nearly everything: `de4d.js`, `de4d.css` and two fonts. Copy it into gamja's source as is.
- `hooks.patch` holds the few lines that connect it to gamja's own files.

The patch was made against Libera's April 2024 copy (github.com/Libera-Chat/gamja,
commit 0f273b9), which is older than the version in use. Expect to place some hooks by hand.

It was tested in Chrome with a real Ergo server and a stand-in for soju, not a real soju.

What each hook does:

| File | Hook |
| --- | --- |
| components/app.js | adds the slash commands (`addCommands` takes a Map or an object) |
| components/app.js | `handleMessage`: collects channel list replies, before `routeMessage` |
| components/app.js | `prepareChatMessage`: hides passwords sent to services |
| components/app.js | `handleNickClick`: opens the person menu in channels |
| components/app.js | `handleComposerSubmit`: blocks mistyped commands |
| components/app.js | `render`: draws the two new dialogs, and passes `onCommand` to the header |
| components/composer.js | up and down arrow history |
| components/help.js | lists the up arrow in `/help` |
| components/buffer.js | explains error lines |
| components/buffer-header.js | adds the Reconnect, Login and Networks buttons |
| index.html | loads the stylesheet, after gamja's own |

## License

gamja is AGPLv3, and so are these changes. The fonts, DM Mono and Bruno Ace, are under the
SIL Open Font License. If other people use the site, give them a
way to get the modified source.
