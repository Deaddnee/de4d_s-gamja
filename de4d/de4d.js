// de4d's additions to gamja: a networks panel, a menu for people, plain-English
// errors and a guard for passwords. gamja's own files only call into this one.
import { html, Component } from "../lib/index.js";
import * as irc from "../lib/irc.js";
import { strip as stripANSI } from "../lib/ansi.js";
import Dialog from "../components/dialog.js";
import { BufferType, ServerStatus, Unread } from "../state.js";

const SERVICES = ["nickserv", "bouncerserv", "chanserv", "saslserv"];

// --- talking to soju ---

/** The connection to soju itself, not to one of its networks. */
function getBouncer(app) {
	for (let client of app.clients.values()) {
		if (!client.params.bouncerNetwork && client.caps.enabled.has("soju.im/bouncer-networks")) {
			return client;
		}
	}
	throw new Error("Not connected to soju");
}

/** soju splits commands like a shell, so names and passwords have to be quoted. */
export function quote(word) {
	return '"' + String(word).replace(/[\\"]/g, "\\$&") + '"';
}

function tellBouncer(app, ...words) {
	getBouncer(app).send({ command: "PRIVMSG", params: ["BouncerServ", words.join(" ")] });
}

function networkName(net) {
	return net.name || net.host;
}

function getActiveNetwork(app) {
	let buf = app.state.buffers.get(app.state.activeBuffer);
	let server = buf && app.state.servers.get(buf.server);
	let id = server && server.bouncerNetID;
	let net = id && app.state.bouncerNetworks.get(id);
	return net ? { id, ...net } : null;
}

function requireNetwork(app) {
	let net = getActiveNetwork(app);
	if (!net) {
		throw new Error("Click a network or one of its channels first");
	}
	return net;
}

/** soju reconnects a network whenever it's updated. */
function reconnect(app, net) {
	tellBouncer(app, "network", "update", quote(networkName(net)), "-enabled", "true");
}

function openPanel(app, id) {
	app.openDialog("de4d-networks", { id });
}

// --- channel list ---

const LIST_ROWS = 200;
const LIST_SILENCE = 30000;
let list = null; // The latest list: which server it's from, and what has arrived.

function openChannelList(app, args) {
	let buf = app.state.buffers.get(app.state.activeBuffer);
	let client = buf && app.clients.get(buf.server);
	if (!client) {
		throw new Error("Click a network or one of its channels first");
	}
	// Plain words are searched here. Masks and conditions like >50 go to the server.
	let word = args.join(" ");
	let params = /[*?<>!,]/.test(word) ? args : [];
	let query = params.length ? "" : word;
	let same = list && list.serverID === buf.server && list.params.join(" ") === params.join(" ");
	if (!same || list.error) {
		requestList(app, buf.server, params);
	}
	app.openDialog("de4d-list", { query });
}

function requestList(app, serverID, params) {
	list = { serverID, params, rows: [], done: false, error: null };
	watchList(app, list);
	app.clients.get(serverID).send({ command: "LIST", params });
}

/** Don't leave "loading" up forever if the network goes quiet. */
function watchList(app, current) {
	clearTimeout(current.timer);
	current.timer = setTimeout(() => {
		if (!current.done) {
			current.done = true;
			current.error = "The network stopped answering, so this may not be everything.";
			app.setState({});
		}
	}, LIST_SILENCE);
}

/** Collect the list instead of printing thousands of lines. Returns true if it was ours. */
export function takeListReply(app, serverID, msg) {
	if (!list || list.done || list.serverID !== serverID) {
		return false;
	}
	switch (msg.command) {
	case "321": // RPL_LISTSTART
		return true;
	case "322": // RPL_LIST
		list.rows.push({
			name: msg.params[1],
			users: parseInt(msg.params[2], 10) || 0,
			topic: stripANSI(msg.params[3] || "").trim(),
		});
		watchList(app, list);
		if (!list.redraw) {
			let current = list;
			current.redraw = setTimeout(() => {
				current.redraw = null;
				app.setState({});
			}, 250);
		}
		return true;
	case "323": // RPL_LISTEND
		break;
	case irc.RPL_TRYAGAIN:
		if (msg.params[1] !== "LIST") {
			return false;
		}
		list.error = "The network wants you to wait a minute before asking for the list again.";
		break;
	case "400":
	case "FAIL":
		if (!msg.params.slice(0, 2).includes("LIST")) {
			return false;
		}
		list.error = msg.params[msg.params.length - 1];
		break;
	default:
		return false;
	}
	list.done = true;
	clearTimeout(list.timer);
	app.setState({});
	return true;
}

const LIST_COLUMNS = {
	name: { label: "Channel", compare: (a, b) => a.name.localeCompare(b.name) },
	users: { label: "People", compare: (a, b) => a.users - b.users, down: true },
	topic: { label: "Topic", compare: (a, b) => !a.topic - !b.topic || a.topic.localeCompare(b.topic) },
};

class ChannelList extends Component {
	constructor(props) {
		super(props);
		this.state = { query: props.query || "", sort: "users", down: true };
	}

	sortBy(sort) {
		this.setState((state) => ({
			sort,
			down: state.sort === sort ? !state.down : Boolean(LIST_COLUMNS[sort].down),
		}));
	}

	render() {
		let { app } = this.props;
		let { query, sort, down } = this.state;
		let words = query.toLowerCase().split(/\s+/).filter(Boolean);
		let found = list.rows.filter((row) => {
			let text = `${row.name} ${row.topic}`.toLowerCase();
			return words.every((word) => text.includes(word));
		});
		let { compare } = LIST_COLUMNS[sort];
		found.sort((a, b) => (down ? -1 : 1) * compare(a, b) || b.users - a.users || a.name.localeCompare(b.name));
		let shown = found.slice(0, LIST_ROWS);

		let count = `${found.length.toLocaleString()} channel${found.length === 1 ? "" : "s"}`;
		if (found.length > shown.length) {
			count = `Showing ${shown.length} of ${count}. Search to narrow it down.`;
		}
		let join = (event, name) => {
			event.preventDefault();
			app.dismissDialog();
			app.open(name, list.serverID);
		};
		return html`
			<div class="de4d-panel de4d-list">
				<div class="de4d-list-top">
					<input
						type="search"
						aria-label="Search channels"
						placeholder="Search names and topics"
						value=${query}
						autofocus=${!isPhone()}
						onInput=${(event) => this.setState({ query: event.target.value })}
					/>
					<button type="button" disabled=${!list.done} onClick=${() => { requestList(app, list.serverID, list.params); app.setState({}); }}>Refresh</button>
				</div>
				<p class="de4d-dim" role="status">${list.done ? count : `Loading… ${count}`}</p>
				${list.error && html`<p class="de4d-error">${list.error}</p>`}
				<div class="de4d-table">
					<table>
						<thead><tr>
							${Object.entries(LIST_COLUMNS).map(([key, column]) => html`
								<th class="de4d-${key}" aria-sort=${sort === key ? (down ? "descending" : "ascending") : "none"}>
									<button type="button" onClick=${() => this.sortBy(key)}>${column.label} ${sort === key ? (down ? "▼" : "▲") : ""}</button>
								</th>
							`)}
						</tr></thead>
						<tbody>
							${shown.map((row) => html`
								<tr key=${row.name}>
									<td class="de4d-name"><a href=${irc.formatURL({ entity: row.name })} onClick=${(event) => join(event, row.name)}>${row.name}</a></td>
									<td class="de4d-users">${row.users.toLocaleString()}</td>
									<td class="de4d-topic" title=${row.topic}>${row.topic}</td>
								</tr>
							`)}
						</tbody>
					</table>
				</div>
			</div>
		`;
	}
}

// --- slash commands ---

function serviceCommand(service) {
	return {
		usage: "<command>",
		description: `Send a command to ${service}`,
		execute: (app, args) => {
			let buf = app.state.buffers.get(app.state.activeBuffer);
			let client = service === "BouncerServ" ? getBouncer(app) : buf && app.clients.get(buf.server);
			if (!client) {
				throw new Error("Not connected to server");
			}
			client.send({ command: "PRIVMSG", params: [service, args.join(" ") || "help"] });
		},
	};
}

const COMMANDS = {
	"net": {
		description: "Show your networks: reconnect, log in, change nickname",
		execute: (app) => {
			getBouncer(app);
			let net = getActiveNetwork(app);
			openPanel(app, net && net.id);
		},
	},
	"fix": {
		description: "Reconnect this network",
		execute: (app) => reconnect(app, requireNetwork(app)),
	},
	"login": {
		description: "Save your login for this network",
		execute: (app) => openPanel(app, requireNetwork(app).id),
	},
	"find": {
		usage: "<word>",
		description: "Find channels on this network",
		execute: (app, args) => {
			if (!args[0]) {
				throw new Error("What should I look for? Try /find linux");
			}
			let net = getActiveNetwork(app);
			let buf = app.state.buffers.get(app.state.activeBuffer);
			let client = app.clients.get(buf.server);
			let mask = `*${args[0]}*`;
			if (net && /libera/i.test(`${net.name} ${net.host}`)) {
				client.send({ command: "PRIVMSG", params: ["alis", `list ${mask}`] });
			} else {
				openChannelList(app, args);
			}
		},
	},
	"list": {
		usage: "[word]",
		description: "Browse this network's channels: sort, search and join",
		execute: openChannelList,
	},
	"bs": serviceCommand("BouncerServ"),
	"ns": serviceCommand("NickServ"),
	"cs": serviceCommand("ChanServ"),
};

/** Newer gamja versions keep commands in a Map, older ones in an object. */
export function addCommands(commands) {
	for (let [name, command] of Object.entries(COMMANDS)) {
		if (commands instanceof Map) {
			commands.set(name, command);
		} else {
			commands[name] = command;
		}
	}
}

// --- passwords ---

const SECRETS = [
	/^(\s*identify\s+(?:\S+\s+)?)\S+\s*$/i,
	/^(\s*(?:register|setpass|ghost|regain|recover|release)\s+)\S.*$/i,
	/^(\s*(?:set\s+password|passwd)\s+)\S.*$/i,
	/^(\s*sasl\s+set-plain\s+).*$/i,
	/^(.*\s-pass(?:word)?\s+)\S.*$/i,
];

/** Blank out passwords sent to services, so they never show up on screen. */
export function hideSecrets(msg) {
	if (msg.command !== "PRIVMSG" || !SERVICES.includes(String(msg.params[0]).toLowerCase())) {
		return;
	}
	for (let re of SECRETS) {
		if (re.test(msg.params[1])) {
			msg.params = [msg.params[0], msg.params[1].replace(re, "$1••••••")];
			return;
		}
	}
}

// --- up arrow ---

const HISTORY_SIZE = 100;
let sent = []; // Only in memory, so it's gone when the page closes.
let position = 0; // Where the arrows are in it. At the end means your own draft.
let draft = "";

function hasSecret(text) {
	let command = text
		.replace(/^\s*\/?(?:msg|query|notice)\s+\S+\s+/i, "")
		.replace(/^\s*\/?(?:ns|bs|cs|nickserv|bouncerserv|chanserv)\s+/i, "");
	return SECRETS.some((re) => re.test(command)) || /^\s*\/?quote\s+(?:pass|oper|privmsg|authenticate)\b/i.test(text);
}

/** Keep what you sent for the up arrow, unless there's a password in it. */
export function remember(text) {
	if (text.trim() && !hasSecret(text) && sent[sent.length - 1] !== text) {
		sent.push(text);
		sent = sent.slice(-HISTORY_SIZE);
	}
	position = sent.length;
	draft = "";
}

/** The text to show after an up or down press, or null if the key isn't for us. */
export function recall(event, text) {
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
		return null;
	}
	let step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
	if (!step || position + step < 0 || position + step > sent.length) {
		return null;
	}
	if (position === sent.length) {
		draft = text;
	}
	position += step;
	return position === sent.length ? draft : sent[position];
}

/** Stop a mistyped command from being posted in a channel. */
export function blockMistake(app, text) {
	let buf = app.state.buffers.get(app.state.activeBuffer);
	if (!buf || SERVICES.includes(buf.name.toLowerCase())) {
		return false;
	}
	let looksLikeCommand = /^\s+\/[a-z]/i.test(text)
		|| /^\s*(msg\s+)?(nickserv|bouncerserv|chanserv)\s+\S/i.test(text)
		|| /^\s*(identify\s+\S+|sasl\s+set-plain\b|network\s+update\b)/i.test(text);
	if (looksLikeCommand) {
		app.showError("That looks like a command, so it wasn't sent. Commands start with / and no space before it.");
	}
	return looksLikeCommand;
}

// --- errors ---

const HINTS = [
	[/disconnected from upstream network/i, "soju isn't connected to this network right now. It keeps trying by itself, or type /fix to try again now."],
	[/must use your account name as your nickname/i, "On this network your nickname has to be your account name. To use another account, type /login."],
];
const HINTS_BY_CODE = {
	"401": "Nobody here has that nickname right now.",
	"403": "That channel doesn't exist, or you need to join it first.",
	"404": "You can't talk in here. It may be muted, or you may need to log in first with /login.",
	"421": "This network doesn't know that command.",
	"432": "This network doesn't allow that nickname.",
	"433": "Somebody is already using that nickname. It could be an old connection of yours.",
	"442": "You're not in that channel.",
	"471": "That channel is full.",
	"473": "That channel is invite only. Someone in it has to invite you.",
	"474": "You're banned from that channel.",
	"475": "That channel needs a password: /join #channel password",
	"477": "You need to be logged in to an account on this network first. Type /login.",
	"482": "You need to be an op in this channel to do that.",
	"904": "The login didn't work. Check the account name and password with /login.",
};

/** What an error line means, in plain words. */
export function explain(msg) {
	let text = msg.params[msg.params.length - 1] || "";
	let found = HINTS.find(([re]) => re.test(text));
	let hint = found ? found[1] : HINTS_BY_CODE[msg.command];
	return hint ? html`<span class="de4d-hint">${hint}</span>` : null;
}

// --- networks panel ---

const STATES = { connected: "connected", connecting: "connecting…", disconnected: "disconnected" };

class NetworkCard extends Component {
	constructor(props) {
		super(props);
		this.state = {
			open: props.open,
			account: props.net.nickname || "",
			password: "",
			sameNick: true,
			nick: props.net.nickname || "",
			note: null,
		};
		this.handleInput = this.handleInput.bind(this);
		this.handleLogin = this.handleLogin.bind(this);
		this.handleNick = this.handleNick.bind(this);
	}

	handleInput(event) {
		let target = event.target;
		this.setState({ [target.name]: target.type === "checkbox" ? target.checked : target.value });
	}

	run(note, action) {
		try {
			action();
			this.setState({ note });
		} catch (err) {
			this.setState({ note: err.message });
		}
	}

	handleLogin(event) {
		event.preventDefault();
		let { app, net } = this.props;
		let { account, password, sameNick } = this.state;
		this.run("Saved. Reconnecting with that login…", () => {
			tellBouncer(app, "sasl", "set-plain", "-network", quote(networkName(net)), quote(account), quote(password));
			if (sameNick) {
				tellBouncer(app, "network", "update", quote(networkName(net)), "-nick", quote(account));
			} else {
				reconnect(app, net);
			}
			this.setState({ password: "" });
		});
	}

	handleNick(event) {
		event.preventDefault();
		let { app, net } = this.props;
		this.run("Reconnecting with that nickname…", () => {
			tellBouncer(app, "network", "update", quote(networkName(net)), "-nick", quote(this.state.nick));
		});
	}

	render() {
		let { app, net } = this.props;
		let { open, account, password, sameNick, nick, note } = this.state;
		return html`
			<section class="de4d-net">
				<div class="de4d-net-top">
					<span class="de4d-dot ${net.state}">●</span>
					<strong>${networkName(net)}</strong>
					<span class="de4d-dim">${STATES[net.state] || net.state}${net.nickname ? ` as ${net.nickname}` : ""}</span>
					<span class="de4d-buttons">
						<button type="button" onClick=${() => this.run("Reconnecting…", () => reconnect(app, net))}>Reconnect</button>
						<button type="button" aria-expanded=${open} onClick=${() => this.setState({ open: !open })}>${open ? "Less" : "Login and nick"}</button>
					</span>
				</div>
				${net.error && net.state !== "connected" && html`<p class="de4d-error">${net.error}</p>`}
				${note && html`<p class="de4d-note" role="status">${note}</p>`}
				${open && html`
					<form onInput=${this.handleInput} onSubmit=${this.handleLogin}>
						<h3>Log in to ${networkName(net)}</h3>
						<label>Account <input name="account" value=${account} required autocomplete="off"/></label>
						<label>Password <input type="password" name="password" value=${password} required autocomplete="off"/></label>
						<label class="de4d-check"><input type="checkbox" name="sameNick" checked=${sameNick}/> Use the account name as my nickname</label>
						<button>Save and reconnect</button>
						<p class="de4d-dim">This is your account on ${networkName(net)}, not your soju login.</p>
					</form>
					<form onInput=${this.handleInput} onSubmit=${this.handleNick}>
						<h3>Only change my nickname</h3>
						<label>Nickname <input name="nick" value=${nick} required autocomplete="off"/></label>
						<button>Change and reconnect</button>
					</form>
				`}
			</section>
		`;
	}
}

function NetworksPanel({ app, id }) {
	let nets = Array.from(app.state.bouncerNetworks, ([netID, net]) => ({ ...net, id: netID }));
	// The one you were looking at goes first.
	nets.sort((a, b) => (b.id === id) - (a.id === id) || networkName(a).localeCompare(networkName(b)));
	return html`
		<div class="de4d-panel">
			${nets.map((net) => html`<${NetworkCard} key=${net.id} app=${app} net=${net} open=${net.id === id}/>`)}
			${nets.length === 0 && html`<p>No networks yet.</p>`}
			<button type="button" onClick=${() => app.openDialog("network")}>Add network</button>
		</div>
	`;
}

// --- menu for a person ---

class PersonMenu extends Component {
	state = { whois: null, failed: false, confirm: null };

	componentDidMount() {
		let { client, nick } = this.props;
		client.whois(nick).then((whois) => this.setState({ whois }), () => this.setState({ failed: true }));
	}

	details() {
		let { whois, failed } = this.state;
		if (failed) {
			return html`<p class="de4d-dim">They're not online right now.</p>`;
		} else if (!whois) {
			return html`<p class="de4d-dim">Looking them up…</p>`;
		}
		let user = whois[irc.RPL_WHOISUSER];
		let account = this.props.user && this.props.user.account;
		let channels = whois[irc.RPL_WHOISCHANNELS];
		return html`
			<dl class="de4d-who">
				${user && html`<dt>Address</dt><dd>${user.params[2]}@${user.params[3]}</dd>`}
				<dt>Account</dt><dd>${account || "not logged in"}</dd>
				${channels && html`<dt>Channels</dt><dd>${channels.params[2]}</dd>`}
			</dl>
		`;
	}

	render() {
		let { app, nick, canModerate, membership } = this.props;
		let { confirm } = this.state;
		let run = (command) => {
			app.dismissDialog();
			app.executeCommand(`/${command} ${nick}`);
		};
		let isOp = membership.includes("@"), hasVoice = membership.includes("+");
		let risky = (command, label) => html`
			<button type="button" class="danger" onClick=${() => confirm === command ? run(command) : this.setState({ confirm: command })}>
				${confirm === command ? `Really ${label.toLowerCase()}?` : label}
			</button>
		`;
		return html`
			<div class="de4d-panel">
				${this.details()}
				<div class="de4d-buttons">
					<button type="button" autofocus onClick=${() => { app.dismissDialog(); app.open(nick); }}>Message</button>
					${canModerate && html`
						<button type="button" onClick=${() => run(hasVoice ? "devoice" : "voice")}>${hasVoice ? "Take voice" : "Give voice"}</button>
						<button type="button" onClick=${() => run(isOp ? "deop" : "op")}>${isOp ? "Take op" : "Make op"}</button>
					`}
				</div>
				${canModerate && html`
					<div class="de4d-buttons">${risky("kick", "Kick")}${risky("kickban", "Kick and ban")}</div>
				`}
			</div>
		`;
	}
}

/** Clicking a name in a channel opens the menu. Returns false to open a chat as usual. */
export function clickNick(app, nick) {
	let buf = app.state.buffers.get(app.state.activeBuffer);
	if (!buf || buf.type !== BufferType.CHANNEL) {
		return false;
	}
	app.closeMemberList();
	app.openDialog("de4d-person", { nick, buffer: buf.id });
	return true;
}

// --- phones ---

function isPhone() {
	return window.matchMedia("(max-width: 640px)").matches;
}

/** iOS turns quotes curly and -- into a long dash, which breaks commands. */
export function straighten(text) {
	if (!/^\s*\//.test(text)) {
		return text;
	}
	return text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/—/g, "--");
}

