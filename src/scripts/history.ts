import { demo, navigate } from "../lib/client";
export function initHistory() {
  const currentSearch = demo ? (location.hash.split("?")[1] ?? "") : location.search.slice(1);

  document.querySelectorAll<HTMLFormElement>("form[data-autosubmit]").forEach((form) => {
    const submit = () => {
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(form)) {
        const trimmed = String(value).trim();
        if (trimmed) params.set(key, trimmed);
      }
      const next = params.toString();
      if (next === currentSearch) return;
      if (demo) navigate("/all?" + next);
      else location.search = next;
    };
    form.addEventListener("change", (event) => {
      if ((event.target as HTMLElement).tagName === "SELECT") submit();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit();
    });
    const search = form.querySelector<HTMLInputElement>("input[type='search']");
    search?.addEventListener("search", () => {
      if (!search.value.trim()) submit();
    });
  });
}
