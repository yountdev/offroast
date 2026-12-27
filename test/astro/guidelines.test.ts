import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { expect, test } from "vitest";

test("guidelines SVG links do not sit inside overflow-hidden ancestors and round their top corners", async () => {
  const modulePath = "../../src/pages/guidelines.astro";
  const { default: Guidelines } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  const html = await container.renderToString(Guidelines, {
    locals: { session: null } as never,
    request: new Request("https://offroast.example/guidelines"),
  });

  const window = new Window();
  window.document.documentElement.innerHTML = html;

  const links = Array.from(window.document.querySelectorAll('#logo a[href$=".svg"]'));
  expect(links).toHaveLength(8);

  for (const link of links) {
    const classes = link.getAttribute("class")?.split(/\s+/) ?? [];
    expect(classes).toContain("rounded-t-[calc(var(--radius-md)-1px)]");
    expect(classes).toContain("focus-visible:relative");
    expect(classes).toContain("focus-visible:z-10");

    let ancestor = link.parentElement;
    while (ancestor) {
      const ancestorClasses = ancestor.getAttribute("class")?.split(/\s+/) ?? [];
      expect(ancestorClasses).not.toContain("overflow-hidden");
      expect(ancestorClasses).not.toContain("overflow-clip");
      ancestor = ancestor.parentElement;
    }
  }

  await window.happyDOM.close();
});