/** The bar at the top on phones: chats, who's here and more. */
export function phoneBar(props, name) {
	let { app } = props;
	let waiting = 0, mentions = 0;
	for (let buf of app.state.buffers.values()) {
		if (buf.id !== props.buffer.id) {
			waiting += buf.unread !== Unread.NONE;
			mentions += buf.unread === Unread.HIGHLIGHT;
		}
	}
	let label = waiting ? `Chats, ${waiting} with new messages` : "Chats";
	return html`
		<div class="de4d-bar">
			<button type="button" aria-label=${label} onClick=${() => app.toggleBufferList()}>
				☰${waiting > 0 && html`<span class="de4d-badge ${mentions ? "mention" : ""}">${waiting}</span>`}
			</button>
			<strong>${name}</strong>
			${props.buffer.type === BufferType.CHANNEL && html`
				<button type="button" onClick=${() => app.toggleMemberList()}>People ${props.buffer.members.size}</button>
			`}
			<button type="button" aria-label="More" onClick=${(event) => {
				event.currentTarget.closest("#buffer-header").classList.toggle("de4d-more");
			}}>⋯</button>
		</div>
	`;
}

/** Phone keyboards have no arrows or Tab, so these do the same thing. */
export function composerButtons(composer) {
	let press = (key) => {
		let input = composer.textInput.current;
		input.focus();
		composer.handleInputKeyDown({ key, target: input, preventDefault() {} });
	};
	let keepKeyboard = (event) => event.preventDefault();
	return html`
		<div class="de4d-keys" onMouseDown=${keepKeyboard}>
			<button type="button" aria-label="Bring back what you sent before" onClick=${() => press("ArrowUp")}>↑</button>
			<button type="button" aria-label="Finish the name" onClick=${() => press("Tab")}>⇥</button>
			<button class="de4d-send">Send</button>
		</div>
	`;
}

