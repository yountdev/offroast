<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";

  type SheetBreakpoint = "40rem" | "48rem" | "64rem";

  const HEADER_HIDE: Record<SheetBreakpoint, string> = {
    "40rem": "sm:hidden",
    "48rem": "md:hidden",
    "64rem": "lg:hidden",
  };

  interface Props extends Omit<HTMLAttributes<HTMLDivElement>, "id" | "class" | "children"> {
    id: string;
    title: string;
    closeLabel?: string;
    breakpoint: SheetBreakpoint;
    class?: string;
    actions?: Snippet;
    children: Snippet;
  }

  let {
    id,
    title,
    closeLabel = `Close ${title.toLowerCase()}`,
    breakpoint,
    class: className = "",
    actions,
    children,
    ...rest
  }: Props = $props();

  const titleId = $derived(`${id}-title`);
  const sheetClass = $derived(className ? `mobile-sheet ${className}` : "mobile-sheet");
</script>

<!-- Opening moves the sheet into a dialog. This wrapper stays put, so removing the component removes both. -->
<div class="contents">
  <div
    {id}
    class={sheetClass}
    data-mobile-sheet
    data-sheet-breakpoint={breakpoint}
    data-sheet-labelledby={titleId}
    {...rest}
  >
    <div class={`mobile-sheet-header flex items-center justify-between gap-2 pb-1 ${HEADER_HIDE[breakpoint]}`}>
      <h2 id={titleId} class="m-0 font-ui text-panel font-semibold text-ink">{title}</h2>
      <div class="flex items-center gap-1">
        {@render actions?.()}
        <button
          type="button"
          data-sheet-close
          aria-label={closeLabel}
          class="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Icon name="x" size={18} />
        </button>
      </div>
    </div>
    {@render children()}
  </div>
</div>
