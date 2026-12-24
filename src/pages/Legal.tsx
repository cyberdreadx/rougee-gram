import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Terms of Use and Privacy Policy. Public routes (/terms, /privacy) that render
 * whether or not someone is signed in — App Store review and the signup
 * agreement both link here.
 */

const COMPANY = "RougeChain Technologies LLC";
/** Where people reach a human. Keep in sync with App Store Connect's support info. */
export const SUPPORT_EMAIL = "support@rougee.app";
const UPDATED = "December 10, 2026";
const PRIVACY_UPDATED = "December 15, 2026";

function Page({ title, updated = UPDATED, children }: { title: string; updated?: string; children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-black text-white">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-white/[0.06] bg-black/70 px-3 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur backdrop-saturate-[1.8]">
        <button
          className="btn-ghost h-9 w-9 p-0"
          aria-label="Back"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-base font-semibold">{title}</h1>
      </header>
      <article className="mx-auto max-w-2xl px-5 pb-24 pt-4 text-[15px] leading-relaxed text-white/85 [&_h2]:mb-2 [&_h2]:mt-7 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-white [&_li]:mt-1.5 [&_p]:mt-3 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5">
        <p className="text-sm text-ink-muted">Last updated {updated}</p>
        {children}
      </article>
    </div>
  );
}

export function Terms() {
  return (
    <Page title="Terms of Use">
      <p>
        These Terms are an agreement between you and {COMPANY} ("RouGee", "we") for using the
        RouGee app and rougee.app. By creating an account or using RouGee you agree to them.
        If you don't agree, don't use RouGee.
      </p>

      <h2>Zero tolerance for objectionable content and abuse</h2>
      <p>
        RouGee has <strong>no tolerance</strong> for objectionable content or abusive users. You
        must not post, share or send:
      </p>
      <ul>
        <li>Sexual content involving minors, or anything that sexualizes minors.</li>
        <li>Nudity or sexually explicit material.</li>
        <li>Harassment, bullying, threats, or content that targets a person.</li>
        <li>Hate speech, or content attacking people for who they are.</li>
        <li>Graphic violence, terrorism or violent extremism.</li>
        <li>Content that promotes suicide, self-harm or eating disorders.</li>
        <li>Scams, fraud, phishing, impersonation or spam.</li>
        <li>Illegal goods, services or activity.</li>
        <li>Content that infringes someone else's copyright, trademark or privacy.</li>
      </ul>
      <p>
        We may remove content and ban accounts that break these rules, with or without notice.
      </p>

      <h2>Reporting and blocking</h2>
      <p>
        Every post, comment and profile has a <strong>Report</strong> option. We review reports
        within 24 hours and remove content that breaks these Terms, and remove the accounts that
        posted it. You can also <strong>Block</strong> any account: its posts, comments and
        stories disappear from your feeds immediately.
      </p>

      <h2>Your account and keys</h2>
      <p>
        Your RouGee account is a cryptographic key pair that only you hold. We can't see,
        reset or recover your recovery phrase or password. Keep your recovery phrase private and
        backed up; anyone who has it controls your account.
      </p>

      <h2>Public, permanent posts</h2>
      <p>
        Posts are published to RougeChain, a public blockchain, and some are also shared to the
        open Nostr network. They are public and may be impossible to fully delete from those
        networks, even after you delete them in RouGee or we remove them from the app. Don't post
        anything you wouldn't want to be public forever.
      </p>

      <h2>Your content</h2>
      <p>
        You own what you post. You give us a worldwide, non-exclusive, royalty-free license to
        host, display and distribute it to operate RouGee. You're responsible for what you post
        and confirm you have the rights to it.
      </p>

      <h2>Tips and tokens</h2>
      <p>
        RouGee lets you send optional tips in RougeChain tokens directly to other people. Tips
        go to the creator, are final, and are not purchases of any feature or content in the
        app. Tokens have no guaranteed value. Nothing in RouGee is financial advice.
      </p>

      <h2>Content from other networks</h2>
      <p>
        Some posts come from the open Nostr network and are written by people outside RouGee.
        The same rules, reporting and blocking apply to them in the app.
      </p>

      <h2>Ending your use</h2>
      <p>
        You can stop using RouGee at any time. We may suspend or remove access for anyone who
        breaks these Terms or puts other people at risk.
      </p>

      <h2>Disclaimers</h2>
      <p>
        RouGee is provided "as is" without warranties of any kind. To the extent the law allows,
        {" "}{COMPANY} isn't liable for indirect or consequential damages, lost tokens, or content
        posted by other people.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these Terms. If the changes are significant we'll ask you to accept them
        again in the app.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or urgent safety issues: <a className="text-rouge-400" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        See also our <Link className="text-rouge-400" to="/privacy">Privacy Policy</Link>.
      </p>
    </Page>
  );
}