/** Phones cut connections in the background without telling the page. Check on return. */
function checkConnection(client) {
	if (!client.autoReconnect) {
		return; // Disconnected on purpose.
	}
	if (!navigator.onLine) {
		return; // gamja reconnects by itself once there's signal again.
	}
	if (!client.ws) {
		client.reconnect();
		return;
	}
	if (client.ws.readyState !== WebSocket.OPEN) {
		return; // Already connecting.
	}
	let ws = client.ws;
	let timer = setTimeout(() => {
		if (!client.ws && client.autoReconnect && navigator.onLine) {
			client.reconnect(); // It closed meanwhile, so skip gamja's wait.
		}
		if (client.ws !== ws) {
			return;
		}
		// Nothing came back. Run gamja's own clean-up now, not when the dead
		// connection finally times out. lib/client.js ignores it when it does.
		ws.dispatchEvent(new CloseEvent("close", { code: 1001 }));
		ws.close();
		client.reconnect();
	}, 4000);
	ws.addEventListener("message", () => clearTimeout(timer), { once: true });
	client.send({ command: "PING", params: ["gamja"] });
}

export function setupPhone(app) {
	let hiddenAt = 0;
	document.addEventListener("visibilitychange", () => {
		if (document.hidden) {
			hiddenAt = Date.now();
		} else if (hiddenAt && Date.now() - hiddenAt > 5000) {
			app.clients.forEach(checkConnection);
		}
	});

	// Safari doesn't shrink the page for the keyboard, so do it here.
	let viewport = window.visualViewport;
	let bufferHeight = 0;
	let fit = () => {
		let buffer = document.querySelector("#buffer");
		let atBottom = buffer && buffer.scrollHeight - buffer.scrollTop - bufferHeight < 40;
		let root = document.documentElement;
		root.style.setProperty("--de4d-height", `${viewport.height}px`);
		root.classList.toggle("de4d-keyboard", window.innerHeight - viewport.height > 120);
		if (isPhone() && viewport.scale === 1) {
			window.scrollTo(0, 0);
		}
		if (buffer) {
			if (atBottom) {
				buffer.scrollTop = buffer.scrollHeight;
			}
			bufferHeight = buffer.clientHeight;
		}
	};
	if (viewport) {
		viewport.addEventListener("resize", fit);
		fit();
	}

	// A tap outside an open side panel closes it, and the more menu.
	document.addEventListener("click", (event) => {
		let more = document.querySelector("#buffer-header.de4d-more");
		if (more && !event.target.closest(".de4d-bar")) {
			setTimeout(() => more.classList.remove("de4d-more"), 0);
		}
		let { bufferList, memberList } = app.state.openPanels;
		if (isPhone() && (bufferList || memberList) && !event.target.closest("#buffer-list, #member-list, .dialog")) {
			event.preventDefault();
			event.stopPropagation();
			app.closeBufferList();
			app.closeMemberList();
		}
	}, { capture: true });

	// Swipe right for chats, left for people, and back again to close.
	let start = null;
	document.addEventListener("touchstart", (event) => {
		let usable = event.touches.length === 1 && event.target.closest("#buffer, #buffer-list, #member-list");
		// Safari's own back gesture starts at the very edge, so leave that alone.
		let x = event.touches[0].clientX;
		start = usable && isPhone() && x > 24 && x < window.innerWidth - 24 ? event.touches[0] : null;
	}, { passive: true });
	document.addEventListener("touchend", (event) => {
		if (!start) {
			return;
		}
		let end = event.changedTouches[0];
		let across = end.clientX - start.clientX, down = Math.abs(end.clientY - start.clientY);
		start = null;
		if (Math.abs(across) < 70 || down > 40) {
			return;
		}
		let { bufferList, memberList } = app.state.openPanels;
		if (across > 0) {
			memberList ? app.closeMemberList() : bufferList || app.toggleBufferList();
		} else {
			bufferList ? app.closeBufferList() : memberList || app.toggleMemberList();
		}
	}, { passive: true });
}

