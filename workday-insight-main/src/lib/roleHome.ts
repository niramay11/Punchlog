// Typed as `string | null`, not the generated `AppRole` enum — that enum
// (Database["public"]["Enums"]["app_role"]) is missing "hr" (stale codegen;
// `role !== "hr"` checks elsewhere in the app already rely on this being
// looser than the generated type at runtime).

/**
 * Where a signed-in user's own portal lives, by role. Used to skip the
 * landing/login screens for a returning session.
 */
export function roleHomePath(role: string | null): string {
  switch (role) {
    case "superadmin": return "/superadmin/overview";
    case "admin": return "/overview";
    case "hr":
    case "manager": return "/hr/overview";
    case "employee": return "/employee/dashboard";
    default: return "/employee/dashboard";
  }
}
