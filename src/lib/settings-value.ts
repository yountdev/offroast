export function showSettingsValue(page: "rest" | "prices", on: boolean) {
  const value = document.querySelector(`[data-settings-value="${page}"]`);
  if (value) value.textContent = on ? "On" : "Off";
}
