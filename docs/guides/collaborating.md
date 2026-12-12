# Collaborating live

Edit a diagram together and see each other's changes, pointers and selections as they happen. No
account is needed, and Draft Canvas never receives your diagram.

Whoever starts the session is the owner. The session runs from their tab or desktop app, and their
copy is the one that is saved. A session holds the owner and up to 10 collaborators.

## Start a session

1. Choose **Share → Collaborate…**, or run **Collaborate…** in `⌘K`.
2. Write your name on the name tag. Others see it beside your pointer.
3. Choose who can join:
   - **Anyone with the link** (default) works across different networks. You get a session link,
     and people ask to join.
   - **Only my network** contacts nothing outside your network. There is no session link: you invite
     people one at a time, and they must be on your network.
   - **Through a custom relay** runs the whole session through a relay you choose, encrypted end to
     end. It appears once you have one; see [Use your own relay](#use-your-own-relay).
4. If the diagram cites or lists a [connected source](connected-sources.md), decide whether to
   tick **Include source references**: file paths and names from your source. It is off every
   time. Off, they stay on this device.
5. Choose **Start session**.

![The Collaborate dialog before a session, with the name tag, the two network choices and Start session.](../media/guides/collab-start.png)

The lock on the dialog's sketch explains what stays private and lets you set your own STUN server.

## Invite people

Send the session link (**Copy link**). Each person opens it, writes their name and asks to join. The
link stops working when the session ends.

Their request appears at the top of the people column on your canvas and in the Collaborate dialog,
or as a notice while you present. Choose **Can edit** or **Can view**, then **Let in**, or **Deny**.

![A join request on the owner's canvas: "Wants to join: Grace", with Can edit, Let in and Deny.](../media/guides/collab-door.png)

If the link doesn't work for someone, choose **Invite one person directly** under it. You send them a
one-time link; they send back a reply code for you to paste.

## Use your own relay

A session can run through a relay that you, your organization or someone you trust runs, instead
of connecting browsers directly. Everything in the session goes through it, encrypted end to end, so
the relay can't read any of it. Use one when sessions must stay on your company's network or VPN, or
when direct connections are blocked. To run one, see [Run your own relay](relay.md).

1. In **Collaborate**, choose **Use your own relay…**.
2. Paste the relay's address (`relay.example.com` or `https://relay.example.com` both work) and
   choose **Connect**.
3. If the relay needs an access token, paste the one you were given. On the desktop it is kept in the
   system keychain, for that relay only; in a browser, only until the page is closed or reloaded.
4. Choose **Through …** under **Who can join?**, then **Start session**.

![The Collaborate dialog with a relay address pasted under Who can join?, and Connect.](../media/guides/relay-connect.png)

The relay is saved, named after its address. **Settings → Collaboration** (`⌘K`: **Collaboration
settings…**) lists your relays. There you choose which one new sessions use, **Test** it, rename,
export or remove it, **Add a relay**, or **Import** a `.draftrelay` file someone sent you. An exported
file holds the relay's name and address, never a token. An imported relay is shown before it is
kept, and is never used until you choose it. Changing the choice never moves a session that is
already running.

![Settings → Collaboration: how new sessions connect, two saved relays, the one in use marked Ready, and what a relay can see.](../media/guides/relay-settings.png)

A session on a custom relay stays on it. If the relay can't be reached, Draft Canvas says so and
keeps trying; it never switches to a direct connection or another relay. Each person's canvas keeps
working meanwhile, and their changes are sent when the relay is back.

![Olive and Gus in a session through a relay on this device. The relay restarts; Gus keeps drawing, both canvases say they are reconnecting, and when the relay is back Gus's new shape arrives on Olive's canvas.](../media/guides/relay-recovery.gif)

## Join a session

1. Open the link you were sent.
2. Write your name and choose **Ask to join**.
3. Keep the page open. The canvas opens when the owner lets you in.

![The Join a live session dialog with a name tag and Ask to join.](../media/guides/collab-join.png)

With a direct invite, you get a reply code instead. Send it back to the owner.

A link to a session on a custom relay names that relay. If you haven't used it before, Draft Canvas
shows its address before connecting to anything; tick **Remember this relay** to save it. If the
relay needs an access token, you're asked for one.

In the desktop app, run **Join a live session…** in `⌘K` and paste the link. The desktop app joins
sessions on custom relays; other links open in your browser. Joining first closes the diagram you
have open, asking to save it as leaving it always does, and nothing of the owner's diagram is saved
on your computer unless you choose **Keep a copy**.

Your copy is never saved. When the session ends for you, your canvas closes behind a card that says
why. Choose **Keep a copy** to carry on with an editable copy in this browser, or **Back to home**.

Someone the owner removed gets **Back to home** only. If you joined over a desktop app's local
network link, you get **Export a copy** instead: a copy kept at a plain `http://` address could be
read by whatever answers there later.

![A collaborator's canvas greyed out behind a card: Ada's line to the canvas snipped, her seat empty, the sheet stamped Session ended, with Keep a copy and Back to home.](../media/guides/collab-ended.png)

## Working together

![The owner's canvas with Grace's face in the people column, her named pointer, and her selection outlined in her colour.](../media/guides/collab-live.png)

- **Edits** reach everyone when committed. Changes from others wait while you drag or resize.
- **The same shape at the same moment.** Two people both keep their change when they changed
  different things about a shape or connector: one renames it while the other moves it. If they
  change the same thing (both rename it), the last change to reach the owner wins. A change to a
  shape someone has just deleted does not bring it back.
- **Undo** takes back only your own edits, down to the detail you changed: undoing a rename leaves a
  shape where someone else has since moved it. If someone changed the same detail or built on the
  same thing since, their work stays and Draft Canvas says why. Redo puts back only what the undo
  before it took.
- **The people column** (top right) shows everyone, each in a colour. Hover a face to see where they
  are; **Find** takes you there.
- **Pointers and selections** show for people in the same view as you.
- **Presenting.** Collaborators can follow the owner's presentation. Moving the canvas, stepping
  into or out of a shape, or `Esc` stops following.

## Replies

An [open point](shapes-and-connectors.md#open-points) can be talked about where it is. Open its
marker and type under it, or choose **Reply** under it in the **Open points** list. `Enter` sends and
`Shift+Enter` starts a new line. Replies show in the order they were written, each with when it was
written and the name its writer goes by in the session (or the name this device was given for
sessions).

![An open point on a Payment provider asking who retries when the provider times out, with Sam's reply under it, a second reply written on this device that offers Edit and Delete, and the Reply field.](../media/guides/open-point-replies.png)

- Two people replying to the same point at once both keep their reply. Changing a point's words or
  its kind never takes away a reply.
- **Edit** and **Delete** show only on replies written on this device. That is a convenience, not a
  lock: there are no accounts, so a reply's name is only what was typed, and anyone with the file
  can still change or remove any reply.
- Replies are part of the diagram. They are saved with it, shared with everyone in a session and in
  every copy of the file, and stay with a point when it is resolved.
- A view-only collaborator, and anyone watching a presentation, can read replies but not add them.

## Owner controls

Hover a face in the people column, or open the faces beside **Share** in the toolbar.

| Control | Does |
| --- | --- |
| **Can edit** / **Can view** | Changes what that person may do, at once |
| **Undo changes** | Takes back what that person changed this session, detail by detail, even after they leave: their rename goes back although someone else has since moved the shape. One undo reverses it |
| **Remove** | Takes them out of the session, without a copy of the diagram; offers **Undo their changes** if they edited |
| **Re-invite** | Makes a new direct invite for someone who joined by one |
| **Include source references** | In the Collaborate dialog, for a diagram that cites or lists a source. Sends collaborators its source references from now on. What was already sent stays sent |
| **End session** | Disconnects everyone; their canvases close |

Closing the diagram or tab, reloading or opening another diagram also ends the session. A
collaborator whose connection drops rejoins on their own, in the same role. Over the desktop app's
local network link, they ask to join again.

**Undo changes** keeps a bounded history: in a long or busy session, older changes may be forgotten,
and Draft Canvas says so. Save a copy first if you need a complete record to return to.

Only the owner records the diagram's [history](history.md#live-sessions).

## Desktop: share on your local network

For people on the same Wi-Fi, the desktop app can serve the editor itself:

1. During a session, open the faces beside **Share**.
2. Turn on **Also share on this network**.
3. Send the `http://…` link. People open it in a browser and ask to join as usual.

Local network traffic is not encrypted: use it only on a network you trust, or over a VPN. The link
stops when you turn it off or end the session.

## If something goes wrong

| Message | What to do |
| --- | --- |
| **Couldn't connect** | Some networks block direct connections. Make sure the owner chose **Anyone with the link**, try another network, or use the desktop app's local network link. |
| **Couldn't reach the owner automatically** | Ask the owner for a direct invite: **Collaborate → Invite one person directly**. |
| **The owner isn't in the session right now** | Keep the page open; it asks again when they return. |
| **This invite has expired** | Ask for a new link. |
| **Reconnecting…** | Your edits are sent when the connection recovers. If it doesn't, ask the owner to **Re-invite** you. |
| **Too many edits are waiting to be shared** | Up to 8,192 edits or 32 MiB can wait for the connection. Past that, the latest edit is taken back; earlier ones are kept and sent on reconnection. Wait before editing more. |
| **Your copy of Draft Canvas and the owner's don't match** | Whoever is behind updates the app. |
| **This diagram is too large to share live** | The limit is about 16 MiB. Share an export instead. |
| **Draft Canvas couldn't reach the relay at …** | Check the address, and that you're on the network or VPN the relay is on. A relay whose certificate your device doesn't trust can't be reached either. |
| **This relay needs an access token** / **didn't accept the access token** | Ask whoever runs the relay for a token, then paste it. |
| **The relay at … doesn't allow this app** | Whoever runs the relay adds your web app's address to its allowed origins. |
| **Something answered at …, but it isn't a Draft Canvas relay** | Check the address: it may be a website or a proxy's page. |
| **The relay at … speaks a different version of the relay protocol** | The relay or the app needs an update. |
| **Reconnecting to …**, naming your relay | Keep working; your changes are sent when the relay is back. |
| **Your organization doesn't allow this relay** | Your device's policy limits which relays can be used. Ask your administrator. |

## Privacy

- The diagram travels directly between browsers, encrypted end to end.
- With **Anyone with the link**, a small Draft Canvas relay passes along encrypted join requests, and
  a public STUN server helps browsers find each other. Both see IP addresses, never the diagram.
- Direct invite links and reply codes contain IP addresses: send them only to the people you mean.
- On a custom relay, everything goes through that relay, encrypted end to end between each person
  and the owner. The relay sees IP addresses, when people are connected and how much they send,
  never the diagram. No Draft Canvas server or STUN server is contacted.
- The desktop app's local network link is the only unencrypted option.
- Source references (the files and lines your shapes cite, and the diagram's
  [connected sources](connected-sources.md)) stay with the owner unless the owner ticks **Include
  source references** for that session. Without it, collaborators are not sent them, see **The
  owner is not sharing source references** where a reference would be, and a change of theirs to
  one is not kept. With it, a reference a collaborator writes is kept as theirs: it never says that
  it was read from a source, or which one, unless it is one the shape already had, unchanged.

See [Privacy and security](../reference/privacy.md#live-collaboration) for what each part of a
session can see.
