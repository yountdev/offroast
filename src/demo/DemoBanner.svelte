<script lang="ts">
  import Icon from "../components/Icon.svelte";

  let { preview = null, addedCount = 0 }: { preview?: { pr: string; sha: string } | null; addedCount?: number } = $props();
</script>

{#snippet note()}
  <span class="made-up"><span class="long">All data is randomly generated and</span><span class="short">Made-up data,</span> not affiliated with any roaster.</span>
{/snippet}

{#if preview}
  <aside aria-label="Development preview" class="preview-banner font-ui">
    <div class="demo-bar">
      <strong>PR #{preview.pr} <span class="long">development</span> preview</strong>
      <span class="privacy">{preview.sha ? `Build ${preview.sha}` : "Not the live app"}</span>
      {@render note()}
      <button type="button" data-demo-reset disabled aria-label="Reset demo">
        <Icon name="arrow-counter-clockwise" size={16} />
        <span>Reset <span class="long">demo</span></span>
      </button>
      <a class="pr-link" href={`https://github.com/yountdev/offroast/pull/${preview.pr}`}><span>View <span class="long">pull request</span></span></a>
    </div>
  </aside>
{:else}
  <aside aria-label="Demo mode" class="demo-banner font-ui" data-demo-banner data-has-added={addedCount > 0 ? "true" : undefined}>
    <div class="demo-bar">
      <strong>Demo mode</strong>
      {@render note()}
      <span class="privacy" hidden={addedCount > 0} data-demo-privacy>Edits stay in this browser.</span>
      <div class="demo-actions">
        <span class="added-count" hidden={addedCount === 0} data-demo-added-count>
          {addedCount} {addedCount === 1 ? "bag" : "bags"} added
        </span>
        <a class="signup-action" href="/signup" data-demo-signup>{addedCount > 0 ? "Keep your bags" : "Create account"}</a>
        <button type="button" data-demo-reset disabled aria-label="Reset demo">
          <Icon name="arrow-counter-clockwise" size={16} />
          <span>Reset <span class="long">demo</span></span>
        </button>
        <a class="about" href="/" aria-label="About Off Roast"><span>About <span class="long">Off Roast</span></span></a>
      </div>
    </div>
  </aside>
{/if}

<style>
  .demo-banner {
    background: var(--color-ink);
    color: var(--color-bg);
  }

  .demo-banner::selection,
  .demo-banner :global(*)::selection {
    background: color-mix(in srgb, var(--color-accent) 70%, var(--color-ink));
    color: var(--color-bg);
  }

  @media (prefers-color-scheme: dark) {
    .demo-banner {
      background: var(--color-sunken);
      color: var(--color-ink);
      border-bottom: 1px solid var(--color-line);
    }

    .demo-banner .made-up,
    .demo-banner .privacy,
    .demo-banner .about {
      color: var(--color-muted);
    }

    .demo-banner .about:hover {
      color: var(--color-ink);
    }

    .demo-banner::selection,
    .demo-banner :global(*)::selection {
      background: color-mix(in srgb, var(--color-accent) 32%, var(--color-sunken));
      color: var(--color-ink);
    }
  }

  .preview-banner::selection,
  .preview-banner :global(*)::selection {
    background: var(--color-ink);
    color: var(--color-surface);
  }

  .preview-banner {
    background: var(--color-accent);
    color: var(--color-surface);
    border-bottom: 1px solid color-mix(in srgb, var(--color-bg) 25%, transparent);
  }

  .preview-banner .demo-bar {
    min-height: 2.75rem;
  }

  .pr-link {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    font-weight: 600;
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .pr-link:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -3px;
    border-radius: 6px;
  }

  .demo-bar {
    display: flex;
    align-items: center;
    gap: 1rem;
    max-width: 76rem;
    margin-inline: auto;
    min-height: 2.75rem;
    padding-inline: 1.25rem;
    font-size: var(--text-ui);
    line-height: 1.4;
  }

  .demo-bar strong {
    font-weight: 700;
  }

  .demo-bar > :not(.made-up) {
    flex-shrink: 0;
    white-space: nowrap;
  }

  .made-up {
    flex: 0 1 auto;
    min-width: 0;
  }

  .made-up,
  .privacy,
  .about {
    color: color-mix(in srgb, currentColor 78%, transparent);
  }

  .privacy[hidden],
  .added-count[hidden] {
    display: none;
  }

  .demo-actions {
    display: flex;
    align-items: center;
    gap: 1.15rem;
    margin-inline-start: auto;
  }

  .added-count {
    font-variant-numeric: tabular-nums;
    color: color-mix(in srgb, currentColor 88%, transparent);
  }

  .signup-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 2.1rem;
    padding-inline: 0.75rem;
    border: 1px solid color-mix(in srgb, currentColor 32%, transparent);
    border-radius: 6px;
    font-weight: 600;
    color: inherit;
    text-decoration: none;
  }

  .signup-action:hover {
    background: color-mix(in srgb, currentColor 12%, transparent);
    border-color: color-mix(in srgb, currentColor 48%, transparent);
    text-decoration: none;
  }

  .signup-action:focus-visible {
    outline: 2px solid var(--color-bg);
    outline-offset: 2px;
  }

  .demo-banner[data-has-added] .signup-action {
    border-color: transparent;
    background: var(--color-accent);
    color: var(--color-surface);
    text-decoration: none;
  }

  .demo-banner[data-has-added] .signup-action:hover {
    background: color-mix(in srgb, var(--color-accent) 86%, var(--color-ink));
    border-color: transparent;
    text-decoration: none;
  }

  .demo-banner[data-has-added] .signup-action:focus-visible {
    outline: 2px solid var(--color-bg);
    outline-offset: 2px;
  }

  @media (prefers-color-scheme: dark) {
    .demo-banner .signup-action:focus-visible,
    .demo-banner[data-has-added] .signup-action:focus-visible {
      outline-color: var(--color-ink);
    }
  }

  .demo-bar button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    min-height: 2.1rem;
    margin-inline-start: auto;
    padding-inline: 0.25rem;
    cursor: pointer;
    font-weight: 600;
    color: color-mix(in srgb, currentColor 88%, transparent);
    text-underline-offset: 0.2em;
  }

  .demo-actions button {
    margin-inline-start: 0;
    padding-inline: 0;
  }

  .about {
    display: inline-flex;
    align-items: center;
    min-height: 2.1rem;
    font-weight: 400;
    text-decoration: none;
    text-underline-offset: 0.2em;
  }

  .demo-bar button:hover,
  .about:hover {
    color: inherit;
    text-decoration: underline;
  }

  .demo-bar button:focus-visible,
  .about:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
    border-radius: 4px;
  }

  @media (pointer: coarse) {
    .signup-action,
    .demo-bar button,
    .about {
      min-height: 2.75rem;
    }

    .demo-bar button:focus-visible,
    .about:focus-visible {
      outline-offset: -3px;
    }
  }

  .short {
    display: none;
  }

  @media (max-width: 72rem) {
    .privacy {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  @media (max-width: 56rem) {
    .demo-bar {
      flex-wrap: wrap;
      row-gap: 0.25rem;
      padding-block: 0.45rem 0.6rem;
    }

    .made-up {
      order: 1;
      flex-basis: 100%;
      line-height: 1.35;
    }
  }

  @media (max-width: 44rem) {
    .demo-bar {
      column-gap: 0.65rem;
      row-gap: 0.35rem;
      padding-block: 0.5rem 0.55rem;
      font-size: var(--text-label);
    }

    .demo-actions {
      gap: 0.45rem 0.75rem;
      flex-wrap: wrap;
    }

    .signup-action {
      padding-inline: 0.55rem;
    }

    .demo-banner[data-has-added] .demo-bar {
      row-gap: 0.45rem;
      padding-block: 0.55rem 0.6rem;
    }

    .demo-banner[data-has-added] .demo-actions {
      flex-basis: 100%;
      margin-inline-start: 0;
    }

    .demo-banner[data-has-added] .demo-actions button {
      margin-inline-start: auto;
    }

    .demo-banner[data-has-added] .signup-action {
      padding-inline: 0.7rem;
    }

    .made-up {
      font-size: var(--text-micro);
    }

    .long {
      display: none;
    }

    .short {
      display: inline;
    }
  }
</style>
