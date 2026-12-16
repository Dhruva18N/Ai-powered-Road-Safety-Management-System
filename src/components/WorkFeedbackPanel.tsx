import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Loader2, MessageSquare, Send, ThumbsDown, ThumbsUp } from 'lucide-react';
import { RV_EASE } from './MotionPrimitives';
import type { UserProfile, WorkFeedbackSummary } from '../types/roadvision';

interface WorkFeedbackPanelProps {
  targetId: string;
  title?: string;
  currentUser: UserProfile | null;
}

const VISITOR_STORAGE_KEY = 'roadvision_citizen_visitor_id';

function getOrCreateVisitorId(currentUser: UserProfile | null): string {
  if (currentUser?.uid) return `user_${currentUser.uid}`;
  try {
    const existing = window.localStorage.getItem(VISITOR_STORAGE_KEY);
    if (existing) return existing;
    const generated = `cit_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    window.localStorage.setItem(VISITOR_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'cit_browser_session';
  }
}

export function WorkFeedbackPanel({
  targetId,
  title = 'Citizen Work Feedback',
  currentUser,
}: WorkFeedbackPanelProps) {
  const [summary, setSummary] = useState<WorkFeedbackSummary>({
    targetId,
    likesCount: 0,
    dislikesCount: 0,
    userReaction: null,
    comments: [],
  });
  const [loading, setLoading] = useState(true);
  const [reacting, setReacting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [guestName, setGuestName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const visitorId = getOrCreateVisitorId(currentUser);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setSummary({
      targetId,
      likesCount: 0,
      dislikesCount: 0,
      userReaction: null,
      comments: [],
    });

    const load = async () => {
      try {
        const qs = new URLSearchParams({ targetId, visitorId });
        const resp = await fetch(`/api/work-feedback?${qs.toString()}`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = (await resp.json()) as WorkFeedbackSummary;
        if (!cancelled) setSummary(data);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load citizen feedback.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [targetId, visitorId]);

  const handleReact = async (reaction: 'like' | 'dislike') => {
    if (reacting) return;
    setReacting(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/work-feedback/react', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId, visitorId, reaction }),
      });
      const data = (await resp.json()) as WorkFeedbackSummary & { error?: string };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setSummary(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to record reaction.');
    } finally {
      setReacting(false);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (trimmed.length < 2 || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const authorName = currentUser?.displayName || guestName.trim() || 'Citizen';
      const authorRole = currentUser?.role || 'citizen';
      const resp = await fetch('/api/work-feedback/comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetId,
          visitorId,
          authorName,
          authorRole,
          text: trimmed,
        }),
      });
      const data = (await resp.json()) as WorkFeedbackSummary & { error?: string };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setSummary(data);
      setCommentText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post comment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-[#FDFDFD] border border-black/15 rounded-[12px] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="font-display text-sm font-medium text-[#030303] flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#0A844E]" />
            <span>{title}</span>
          </h4>
          <p className="text-xs text-[#696969] mt-0.5">
            Share citizen feedback on repair quality and road surface safety.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleReact('like')}
            disabled={reacting || loading}
            aria-pressed={summary.userReaction === 'like'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] border transition-colors ${
              summary.userReaction === 'like'
                ? 'bg-[#0A844E] text-white border-[#0A844E]'
                : 'bg-white text-[#464646] border-black/16 hover:border-[#0A844E] hover:text-[#0A844E]'
            }`}
          >
            <ThumbsUp className="w-3.5 h-3.5" />
            <span>Like</span>
            <motion.span
              key={summary.likesCount}
              initial={{ scale: 0.85, opacity: 0.7 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.18, ease: RV_EASE }}
              className="font-mono tabular-nums"
            >
              ({summary.likesCount})
            </motion.span>
          </button>

          <button
            type="button"
            onClick={() => handleReact('dislike')}
            disabled={reacting || loading}
            aria-pressed={summary.userReaction === 'dislike'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[6px] border transition-colors ${
              summary.userReaction === 'dislike'
                ? 'bg-[#DC2626] text-white border-[#DC2626]'
                : 'bg-white text-[#464646] border-black/16 hover:border-[#DC2626] hover:text-[#DC2626]'
            }`}
          >
            <ThumbsDown className="w-3.5 h-3.5" />
            <span>Dislike</span>
            <motion.span
              key={summary.dislikesCount}
              initial={{ scale: 0.85, opacity: 0.7 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.18, ease: RV_EASE }}
              className="font-mono tabular-nums"
            >
              ({summary.dislikesCount})
            </motion.span>
          </button>
        </div>
      </div>

      <AnimatePresence>
        {errorMsg && (
          <motion.p
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: RV_EASE }}
            className="text-xs text-[#991B1B] bg-[#FFF6F6] border border-[#DC2626]/25 rounded-[8px] px-3 py-2"
          >
            {errorMsg}
          </motion.p>
        )}
      </AnimatePresence>

      <form onSubmit={handleSubmitComment} className="space-y-2">
        {!currentUser && (
          <input
            type="text"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            maxLength={60}
            placeholder="Your name (optional, defaults to Citizen)"
            className="w-full sm:w-64 px-3 py-1.5 text-xs bg-white border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
          />
        )}
        <div className="flex gap-2">
          <input
            type="text"
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            maxLength={500}
            placeholder="Write a citizen comment about this road repair work..."
            className="flex-1 px-3 py-2 text-xs bg-white border border-black/16 rounded-[8px] text-[#030303] focus:outline-none focus:border-[#0A844E]"
          />
          <button
            type="submit"
            disabled={submitting || commentText.trim().length < 2}
            className="rv-btn-mint inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium disabled:opacity-50 shrink-0"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>{submitting ? 'Posting...' : 'Comment'}</span>
          </button>
        </div>
      </form>

      {loading ? (
        <div className="space-y-2">
          <div className="h-12 rounded-[8px] rv-shimmer border border-black/10" />
          <div className="h-12 rounded-[8px] rv-shimmer border border-black/10" />
        </div>
      ) : summary.comments.length === 0 ? (
        <p className="text-xs text-[#696969]">No citizen comments yet. Be the first to review this work.</p>
      ) : (
        <div className="divide-y divide-black/10 bg-white border border-black/15 rounded-[8px] overflow-hidden">
          <AnimatePresence initial={false}>
            {summary.comments.map((cmt) => (
              <motion.div
                key={cmt.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: RV_EASE }}
                className="p-3 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#030303]">
                    {cmt.authorName}{' '}
                    <span className="font-mono font-normal text-[#696969] uppercase">
                      · {cmt.authorRole}
                    </span>
                  </span>
                  <span className="font-mono text-[#696969]">
                    {new Date(cmt.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-[#464646] leading-relaxed">{cmt.text}</p>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
