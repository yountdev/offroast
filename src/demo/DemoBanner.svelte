<script lang="ts">
  import Icon from "../components/Icon.svelte";

  let { preview = null }: { preview?: { pr: string; sha: string } | null } = $props();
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
  <aside aria-label="Demo mode" class="demo-banner font-ui">
    <div class="demo-bar">
      <strong>Demo mode</strong>
      {@render note()}
      <span class="privacy">Edits stay in this browser.</span>
      <button type="button" data-demo-reset disabled aria-label="Reset demo">
        <Icon name="arrow-counter-clockwise" size={16} />
        <span>Reset <span class="long">demo</span></span>
      </button>
      <a class="signup" href="/" aria-label="About Off Roast"><span>About <span class="long">Off Roast</span></span></a>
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
    padding-inline: 1rem;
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
  .signup {
    color: color-mix(in srgb, currentColor 80%, transparent);
  }

  .signup {
    border-inline-start: 1px solid color-mix(in srgb, currentColor 30%, transparent);
    padding-inline-start: 1rem;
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

  .signup {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    text-underline-offset: 0.2em;
  }

  .demo-bar button:hover,
  .signup:hover {
    text-decoration: underline;
  }

  .demo-bar button:focus-visible,
  .signup:focus-visible {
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

    .made-up {
      padding-bottom: 0.5rem;
      font-size: var(--text-micro);
    }

    .signup {
      padding-inline-start: 0.75rem;
    }

    .long {
      display: none;
    }

    .short {
      display: inline;
    }
  }
</style>
