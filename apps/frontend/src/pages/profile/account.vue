<route lang="yaml">
name: profileAccount
meta:
  pageTitle: accountPage.title
</route>

<template>
  <div class="nuxt-page mx-auto flex max-w-2xl flex-col gap-6">
    <div
      class="flex items-start gap-3 rounded-xl bg-elevated px-4 py-3 text-muted"
    >
      <UIcon
        name="i-lucide-shield"
        class="mt-0.5 size-5 shrink-0 text-primary"
      />
      <p>{{ t('accountPage.subTitle-nuxt') }}</p>
    </div>

    <UTabs v-model="activeTab" :items="items" class="w-full">
      <template #contact>
        <AccountForm
          :setup-content-query="setupContent"
          :join-content-query="joinContent"
          :profile-query="profile"
        />
      </template>
      <template #security>
        <!-- Login details are managed at the identity provider on OIDC instances -->
        <LoginMethods v-if="generalContent.oidcEnabled" :query="authMethods" />
        <div v-else class="flex flex-col gap-4">
          <ChangePassword />
          <SetMFA :profile-query="profile" :mfa-query="mfa" />
        </div>
      </template>
      <template #subscriptions>
        <AccountNewsletterSubscriptions :query="newsletters" />
      </template>
    </UTabs>

    <p class="px-1 text-muted">
      <span class="font-medium text-primary">*</span>
      {{ t('accountPage.requiredFields') }}
    </p>
  </div>
</template>

<script lang="ts">
import { GetContactWith } from '@beabee/beabee-common';

import { queryOptions } from '@tanstack/vue-query';

import { defineRouteQueries } from '#lib/define-route-queries';
import { newsletterGroupsQuery } from '#shared-queries/contact';
import { generalContent } from '#store';
import type { RouteQueryOptions } from '#type';
import { client } from '#utils/api';

/** The join setup content, for the delivery address opt-in */
const joinSetupContentQuery = queryOptions({
  queryKey: ['content', 'join/setup'],
  queryFn: () => client.content.get('join/setup'),
});

/** The join content, for whether to show the VAT number */
const joinContentQuery = queryOptions({
  queryKey: ['content', 'join'],
  queryFn: () => client.content.get('join'),
});

/** The member with their profile */
const profileQuery = queryOptions({
  queryKey: ['contact', 'me', 'profile'],
  queryFn: () => client.contact.get('me', [GetContactWith.Profile]),
});

/** The member's multi-factor authentication, or null without it */
const mfaQuery = queryOptions({
  queryKey: ['contact', 'me', 'mfa'],
  queryFn: async () => (await client.contact.mfa.get('me')) ?? null,
});

/** The member's login methods, on OIDC instances */
const authMethodsQuery = queryOptions({
  queryKey: ['contact', 'me', 'auth-methods'],
  queryFn: () => client.contact.authMethod.list('me'),
});

/**
 * The account page's queries, for the open tab only. They're lazy, so each
 * card shows as soon as its own data arrives, and a card that fails doesn't
 * stop the rest of the tab showing.
 */
const { routeQueries, useRouteQueries } = defineRouteQueries((route) => {
  const tabQueries: Record<string, RouteQueryOptions[]> = {
    contact: [joinSetupContentQuery, joinContentQuery, profileQuery],
    security: generalContent.value.oidcEnabled
      ? [authMethodsQuery]
      : [profileQuery, mfaQuery],
    subscriptions: [newsletterGroupsQuery],
  };
  const tab = route.query.tab?.toString() ?? '';
  const openTab = Object.hasOwn(tabQueries, tab)
    ? tabQueries[tab]
    : tabQueries.contact;
  const isOpen = (query: RouteQueryOptions) => openTab.includes(query);

  return {
    setupContent: {
      ...joinSetupContentQuery,
      enabled: isOpen(joinSetupContentQuery),
    },
    joinContent: { ...joinContentQuery, enabled: isOpen(joinContentQuery) },
    profile: { ...profileQuery, enabled: isOpen(profileQuery) },
    mfa: { ...mfaQuery, enabled: isOpen(mfaQuery) },
    authMethods: { ...authMethodsQuery, enabled: isOpen(authMethodsQuery) },
    newsletters: {
      ...newsletterGroupsQuery,
      enabled: isOpen(newsletterGroupsQuery),
    },
  };
});

export { routeQueries };
</script>

<script lang="ts" setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import AccountForm from '../../components/pages/profile/account/AccountForm.vue';
import AccountNewsletterSubscriptions from '../../components/pages/profile/account/AccountNewsletterSubscriptions.vue';
import ChangePassword from '../../components/pages/profile/account/ChangePassword.vue';
import LoginMethods from '../../components/pages/profile/account/LoginMethods.vue';
import SetMFA from '../../components/pages/profile/account/SetMFA.vue';
import { addBreadcrumb } from '../../store/breadcrumb';
import { routeIcons, routeLabels } from '../../utils/route-nav';
import type { TabsItem } from '@nuxt/ui';

const { t } = useI18n();
const route = useRoute();

const { setupContent, joinContent, profile, mfa, authMethods, newsletters } =
  useRouteQueries();
const router = useRouter();

const activeTab = computed({
  get: () => route.query.tab?.toString() || 'contact',
  set: (value) => {
    router.push({ query: { ...route.query, tab: value } });
  },
});

const items = computed<TabsItem[]>(() => [
  {
    label: t('accountPage.contactInformation'),
    icon: 'i-lucide-contact',
    slot: 'contact',
    value: 'contact',
  },
  {
    label: t('accountPage.security'),
    icon: 'i-lucide-shield',
    slot: 'security',
    value: 'security',
  },
  {
    label: t('accountPage.subscriptions'),
    icon: 'i-lucide-mail',
    slot: 'subscriptions',
    value: 'subscriptions',
  },
]);

addBreadcrumb(
  computed(() => [
    {
      label: t(routeLabels.profileAccount),
      to: '/profile/account',
      icon: routeIcons.profileAccount,
    },
  ])
);
</script>
