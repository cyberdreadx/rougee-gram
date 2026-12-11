import { useState } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { acceptTerms, hasAcceptedTerms } from "@/lib/moderation";

/**
 * One-time "agree to the Terms" step for every signed-in account (new signups
 * and existing users alike), and again whenever TERMS_VERSION changes. Required
 * by App Store guideline 1.2 for apps with user-generated content.
 */
export default function TermsGate() {
  const [accepted, setAccepted] = useState(hasAcceptedTerms);
  if (accepted) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center">
      <div className="glass w-full max-w-md rounded-4xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-rouge-600/20">
          <ShieldCheck className="h-6 w-6 text-rouge-400" />
        </div>
        <h2 className="text-center text-xl font-bold">Before you continue</h2>
        <p className="mt-3 text-sm leading-relaxed text-white/80">
          RouGee has <strong className="text-white">zero tolerance</strong> for objectionable
          content and abusive users. No nudity, harassment, hate, violence, scams or illegal
          content.
        </p>
        <ul className="mt-3 space-y-1.5 text-sm text-white/80">
          <li>• Report any post, comment or account from its ••• menu.</li>
          <li>• Block anyone to hide all of their posts from you.</li>
          <li>• We review reports within 24 hours and remove offenders.</li>
        </ul>
        <p className="mt-3 text-xs text-ink-muted">
          Read the full{" "}
          <Link to="/terms" className="text-rouge-400 underline">
            Terms of Use
          </Link>{" "}
          and{" "}
          <Link to="/privacy" className="text-rouge-400 underline">
            Privacy Policy
          </Link>
          .
        </p>
        <button
          className="btn-primary mt-5 w-full py-3"
          onClick={() => {
            acceptTerms();
            setAccepted(true);
          }}
        >
          I agree to the Terms of Use
        </button>
      </div>
    </div>
  );
}
