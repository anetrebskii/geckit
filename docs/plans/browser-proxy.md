# Proxy for Camoufox profiles

- Request: route a test browser profile through a proxy so EntechBot (Azure IP) gets past Cloudflare on Indeed. Per profile plus a default; password in the secrets broker; location stays manual; no WebRTC leak.
- Checkout: /Users/alex/Projects/mine/geckit, branch main (other sessions' changes left unstaged)
- Started: 2026-12-02

## Acceptance conditions

- Desktop Settings > Browsers > profile > Location, language and proxy > Proxy with an address, username and password, Save (the sign-in becomes the Website secret `proxy-<profile>`), or `geckit browser profiles proxy <name> <address> --user <u>` in the person's terminal -> `geckit-proxy.json` in the profile holds `{ server, secret }`; next start, pages see the proxy's exit IP.
- Camoufox defaults with a proxy -> every profile without its own proxy setting uses it; a profile set to Direct does not.
- Proxy secret missing or refused -> the profile does not start, and the start error names the problem; it never connects directly.
- The password never appears in a file, argv or environment of the driver, nor in any agent-visible output.
- Proxy set -> WebRTC reports no host candidates from the computer's own address.
- Saving location only (phone or older client) -> the proxy setting stays.
- Assumption: HTTP(S) proxies with username and password are what residential providers give; SOCKS5 without a password is enough for SOCKS.
- Unknown: the provider and its address; Alex chooses.

## Progress

### 1. Prepare the UX document

- [x] Done
- Evidence: docs/ux/browser-profile-management.md, "Camoufox proxy (2026-12-02)".

### 2. Prepare the UI and test it

- [x] Done
- Evidence: settings-preview.html (`?section=integrations&chrome=connected&proxy`, dark and light) in Camoufox: Proxy group in profile and defaults editors, defaults summary shows the proxy.

### 3. Write the feature code

- [x] Done
- Evidence: cli/browser-proxy.ts, cli/testing.ts (driver proxy, PROXY_PREFS, stdin login, serveTestLaunches), core/secrets.ts proxyLogin, main/guide.ts, browser:proxySettings IPC, shared/proxy-setup.ts saveProxy, cli/proxy-command.ts, BrowserLocationEditor/BrowserProfiles. `npm run typecheck`, eslint clean.

### 4. Update the related distributed skills

- [x] Done
- Not applicable: agents neither set nor see the proxy; the person sets it in Settings.

### 5. Update the feature list

- [ ] Done
- Evidence:

### 6. Write unit tests

- [x] Done
- Evidence: test/browser-testing.test.ts (proxy inheritance, validation, stdin-only password); broker fill/fill_test.go TestFillProxyAddress. Full vitest: 2358 passed, 11 skipped.

### 7. Test the feature through UI tools

- [x] Done
- Evidence: Linux arm64 container, real Camoufox driver from out/service, local Basic-auth proxy: 407 then authenticated CONNECT example.com:443, page loaded; WebRTC gathered no candidates; with an error on stdin the driver exits 1 and Camoufox does not start. Settings UI walked in preview with stubbed backend. Not run: the service-to-broker path end to end on a real service.

### 8. Test the final UI

- [x] Done
- Evidence: scratchpad ui2.png (dark, profile), ui4.png (light, defaults); fixed the defaults summary that hid the proxy.

## Result

- Delivery:
- Remaining blockers:
