# RouGee: App Store Connect listing

Everything to paste into App Store Connect for the first release, in the order the screens ask for it. Character counts are checked against Apple's limits.

## 1. App information (App Store Connect → your app → App Information)

| Field | Value |
|---|---|
| Name (30) | `RouGee` (6) · if the name is taken: `RouGee: Own Your Photos` |
| Subtitle (30) | `Photos that are truly yours` (27) |
| Bundle ID | `com.rougee.io` |
| SKU | `rougee-ios-001` (anything unique, never shown) |
| Primary language | English (U.S.) |
| Primary category | Social Networking |
| Secondary category | Photo & Video |
| Content rights | **Yes**, it shows third-party content: public posts from Nostr and Bluesky, shown through their open protocols. You have the rights you need to show it. |
| Age rating | See section 5. Comes out as **18+**. |

## 2. Pricing and availability

- Price: **Free**
- Availability: all countries. Exception: see the France note under Export compliance (section 7).
- No in-app purchases in this release.

## 3. Version page

**Promotional text (170):** (149)
```
One app for RouGee, Nostr and Bluesky. Share photos and reels, chat with end-to-end encryption, and own your identity with a key instead of an email.
```

**Keywords (100):** (96) commas, no spaces. Don't repeat words already in the name or subtitle.
```
nostr,bluesky,photo,reels,decentralized,encrypted,chat,camera,privacy,creator,web3,share,feed,dm
```

**Description (4000):** (1461)
```
Photos nobody can take away from you.

RouGee is a photo and video social app where you own your account. Your identity is a key on your device, not an email or phone number, so no company can lock you out or quietly delete your profile.

ONE FEED, EVERY NETWORK
See posts from RouGee, Nostr and Bluesky together in one feed. Follow people on any of them and reply, like and repost without switching apps.

PRIVATE MESSAGES
Chat with end-to-end encryption. Your RouGee, Nostr and Bluesky conversations sit in one inbox, and RouGee and Nostr messages can only be read by you and the person you're talking to.

SHARE PHOTOS, VIDEOS AND REELS
Post photos and videos, add stories, scroll full-screen reels, and discover new creators by hashtag and topic.

OWN YOUR IDENTITY
Sign up in seconds. No email, no phone number, no verification. You get a recovery phrase so you can move your account to any device. Claim a unique @username, and get a Bluesky handle and a Nostr identity automatically.

YOUR OWN NEON QR CODE
Every profile has its own QR code. Friends scan it and land on your profile in a tap, or invite them with a link.

SAFE BY DEFAULT
Sensitive content is blurred unless you choose to see it. Report posts, block accounts and filter what you see. We review reports and remove content that breaks our rules.

YOU'RE IN CONTROL
Delete your account at any time from Settings.

RouGee is built by RougeChain Technologies LLC. Questions? support@rougee.app
```

**What's new in this version:** (115)
```
Welcome to RouGee! Share photos and reels, chat privately, and bring RouGee, Nostr and Bluesky together in one app.
```

| Field | Value |
|---|---|
| Support URL | `https://rougee.app/help` |
| Marketing URL | `https://rougee.app` |
| Privacy Policy URL | `https://rougee.app/privacy` (goes under App Privacy) |
| Copyright | `2026 RougeChain Technologies LLC` |
| Version | the same number the iOS workflow built (defaults to `2.0.0`; shown in TestFlight next to the build) |
| Build | the **newest** TestFlight build from the iOS workflow (highest build number). Older uploads can carry settings this app no longer has, e.g. the tracking prompt. |

**Screenshots:** upload the 7 PNGs in `store-assets/ios-6.7/` to the **6.9" / 6.7" iPhone** slot, in numbered order. App Store Connect scales them down for smaller iPhones. iPad is only needed if the app is set to run on iPad. If it asks, set the build to iPhone-only.

## 4. App Review information

- **Sign-in required:** No. Leave "Sign-in required" unchecked. Accounts are created on the device in one tap, so no demo login is needed. Notes are below.
- **Contact:** your name, phone and `support@rougee.app`

