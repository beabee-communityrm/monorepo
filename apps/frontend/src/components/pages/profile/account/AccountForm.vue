<!--
  # AccountForm
  Member-only ("me") contact info + delivery address form.
-->
<template>
  <UForm
    id="account-form"
    ref="formRef"
    class="flex flex-col gap-4"
    :schema="schema"
    :state="data"
    @submit="handleSave"
  >
    <AppSectionCard
      icon="i-lucide-user-round"
      :title="t('accountPage.personalDetails')"
    >
      <AppFormSkeleton v-if="loading" :rows="3" />
      <template v-else>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <UFormField :label="t('form.firstName')" required name="firstName">
            <UInput v-model="data.firstName" class="w-full" />
          </UFormField>
          <UFormField :label="t('form.lastName')" required name="lastName">
            <UInput v-model="data.lastName" class="w-full" />
          </UFormField>
        </div>

        <UFormField :label="t('form.email')" required name="emailAddress">
          <UInput v-model="data.emailAddress" type="email" class="w-full" />
        </UFormField>

        <UFormField
          v-if="needsCurrentPassword"
          :label="t('form.currentPassword')"
          required
          name="currentPassword"
        >
          <UInput
            v-model="currentPassword"
            type="password"
            autocomplete="current-password"
            class="w-full"
          />
        </UFormField>

        <UFormField
          v-if="accountContent?.showOrganisationName"
          :label="t('adminSettings.general.organisationName')"
          name="organisation"
        >
          <UInput v-model="data.organisation" class="w-full" />
        </UFormField>

        <UFormField
          :label="t('form.phone')"
          name="telephone"
          :help="t('accountPage.phoneInfo-nuxt')"
        >
          <UInput v-model="data.telephone" type="tel" class="w-full" />
        </UFormField>

        <UFormField
          v-if="joinContent?.showVatNumber"
          :label="t('form.vatNumber')"
          name="vatNumber"
          :help="t('accountPage.vatNumberInfo')"
        >
          <UInput v-model="data.vatNumber" class="w-full" disabled />
        </UFormField>
      </template>
    </AppSectionCard>

    <AppSectionCard
      icon="i-lucide-map-pin"
      :title="t('accountPage.deliveryAddress')"
    >
      <AppFormSkeleton v-if="loading" :rows="3" />
      <template v-else>
        <template v-if="accountContent?.showMailOptIn">
          <div class="flex flex-col gap-4">
            <div class="space-y-1">
              <p class="text-sm font-medium text-default">
                {{ accountContent.mailTitle }}
              </p>
              <div
                class="text-sm text-muted"
                v-html="accountContent.mailText"
              />
            </div>
            <USwitch
              v-model="data.deliveryOptIn"
              :label="accountContent.mailOptIn"
            />
          </div>
        </template>

        <UFormField
          :label="t('form.addressLine1')"
          :required="data.deliveryOptIn"
          name="addressLine1"
        >
          <UInput v-model="data.addressLine1" class="w-full" />
        </UFormField>
        <UFormField :label="t('form.addressLine2')">
          <UInput v-model="data.addressLine2" class="w-full" />
        </UFormField>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-[2fr_1fr]">
          <UFormField
            :label="t('form.cityOrTown')"
            :required="data.deliveryOptIn"
            name="cityOrTown"
          >
            <UInput v-model="data.cityOrTown" class="w-full" />
          </UFormField>
          <UFormField
            :label="t('form.postCode')"
            :required="data.deliveryOptIn"
            name="postCode"
          >
            <UInput v-model="data.postCode" class="w-full" />
          </UFormField>
        </div>
        <UFormField
          :label="t('form.country')"
          :required="data.deliveryOptIn"
          name="country"
        >
          <USelectMenu
            v-model="data.country"
            :items="countryItems"
            value-key="id"
            :placeholder="t('common.selectOne')"
            class="w-full"
          />
        </UFormField>
      </template>
    </AppSectionCard>

    <AppStickySaveBar v-if="dirty" form="account-form" @cancel="handleCancel" />
  </UForm>
</template>

<script lang="ts" setup>
import type { ContentData } from '@beabee/beabee-common';
import {
  GetContactWith,
  LOGIN_CODES,
  toPhoneNumber,
} from '@beabee/beabee-common';
import { UnauthorizedError } from '@beabee/client';
import {
  AppFormSkeleton,
  AppSectionCard,
  AppStickySaveBar,
  getCountryItems,
} from '@beabee/vue';

