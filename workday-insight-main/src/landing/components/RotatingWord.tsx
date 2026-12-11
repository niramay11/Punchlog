import { useEffect, useState } from "react";

const TYPE_MS = 150; // delay between each letter appearing
const DELETE_MS = 90; // delay between each letter disappearing (faster than typing)
const HOLD_MS = 1500; // pause once the word is fully typed, before deleting starts
const GAP_MS = 450; // pause once the word is fully deleted, before the next word starts

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Typewriter effect: types each word in `words` letter by letter (left to
 * right), holds, deletes it letter by letter (right to left, i.e. shortening
 * from the end), then moves to the next word. Width is never reserved/fixed —
 * it tracks exactly how many letters are currently visible.
 *
 * The first word starts already fully typed (no reveal animation on initial
 * paint) — the type/delete animation only kicks in from the second word on.
 */
export function RotatingWord({ words, className = "" }: { words: readonly string[]; className?: string }) {
  const reduced = prefersReducedMotion();
  const [wordIndex, setWordIndex] = useState(0);
  const [charCount, setCharCount] = useState(words[0]?.length ?? 0);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (reduced || words.length < 2) return;
    const word = words[wordIndex % words.length];

    let delay = deleting ? DELETE_MS : TYPE_MS;
    if (!deleting && charCount === word.length) delay = HOLD_MS;
    else if (deleting && charCount === 0) delay = GAP_MS;

    const id = window.setTimeout(() => {
      if (!deleting && charCount === word.length) {
        setDeleting(true);
      } else if (deleting && charCount === 0) {
        setDeleting(false);
        setWordIndex((i) => (i + 1) % words.length);
      } else {
        setCharCount((c) => c + (deleting ? -1 : 1));
      }
    }, delay);

    return () => window.clearTimeout(id);
  }, [reduced, words, wordIndex, charCount, deleting]);

  const word = words[wordIndex % words.length] ?? "";
  const visible = reduced ? word : word.slice(0, charCount);

  return (
    <span className={`inline-block ${className}`}>
      {visible}
      {!reduced && (
        <span
          aria-hidden="true"
          className="relative ml-0.5 inline-block w-[3px] animate-pulse bg-current align-middle"
          style={{ height: "0.85em", top: "-0.05em" }}
        />
      )}
    </span>
  );
}
