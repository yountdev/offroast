<script lang="ts">
  import Icon from "../components/Icon.svelte";

  let { preview = null, onrestart }: { preview?: { pr: string; sha: string } | null; onrestart?: () => void } = $props();
  const note = "Bags, prices and orders are made up. Not affiliated with or endorsed by any roaster.";
</script>

{#if preview}
  <aside aria-label="Development preview" class="preview-banner">
    <div class="demo-bar">
      <strong>PR #{preview.pr} <span class="long">development</span> preview</strong>
      <span class="privacy">{preview.sha ? `Build ${preview.sha}. ` : ""}Not the live app.</span>
      <span class="made-up">{note}</span>
      <button type="button" onclick={() => onrestart?.()} aria-label="Reset demo">
        <Icon name="arrow-counter-clockwise" size={16} />
        <span>Reset <span class="long">demo</span></span>
      </button>
      <a class="pr-link" href={`https://github.com/yountdev/offroast/pull/${preview.pr}`}><span>View <span class="long">pull request</span></span></a>
    </div>
  </aside>
{:else}
  <aside aria-label="Demo mode" class="demo-banner">
    <div class="demo-bar">
      <strong>Demo mode</strong>
      <span class="made-up">{note}</span>
      <span class="privacy">Edits stay in this browser.</span>
      <button type="button" onclick={() => onrestart?.()} aria-label="Reset demo">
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
    font-weight: 550;
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .pr-link:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -3px;
    border-radius: 0.375rem;
  }

  .demo-bar {
    display: flex;
    align-items: center;
    gap: 1rem;
    max-width: 76rem;
    margin-inline: auto;
    padding-inline: 1rem;
    font-size: 0.875rem;
    line-height: 1.4;
  }

  .demo-bar strong {
    font-weight: 650;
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
    font-weight: 550;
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
    border-radius: 0.375rem;
  }

  @media (max-width: 60rem) {
    .preview-banner .privacy {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  @media (max-width: 72rem) {
    .demo-banner .privacy {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  /* The made-up data note gets its own row when it can't share one. */
  .preview-banner .demo-bar {
    flex-wrap: wrap;
    row-gap: 0;
  }

  .preview-banner .made-up {
    order: 1;
    flex-basis: 100%;
    padding-bottom: 0.625rem;
    line-height: 1.35;
  }

  @media (max-width: 60rem) {
    .demo-banner .demo-bar {
      flex-wrap: wrap;
      row-gap: 0;
    }

    .demo-banner .made-up {
      order: 1;
      flex-basis: 100%;
      padding-bottom: 0.625rem;
      line-height: 1.35;
    }
  }

  @media (max-width: 44rem) {
    .demo-bar {
      column-gap: 0.75rem;
      font-size: 0.8125rem;
    }

    .made-up {
      font-size: 0.75rem;
    }

    .signup {
      padding-inline-start: 0.75rem;
    }

    .long {
      display: none;
    }
  }
</style>
