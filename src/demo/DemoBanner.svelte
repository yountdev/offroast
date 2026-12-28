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

    .demo-banner .demo-actions button::before,
    .demo-banner .about::before {
      background: color-mix(in srgb, var(--color-ink) 30%, transparent);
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
    color: color-mix(in srgb, currentColor 80%, transparent);
  }

  .privacy[hidden],
  .added-count[hidden] {
    display: none;
  }

  .demo-actions {
    display: flex;
    align-items: center;
    gap: 0.85rem;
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
    min-height: 2.75rem;
    font-weight: 600;
    color: inherit;
    text-decoration: none;
    text-underline-offset: 0.2em;
  }

  .signup-action:hover {
    text-decoration: underline;
  }

  .signup-action:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -3px;
    border-radius: 6px;
  }

  .demo-banner[data-has-added] .signup-action {
    min-height: 2.1rem;
    padding-inline: 0.75rem;
    border-radius: 6px;
    background: var(--color-accent);
    color: var(--color-surface);
    text-decoration: none;
  }

  .demo-banner[data-has-added] .signup-action:hover {
    background: color-mix(in srgb, var(--color-accent) 86%, var(--color-ink));
    text-decoration: none;
  }

  .demo-banner[data-has-added] .signup-action:focus-visible {
    outline: 2px solid var(--color-bg);
    outline-offset: 2px;
  }

  @media (prefers-color-scheme: dark) {
    .demo-banner[data-has-added] .signup-action:focus-visible {
      outline-color: var(--color-ink);
    }
  }

  @media (pointer: coarse) {
    .demo-banner[data-has-added] .signup-action {
      min-height: 2.75rem;
    }
  }

  .demo-bar button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    min-height: 2.75rem;
    margin-inline-start: auto;
    padding-inline: 0.25rem;
    cursor: pointer;
    font-weight: 600;
    text-underline-offset: 0.2em;
  }

  .demo-actions button,
  .about {
    position: relative;
    padding-inline-start: 0.85rem;
  }

  .demo-actions button::before,
  .about::before {
    content: "";
    position: absolute;
    inset-inline-start: 0;
    top: 50%;
    transform: translateY(-50%);
    width: 1px;
    height: 1rem;
    background: color-mix(in srgb, currentColor 30%, transparent);
    pointer-events: none;
  }

  .demo-actions button {
    margin-inline-start: 0;
    padding-inline-end: 0;
  }

  .about {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    text-decoration: none;
    text-underline-offset: 0.2em;
  }

  .demo-bar button:hover,
  .about:hover {
    text-decoration: underline;
  }

  .demo-bar button:focus-visible,
  .about:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -3px;
    border-radius: 6px;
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
      row-gap: 0;
    }

    .made-up {
      order: 1;
      flex-basis: 100%;
      padding-bottom: 0.625rem;
      line-height: 1.35;
    }
  }

  @media (max-width: 44rem) {
    .demo-bar {
      column-gap: 0.75rem;
      font-size: var(--text-label);
    }

    .demo-banner[data-has-added] .demo-bar {
      padding-top: 0.45rem;
    }

    .demo-actions {
      gap: 0.65rem;
      flex-wrap: wrap;
    }

    .made-up {
      padding-bottom: 0.5rem;
      font-size: var(--text-micro);
    }

    .demo-actions button,
    .about {
      padding-inline-start: 0.65rem;
    }

    .demo-banner[data-has-added] .demo-actions {
      gap: 0.5rem;
      margin-inline-start: 0;
    }

    .demo-banner[data-has-added] .signup-action {
      padding-inline: 0.625rem;
    }

    .demo-banner[data-has-added] .demo-actions button,
    .demo-banner[data-has-added] .about {
      padding-inline-start: 0.5rem;
    }

    .long {
      display: none;
    }

    .short {
      display: inline;
    }
  }
</style>