// --- hooks for gamja's own components ---

export function renderDialog(app) {
	let data = app.state.dialogData || {};
	switch (app.state.dialog) {
	case "de4d-networks":
		return html`
			<${Dialog} title="Networks" onDismiss=${app.dismissDialog}>
				<${NetworksPanel} app=${app} id=${data.id}/>
			</>
		`;
	case "de4d-list":
		return html`
			<${Dialog} title="Channels" onDismiss=${app.dismissDialog}>
				<${ChannelList} key=${data.query} app=${app} query=${data.query}/>
			</>
		`;
	case "de4d-person":
		let buf = app.state.buffers.get(data.buffer);
		let client = buf && app.clients.get(buf.server);
		if (!client) {
			return null;
		}
		let mine = buf.members.get(client.nick) || "";
		return html`
			<${Dialog} title=${data.nick} onDismiss=${app.dismissDialog}>
				<${PersonMenu}
					key=${data.nick}
					app=${app}
					client=${client}
					nick=${data.nick}
					user=${app.state.servers.get(buf.server).users.get(data.nick)}
					membership=${buf.members.get(data.nick) || ""}
					canModerate=${/[~&@%]/.test(mine) && !client.isMyNick(data.nick)}
				/>
			</>
		`;
	}
	return null;
}

const icon = new URL("icon-180.png", import.meta.url);

