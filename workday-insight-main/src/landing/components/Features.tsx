import { Container } from "./Container";
import { SectionHeading } from "./SectionHeading";

export function Features({ headingAs }: { headingAs?: "h1" | "h2" }) {
  return (
    <section id="features" className="bg-slate-50 pt-4 pb-0 sm:pt-6">
      <Container>
        <SectionHeading
          as={headingAs}
          eyebrow="Everything in one place"
          title="One system for your team's productivity."
          subtitle="From the moment an employee logs on to the payroll export at month-end — PunchLog tracks it, measures it and turns it into insight you can act on."
        />
      </Container>
    </section>
  );
}
