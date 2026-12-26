export function fieldErrorAttrs(invalid: boolean, errorId: string, describedBy?: string) {
  const ids = [describedBy, invalid ? errorId : null].filter(Boolean).join(" ");
  return {
    "aria-invalid": invalid ? ("true" as const) : undefined,
    "aria-describedby": ids || undefined,
  };
}
