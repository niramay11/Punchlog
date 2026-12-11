import { useEffect } from "react";
import { X } from "lucide-react";
import { useBookingPopup } from "../hooks";

/**
 * Provider-agnostic scheduling popup — a plain iframe over the configured
 * BOOKING_URL. Triggered from anywhere via `openBookingPopup()` (see hooks.ts).
 */
export function BookingModal() {
  const { url, close } = useBookingPopup();

  useEffect(() => {
    if (!url) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [url]);

  if (!url) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
      onClick={close}
    >
      <div
        className="relative flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={close}
          aria-label="Close booking"
          className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-500 shadow-md transition-colors hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-5 w-5" />
        </button>
        <iframe src={url} title="Book a call" className="h-full w-full flex-1 border-0" />
      </div>
    </div>
  );
}
