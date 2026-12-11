import { useState } from "react";
import { Send, CheckCircle2, AlertCircle } from "lucide-react";
import { Container } from "./Container";
import { SectionHeading } from "./SectionHeading";
import { useReveal } from "../hooks";
import { CONTACT } from "../content";
import { supabase } from "@/integrations/supabase/client";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100";

/**
 * Lead-capture form. Submits to the `contact-enquiry` edge function, which
 * stores the lead and emails a notification — no mail client popup.
 */
export function Contact({ headingAs }: { headingAs?: "h1" | "h2" }) {
  const ref = useReveal<HTMLDivElement>();
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [teamSize, setTeamSize] = useState("");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus("sending");
    try {
      const { data, error } = await supabase.functions.invoke("contact-enquiry", {
        body: { name, company, email, teamSize, message },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setStatus("sent");
      setName("");
      setCompany("");
      setEmail("");
      setTeamSize("");
      setMessage("");
    } catch {
      setStatus("error");
    }
  };

  return (
    <section id="contact" className="bg-slate-50 py-20 sm:py-28">
      <Container>
        <SectionHeading as={headingAs} eyebrow="Contact Us" title={CONTACT.heading} subtitle={CONTACT.subtitle} />

        <div ref={ref} className="lp-reveal mx-auto mt-12 max-w-2xl">
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-200 bg-white p-7"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="lp-name" className="mb-1.5 block text-sm font-medium text-slate-700">
                  Your name
                </label>
                <input
                  id="lp-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="Jane Doe"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="lp-company" className="mb-1.5 block text-sm font-medium text-slate-700">
                  Company
                </label>
                <input
                  id="lp-company"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  required
                  placeholder="Acme Pvt Ltd"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="lp-email" className="mb-1.5 block text-sm font-medium text-slate-700">
                  Work email
                </label>
                <input
                  id="lp-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="jane@acme.com"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="lp-size" className="mb-1.5 block text-sm font-medium text-slate-700">
                  Team size
                </label>
                <input
                  id="lp-size"
                  value={teamSize}
                  onChange={(e) => setTeamSize(e.target.value)}
                  placeholder="e.g. 50"
                  className={inputCls}
                />
              </div>
            </div>
            <div className="mt-4">
              <label htmlFor="lp-msg" className="mb-1.5 block text-sm font-medium text-slate-700">
                What would you like to know?
              </label>
              <textarea
                id="lp-msg"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={4}
                placeholder="Tell us about your team and what you're looking for…"
                className={`${inputCls} resize-none`}
              />
            </div>
            <button
              type="submit"
              disabled={status === "sending"}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3.5 text-base font-semibold text-white shadow-lg shadow-indigo-600/20 transition-all hover:-translate-y-0.5 hover:bg-indigo-700 disabled:pointer-events-none disabled:opacity-60 sm:w-auto"
            >
              <Send className="h-5 w-5" />
              {status === "sending" ? "Sending…" : "Send enquiry"}
            </button>

            {status === "sent" && (
              <p className="mt-4 flex items-center gap-2 text-sm font-medium text-emerald-600">
                <CheckCircle2 className="h-4 w-4" />
                Thanks! We'll get back to you within one business day.
              </p>
            )}
            {status === "error" && (
              <p className="mt-4 flex items-center gap-2 text-sm font-medium text-red-600">
                <AlertCircle className="h-4 w-4" />
                Something went wrong. Please try again in a moment.
              </p>
            )}
          </form>
        </div>
      </Container>
    </section>
  );
}
