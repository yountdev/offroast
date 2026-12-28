<script lang="ts" module>
  const icons = {
    "coffee-bean": "icon-[ph--coffee-bean-bold]",
    kanban: "icon-[ph--kanban-bold]",
    plus: "icon-[ph--plus-bold]",
    "clock-counter-clockwise": "icon-[ph--clock-counter-clockwise-bold]",
    "dots-three": "icon-[ph--dots-three-bold]",
    "caret-left": "icon-[ph--caret-left-bold]",
    "caret-right": "icon-[ph--caret-right-bold]",
    gift: "icon-[ph--gift-bold]",
    x: "icon-[ph--x-bold]",
    check: "icon-[ph--check-bold]",
    "calendar-blank": "icon-[ph--calendar-blank-bold]",
    snowflake: "icon-[ph--snowflake-bold]",
    "arrow-right": "icon-[ph--arrow-right-bold]",
    "arrow-up": "icon-[ph--arrow-up-bold]",
    "arrow-up-right": "icon-[ph--arrow-up-right-bold]",
    "caret-up": "icon-[ph--caret-up-bold]",
    "caret-down": "icon-[ph--caret-down-bold]",
    minus: "icon-[ph--minus-bold]",
    "arrow-counter-clockwise": "icon-[ph--arrow-counter-clockwise-bold]",
    scissors: "icon-[ph--scissors-bold]",
    "box-arrow-up": "icon-[ph--box-arrow-up-bold]",
    package: "icon-[ph--package-bold]",
    "test-tube": "icon-[ph--test-tube-bold]",
    "check-circle": "icon-[ph--check-circle-bold]",
    "pencil-simple": "icon-[ph--pencil-simple-bold]",
    "note-pencil": "icon-[ph--note-pencil-bold]",
    gear: "icon-[ph--gear-bold]",
    "chart-bar": "icon-[ph--chart-bar-bold]",
    "download-simple": "icon-[ph--download-simple-bold]",
    "magnifying-glass": "icon-[ph--magnifying-glass-bold]",
    funnel: "icon-[ph--funnel-bold]",
    "chart-donut": "icon-[ph--chart-donut-bold]",
    "chart-bar-horizontal": "icon-[ph--chart-bar-horizontal-bold]",
    hourglass: "icon-[ph--hourglass-medium-bold]",
    "currency-dollar": "icon-[ph--currency-dollar-bold]",
  } as const;

  export type IconName = keyof typeof icons;
</script>

<script lang="ts">
  let { name, size = 18 }: { name: IconName; size?: number } = $props();
</script>

<span aria-hidden="true" class={`${icons[name]} shrink-0`} style:font-size={`${size}px`}></span>
