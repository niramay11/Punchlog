import { Link } from "react-router-dom";
import { ArrowRight, Calendar, Clock } from "lucide-react";
import "./landing.css";
import { useLandingChrome, useHashScroll } from "./hooks";
import { Seo } from "./Seo";
import { Navbar } from "./components/Navbar";
import { Footer } from "./components/Footer";
import { WhatsAppFab } from "./components/WhatsAppFab";
import { BookingModal } from "./components/BookingModal";
import { FinalCta } from "./components/FinalCta";
import { Container } from "./components/Container";
import { LandingButton } from "./components/LandingButton";
import type { BlogPost } from "./blog";

/** FAQPage structured data for this post — same pattern as Faq.tsx, scoped
 * to this one article's questions rather than the sitewide FAQ array. */
function faqJsonLd(post: BlogPost) {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: post.faq.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  });
}

/**
 * Long-form informational blog post (see blog.ts for why these exist).
 * Static prose throughout, including the FAQ, so every word is crawlable
 * without relying on client-side JS interaction.
 */
export function BlogPostPage({ post }: { post: BlogPost }) {
  useLandingChrome();
  useHashScroll();

  return (
    <div className="landing-root min-h-screen bg-white">
      <Seo path={`/blog/${post.slug}`} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: faqJsonLd(post) }} />
      <Navbar />
      <main className="pt-16">
        <div className="bg-gradient-to-b from-indigo-50/70 to-white pb-6 pt-10 sm:pb-8 sm:pt-14">
          <Container className="max-w-3xl">
            <Link to="/blog/" className="text-sm font-semibold uppercase tracking-wider text-indigo-600 hover:text-indigo-700">
              ← Blog
            </Link>
            <h1 className="mt-3 text-4xl font-bold leading-[1.15] tracking-tight text-slate-900 sm:text-5xl">
              {post.h1}
            </h1>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-500">
              <span className="font-medium text-slate-700">{post.author}</span>
              <span className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" />
                {post.publishedDate}
              </span>
              <span className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                {post.readTimeMinutes} min read
              </span>
            </div>
          </Container>
        </div>

        <Container className="max-w-3xl pb-14 pt-4 sm:pb-20 sm:pt-6">
          <div className="space-y-5 text-lg leading-relaxed text-slate-600">
            {post.intro.map((p) => (
              <p key={p.slice(0, 40)}>{p}</p>
            ))}
          </div>

          <div className="mt-10 space-y-10">
            {post.sections.map((section) => (
              <div key={section.heading}>
                <h2 className="text-2xl font-bold tracking-tight text-slate-900">{section.heading}</h2>
                {section.paragraphs && (
                  <div className="mt-3 space-y-4">
                    {section.paragraphs.map((p) => (
                      <p key={p.slice(0, 40)} className="leading-relaxed text-slate-600">
                        {p}
                      </p>
                    ))}
                  </div>
                )}
                {section.bullets && (
                  <ul className="mt-3 list-disc space-y-2 pl-5 text-slate-600">
                    {section.bullets.map((b) => (
                      <li key={b.slice(0, 40)} className="leading-relaxed">
                        {b}
                      </li>
                    ))}
                  </ul>
                )}
                {section.ordered && (
                  <ol className="mt-3 list-decimal space-y-3 pl-5 text-slate-600">
                    {section.ordered.map((item) => (
                      <li key={item.slice(0, 40)} className="leading-relaxed">
                        {item}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>

          {/* Related reading — the funnel into the commercial solution pages. */}
          <div className="mt-12 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-6">
            <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">Related reading</p>
            <ul className="mt-3 space-y-2">
              {post.relatedLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    to={link.href}
                    className="inline-flex items-center gap-1.5 font-medium text-indigo-700 hover:text-indigo-800"
                  >
                    {link.label}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* FAQ — static prose, not an interactive accordion, so it's fully
              crawlable and matches the FAQPage JSON-LD above verbatim. */}
          <div className="mt-14">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">Frequently asked questions</h2>
            <div className="mt-5 space-y-6">
              {post.faq.map((item) => (
                <div key={item.q}>
                  <h3 className="font-semibold text-slate-900">{item.q}</h3>
                  <p className="mt-1.5 leading-relaxed text-slate-600">{item.a}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-12 space-y-4 text-lg leading-relaxed text-slate-600">
            {post.closing.map((p) => (
              <p key={p.slice(0, 40)}>{p}</p>
            ))}
          </div>

          <div className="mt-8">
            <LandingButton to="/auth?mode=register" variant="primary" size="lg">
              Get started free
              <ArrowRight className="h-4 w-4" />
            </LandingButton>
          </div>
        </Container>

        <FinalCta />
      </main>
      <Footer />
      <WhatsAppFab />
      <BookingModal />
    </div>
  );
}
