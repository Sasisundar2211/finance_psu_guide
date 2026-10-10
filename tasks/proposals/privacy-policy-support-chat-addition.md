# PROPOSED ADDITION — Privacy Policy: Help chat (for client approval; NOT published)

Status: **DRAFT** (DECISIONS.md D40-5). The live policy is the client-supplied text. The Help chat is not enabled in
production until the client approves this wording (or their own) and it is live. Items marked **[TO CONFIRM]** must be
filled from Spaceship's own Thunderbolt terms / privacy policy / data-processing terms before approval — engineering
could not retrieve them (the provider's pages are behind a bot check) and makes no claim about them.

---

## Addition to Section 1 (Information We Collect) — Help chat

**Help chat.** If you press "Help" and use the chat, your messages and the assistant's replies are processed by our
customer-support provider, Thunderbolt by Spaceship (**[TO CONFIRM: legal entity, e.g. Spaceship / Namecheap, Inc.,
and its country]**), to answer your questions. The chat runs on a separate help page: it does not receive your Finance
PSU Guide account, password, session, payment details, course access or the page you were on, and nothing is sent to
it until you press "Help". Please do not type passwords, payment card details or other sensitive information into the
chat.

- What the provider receives: your chat messages and the technical information any website receives when you open it
  (such as your IP address and browser type) **[TO CONFIRM what the provider records and keeps]**.
- Cookies or similar storage on your device: in our tests (10 October 2026) the chat set no cookies and stored nothing
  in your browser; each visit starts a new conversation **[TO CONFIRM that this is the provider's stated practice]**.
- Whether conversations are stored and for how long: **[TO CONFIRM — e.g. kept for N days / until deleted]**. We (the
  website owner) can read conversations in the provider's dashboard to improve our support.
- Use for AI model training: **[TO CONFIRM — the provider's statement]**.
- Deleting a conversation: **[TO CONFIRM the provider's deletion process]**; you can also ask us at
  financepsuguide@gmail.com.

## Addition to Section 13 (Data Retention)

- Help chat conversations are kept by our support provider for **[TO CONFIRM]** and deleted on request where the
  provider supports it.

---

Engineering checklist before enabling in production (D40-5): client approves the vendor + this wording with the
[TO CONFIRM] items filled from the provider's terms → policy page + its word-for-word test updated → help site
deployed to its production origin → origin added in the Thunderbolt dashboard and the agent brought online → main site
built with `PUBLIC_HELP_ORIGIN` → full gate → preview → production.
