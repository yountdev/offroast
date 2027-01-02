<script lang="ts">
  import type { Snippet } from "svelte";
  import { route } from "../../lib/client";
  import Sunset from "../pictures/Sunset.svelte";

  let { isNew = false, children }: { isNew?: boolean; children?: Snippet } = $props();
</script>

<section
  data-empty-collection
  class="mt-2 grid overflow-hidden rounded-md border border-line bg-surface sm:min-h-[25rem] sm:grid-cols-2"
>
  <div class="self-center px-5 py-6 sm:p-10">
    <h2 class="m-0 text-section font-bold">{isNew ? "Add your first bag" : "No bags on hand"}</h2>
    <p class="muted mt-1.5 mb-5 max-w-[42ch]">
      {isNew
        ? "Enter its roast date and Off Roast starts counting the days rested."
        : "Add your next bag with its roast date and Off Roast starts counting the days rested."}
    </p>
    <a class="btn" href={route("/add")}>Add a bag</a>
    {@render children?.()}
  </div>
  <div class="h-64 sm:h-auto"><Sunset /></div>
</section>
