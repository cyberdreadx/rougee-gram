import { closeStoryStudio, useStudioRequest } from "@/lib/storyStudioStore";
import { encodeStory, isVideoMime } from "@/lib/envelope";
import { usePostStoryBody } from "@/hooks/useSocial";
import StoryStudio from "./StoryStudio";
import { enqueuePost } from "@/lib/postQueue";

/** Mounted once (Layout): the story editor for "Add to your story" shares. */
export default function StoryStudioHost() {
  const req = useStudioRequest();
  const post = usePostStoryBody();
  if (!req) return null;
  const b = req.base;
  const source = b.cid
    ? { kind: isVideoMime(b.mime) ? ("video" as const) : ("image" as const), refUri: b.cid, poster: b.poster, label: req.label, start: b.start, end: b.end, dur: b.dur }
    : { kind: "text" as const, txt: b.txt, label: req.label };
  return (
    <StoryStudio
      key={JSON.stringify(b).slice(0, 200)}
      source={source}
      music={b.audio}
      nsfw={b.m18}
      musicInVideo={!!b.mx}
      onClose={closeStoryStudio}
      onShare={(e) => {
        const tags = [...new Set([...(b.tags ?? []), ...e.mentions.map((h) => `@${h}`)])];
        const body = encodeStory({
          ...b,
          txts: e.txts.length ? e.txts : undefined,
          stk: e.stk.length ? e.stk : undefined,
          flt: e.flt,
          fx: e.fx,
          m18: b.m18 || e.m18,
          audio: b.audio ?? e.audio,
          tags: tags.length ? tags : undefined,
          // Typed @mentions replace positioned stickers.
          tagPos: e.txts.length ? undefined : b.tagPos,
        });
        enqueuePost({
          text: "Adding to your story…",
          run: async (job) => {
            job.commit();
            await post(body);
            job.done("Added to your story");
          },
        });
        closeStoryStudio();
      }}
    />
  );
}
