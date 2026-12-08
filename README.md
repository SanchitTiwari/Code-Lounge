# Code Lounge

Code Lounge is a browser-based workspace for pair programming. Share a room link, edit the same file together, and use room chat or a video call to talk through changes.

## Run locally

Requires Node.js 22 or newer and npm.

```sh
npm ci
npm start
```

Open **http://localhost:3000**, enter a display name, and use **Copy invite** to open the same room in a second tab or browser. The root URL creates a new room each time. Set `PORT` to override the default.

`npm run dev` builds the browser bundle and watches the server for changes. Run `npm run build` again after changing the browser JavaScript.

## Call from a phone on the same Wi-Fi

1. Stop the HTTP server with **Ctrl+C**. On your Mac, get the Wi-Fi IP address from **System Settings → Wi-Fi → Details → TCP/IP**.
2. With OpenSSL available, run `npm run start:lan -- YOUR_MAC_IP`. For example, run `npm run start:lan -- 192.168.1.42` if that is your Mac’s address.
3. Install and trust the generated local certificate, `.local-tls/code-lounge-ca.cer`, on both devices. Keep the private keys in `.local-tls` on the Mac.
   - **Mac** — Import the certificate into Keychain Access and set its SSL trust to **Always Trust**. [Apple instructions](https://support.apple.com/guide/keychain-access/kyca11871/mac)
   - **iPhone** — Transfer the certificate to the iPhone, install the profile in Settings, then enable full trust for **Code Lounge Local CA** under **Settings → General → About → Certificate Trust Settings**. [Apple instructions](https://support.apple.com/en-us/102390)
   - **Android** — Transfer the certificate and use Android’s **Install a certificate** settings to install it as a **CA certificate**. The menu location varies by device. [Android instructions](https://support.google.com/pixelphone/answer/2844832)
4. Open the **HTTPS** address printed in the terminal on your Mac. Join, copy the invite link, and open that exact link on the phone. Then select **Join call** on both devices and allow camera and microphone access.

If the Mac’s IP changes, rerun the same command with the new IP. The local CA is reused. You can remove the CA from both devices’ trust stores when you finish testing.

## Try it

- Type or paste in either tab. Concurrent edits merge through Yjs, and people who join later receive the current document.
- Change the shared language to update syntax highlighting in both tabs. Use **Download** to export the file with the matching extension.
- Send a chat message and watch the participant list update as tabs join and leave.
- Select **Join call** and grant camera and microphone access. Calls use WebRTC and require localhost or HTTPS. The default STUN configuration supports direct connections. Networks that block direct connections may require a TURN relay.

Room data is held in server memory. It is cleared when the server restarts or after 24 hours with no participants. Anyone with the link can join, so share it with the people you want in the room.

Built with Node.js, Express, Socket.IO, Yjs, CodeMirror, and WebRTC.

## Deploy to Vercel

1. Import the repository into Vercel and choose `main` as the production branch.
   The repository's `vercel.json` sets the install command, build command, and output directory.
2. In the Vercel project, provision and connect a Redis database, such as Upstash Redis
   from the Marketplace. Set `REDIS_URL` to its TCP connection URL (`rediss://…`) for
   each deployment environment you use. Keep the URL in the project's environment variables.
3. Deploy, then open the HTTPS URL in two browsers. Join both using the same
   invite link. Try editing and chatting in both directions, reconnect one browser,
   and join a call from two devices.

The Vercel deployment serves the UI from `dist` and uses the WebSocket-only
`/api/lounge` endpoint. Redis stores the shared document, recent chat, and room
membership. Room state expires after 24 hours of inactivity. Socket.IO uses Redis
pub/sub to deliver events across instances. If Vercel closes a connection at its
duration limit, the editor rejoins automatically and restores room state. Rejoin
the call manually if the connection dropped during a call.

To exercise the distributed room flow locally, run `TEST_REDIS_URL=redis://127.0.0.1:6379 npm test`
with a local Redis instance. The test starts two copies of the Vercel function.
