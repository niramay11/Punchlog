import "./landing.css";
import { useLandingChrome, useHashScroll } from "./hooks";
import { Seo } from "./Seo";
import { Navbar } from "./components/Navbar";
import { Footer } from "./components/Footer";
import { WhatsAppFab } from "./components/WhatsAppFab";
import { BookingModal } from "./components/BookingModal";
import { FinalCta } from "./components/FinalCta";
import { Contact } from "./components/Contact";
import { Container } from "./components/Container";
import { SOLUTIONS_MENU, type MegaMenuItem } from "./content";
import { iconMap } from "./icons";

// Fallback only — every current industry item has a real photo (see
// public/industries/), but this keeps the card from going blank if a future
// entry is added without one.
const GRADIENTS = [
  "from-indigo-600 to-violet-600",
  "from-blue-600 to-indigo-600",
  "from-violet-600 to-fuchsia-600",
  "from-slate-700 to-slate-900",
  "from-sky-600 to-blue-700",
  "from-fuchsia-600 to-pink-600",
];

// View-only display cards — not links. Industry pages/anchors aren't wired
// up as a destination here, so don't imply navigation with link semantics,
// a hover lift, or an arrow affordance.
function IndustryCard({ item, gradient }: { item: MegaMenuItem; gradient: string }) {
  const Icon = iconMap[item.icon];
  return (
    <div className="group relative isolate flex aspect-[4/3] w-[85%] shrink-0 snap-center flex-col justify-between overflow-hidden rounded-2xl p-6 shadow-lg shadow-indigo-900/10 sm:w-auto sm:shrink">
      {item.image ? (
        <img
          src={item.image}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          className="absolute inset-0 -z-20 h-full w-full object-cover"
        />
      ) : (
        <div className={`absolute inset-0 -z-20 bg-gradient-to-br ${gradient}`} aria-hidden="true" />
      )}
      <span className="absolute inset-0 -z-10 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-slate-950/5" aria-hidden="true" />
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 ring-1 ring-inset ring-white/25 backdrop-blur">
        {Icon && <Icon className="h-5 w-5 text-white" />}
      </span>
      <div>
        <p className="text-lg font-bold text-white">{item.title}</p>
        <p className="mt-1.5 text-sm leading-snug text-white/80">{item.desc}</p>
      </div>
    </div>
  );
}

export function IndustriesPage() {
  useLandingChrome();
  useHashScroll();
  const industries = SOLUTIONS_MENU.find((c) => c.id === "industry")?.items ?? [];

  return (
    <div className="landing-root min-h-screen bg-white">
      <Seo path="/industries" />
      <Navbar />
      <main className="pt-16">
        <div className="bg-gradient-to-b from-indigo-50/70 to-white pb-8 pt-10 sm:pb-10 sm:pt-14">
          <Container className="text-center">
            <p className="text-sm font-semibold uppercase tracking-wider text-indigo-600">By industry</p>
            <h1 className="mx-auto mt-3 max-w-2xl text-4xl font-bold leading-[1.15] tracking-tight text-slate-900 sm:text-5xl">
              PunchLog adapts to every desk-based industry
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-lg leading-relaxed text-slate-600">
              See how teams across every industry use PunchLog to prove real work, not just presence.
            </p>
          </Container>
        </div>

        <Container className="pb-14 pt-4 sm:pb-20 sm:pt-6">
          {/* Mobile: horizontal snap-scroll strip (same pattern as Showcase/
              Pricing); sm+: the grid. */}
          <div className="-mx-5 flex snap-x snap-mandatory gap-5 overflow-x-auto px-5 pb-4 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3">
            {industries.map((item, i) => (
              <IndustryCard key={item.title} item={item} gradient={GRADIENTS[i % GRADIENTS.length]} />
            ))}
          </div>
        </Container>

        <FinalCta />
        <Contact />
      </main>
      <Footer />
      <WhatsAppFab />
      <BookingModal />
    </div>
  );
}
