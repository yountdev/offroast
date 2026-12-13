<script lang="ts">
  import { actions } from "../lib/client";
  import { untrack } from "svelte";

  type Key = "weekly_grams" | "other_threshold";
  interface Field {
    key: Key;
    label: string;
    hint: string;
    unit: string;
    min: number;
    invalid: string;
  }

  let { initial }: { initial: Record<Key, number> } = $props();

  const fields: Field[] = [
    {
      key: "weekly_grams",
      label: "Grams per week",
      hint: "For the runway estimate on Queue.",
      unit: "g",
      min: 1,
      invalid: "Enter a whole number above 0.",
    },
    {
      key: "other_threshold",
      label: "Roasters chart cutoff",
      hint: "Roasters with this many bags or fewer go behind a dropdown on the Roasters chart. 0 shows all.",
      unit: "bags",
      min: 0,
      invalid: "Enter a whole number, 0 or more.",
    },
  ];

  const values = $state(untrack(() => ({ ...initial })));
  const saved = $state(untrack(() => ({ ...initial })));
  const status = $state<Record<Key, "idle" | "saving" | "saved" | "error">>({ weekly_grams: "idle", other_threshold: "idle" });
  const errors = $state<Record<Key, string>>({ weekly_grams: "", other_threshold: "" });
  const timers = new Map<Key, ReturnType<typeof setTimeout>>();

  const pending = $derived(fields.some((f) => status[f.key] === "saving" || values[f.key] !== saved[f.key]));

  $effect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (pending) e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      for (const timer of timers.values()) clearTimeout(timer);
    };
  });

  async function commit(field: Field) {
    const { key } = field;
    if (status[key] === "saving") return;
    const value = values[key];
    if (!Number.isInteger(value) || value < field.min) {
      status[key] = "error";
      errors[key] = field.invalid;
      return;
    }
    if (value === saved[key]) {
      if (status[key] !== "saved") status[key] = "idle";
      errors[key] = "";
      return;
    }
    clearTimeout(timers.get(key));
    status[key] = "saving";
    errors[key] = "";
    try {
      const { error } = await actions.settings.update({ [key]: value });
      if (error) throw new Error(error.message);
    } catch (err) {
      status[key] = "error";
      errors[key] = err instanceof Error ? err.message : "Couldn’t save.";
      return;
    }
    saved[key] = value;
    status[key] = "saved";
    timers.set(
      key,
      setTimeout(() => {
        if (status[key] === "saved") status[key] = "idle";
      }, 2000),
    );
  }
</script>

<form class="settings-panel" data-shortcut-safe novalidate onsubmit={(e) => e.preventDefault()}>
  {#each fields as field (field.key)}
    {@const s = status[field.key]}
    <div class="settings-row settings-row-wrap">
      <label class="settings-row-text" for={`setting-${field.key}`}>
        <span class="settings-row-title">{field.label}</span>
        <span class="settings-row-hint">{field.hint}</span>
      </label>
      <div class="settings-row-control">
        <span class="text-[0.85rem] text-muted empty:hidden" role="status">
          {#if s === "saving"}Saving…{:else if s === "saved"}Saved{/if}
        </span>
        <input
          id={`setting-${field.key}`}
          class="field w-24 text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          type="number"
          min={field.min}
          step="1"
          inputmode="numeric"
          aria-invalid={s === "error"}
          aria-describedby={s === "error" ? `${field.key}-error` : undefined}
          readonly={s === "saving"}
          bind:value={values[field.key]}
          oninput={() => {
            if (status[field.key] !== "saving") status[field.key] = "idle";
          }}
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit(field);
            }
          }}
          onchange={() => commit(field)}
        />
        <span class="settings-unit">{field.unit}</span>
      </div>
      {#if s === "error"}
        <p id={`${field.key}-error`} class="note note-error w-full" role="alert">{errors[field.key]}</p>
      {/if}
    </div>
  {/each}
</form>
