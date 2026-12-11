import { RegularizationReview } from "@/components/RegularizationReview";

// Rendered inside <HRLayout> by the route in App.tsx (HR pages don't self-wrap).
export default function HRRegularizations() {
  return (
    <div className="px-6 pt-4 pb-6">
      <RegularizationReview fullWidth />
    </div>
  );
}
