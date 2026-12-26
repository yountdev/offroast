import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { expect, test } from "vitest";
import { feedbackUrl } from "../../src/lib/feedback";

async function renderFeedbackLinks() {
  // A plain path, since tsc can't resolve .astro files.
  const path = "../../src/components/FeedbackLinks.astro";
  const { default: FeedbackLinks } = await import(/* @vite-ignore */ path);
  const container = await AstroContainer.create();
  const html = await container.renderToString(FeedbackLinks);
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document;
}

test("feedback links use semantic list markup and expose distinct accessible names", async () => {
  const doc = await renderFeedbackLinks();

  const list = doc.querySelector("ul.settings-panel");
  expect(list).not.toBeNull();

  const rows = [...list!.querySelectorAll(":scope > li.settings-row.settings-row-wrap")];
  expect(rows).toHaveLength(2);

  const expected = [
    { title: "Suggest a feature", href: feedbackUrl("feature") },
    { title: "Report an issue", href: feedbackUrl("bug") },
  ];

  const accessibleNames = rows.map((row, index) => {
    const link = row.querySelector("a");
    expect(link).not.toBeNull();
    expect(link!.getAttribute("href")).toBe(expected[index].href);
    expect(link!.getAttribute("target")).toBe("_blank");
    expect(link!.getAttribute("rel")).toBe("noopener");
    expect(link!.className).toBe("btn btn-quiet settings-row-control");

    const srOnly = link!.querySelector("span.sr-only");
    expect(srOnly).not.toBeNull();
    expect(srOnly!.textContent).toBe(`: ${expected[index].title} (opens in a new tab)`);

    const fullText = link!.textContent?.trim();
    expect(fullText).toBe(`Open on GitHub: ${expected[index].title} (opens in a new tab)`);
    return fullText;
  });

  expect(new Set(accessibleNames).size).toBe(2);
});