export function Privacy() {
  return (
    <Page title="Privacy Policy" updated={PRIVACY_UPDATED}>
      <p>
        This policy explains what {COMPANY} collects when you use RouGee and rougee.app, and how to
        delete your account.
      </p>

      <h2>What's public</h2>
      <p>
        Your username, profile, posts, comments, likes and follows are public. They're signed
        with your key and stored on the RougeChain blockchain. Some posts are also shared to the
        open Nostr network and to Bluesky. Data on public networks can't be fully deleted.
      </p>

      <h2>What we don't collect</h2>
      <ul>
        <li>No email address, phone number or real name is required.</li>
        <li>No contacts, GPS location, health or financial account data.</li>
        <li>No advertising or analytics SDKs, and no tracking across other apps or sites.</li>
      </ul>

      <h2>What stays on your device</h2>
      <p>
        Your keys are encrypted with your password and stored only on your device. Blocks,
        settings and drafts are stored on your device too. If you use Nostr, an encrypted copy of
        your settings (blocks, hidden accounts, message requests) is saved to Nostr relays so it
        can follow you to a new device. Only your key can read it.
      </p>
      <p>
        If you turn on Face ID, Touch ID or fingerprint unlock, your password is saved in your
        phone's secure keychain and only released after your phone confirms it's you. Your phone
        does the face or fingerprint check; RouGee never receives or stores any biometric data,
        and the saved password never leaves the device.
      </p>

      <h2>Services we run</h2>
      <ul>
        <li>
          <strong>Media.</strong> Photos and videos you post are stored on our media servers
          (Cloudflare) so they load quickly.
        </li>
        <li>
          <strong>Bluesky account.</strong> RouGee creates a Bluesky account for you
          (@yourname.rougee.app) on our own Bluesky server. It's registered with a placeholder
          address made from your key, not a real email. Posts you share to Bluesky are stored there
          and are public on Bluesky.
        </li>
        <li>
          <strong>Counts and lookups.</strong> Small helper services keep counts such as story
          views, shares, mentions and tips, and a directory of usernames for @mentions.
        </li>
        <li>
          <strong>Notifications.</strong> If you turn on notifications, we store your device's push
          token with your public key so we can send them, through Apple or Google and Expo's push
          service. For Bluesky and Nostr alerts we also store your public Bluesky and Nostr IDs and
          the accounts you've blocked, and check your public activity there. We never get your
          logins or keys. You can switch this off in Settings.
        </li>
        <li>
          <strong>Invites.</strong> When you have a @username, we store it with your member number,
          and who invited you if you joined from someone's link.
        </li>
        <li>
          <strong>Translation.</strong> When you tap Translate, that text is sent to our
          translation service (Cloudflare Workers AI) and the result is cached.
        </li>
        <li>
          <strong>Reports.</strong> When you report something, we store the report, the reported
          content's ID, and your public key and IP address, for as long as needed to review it and
          prevent abuse.
        </li>
      </ul>
      <p>
        Searches and feeds from Nostr and Bluesky are loaded from those networks' own servers,
        which have their own privacy policies.
      </p>

      <h2>Private messages</h2>
      <p>
        RouGee and Nostr direct messages are end-to-end encrypted on your device. We can't read
        them. Bluesky messages go through Bluesky's chat service and are not end-to-end encrypted;
        the app labels them so.
      </p>

      <h2>Children</h2>
      <p>RouGee isn't for children under 13, and we don't knowingly collect their data.</p>

      <h2>Deleting your account</h2>
      <p>
        You can delete your account at any time in the app: <strong>Settings → Delete account</strong>.
        This:
      </p>
      <ul>
        <li>deletes the Bluesky account RouGee created for you, and everything on it;</li>
        <li>sends deletion requests for your Nostr posts and blanks your Nostr profile;</li>
        <li>releases your @username and deletes your posts and profile from RougeChain;</li>
        <li>stops notifications and removes your device's push token;</li>
        <li>removes your member number and invite record;</li>
        <li>erases your keys, messages and settings from your device.</li>
      </ul>
      <p>
        We delete report data linked to your key on request. Because
        RouGee runs on open networks, copies other servers already made (Nostr relays, Bluesky
        mirrors, blockchain explorers) may remain and are outside our control. If anything didn't
        delete, email us and we'll remove what we can within 30 days.
      </p>

      <h2>Your choices</h2>
      <p>
        You can delete single posts in the app, choose whether each post is also shared to Nostr
        or Bluesky, turn off notifications in Settings, and stop using RouGee at any time.
      </p>

      <h2>Contact</h2>
      <p>
        <a className="text-rouge-400" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. See also our{" "}
        <Link className="text-rouge-400" to="/terms">Terms of Use</Link>.
      </p>
    </Page>
  );
}