function link(url, text) {
	return html`<a href=${url} target="_blank" rel="noopener">${text}</a>`;
}

// At the bottom of the login page.
export function credit() {
	return html`
		<footer class="de4d-credit">
			<img src=${icon.href} alt="" width="32" height="32"/>
			<span>Run and modded by ${link("https://de4d.lol", "de4d")} :3</span>
			${link("https://github.com/Deaddnee/de4d_s-gamja", "Source code")}
		</footer>
	`;
}

export function about() {
	return html`
		<section class="de4d-about">
			<h3>About</h3>
			<img src=${icon.href} alt="" width="56" height="56"/>
			<div>
				<strong>gamja, de4d's version :3</strong>
				<p>Run and modded by de4d, also known as de4ddne3.</p>
				<p class="de4d-links">
					${link("https://de4d.lol", "de4d.lol")}
					${link("https://github.com/Deaddnee/de4d_s-gamja", "Source code")}
					${link("https://codeberg.org/emersion/gamja", "Original gamja")}
				</p>
			</div>
		</section>
	`;
}

export function headerButtons(props) {
	if (!props.server.isBouncer || props.server.status !== ServerStatus.REGISTERED) {
		return [];
	}
	let run = (command) => () => props.onCommand(command);
	if (!props.server.bouncerNetID) {
		return [html`<button key="de4d-net" onClick=${run("/net")}>Networks</button>`];
	}
	return [
		...(props.bouncerNetwork && props.bouncerNetwork.state === "connected"
			? [html`<button key="de4d-list" onClick=${run("/list")}>Channel list</button>`]
			: []),
		html`<button key="de4d-fix" onClick=${run("/fix")}>Reconnect</button>`,
		html`<button key="de4d-login" onClick=${run("/login")}>Login and nick</button>`,
	];
}
