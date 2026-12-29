<script module lang="ts">
  const hiddenPaddingCache = new Map<string, number>();

  /** @internal Clears cached hidden-padding measurements between test runs. */
  export function resetHiddenPaddingCache() {
    hiddenPaddingCache.clear();
  }

  /** Finds the padding by looking for the narrowest box that keeps some text on one line. */
  function hiddenPadding(textarea: HTMLTextAreaElement): number {
    if (typeof CSS !== "undefined" && typeof CSS.supports === "function" && !CSS.supports("-webkit-touch-callout", "none")) {
      return 0;
    }
    const font = getComputedStyle(textarea).font;
    const cached = hiddenPaddingCache.get(font);
    if (cached !== undefined) return cached;

    const probe = document.createElement("textarea");
    const span = document.createElement("span");
    span.textContent = probe.value = "xxxxxxxx xxxxxxxx";
    const plain = `position:absolute;visibility:hidden;margin:0;border:0;padding:0;font:${font};`;
    span.style.cssText = `${plain}white-space:pre`;
    probe.style.cssText = `${plain}min-height:0;height:0;overflow:hidden;white-space:pre-wrap`;
    // The Workers types also declare Element.after, which hides the DOM one.
    (textarea as ChildNode).after(span, probe);
    const { width, height } = span.getBoundingClientRect();
    const fits = (side: number) => {
      probe.style.width = `${width + 0.1 + side * 2}px`;
      return probe.scrollHeight < height * 1.5;
    };
    let [low, high] = [0, 8];
    if (fits(0) || !fits(high)) high = 0;
    while (high - low > 0.1) {
      const middle = (low + high) / 2;
      if (fits(middle)) high = middle;
      else low = middle;
    }
    span.remove();
    probe.remove();
    hiddenPaddingCache.set(font, high);
    return high;
  }
</script>

<script lang="ts">
  import type { HTMLTextareaAttributes } from "svelte/elements";
  import { styleNote } from "../../shared/note-format";

  let { value = $bindable(), ...rest }: HTMLTextareaAttributes & { value: string } = $props();
  let box: HTMLDivElement;
  let textarea: HTMLTextAreaElement;
  let copy: HTMLDivElement;
  /** Until the page is ready the box shows its own text, since the copy can't follow typing yet. */
  let ready = $state(false);
  /** The app's font has no italic, so browsers slant it and keep its widths. A stand-in font could have a real one that's wider. */
  let slants = $state(false);

  $effect(() => {
    // iPhones pad the text of a textarea by a few pixels that CSS can't see.
    const padding = hiddenPadding(textarea);
    if (padding) textarea.parentElement!.style.setProperty("--hidden-padding", `${padding}px`);
    ready = true;
    void document.fonts?.ready.then(() => (slants = document.fonts.check(`1em ${getComputedStyle(textarea).fontFamily.split(",")[0]}`)));
  });

  let height = 0;
  $effect(() => {
    void value;
    const nextHeight = copy.offsetHeight;
    const grew = nextHeight > height;
    height = nextHeight;
    if (document.activeElement !== textarea) return;
    showCaret();
    if (grew) box.scrollIntoView({ block: "nearest" });
  });

  /** The box grows after the browser has scrolled to the caret, so a new last line would stay out of sight. */
  function showCaret() {
    let left = textarea.selectionEnd;
    const texts = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const { length } = texts.currentNode as Text;
      if (left < length) {
        const caret = document.createRange();
        caret.setStart(texts.currentNode, left);
        caret.setEnd(texts.currentNode, left + 1);
        const line = caret.getClientRects?.()[0];
        const padding = 8;
        const below = line ? line.bottom + padding - (box.getBoundingClientRect().top + box.clientTop + box.clientHeight) : 0;
        if (below > 0) box.scrollTop += below;
        return;
      }
      left -= length;
    }
  }
</script>

<!-- The text you see is a copy laid over the textarea, so its formatting can show while the textarea stays an ordinary one. -->
<div bind:this={box} class="field note-box" data-ready={ready || undefined} data-slants={slants || undefined}>
  <div class="note-box-text">
    <textarea bind:this={textarea} bind:value rows="2" {...rest}></textarea>
    <div bind:this={copy} aria-hidden="true">{#each styleNote(value) as run}<span class={{ "note-mark": run.mark, "note-strong": run.strong, "note-em": run.em }}>{run.text}</span>{/each}{"\n"}</div>
  </div>
</div>
