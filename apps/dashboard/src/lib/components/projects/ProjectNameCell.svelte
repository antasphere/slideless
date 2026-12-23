<script lang="ts">
  /* A project's line in the list: its name, its slug when it has one (chassis
     2.3.0, the name it is called by in commands), and under them what it is for.
     SECURITY: all three are USER-AUTHORED and render through text interpolation,
     always escaped. Never {@html}. */
  interface Props {
    name: string;
    slug?: string | null;
    description: string | null;
  }
  let { name, slug = null, description }: Props = $props();
</script>

<span class="block truncate">{name}</span>
{#if slug}
  <span class="block truncate font-mono text-xs font-normal text-muted-foreground">{slug}</span>
{/if}
{#if description}
  <span class="block truncate text-xs font-normal text-muted-foreground">{description}</span>
{/if}
