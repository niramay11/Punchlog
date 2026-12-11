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
import { BLOG_POSTS } from "./blog";

/** Blog index — lists every post as a card, scaling without changes as more
 * get added to blog.ts. */
export function BlogIndexPage() {
  useLandingChrome();
  useHashScroll();

  return (
    <div className="landing-root min-h-screen bg-white">
      <Seo path="/blog" />
      <Navbar />
      <main className="pt-16">
        <div className="bg-gradient-to-b from-indigo-50/70 to-white pb-8 pt-10 sm:pb-10 sm:pt-14">
          <Container className="text-center">
            <p className="text-sm font-semibold uppercase tracking-wider text-indigo-600">Blog</p>
            <h1 className="mx-auto mt-3 max-w-2xl text-4xl font-bold leading-[1.15] tracking-tight text-slate-900 sm:text-5xl">
              Guides on employee productivity, attendance and activity tracking
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-lg leading-relaxed text-slate-600">
              Practical, no-fluff guides for HR and ops teams — how to measure, track and improve productivity.
            </p>
          </Container>
        </div>

        <Container className="max-w-3xl pb-14 pt-4 sm:pb-20 sm:pt-6">
          <div className="space-y-6">
            {/* Newest first — BLOG_POSTS is authored in publish order. */}
            {[...BLOG_POSTS].reverse().map((post) => (
              <Link
                key={post.slug}
                to={`/blog/${post.slug}/`}
                className="group block rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-indigo-900/10 sm:p-8"
              >
                <h2 className="flex items-center gap-1.5 text-xl font-bold text-slate-900 sm:text-2xl">
                  {post.h1}
                  <ArrowRight className="h-4 w-4 shrink-0 text-indigo-600 transition-transform group-hover:translate-x-1" />
                </h2>
                <p className="mt-2 leading-relaxed text-slate-600">{post.excerpt}</p>
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5" />
                    {post.publishedDate}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    {post.readTimeMinutes} min read
                  </span>
                </div>
              </Link>
            ))}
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
