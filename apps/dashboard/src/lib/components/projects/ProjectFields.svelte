<script lang="ts">
  /* The two fields a project is made of, shared by the create and the edit
     dialogs, and the edit's third, its slug (chassis 2.3.0): the dialog that
     binds `slug` shows it. The lengths are the API's own limits. A project
     bound to its team on the account site shows its slug read-only: it
     follows the team's (`slugLocked`). */
  import { PROJECT_SLUG_MAX_LENGTH } from '@antasphere/chassis-contract';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Label } from '$lib/components/ui/label/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import { t } from '$lib/i18n';

  interface Props {
    name: string;
    description: string;
    /** The slug field, shown when bound; '' is no slug. */
    slug?: string;
    /** Read-only: the project is bound to its team, whose key its slug follows. */
    slugLocked?: boolean;
    /** Two dialogs may be in the page at once: each names its fields apart. */
    idPrefix: string;
  }
  let {
    name = $bindable(),
    description = $bindable(),
    slug = $bindable(),
    slugLocked = false,
    idPrefix
  }: Props = $props();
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
      readonly={slugLocked}
      aria-describedby="{idPrefix}-slug-hint"
    />
    <p id="{idPrefix}-slug-hint" class="text-xs text-muted-foreground">
      {slugLocked ? t('projects.slugBoundHint') : t('projects.slugHint')}
    </p>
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
