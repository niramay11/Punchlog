import { useEffect, useRef, useState } from "react";
import { MessageCircle, X, CalendarDays, Headset } from "lucide-react";
import { BRAND, FAQ, BOOKING_URL, WHATSAPP_URL } from "../content";
import { openBookingPopup } from "../hooks";
import { WhatsAppIcon } from "./WhatsAppFab";

interface ChatMessage {
  id: number;
  from: "bot" | "user";
  text: string;
}

let nextId = 1;

/**
 * Rule-based FAQ chatbot. No backend/API — answers come straight from the
 * FAQ content already on the page, surfaced as quick-reply chips. Always
 * offers a direct path to booking a call or the contact form.
 */
export function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [askedIndices, setAskedIndices] = useState<Set<number>>(new Set());
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && messages.length === 0) {
      setMessages([
        {
          id: nextId++,
          from: "bot",
          text: `Hi! I'm the ${BRAND.name} assistant. Pick a question below, book a call, or chat with us on WhatsApp.`,
        },
      ]);
    }
  }, [open, messages.length]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const askFaq = (index: number) => {
    const item = FAQ[index];
    if (!item) return;
    setMessages((prev) => [
      ...prev,
      { id: nextId++, from: "user", text: item.q },
      { id: nextId++, from: "bot", text: item.a },
    ]);
    setAskedIndices((prev) => new Set(prev).add(index));
  };

  const talkToHuman = () => {
    setOpen(false);
    window.location.hash = "contact";
  };

  const remainingFaq = FAQ.map((item, index) => ({ item, index })).filter(({ index }) => !askedIndices.has(index));

  return (
    <div className="fixed bottom-5 right-3 z-[60] flex flex-col items-end gap-3 sm:bottom-6">
      {open && (
        <div className="flex h-[28rem] w-[calc(100vw-2.5rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-indigo-900/15">
          <div className="flex items-center justify-between bg-indigo-600 px-5 py-4">
            <div>
              <p className="text-sm font-semibold text-white">{BRAND.name} Assistant</p>
              <p className="text-xs text-indigo-100">Usually replies instantly</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
              className="rounded-lg p-1.5 text-indigo-100 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div ref={bodyRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                  m.from === "bot"
                    ? "rounded-bl-sm bg-slate-100 text-slate-800"
                    : "ml-auto rounded-br-sm bg-indigo-600 text-white"
                }`}
              >
                {m.text}
              </div>
            ))}
          </div>

          <div className="border-t border-slate-100 px-3 py-3">
            {remainingFaq.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {remainingFaq.slice(0, 4).map(({ item, index }) => (
                  <button
                    key={item.q}
                    type="button"
                    onClick={() => askFaq(index)}
                    className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                  >
                    {item.q}
                  </button>
                ))}
              </div>
            )}
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noreferrer"
              className="mb-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-3 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#1fb958]"
            >
              <WhatsAppIcon className="h-4 w-4" />
              Chat on WhatsApp
            </a>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openBookingPopup(BOOKING_URL);
                }}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
              >
                <CalendarDays className="h-4 w-4" />
                Book a call
              </button>
              <button
                type="button"
                onClick={talkToHuman}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
              >
                <Headset className="h-4 w-4" />
                Talk to us
              </button>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Close chat" : "Open chat"}
        className="flex h-14 w-14 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg shadow-indigo-600/30 transition-all hover:-translate-y-0.5 hover:bg-indigo-700"
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
      </button>
    </div>
  );
}
