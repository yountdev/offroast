<script lang="ts">
  interface Props {
    bags: readonly { key: string; title: string }[];
    id?: string;
    class?: string;
  }

  let { bags, id, class: className = "" }: Props = $props();
</script>

<ul {id} class={["muted m-0 grid list-none gap-0.5 p-0", className]}>
  {#each bags.slice(0, 5) as bag (bag.key)}<li class="truncate">{bag.title}</li>{/each}
  {#if bags.length > 5}<li>and {bags.length - 5} more</li>{/if}
</ul>
