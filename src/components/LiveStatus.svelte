<script lang="ts">
  import { untrack } from "svelte";

  interface Props {
    message?: string;
    politeness?: "status" | "alert";
    visibility?: "sr-only" | "visible";
    debounce?: number;
    class?: string;
    id?: string;
  }

  let {
    message = "",
    politeness = "status",
    visibility = "sr-only",
    debounce = 0,
    class: className = "",
    id,
  }: Props = $props();

  const role = $derived(politeness === "alert" ? "alert" : "status");
  const ariaLive = $derived(politeness === "alert" ? "assertive" : "polite");

  let announced = $state(untrack(() => message));

  $effect(() => {
    const next = message;
    const delay = politeness === "alert" ? 0 : Math.max(0, debounce);

    if (delay === 0 || next === "") {
      announced = next;
      return;
    }

    if (next === untrack(() => announced)) return;

    const timer = setTimeout(() => {
      announced = next;
    }, delay);

    return () => clearTimeout(timer);
  });
</script>

<span
  {id}
  {role}
  aria-live={ariaLive}
  aria-atomic="true"
  class={[visibility === "sr-only" ? "sr-only" : "", className]}
>{announced}</span>
