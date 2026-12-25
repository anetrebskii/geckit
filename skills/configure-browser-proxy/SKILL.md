---
name: configure-browser-proxy
version: 1
description: Route a GeckIt Camoufox profile through a proxy when a site blocks its computer's IP. Choose an SSH tunnel, a proxy on the person's computer or a bought proxy, hand the person the setup step and verify the exit IP. Profile selection is a separate skill.
---

# Route a browser profile through a proxy

## Purpose

Let a GeckIt Camoufox profile reach a site that refuses its computer's IP, such as a data-center server's. The person saves the proxy; the agent explains, prepares and verifies. `use-browser` governs page actions; `{{profilesSkill}}` from {{profilesPath}} selects the profile.

## Inputs

Establish the profile name, the computer GeckIt runs on, the blocked site and the evidence of the block. Load `use-browser` before browser commands. Read [home tunnel](references/home-tunnel.md) when the person chooses their home internet.

## Work

1. Confirm the block is about the IP: the site keeps showing bot checks, 403 or "access denied" in the managed browser, and works from the person's own browser on another network. One challenge, an account ban or a rate limit is not evidence; a proxy does not fix those.
2. Offer the two sources and let the person choose:
   - **Home internet**, for GeckIt on a server reached by SSH: free and uses the person's own IP; their computer must stay on with the tunnel running. Sites may then challenge their home IP too.
   - **Proxy on the person's computer**, when SSH to the server is not possible: that computer runs `geckit proxy serve`, which prints the address, username and password; the person forwards its port on that network's router. It opens a port to the internet, so prefer the tunnel.
   - **Proxy service**: a residential or ISP proxy with an HTTP address, username and password. Data-center proxies meet the same blocks. The person buys it; never sign up or pay.
3. Only the person saves a proxy. Give them one of:
   - Settings > Browsers > the profile's menu > Location, language and proxy > Connection: Proxy. Its How to get a proxy guide shows the tunnel commands and fills the tunnel address.
   - In their own terminal: `geckit browser profiles proxy <name>|--default <address>|direct|default [--user <username>]`. It asks for the password without echo.
   The command refuses conversations. Do not unset environment variables or read operator tokens to get around it.
4. Never ask for the proxy password in chat. If the person pastes one, do not repeat it and advise changing it.
5. A SOCKS5 proxy works only without a password; a proxy that signs in needs its HTTP or HTTPS address. The tunnel address is `socks5://127.0.0.1:18080` with no username.
6. The proxy applies at the profile's next start. An open profile keeps its old connection until its last tab closes; stopping it is the person's action.
7. Verify in the profile: open `https://api.ipify.org` and compare with the computer's own address (`curl -s https://api.ipify.org` there). Then retry the blocked site.

## Unknowns

When the profile, computer or source is unclear, ask. When the profile does not start and the error says the proxy "did not get its password", its sign-in is gone: the person saves the proxy again with the password. When pages stop loading through a tunnel, the tunnel is down on the person's computer. Report either; never switch the profile to Direct or another profile without the person.

## Output

Reply in the person's language with the profile, chosen source, the exact step left for the person, and the observed exit IP against the computer's IP. Omit passwords and tokens.

## Verification

Claim success only after the profile's page shows an IP different from the computer's and the blocked site loads. A saved setting, a running tunnel or a started profile alone proves nothing.
