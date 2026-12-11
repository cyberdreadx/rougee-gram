/**
 * Feature flags. Flip to re-enable — the feature's code is kept intact, only its
 * entry points are gated.
 */

/**
 * Direct messages (post-quantum end-to-end encrypted). On for accounts whose key
 * lives in RouGee. Still off for provider (Qwalla / extension) connections: there
 * every signed read pops the wallet, until the node gets an `action:"read"` domain
 * separator for silent reads (see docs). Qwalla has its own Chats tab meanwhile.
 * Use useDmsEnabled() in components; this is the global switch.
 */
export const DMS_FEATURE = true;

/* Who-liked: served by the node at GET /api/social/post/:postId/likers (see
 * usePostLikers, which detects nodes without it and stops asking). */
