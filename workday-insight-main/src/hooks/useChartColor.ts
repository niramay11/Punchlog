import { useEffect, useState } from "react";
import { useTheme } from "next-themes";

export function useChartColor() {
  const { resolvedTheme } = useTheme();
  const [color, setColor] = useState("");

  useEffect(() => {
    // Small delay to ensure CSS variables are applied after theme switch
    const timer = setTimeout(() => {
      const root = document.documentElement;
      const raw = getComputedStyle(root).getPropertyValue("--chart-main").trim();
      if (raw) setColor(`hsl(${raw})`);
    }, 50);
    return () => clearTimeout(timer);
  }, [resolvedTheme]);

  // Fallback based on resolved theme
  return color || (resolvedTheme === "dark" ? "hsl(243, 75%, 66%)" : "hsl(243, 75%, 59%)");
}
