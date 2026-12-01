# Pumasi Agent desktop privacy information

Pumasi Agent is a desktop AI workspace maintained by uiwwsw. This document describes the desktop application's data handling; the browser preview and external AI providers have separate hosting and service policies.

## Local data

Conversation history is stored on the device when local saving is enabled. Saving is on by default in the desktop app and can be turned off in settings, which deletes the stored copy; in the browser version it is off until turned on. Model preferences are also stored locally. Removing the desktop application's local data removes those local copies. Uninstalling the Windows application does not automatically remove its existing application data.

Provider credentials are loaded from the process environment or the application's local configuration. They are not included in distributed installers. Keep credentials private and revoke them through the issuing provider when necessary.

## External services

When a provider request is explicitly executed, the selected provider receives the request and relevant conversation context, model settings and its authentication credential. Pumasi Agent uses the OpenAI Responses API and Anthropic Messages API. Their service policies govern data processed by them; clearing local history does not remove provider-held records.

With internet search turned on in the desktop app (the default; it can be turned off in settings), search words written by the model are sent to DuckDuckGo, and the first pages in the results, or a page whose address you put in your question, are fetched from your computer. Those sites receive the search words or the request for the page, and connection metadata such as your IP address. The text of your question is not sent to them.

Direct-download builds contact GitHub Releases to check for and download updates. Store builds delegate updates to Microsoft Store. Network services can receive connection metadata such as the device's IP address. Pumasi Agent does not configure a separate analytics or crash-reporting service in this release.

## Pumasi relay

Once a free provider key is connected, the app registers with the Pumasi relay (`pumasi-agent.duckdns.org` by default) under an anonymous device id: a public key made on the device, with no name, email address or account. While the app is open it asks the relay every few seconds whether other users have posted requests, so the relay sees that this device is online and its network address, like any server does. Turning off "Show request cards" under Settings → Help other users stops both the registration and the asking; a device that already registered keeps its id and points.

A request you post with Pumasi mode is public text: other members and the relay can read it. The app refuses to post text that looks like contact details, id or card numbers, written-out passwords, street addresses or keys, and your own model judges whether the subject is sensitive; these checks can miss things. Answers are encrypted for the asking device, and the relay cannot read them. None of your keys is used for someone else's request until you accept it or turn on helping automatically, and paid keys are never used for that.

### Pumasi mode in the web version

The web version can post a request and take the answer; it does not show or answer other people's requests, and it cannot sign in with GitHub. A browser has no OS keychain, so the device key is kept differently there:

- The first time you open a request, the page makes a signing key with the browser's WebCrypto as a key that cannot be exported: the browser signs with it but does not give its bytes to the page. The key is stored in that browser's IndexedDB for `pumasi-agent.vercel.app`. It is not sent anywhere; the relay knows only its public half, which is the device id.
- This is weaker than the desktop app's keychain. Anyone who uses the same browser profile can post requests with that key and spend its points, and so can any script that manages to run on the page, for as long as it runs. Neither can copy the key out to use elsewhere.
- Clearing the site's data removes the key, and a key made in a private window goes when that window closes. The id and whatever points belonged to it are then gone; there is no way to recover them, and the next request joins as a new member.
- Points in a browser are separate from the desktop app's. The web version cannot earn points, because it does not help.
- Browsers without Ed25519 and X25519 in WebCrypto cannot use Pumasi mode on the web; the page says so instead of posting.

The same checks run as in the desktop app, in the page: what may not be posted, and the review of the answer before it is shown. The request goes from the browser straight to the relay, which accepts browser calls only from the web app's own address.

Signing in with GitHub is optional. The app asks GitHub for no permissions; the sign-in only proves which account you are. The app hands GitHub's token to the relay once, the relay asks GitHub for the account's number and name and checks the token was issued to this app, and then drops the token. The relay keeps the account number, the GitHub name and the points. The name is shown to other users on your requests (unless you post one without it) and on answers your app sends. Conversations and API keys are never synced.

## Support and rights

Use [GitHub Issues](https://github.com/uiwwsw/pumasi-agent/issues) for product support. Do not post private conversations, credentials or personal records in a public issue.
