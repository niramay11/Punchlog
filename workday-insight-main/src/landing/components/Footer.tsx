import { Mail, Linkedin, Instagram } from "lucide-react";
import { Link } from "react-router-dom";
import { Container } from "./Container";
import { BrandLogo } from "./BrandLogo";
import { SectionLink } from "./SectionLink";
import {
  BRAND,
  PRODUCT_MENU,
  SOLUTIONS_MENU,
  RESOURCES_MENU,
  OTHER_PRODUCTS,
  TALK_TO_US,
  type MegaMenuItem,
} from "../content";
import { ViewMoreIndustriesLink } from "./MegaMenuItemRow";

// Mirrors the header's Solutions dropdown, which also truncates this column.
const INDUSTRY_PREVIEW_COUNT = 3;
const noop = () => {};

/** A footer link that follows a MegaMenuItem's href/anchor pair — same
 * same-page-scroll-else-navigate behavior as the header menus (SectionLink)
 * when there's an anchor, a plain route Link otherwise. */
function FooterMenuLink({ item, label }: { item: MegaMenuItem; label?: string }) {
  const className = "text-sm text-slate-500 transition-colors hover:text-indigo-600";
  return item.anchor ? (
    <SectionLink href={`${item.href}${item.anchor}`} anchor={item.anchor} className={className}>
      {label ?? item.title}
    </SectionLink>
  ) : (
    <Link to={item.href} className={className}>
      {label ?? item.title}
    </Link>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <Container className="py-14">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-7">
          {/* Brand */}
          <div className="lg:col-span-2">
            <BrandLogo />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-slate-500">
              {BRAND.tagline}. Automated time tracking for teams — built to scale and made to be
              trusted.
            </p>
            <a
              href={`mailto:${BRAND.contactEmail}`}
              className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-indigo-600 hover:text-indigo-700"
            >
              <Mail className="h-4 w-4" />
              {BRAND.contactEmail}
            </a>

            <div className="mt-5 flex items-center gap-3">
              <a
                href={BRAND.linkedinUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="PunchLog on LinkedIn"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 text-slate-500 transition-colors hover:border-indigo-200 hover:text-indigo-600"
              >
                <Linkedin className="h-4 w-4" />
              </a>
              <a
                href={BRAND.instagramUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="PunchLog on Instagram"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 text-slate-500 transition-colors hover:border-indigo-200 hover:text-indigo-600"
              >
                <Instagram className="h-4 w-4" />
              </a>
            </div>
          </div>

          {/* Product — every item under every PRODUCT_MENU category, grouped
              by category header, mirroring the header's full "Product"
              mega-menu rather than just one representative link each. */}
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Product</h4>
            <div className="mt-4 space-y-5">
              {PRODUCT_MENU.map((cat) => (
                <div key={cat.id}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{cat.label}</p>
                  <ul className="mt-2 space-y-2.5">
                    {cat.items.map((item) => (
                      <li key={item.title}>
                        <FooterMenuLink item={item} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          {/* Solutions — mirrors the header's "Solutions" mega-menu (By
              industry / By workforce), same underlying SOLUTIONS_MENU data;
              these links land on the relevant /features section, just
              grouped and anchor-texted the same way as the dropdown. */}
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Solutions</h4>
            <div className="mt-4 space-y-5">
              {SOLUTIONS_MENU.map((col) => {
                const isIndustry = col.id === "industry";
                const items = isIndustry ? col.items.slice(0, INDUSTRY_PREVIEW_COUNT) : col.items;
                return (
                  <div key={col.id}>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{col.label}</p>
                    <ul className="mt-2 space-y-2.5">
                      {items.map((item) => (
                        <li key={item.title}>
                          <FooterMenuLink item={item} />
                        </li>
                      ))}
                      {isIndustry && (
                        <li>
                          <ViewMoreIndustriesLink
                            onNavigate={noop}
                            className="group flex items-center gap-1.5 text-sm font-semibold text-indigo-600 transition-colors hover:text-indigo-700"
                          />
                        </li>
                      )}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Resources — mirrors the header's "Resources" mega-menu, plus
              Pricing (a standalone nav link up top, not part of that menu). */}
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Resources</h4>
            <ul className="mt-4 space-y-2.5">
              <li>
                <SectionLink
                  href="/pricing/"
                  anchor="#pricing"
                  className="text-sm text-slate-500 transition-colors hover:text-indigo-600"
                >
                  Pricing
                </SectionLink>
              </li>
              {RESOURCES_MENU.map((item) => (
                <li key={item.title}>
                  <FooterMenuLink item={item} />
                </li>
              ))}
            </ul>
          </div>

          {/* Company — mirrors the header's "Company" mega-menu's other two
              columns (Other products, Talk to us); the resource-list column
              of that menu is covered by "Resources" above. */}
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Company</h4>
            <div className="mt-4 space-y-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Other products</p>
                <ul className="mt-2 space-y-2.5">
                  {OTHER_PRODUCTS.map((product) => (
                    <li key={product.name}>
                      {product.href ? (
                        <a
                          href={product.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sm text-slate-500 transition-colors hover:text-indigo-600"
                        >
                          {product.name}
                        </a>
                      ) : (
                        <span className="flex items-center gap-1.5 text-sm text-slate-400">
                          {product.name}
                          {product.comingSoon && (
                            <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                              Coming soon
                            </span>
                          )}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Talk to us</p>
                <ul className="mt-2 space-y-2.5">
                  <li>
                    <a
                      href={`mailto:${TALK_TO_US.enquiryEmail}`}
                      className="text-sm text-slate-500 transition-colors hover:text-indigo-600"
                    >
                      {TALK_TO_US.enquiryEmail}
                    </a>
                  </li>
                  <li>
                    <a
                      href={`tel:${TALK_TO_US.phone}`}
                      className="text-sm text-slate-500 transition-colors hover:text-indigo-600"
                    >
                      {TALK_TO_US.phone}
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Legal */}
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Legal</h4>
            <ul className="mt-4 space-y-2.5">
              <li>
                <Link to="/terms/" className="text-sm text-slate-500 transition-colors hover:text-indigo-600">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link to="/privacy/" className="text-sm text-slate-500 transition-colors hover:text-indigo-600">
                  Privacy Policy
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-slate-100 pt-7 sm:flex-row">
          <p className="text-sm text-slate-400">
            © {2026} {BRAND.name}. All rights reserved.
          </p>
          <p className="text-xs text-slate-400">
            Workplace monitoring for company-owned devices
          </p>
        </div>
      </Container>
    </footer>
  );
}