import { computed, onMounted, reactive, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { z } from 'zod';

import { useApiSubmit } from '#composables/useApiSubmit';
import { generalContent } from '#store';
import { client } from '#utils/api';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();

const loading = ref(true);
const accountContent = ref<ContentData<'join/setup'> | null>(null);
const joinContent = ref<ContentData<'join'> | null>(null);

const data = reactive({
  emailAddress: '',
  firstName: '',
  lastName: '',
  organisation: '',
  vatNumber: '',
  telephone: '',
  deliveryOptIn: false,
  addressLine1: '',
  addressLine2: '',
  cityOrTown: '',
  postCode: '',
  country: '',
});

const countryItems = computed(() => getCountryItems(locale.value));

/** Snapshot of the last-saved (or initially loaded) values, for Cancel */
const savedData = reactive({ ...data });

const hasPassword = ref(false);
const currentPassword = ref('');
const needsCurrentPassword = computed(
  () =>
    hasPassword.value &&
    !generalContent.value.oidcEnabled &&
    data.emailAddress.trim().toLowerCase() !==
      savedData.emailAddress.trim().toLowerCase()
);

onMounted(async () => {
  const [content, join, contact] = await Promise.all([
    client.content.get('join/setup'),
    client.content.get('join'),
    client.contact.get('me', [GetContactWith.Profile]),
  ]);
  accountContent.value = content;
  joinContent.value = join;
  Object.assign(data, {
    emailAddress: contact.email,
    firstName: contact.firstname,
    lastName: contact.lastname,
    organisation: contact.profile.organisation,
    vatNumber: contact.profile.vatNumber,
    telephone: contact.profile.telephone,
    deliveryOptIn: contact.profile.deliveryOptIn,
    addressLine1: contact.profile.deliveryAddress?.line1 || '',
    addressLine2: contact.profile.deliveryAddress?.line2 || '',
    cityOrTown: contact.profile.deliveryAddress?.city || '',
    postCode: contact.profile.deliveryAddress?.postcode || '',
    country: contact.profile.deliveryAddress?.country || '',
  });

  Object.assign(savedData, data);
  hasPassword.value = !!contact.hasPassword;
  loading.value = false;

  // Back from the fresh login: finish the email change confirmed before it
  const changeEmail = route.query.changeEmail;
  if (typeof changeEmail === 'string') {
    router.replace({ query: { ...route.query, changeEmail: undefined } });
    await client.contact.update('me', { email: changeEmail });
    data.emailAddress = savedData.emailAddress = changeEmail
      .trim()
      .toLowerCase();
  }
});

// Incomplete phone number validation
function isValidPhone(value: string): boolean {
  if (!value) return true; // Optional field
  return toPhoneNumber(value) !== false;
}

const schema = computed(() =>
  z
    .object({
      emailAddress: z
        .string()
        .min(1, { error: t('form.errors.email.required'), abort: true })
        .email({ error: t('form.errors.email.email') }),
      firstName: z
        .string()
        .min(1, { error: t('form.errors.firstName.required') }),
      lastName: z
        .string()
        .min(1, { error: t('form.errors.lastName.required') }),
      organisation: z.string(),
      vatNumber: z.string(),
      telephone: z
        .string()
        .refine(isValidPhone, { error: t('form.errors.telephone.phone') }),
      deliveryOptIn: z.boolean(),
      addressLine1: z.string(),
      cityOrTown: z.string(),
      postCode: z.string(),
      country: z.string(),
    })
    .refine((input) => !input.deliveryOptIn || !!input.addressLine1, {
      error: t('form.errors.addressLine1.required'),
      path: ['addressLine1'],
    })
    .refine((input) => !input.deliveryOptIn || !!input.cityOrTown, {
      error: t('form.errors.cityOrTown.required'),
      path: ['cityOrTown'],
    })
    .refine((input) => !input.deliveryOptIn || !!input.postCode, {
      error: t('form.errors.postCode.required'),
      path: ['postCode'],
    })
    .refine((input) => !input.deliveryOptIn || !!input.country, {
      error: t('form.errors.country.required'),
      path: ['country'],
    })
);

// UForm validates in response to DOM events (input/blur/change), not
// reactively off `:state` — a silent `Object.assign` (in handleCancel below)
// doesn't fire those events, so any already-shown errors would otherwise
// stay stuck on screen. `formRef.value.clear()` explicitly wipes them.
const formRef = useTemplateRef('formRef');

const dirty = computed(
  () =>
    data.emailAddress !== savedData.emailAddress ||
    data.firstName !== savedData.firstName ||
    data.lastName !== savedData.lastName ||
    data.organisation !== savedData.organisation ||
    data.telephone !== savedData.telephone ||
    data.deliveryOptIn !== savedData.deliveryOptIn ||
    data.addressLine1 !== savedData.addressLine1 ||
    data.addressLine2 !== savedData.addressLine2 ||
    data.cityOrTown !== savedData.cityOrTown ||
    data.postCode !== savedData.postCode ||
    data.country !== savedData.country
);

const { submit: handleSave } = useApiSubmit(
  async () => {
    try {
      await updateContact();
    } catch (err) {
      if (
        err instanceof UnauthorizedError &&
        err.code === LOGIN_CODES.FRESH_LOGIN_REQUIRED
      ) {
        window.location.href = client.auth.getLoginUrl(
          `${route.path}?changeEmail=${encodeURIComponent(data.emailAddress)}`,
          undefined,
          'login'
        );
        return;
      }
      throw err;
    }
    Object.assign(savedData, data);
    currentPassword.value = '';
  },
  {
    successMessage: () => t('form.saved'),
    errorMessages: () => ({
      [LOGIN_CODES.LOGIN_FAILED]: t('form.errors.currentPassword.invalid'),
    }),
  }
);

async function updateContact(): Promise<void> {
  await client.contact.update('me', {
    email: data.emailAddress,
    firstname: data.firstName,
    lastname: data.lastName,
    ...(needsCurrentPassword.value && {
      currentPassword: currentPassword.value,
    }),
    profile: {
      organisation: data.organisation,
      telephone: data.telephone,
      // Only update opt in if it's visible
      ...(accountContent.value?.showMailOptIn && {
        deliveryOptIn: data.deliveryOptIn,
      }),
      deliveryAddress: {
        line1: data.addressLine1,
        line2: data.addressLine2,
        city: data.cityOrTown,
        postcode: data.postCode,
        country: data.country,
      },
    },
  });
}

function handleCancel() {
  Object.assign(data, savedData);
  currentPassword.value = '';
  formRef.value?.clear();
}
</script>
