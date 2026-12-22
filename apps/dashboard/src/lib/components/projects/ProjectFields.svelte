<script lang="ts">
  /* The two fields a project is made of, shared by the create and the edit
     dialogs, and the edit's third, its slug (chassis 2.3.0): the dialog that
     binds `slug` shows it. The lengths are the API's own limits. The slug is
     read-only when it is not this person's to write (`slugLock`): the project
     is bound to its team on the account site and its slug follows the team's,
     or only an owner or an admin sets one in this workspace. The hint says
     what a slug does here, and what is wrong with one is said at the field. */
  import { PROJECT_SLUG_MAX_LENGTH } from '@antasphere/chassis-contract';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Label } from '$lib/components/ui/label/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import type { SlugLock } from '$lib/projects/slug';
  import { t, type MessageKey } from '$lib/i18n';

  interface Props {
    name: string;
    description: string;
    /** The slug field, shown when bound; '' is no slug. */
    slug?: string;
    /** Why the slug is read-only, or null when it is open (`$lib/projects/slug`). */
    slugLock?: SlugLock;
    /** A slug written here binds the project to the project team of that key. */
    slugBinds?: boolean;
    /** What is wrong with the slug as typed or as the server refused it, already in words. */
    slugError?: string | null;
    /** Two dialogs may be in the page at once: each names its fields apart. */
    idPrefix: string;
  }
  let {
    name = $bindable(),
    description = $bindable(),
    slug = $bindable(),
    slugLock = null,
    slugBinds = false,
    slugError = null,
    idPrefix
  }: Props = $props();

  const hint = $derived<MessageKey>(
    slugLock === 'bound'
      ? 'projects.slugBoundHint'
      : slugLock === 'restricted'
        ? 'projects.slugRestrictedHint'
        : slugBinds
          ? 'projects.slugBindsHint'
          : 'projects.slugHint'
  );
</script>

<div class="space-y-2">
  <Label for="{idPrefix}-name">{t('projects.nameLabel')}</Label>
  <Input
    id="{idPrefix}-name"
    bind:value={name}
    placeholder={t('projects.namePlaceholder')}
    maxlength={200}
    autocomplete="off"
    required
  />
</div>
{#if slug !== undefined}
  <div class="space-y-2">
    <Label for="{idPrefix}-slug">{t('projects.slugLabel')}</Label>
    <Input
      id="{idPrefix}-slug"
      class="font-mono"
      bind:value={slug}
      placeholder={t('projects.slugPlaceholder')}
      maxlength={PROJECT_SLUG_MAX_LENGTH}
      autocomplete="off"
      spellcheck={false}
      readonly={slugLock !== null}
      aria-invalid={slugError ? 'true' : undefined}
      aria-describedby="{idPrefix}-slug-hint{slugError ? ` ${idPrefix}-slug-error` : ''}"
    />
    {#if slugError}
      <p
        id="{idPrefix}-slug-error"
        class="text-xs text-destructive"
        role="alert"
        data-testid="project-slug-error"
      >
        {slugError}
      </p>
    {/if}
    <p id="{idPrefix}-slug-hint" class="text-xs text-muted-foreground">{t(hint)}</p>
  </div>
{/if}
<div class="space-y-2">
  <Label for="{idPrefix}-description">{t('projects.descriptionLabel')}</Label>
  <Textarea
    id="{idPrefix}-description"
    bind:value={description}
    placeholder={t('projects.descriptionPlaceholder')}
    maxlength={2000}
    rows={3}
  />
  <p class="text-xs text-muted-foreground">{t('projects.descriptionHint')}</p>
</div>
