import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { EyeOff, Play } from "lucide-react";
import { useAdultMode } from "@/lib/contentPrefs";
import { onProxyError, proxiedImage } from "@/lib/imageProxy";
import { displayWidth } from "@/lib/media";
import { peopleText } from "@/lib/notifGroups";
import Avatar from "./Avatar";
import MediaImage from "./MediaImage";

/** What a notification is about, as shown beside it. */
export interface PostPreview {
  text?: string;
  thumb?: string;
  video?: boolean;
  mature?: boolean;
}

export interface NotifPerson {
  id: string;
  name: string;
  avatar?: string;
}

const isWeb = (ref: string) => /^https?:/.test(ref);

/** Who did what, the words of the post it was done to, and its picture. */
export default function NotifRow({
  to,
  people,
  icon,
  verb,
  content,
  time,
  post,
  fresh,
}: {
  to: string;
  people: NotifPerson[];
  icon: ReactNode;
  verb: string;
  /** What they wrote, for replies and mentions. */
  content?: string;
  time: string;
  post?: PostPreview;
  fresh?: boolean;
}) {
  const hide = useAdultMode() === "blur" && !!post?.mature;
  const { first, rest } = peopleText(people.map((p) => p.name));
  const text = post?.text?.replace(/\s+/g, " ").trim();
  const about = hide ? "Mature content (18+)" : text && `“${text}”`;
  const [a, b] = people;
  return (
    <Link to={to} data-testid="notif-row" className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5">
      <div className="relative h-[38px] w-[38px] shrink-0">
        {b ? (
          <>
            <span className="absolute left-0 top-0">
              <Avatar refUri={b.avatar} seed={b.id} name={b.name} size={26} resize />
            </span>
            <span className="absolute bottom-0 right-0 rounded-full ring-2 ring-ink">
              <Avatar refUri={a.avatar} seed={a.id} name={a.name} size={26} resize />
            </span>
          </>
        ) : (
          <Avatar refUri={a.avatar} seed={a.id} name={a.name} size={38} resize />
        )}
        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-ink p-0.5">{icon}</span>
      </div>
      <div className="min-w-0 flex-1 leading-snug">
        <p className="line-clamp-2 break-words text-sm">
          <span className="font-semibold">{first}</span>
          <span className="font-semibold">{rest}</span> <span className="text-ink-muted">{verb}</span>
          {content ? <span> {content}</span> : null}
        </p>
        <p className="mt-0.5 flex min-w-0 gap-1 text-xs text-ink-muted">
          {about && <span className="truncate">{about}</span>}
          <span className="shrink-0">
            {about && "· "}
            {time}
          </span>
        </p>
      </div>
      {fresh && <span className="h-2 w-2 shrink-0 rounded-full bg-rouge-500" />}
      {post && (post.thumb || post.video) && (
        <span className="relative h-11 w-11 shrink-0 overflow-hidden rounded bg-ink-soft">
          {post.thumb &&
            !hide &&
            (isWeb(post.thumb) ? (
              <img
                src={proxiedImage(post.thumb, 44)}
                onError={(e) => onProxyError(e.currentTarget, post.thumb!)}
                alt=""
                loading="lazy"
                className="h-full w-full object-cover"
              />
            ) : (
              <MediaImage refUri={post.thumb} width={displayWidth(44)} alt="" className="h-full w-full object-cover" />
            ))}
          {(hide || post.video) && (
            <span className="absolute inset-0 flex items-center justify-center">
              {hide ? <EyeOff className="h-4 w-4 text-ink-muted" /> : <Play className="h-4 w-4 fill-white text-white drop-shadow" />}
            </span>
          )}
        </span>
      )}
    </Link>
  );
}