**Notes** (paste into "Notes"):
```
RouGee is a photo/video social app built on open networks (RougeChain, Nostr and Bluesky).

HOW TO SIGN UP (no demo account needed)
1. Open the app and tap "Create new account".
2. Choose a password (it only encrypts the key stored on the device), accept the Terms, and continue.
An account is a key pair generated on the device. No email or phone number is collected.

ACCOUNT DELETION (5.1.1(v))
Settings -> Session -> "Delete account". After typing DELETE it:
- deletes the Bluesky account RouGee created for the user on our server (pds.rougee.app),
- sends deletion requests for the user's Nostr posts and blanks their Nostr profile,
- releases the @username and deletes all of the user's posts and profile from RougeChain,
- erases keys and data from the device.
Because posts are on public open networks, the app tells users that copies other servers already made may remain.

USER-GENERATED CONTENT (1.2)
- Users must accept the Terms of Use (zero tolerance for objectionable content or abuse) before using the app.
- Every post has a "Report" option; reports go to our moderation queue and we act within 24 hours.
- Users can block accounts. Blocked accounts' posts and messages are hidden immediately.
- Sensitive/adult content is blurred by default and only shown if the user turns it on in Settings.
- Contact: support@rougee.app

CRYPTOCURRENCY (3.1.5)
RouGee includes a wallet for XRGE, the RougeChain token. We are enrolled as an organization (RougeChain Technologies LLC).
- In the iOS app, no content, subscriptions or promotion can be bought with crypto. Those features are turned off in the iOS build.
- The app does not reward users with crypto for viewing ads or completing tasks. That feature is turned off in the iOS build.
- "Get testnet XRGE" only appears on the test network and hands out free test tokens with no value.
- Users can send XRGE to a creator's profile as a voluntary tip. It is a peer-to-peer transfer and unlocks nothing.

PRIVATE MESSAGES
RouGee and Nostr direct messages are end-to-end encrypted on the device. Bluesky messages use Bluesky's own chat service and are labeled as not end-to-end encrypted.
```

## 5. Age rating questionnaire

Apple's 2025 questionnaire. Answers to pick:

| Question | Answer |
|---|---|
| Parental controls / age assurance | No |
| Unrestricted web access | No (links open in the system browser) |
| User-generated content | **Yes** |
| Messaging and chat | **Yes** |
| Advertising | No (sponsored posts are off in the iOS build) |
| Sexual content or nudity / Graphic sexual content | **Infrequent/Mild**. User posts from open networks may include it; it's blurred and opt-in. |
| Profanity or crude humor | Infrequent/Mild |
| Mature or suggestive themes | Infrequent/Mild |
| Violence (cartoon / realistic / graphic) | Infrequent/Mild for realistic, None for the rest |
| Horror/fear | Infrequent/Mild |
| Alcohol, tobacco, drugs | Infrequent/Mild |
| Medical/treatment info | None |
| Gambling / simulated gambling / contests | None |
| Loot boxes | No |

**Override to 18+:** if the result comes out lower than 18+, tick "Restrict to 18+" or raise it with the override. Every open-network client with a sensitive-content toggle (Damus and others) is rated 17+/18+, and reviewers reject lower ratings for apps that can show adult content.

## 6. App Privacy ("nutrition label")

**Privacy policy URL:** `https://rougee.app/privacy`

**Do you or your third-party partners collect data?** Yes. Declare these types:

| Data type | Used for | Linked to the user? | Used for tracking? |
|---|---|---|---|
| User Content → Photos or Videos | App Functionality | Yes | No |
| User Content → Other User Content (posts, comments, profile) | App Functionality | Yes | No |
| Identifiers → User ID (public key / username) | App Functionality | Yes | No |
| Identifiers → Device ID (push notification token) | App Functionality | Yes | No |
| Search History (searches go to Bluesky/Nostr search) | App Functionality | No | No |
| Other Data → IP address and public key on reports | App Functionality (moderation) | Yes | No |

**Don't declare:** contact info, location, health, financial info, contacts, browsing history, usage data, diagnostics, sensitive info. None of these are collected, and there are no analytics or ad SDKs. **Messages: don't declare.** Apple excludes end-to-end encrypted data from the label. For Bluesky chat, Bluesky (not RouGee) is the service provider.

**Tracking:** No. Don't add the App Tracking Transparency prompt.

## 7. Export compliance (asked when you submit the build)

RouGee uses its own standard encryption (post-quantum keys, end-to-end encrypted messages), not just Apple's built-in HTTPS.

1. "Does your app use encryption?" **Yes**
2. "Does your app qualify for any of the exemptions…?" Pick **"Standard encryption algorithms instead of, or in addition to, using or accessing the encryption within Apple's operating system."**
3. This is mass-market encryption (US category 5A992 / ENC). **File the US annual self-classification report** (a short spreadsheet emailed to BIS) by Feb 1 each year.
4. **France:** France requires its own encryption declaration (to ANSSI). Either file it, or leave France out of Availability for now.
5. To stop this question being asked on every upload, add `ITSAppUsesNonExemptEncryption = YES` to Info.plist with the export compliance code Apple gives you once approved. I can add it when you have the code.

This is the usual route for E2EE messengers, but it isn't legal advice. If in doubt, check with your lawyer.

## 8. Before you press "Submit for Review"

- [ ] Merge the **delete-account** PR and run the iOS workflow, so the build has Delete account.
- [ ] Deploy the worker: `cd workers/bsky-provision && npx wrangler deploy`. Otherwise Bluesky deletion fails.
- [ ] Recommended: add a line to the Privacy Policy's "Your choices" section, e.g. "Delete your account anytime in Settings → Delete account." I didn't edit the legal text.
- [ ] Check `https://rougee.app/privacy` and `/help` load on a phone.
- [ ] Upload the screenshots in order 1 to 7.
- [ ] Pick the build, answer export compliance, then Submit.
